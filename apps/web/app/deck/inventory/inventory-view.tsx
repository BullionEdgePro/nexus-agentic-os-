"use client";

import { useState } from "react";
import {
  INVENTORY_STATUSES,
  INVENTORY_TYPES,
  bedsLabel,
  inventoryTitle,
  readBeds,
  type InventoryFields,
  type InventoryFile,
  type InventoryFilter,
  type InventoryUnit,
} from "@nexus/shared";

/** The pieces of the Staff Inventory page (28 Dec 2026): the form, the files, the search and the list. */

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dubai" });
const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;
const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const kindOf = (mime: string) => (mime.startsWith("image/") ? "Photo" : mime === "application/pdf" ? "PDF" : mime === "text/csv" ? "CSV" : "Excel");

export function InventoryFiles({ files, url, onRemove }: { files: InventoryFile[]; url: (id: string) => string; onRemove: (f: InventoryFile) => void }) {
  if (files.length === 0) return <p className="wf-board-empty">No files yet. Press Add a file to share one with everyone.</p>;
  return (
    <ul className="op-list inv-files">
      {files.map((f) => (
        <li key={f.id}>
          <div className="op-list-main">
            <strong dir="auto">{f.fileName}</strong>
            <span>
              {kindOf(f.mime)} · {size(f.sizeBytes)} · added by {f.addedBy} on {day(f.createdAt)}
              {f.units ? ` · ${f.units.toLocaleString("en-US")} ${f.units === 1 ? "unit" : "units"} on the list` : ""}
            </span>
            {f.note ? <span dir="auto">{f.note}</span> : null}
          </div>
          <div className="opc-actions">
            <a className="kit-pill quiet" href={url(f.id)} download aria-label={`Download ${f.fileName}`}>
              Download
            </a>
            {f.canEdit ? (
              <button type="button" className="kit-pill quiet op-danger" aria-label={`Remove ${f.fileName}`} onClick={() => onRemove(f)}>
                Remove
              </button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function InventorySearch({ filter, onChange, shown, total }: { filter: InventoryFilter; onChange: (f: InventoryFilter) => void; shown: number; total: number }) {
  const set = (p: Partial<InventoryFilter>) => onChange({ ...filter, ...p });
  return (
    <div className="inv-search" role="search" aria-label="Find a unit">
      <label className="op-field inv-words">
        <span>Search</span>
        <input className="ld-search op-input" type="search" placeholder="Building, unit, community, owner, staff name" value={filter.words} onChange={(e) => set({ words: e.target.value })} />
      </label>
      <label className="op-field">
        <span>For</span>
        <select className="ld-search op-input" value={filter.purpose} onChange={(e) => set({ purpose: e.target.value as InventoryFilter["purpose"] })}>
          <option value="">Any</option>
          <option value="sale">Sale</option>
          <option value="rent">Rent</option>
        </select>
      </label>
      <label className="op-field">
        <span>Beds</span>
        <select className="ld-search op-input" value={filter.beds} onChange={(e) => set({ beds: e.target.value as InventoryFilter["beds"] })}>
          <option value="">Any</option>
          <option value="0">Studio</option>
          {["1", "2", "3", "4"].map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
          <option value="5">5 or more</option>
        </select>
      </label>
      <label className="op-field">
        <span>Status</span>
        <select className="ld-search op-input" value={filter.status} onChange={(e) => set({ status: e.target.value as InventoryFilter["status"] })}>
          <option value="">Any status</option>
          {INVENTORY_STATUSES.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <label className="op-check">
        <input type="checkbox" checked={filter.mine} onChange={(e) => set({ mine: e.target.checked })} />
        Added by me
      </label>
      <p className="inv-count" role="status">
        <strong>{shown.toLocaleString("en-US")}</strong> of {total.toLocaleString("en-US")} {total === 1 ? "unit" : "units"}
      </p>
    </div>
  );
}

export function InventoryUnits({ units, fileName, onEdit, onRemove }: { units: InventoryUnit[]; fileName: (id: string) => string | null; onEdit: (u: InventoryUnit) => void; onRemove: (u: InventoryUnit) => void }) {
  return (
    <ul className="op-list inv-units">
      {units.map((u) => {
        const type = INVENTORY_TYPES.find((t) => t.key === u.propertyType)?.label;
        const from = u.fileId ? fileName(u.fileId) : null;
        const more = u.contact || u.notes || u.extra.length > 0;
        return (
          <li key={u.id}>
            <div className="op-list-main">
              <strong dir="auto">{inventoryTitle(u)}</strong>
              <span dir="auto">{[u.building ? u.community : null, type, bedsLabel(u.bedrooms), u.bathrooms !== null ? `${u.bathrooms} bath${u.bathrooms === 1 ? "" : "s"}` : null, u.sizeSqft ? `${u.sizeSqft.toLocaleString("en-US")} sq ft` : null].filter(Boolean).join(" · ")}</span>
              <span>
                Added by {u.addedBy} on {day(u.createdAt)}
                {from ? <> from {from}</> : null}
              </span>
            </div>
            <div className="inv-price">
              <strong>{u.priceAed ? aed(u.priceAed) : "No price"}</strong>
              <span>{u.purpose === "rent" ? "For rent" : u.purpose === "sale" ? "For sale" : "Sale or rent not said"}</span>
            </div>
            <span className={`inv-status ${u.status}`}>{INVENTORY_STATUSES.find((s) => s.key === u.status)!.label}</span>
            {u.canEdit ? (
              <div className="opc-actions">
                <button type="button" className="kit-pill quiet" aria-label={`Edit ${inventoryTitle(u)}`} onClick={() => onEdit(u)}>
                  Edit
                </button>
                <button type="button" className="kit-pill quiet op-danger" aria-label={`Remove ${inventoryTitle(u)}`} onClick={() => onRemove(u)}>
                  Remove
                </button>
              </div>
            ) : null}
            {more ? (
              <details className="inv-more">
                <summary>Contact and details</summary>
                <dl>
                  {u.contact ? (
                    <div>
                      <dt>Contact</dt>
                      <dd dir="auto">{u.contact}</dd>
                    </div>
                  ) : null}
                  {u.notes ? (
                    <div>
                      <dt>Notes</dt>
                      <dd dir="auto">{u.notes}</dd>
                    </div>
                  ) : null}
                  {u.extra.map((e, i) => (
                    <div key={i}>
                      <dt>{e.label}</dt>
                      <dd dir="auto">{e.value}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

type Draft = Record<"building" | "unitNo" | "community" | "propertyType" | "bedrooms" | "bathrooms" | "sizeSqft" | "priceAed" | "purpose" | "status" | "contact" | "notes", string>;
const draftOf = (u: InventoryUnit | null): Draft => ({
  building: u?.building ?? "",
  unitNo: u?.unitNo ?? "",
  community: u?.community ?? "",
  propertyType: u?.propertyType ?? "",
  bedrooms: u?.bedrooms == null ? "" : u.bedrooms === 0 ? "Studio" : String(u.bedrooms),
  bathrooms: u?.bathrooms == null ? "" : String(u.bathrooms),
  sizeSqft: u?.sizeSqft == null ? "" : String(u.sizeSqft),
  priceAed: u?.priceAed == null ? "" : String(u.priceAed),
  purpose: u?.purpose ?? "",
  status: u?.status ?? "available",
  contact: u?.contact ?? "",
  notes: u?.notes ?? "",
});

/** The form's words as a unit, or what to put right. Exported for its test. */
export function fieldsOf(d: Draft, extra: InventoryFields["extra"]): { fields: InventoryFields } | { problem: string } {
  const number = (s: string): number | null | undefined => {
    const t = s.replace(/aed|sq\.?\s*ft|[,\s]/gi, "");
    if (!t) return null;
    return /^\d+(\.\d+)?$/.test(t) ? Math.round(Number(t)) : undefined;
  };
  const bedrooms = d.bedrooms.trim() ? readBeds(d.bedrooms) : null;
  const bathrooms = number(d.bathrooms);
  const sizeSqft = number(d.sizeSqft);
  const priceAed = number(d.priceAed);
  if (bedrooms === undefined) return { problem: "Write the bedrooms as a number, or Studio." };
  if (bathrooms === undefined) return { problem: "Write the bathrooms as a number." };
  if (sizeSqft === undefined) return { problem: "Write the size as a number, like 850." };
  if (priceAed === undefined) return { problem: "Write the price as a number, like 1250000." };
  const t = (s: string) => s.trim() || null;
  if (!t(d.building) && !t(d.unitNo) && !t(d.community)) return { problem: "Give the building, the unit number or the community." };
  return {
    fields: {
      building: t(d.building), unitNo: t(d.unitNo), community: t(d.community), propertyType: (t(d.propertyType) as InventoryFields["propertyType"]) ?? null, bedrooms, bathrooms,
      sizeSqft, priceAed, purpose: (t(d.purpose) as InventoryFields["purpose"]) ?? null, status: d.status as InventoryFields["status"], contact: t(d.contact), notes: t(d.notes), extra,
    },
  };
}

export function InventoryEditor({ unit, busy, message, onSave, onCancel }: { unit: InventoryUnit | null; busy: boolean; message: string; onSave: (f: InventoryFields) => void; onCancel: () => void }) {
  const [d, setD] = useState<Draft>(() => draftOf(unit));
  const [problem, setProblem] = useState("");
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => (setD((x) => ({ ...x, [k]: e.target.value })), setProblem(""));
  const text = (k: keyof Draft, label: string, max: number, mode?: "numeric") => (
    <label className="op-field">
      <span>{label}</span>
      <input className="ld-search op-input" value={d[k]} maxLength={max} inputMode={mode} onChange={set(k)} dir="auto" />
    </label>
  );
  return (
    <form
      className="op-editor"
      onSubmit={(e) => {
        e.preventDefault();
        const made = fieldsOf(d, unit?.extra ?? []);
        if ("problem" in made) setProblem(made.problem);
        else onSave(made.fields);
      }}
    >
      <h3>{unit ? `Edit ${inventoryTitle(unit)}` : "List a unit"}</h3>
      <div className="op-fields">
        {text("building", "Building or project", 120)}
        {text("unitNo", "Unit number", 40)}
        {text("community", "Community", 120)}
        <label className="op-field">
          <span>Sale or rent</span>
          <select className="ld-search op-input" value={d.purpose} onChange={set("purpose")}>
            <option value="">Not said</option>
            <option value="sale">Sale</option>
            <option value="rent">Rent</option>
          </select>
        </label>
        <label className="op-field">
          <span>Type</span>
          <select className="ld-search op-input" value={d.propertyType} onChange={set("propertyType")}>
            <option value="">Not said</option>
            {INVENTORY_TYPES.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        {text("bedrooms", "Bedrooms (or Studio)", 20)}
        {text("bathrooms", "Bathrooms", 4, "numeric")}
        {text("sizeSqft", "Size (sq ft)", 14, "numeric")}
        {text("priceAed", d.purpose === "rent" ? "Rent for a year (AED)" : "Price (AED)", 20, "numeric")}
        <label className="op-field">
          <span>Status</span>
          <select className="ld-search op-input" value={d.status} onChange={set("status")}>
            {INVENTORY_STATUSES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        {text("contact", "Contact (everyone in the business sees it)", 200)}
      </div>
      <label className="op-field">
        <span>Notes</span>
        <textarea className="ld-search op-input inv-notes" value={d.notes} maxLength={2000} rows={3} onChange={set("notes")} dir="auto" />
      </label>
      {problem || message ? (
        <p className="op-msg" role="alert">
          {problem || message}
        </p>
      ) : null}
      <div className="op-actions">
        <button type="button" className="kit-pill quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="kit-pill op-save" disabled={busy}>
          {busy ? "Saving…" : unit ? "Save" : "List it for everyone"}
        </button>
      </div>
    </form>
  );
}
