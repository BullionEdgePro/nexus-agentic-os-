import { mkdir, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listWhatsAppFilesToKeep } from "@nexus/db";
import { downloadWhatsAppMedia } from "./whatsapp-client.js";

/**
 * Nexus's own copy of every file in a WhatsApp chat (24 Dec 2026).
 *
 * WhatsApp deletes a file about a week after it was sent, and Nexus used to keep
 * only its id. The copies live in a folder that survives deploys (the
 * nexus-whatsapp-files volume), not in the database: at some 200 MB a week they
 * would swell every nightly dump. With no folder set, nothing is kept and a file
 * is fetched from WhatsApp as before.
 */
const folder = () => process.env.NEXUS_FILES_DIR ?? "";

/** A full disk stops Postgres. Better a missing photo than a stopped Nexus. */
const KEEP_FREE_BYTES = 5e9;

/** The id becomes a file name, so nothing but an id may pass. */
const pathOf = (mediaId: string, dir: string) => (dir && /^[\w-]{1,128}$/.test(mediaId) ? join(dir, mediaId) : null);

export async function readKeptFile(mediaId: string, dir = folder()): Promise<Buffer | null> {
  const path = pathOf(mediaId, dir);
  return path ? readFile(path).catch(() => null) : null;
}

export async function saveKeptFile(mediaId: string, bytes: ArrayBuffer, dir = folder()): Promise<boolean> {
  const path = pathOf(mediaId, dir);
  if (!path) return false;
  await mkdir(dir, { recursive: true });
  // Written aside and moved into place, so a half-written file is never served.
  const part = `${path}.${process.pid}.part`;
  try {
    await writeFile(part, Buffer.from(bytes));
    await rename(part, path);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
  return true;
}

/** Files that failed, and when to ask again: 5 minutes, then doubling to 6 hours. */
const waiting = new Map<string, { tries: number; next: number }>();

type Options = {
  dir?: string;
  list?: typeof listWhatsAppFilesToKeep;
  download?: typeof downloadWhatsAppMedia;
  freeBytes?: (dir: string) => Promise<number>;
  now?: () => number;
};

/** Copy every recent file Nexus does not have yet. One failure never costs the next file. */
export async function keepWhatsAppFiles(options: Options = {}): Promise<{ kept: number; failed: number; full?: true }> {
  const dir = options.dir ?? folder();
  if (!dir) return { kept: 0, failed: 0 };
  const download = options.download ?? downloadWhatsAppMedia;
  const now = options.now ?? Date.now;
  const freeBytes = options.freeBytes ?? (async (path: string) => statfs(path).then((s) => s.bavail * s.bsize));

  await mkdir(dir, { recursive: true });
  let kept = 0;
  let failed = 0;
  for (const file of await (options.list ?? listWhatsAppFilesToKeep)()) {
    const path = pathOf(file.mediaId, dir);
    if (!path || (waiting.get(file.mediaId)?.next ?? 0) > now()) continue;
    if (await stat(path).catch(() => null)) continue;
    if ((await freeBytes(dir)) < KEEP_FREE_BYTES) return { kept, failed, full: true };
    const got = await download(file.phoneNumberId, file.mediaId).catch(() => null);
    if (got && (await saveKeptFile(file.mediaId, got.bytes, dir).catch(() => false))) {
      waiting.delete(file.mediaId);
      kept++;
      continue;
    }
    const tries = (waiting.get(file.mediaId)?.tries ?? 0) + 1;
    waiting.set(file.mediaId, { tries, next: now() + Math.min(5 * 60_000 * 2 ** (tries - 1), 6 * 3_600_000) });
    failed++;
  }
  return { kept, failed };
}
