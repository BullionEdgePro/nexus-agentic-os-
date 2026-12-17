"use client";

import { useEffect, useRef, useState } from "react";
import {
  CUSTOMER_DOCUMENT_KINDS,
  DOCUMENT_KIND_WORDS,
  UNIT_DOCUMENT_KINDS,
  type BusinessSlug,
  type CustomerDocument,
  type DocumentKind,
} from "@nexus/shared";
import { documentUrl, getDocuments, readableError, removeDocument, replaceDocument, uploadDocument, type DocumentOwnerKind } from "@/lib/api";

/**
 * Documents (16 Dec 2026): a customer's papers (Emirates ID, passport, visa,
 * offer, contract, title deed, NOC) in their deal's window, a unit's (floor
 * plan, brochure, title deed, NOC) in the unit's. Each opens as a download;
 * whoever added one, or an admin, can replace it with a new version
 * (17 Dec) or remove it.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */

export const fileSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
const when = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dubai" });

export function DocumentsSection(props: {
  slug: BusinessSlug;
  owner: DocumentOwnerKind;
  ownerId: string;
  canAdd: boolean;
  /** For tests and a first paint; otherwise loaded when the window opens. */
  initial?: CustomerDocument[];
}) {
  const kinds: readonly DocumentKind[] = props.owner === "contact" ? CUSTOMER_DOCUMENT_KINDS : UNIT_DOCUMENT_KINDS;
  const [list, setList] = useState<CustomerDocument[] | null>(props.initial ?? null);
  const [kind, setKind] = useState<DocumentKind>(kinds[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [swapping, setSwapping] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (props.initial) return;
    let live = true;
    getDocuments(props.slug, props.owner, props.ownerId)
      .then((r) => live && setList(r.documents))
      .catch((e: unknown) => live && (setList([]), setError(readableError(e))));
    return () => {
      live = false;
    };
  }, [props.slug, props.owner, props.ownerId, props.initial]);

  const add = (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    uploadDocument(props.slug, props.owner, props.ownerId, kind, file)
      .then((r) => setList((l) => [r.document, ...(l ?? [])]))
      .catch((e: unknown) => setError(readableError(e)))
      .finally(() => {
        setBusy(false);
        if (fileRef.current) fileRef.current.value = "";
      });
  };
  const replace = (d: CustomerDocument, file: File | undefined, input: HTMLInputElement) => {
    if (!file) return;
    setSwapping(d.id);
    setError(null);
    setNotice(null);
    replaceDocument(props.slug, d.id, file)
      .then((r) => {
        setList((l) => (l ?? []).map((x) => (x.id === d.id ? r.document : x)));
        setNotice(`${d.fileName} replaced with ${r.document.fileName}.`);
      })
      .catch((e: unknown) => setError(readableError(e)))
      .finally(() => {
        setSwapping(null);
        input.value = "";
      });
  };
  const remove = (d: CustomerDocument) => {
    if (!window.confirm(`Remove ${d.fileName}? It will no longer show here.`)) return;
    setError(null);
    removeDocument(props.slug, d.id)
      .then(() => setList((l) => (l ?? []).filter((x) => x.id !== d.id)))
      .catch((e: unknown) => setError(readableError(e)));
  };

  return (
    <section className="wf-window-part doc-part">
      <h3>Documents</h3>
      {list === null ? (
        <p className="wf-board-hint">Loading…</p>
      ) : list.length === 0 ? (
        <p className="wf-board-empty">No documents yet.</p>
      ) : (
        <ul className="doc-list">
          {list.map((d) => (
            <li key={d.id}>
              <span className="doc-kind">{DOCUMENT_KIND_WORDS[d.kind]}</span>
              <a className="doc-name" href={documentUrl(props.slug, d.id)} download={d.fileName} dir="auto">
                {d.fileName}
              </a>
              <span className="doc-meta">
                {fileSize(d.sizeBytes)} · {when(d.createdAt)}
                {d.uploadedBy ? ` · ${d.uploadedBy}` : ""}
              </span>
              {d.canRemove ? (
                <span className="doc-actions">
                  <label className="kit-pill quiet" aria-label={`Replace ${d.fileName} with a new file`}>
                    {swapping === d.id ? "Replacing…" : "Replace"}
                    <input
                      type="file"
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      hidden
                      disabled={swapping !== null}
                      onChange={(e) => replace(d, e.target.files?.[0], e.target)}
                    />
                  </label>
                  <button type="button" className="kit-pill quiet" onClick={() => remove(d)} disabled={swapping === d.id}>
                    Remove
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {props.canAdd ? (
        <div className="doc-add">
          <select value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)} aria-label="Kind of document">
            {kinds.map((k) => (
              <option key={k} value={k}>
                {DOCUMENT_KIND_WORDS[k]}
              </option>
            ))}
          </select>
          <label className="kit-pill">
            {busy ? "Adding…" : "Add a document"}
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              hidden
              disabled={busy}
              onChange={(e) => add(e.target.files?.[0])}
            />
          </label>
          <p className="wf-board-hint">PDF, JPEG, PNG or WebP · up to 10 MB</p>
        </div>
      ) : null}
      {notice ? (
        <p className="wf-board-hint" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="wf-board-portal-warn" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
