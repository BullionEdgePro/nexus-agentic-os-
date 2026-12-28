import type { Context, MiddlewareHandler } from "hono";
import { DOCUMENT_MAX_BYTES } from "@nexus/shared";

/**
 * A customer's or a unit's document, read before the request's database
 * transaction opens (16 Dec 2026) — the same reason as a unit's photo
 * (board-photo-upload.ts): a slow upload must never hold a pooled connection
 * inside a transaction. Read in bounded chunks, refused the moment it passes
 * the limit, never buffered whole first.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */

const REQUEST_MAX = DOCUMENT_MAX_BYTES + 64 * 1024; // the file plus the form's own envelope
export const DOCUMENT_TOO_LARGE = "That file is over 10 MB.";
const UNREADABLE = "That upload could not be read.";

export type DocumentUploadRead =
  | { ok: true; file: File | null; kind: string; rows: string; note: string }
  | { ok: false; status: 400 | 413; error: string };

const KEY = "documentUpload";

/** An inventory file comes with the units read from it (28 Dec 2026): room for 2,000 rows beside a full-size file. */
const INVENTORY_REQUEST_MAX = REQUEST_MAX + 4 * 1024 * 1024;
const isInventoryUpload = (c: Context) => c.req.method === "POST" && /\/staff-inventory\/files$/.test(c.req.path);

async function read(c: Context): Promise<DocumentUploadRead> {
  const max = isInventoryUpload(c) ? INVENTORY_REQUEST_MAX : REQUEST_MAX;
  const declared = c.req.header("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > max)) return { ok: false, status: 413, error: DOCUMENT_TOO_LARGE };
  const body = c.req.raw.body;
  if (!body) return { ok: false, status: 400, error: UNREADABLE };
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: DOCUMENT_TOO_LARGE };
      }
      parts.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: UNREADABLE };
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  try {
    const form = await new Response(bytes, { headers: { "content-type": c.req.header("content-type") ?? "" } }).formData();
    const file = form.get("file");
    const words = (name: string) => {
      const v = form.get(name);
      return typeof v === "string" ? v : "";
    };
    if (file instanceof File && file.size > DOCUMENT_MAX_BYTES) return { ok: false, status: 413, error: DOCUMENT_TOO_LARGE };
    return { ok: true, file: file instanceof File ? file : null, kind: words("kind"), rows: words("rows"), note: words("note") };
  } catch {
    return { ok: false, status: 400, error: UNREADABLE };
  }
}

/** The upload, read once per request (by the gate, or by the route when there is no gate). */
export async function readDocumentUpload(c: Context): Promise<DocumentUploadRead> {
  const cached = c.get(KEY) as DocumentUploadRead | undefined;
  if (cached) return cached;
  const result = await read(c);
  c.set(KEY, result);
  return result;
}

const isDocumentUpload = (c: Context) =>
  (isInventoryUpload(c) ||
    (c.req.method === "POST" && /\/documents\/(contact|unit)\/[^/]+$/.test(c.req.path)) ||
    (c.req.method === "PUT" && /\/documents\/[^/]+\/file$/.test(c.req.path))) &&
  (c.req.header("content-type") ?? "").startsWith("multipart/form-data");

/** Mounted before the tenant context: reads the file before a transaction is open. */
export const documentUploadGate: MiddlewareHandler = async (c, next) => {
  if (isDocumentUpload(c)) await readDocumentUpload(c);
  await next();
};
