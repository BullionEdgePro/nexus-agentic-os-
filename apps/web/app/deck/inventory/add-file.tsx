"use client";

import { useMemo, useRef, useState } from "react";
import {
  INVENTORY_ACCEPT,
  INVENTORY_FILE_KINDS,
  INVENTORY_SHEET_HEADINGS,
  INVENTORY_STATUSES,
  INVENTORY_TYPES,
  DOCUMENT_MAX_BYTES,
  bedsLabel,
  readInventorySheets,
  toCsv,
  type BusinessSlug,
  type InventoryRow,
  type InventorySheet,
  type Purpose,
} from "@nexus/shared";
import { addStaffInventoryFile, readableError, type InventoryLoadResult } from "@/lib/api";
import { readXlsxSheets, type XlsxSheet } from "@/lib/xlsx-read";
import { gridOf } from "../off-plan/load-projects";

/**
 * Attaching an inventory file (28 Dec 2026). An Excel or CSV file is read into
 * units, shown before anything is saved; any other file, or a sheet that does
 * not read as units, is kept as a file everyone can download.
 */

const PREVIEW = 50;
const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

export function InventoryPreview({ rows }: { rows: InventoryRow[] }) {
  // The rows that need a look come first, so none hides under the first fifty.
  const ordered = [...rows].sort((a, b) => Number(!a.problem) - Number(!b.problem) || Number(!a.notes.length) - Number(!b.notes.length));
  const type = (k?: string | null) => INVENTORY_TYPES.find((t) => t.key === k)?.label ?? "";
  const status = (k?: string) => INVENTORY_STATUSES.find((s) => s.key === (k ?? "available"))!.label;
  return (
    <>
      <div className="op-scroll" tabIndex={0} role="group" aria-label="Preview of the units">
        <table className="op-table">
          <thead>
            <tr>
              {["Row", "Building", "Unit no", "What to know", "Community", "Type", "Beds", "Size (sq ft)", "Price (AED)", "For", "Status"].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ordered.slice(0, PREVIEW).map(({ line, sheet, raw, notes, problem }) => (
              <tr key={`${sheet}-${line}`}>
                <td>{sheet ? `${sheet}, ${line}` : line}</td>
                <td dir="auto">{raw.building ?? ""}</td>
                <td dir="auto">{raw.unitNo ?? ""}</td>
                <td className="op-says">{problem ? <span className="op-bad">Will not be listed. {problem}</span> : notes.length ? notes.join(". ") : "Ready"}</td>
                <td dir="auto">{raw.community ?? ""}</td>
                <td>{type(raw.propertyType)}</td>
                <td>{bedsLabel(raw.bedrooms ?? null)}</td>
                <td>{raw.sizeSqft?.toLocaleString("en-US") ?? ""}</td>
                <td>{raw.priceAed?.toLocaleString("en-US") ?? ""}</td>
                <td>{raw.purpose === "rent" ? "Rent" : raw.purpose === "sale" ? "Sale" : ""}</td>
                <td>{status(raw.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > PREVIEW ? <p className="wf-board-empty">Showing {PREVIEW} of {rows.length.toLocaleString("en-US")} rows, the ones to look at first.</p> : null}
    </>
  );
}

/** What a chosen file will do, in words, before it is added. */
export function InventoryReading({ sheet, purpose, onPurpose }: { sheet: InventorySheet; purpose: Purpose | null; onPurpose: (p: Purpose | null) => void }) {
  const ready = sheet.rows.filter((r) => !r.problem);
  const unsaid = ready.some((r) => !r.raw.purpose) || purpose !== null;
  if (sheet.problem) {
    return (
      <p className="inv-say">
        <strong>This will be added as a file only.</strong> {sheet.problem}
      </p>
    );
  }
  return (
    <>
      <p role="status">
        <strong>
          {ready.length.toLocaleString("en-US")} of {many(sheet.rows.length, "row")} ready to list.
        </strong>{" "}
        Columns read: {sheet.used.join(", ")}.{sheet.kept.length ? ` Kept as extra details: ${sheet.kept.join(", ")}.` : ""}
        {sheet.unread.length ? ` No units found on: ${sheet.unread.join(", ")}.` : ""}
      </p>
      {unsaid ? (
        <label className="op-field inv-purpose">
          <span>Where the file does not say, these units are for</span>
          <select className="ld-search op-input" value={purpose ?? ""} onChange={(e) => onPurpose((e.target.value || null) as Purpose | null)}>
            <option value="">Not said</option>
            <option value="sale">Sale</option>
            <option value="rent">Rent</option>
          </select>
        </label>
      ) : null}
      <InventoryPreview rows={sheet.rows} />
    </>
  );
}

export function AddInventoryFile({ slug, onAdded, onClose }: { slug: BusinessSlug; onAdded: () => void; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<XlsxSheet[] | null>(null);
  const [aside, setAside] = useState("");
  const [purpose, setPurpose] = useState<Purpose | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<(InventoryLoadResult & { name: string }) | null>(null);
  const latest = useRef<File | null>(null);

  const sheet = useMemo(() => (sheets ? readInventorySheets(sheets, purpose) : null), [sheets, purpose]);
  const rows = sheet && !sheet.problem ? sheet.rows : [];
  const ready = rows.filter((r) => !r.problem).length;

  async function choose(f: File) {
    latest.current = f;
    setError("");
    setAside("");
    setSheets(null);
    setPurpose(null);
    setFile(null);
    if (f.size > DOCUMENT_MAX_BYTES) return setError("That file is over 10 MB. Make it smaller, or split it, and add it again.");
    if (f.size === 0) return setError("That file is empty.");
    const ext = /\.([a-z0-9]+)$/i.exec(f.name)?.[1].toLowerCase() ?? "";
    if (!INVENTORY_ACCEPT.split(",").includes(`.${ext}`)) return setError(`Nexus cannot keep that kind of file. Use ${INVENTORY_FILE_KINDS}.`);
    if (ext === "xls") setAside("This is the old Excel format, so it is added as a file only. To list its units too, save it in Excel as .xlsx and add that one.");
    let read: XlsxSheet[] | null = null;
    if (ext === "xlsx" || ext === "csv") {
      try {
        read = ext === "xlsx" ? await readXlsxSheets(await f.arrayBuffer()) : [{ name: f.name, rows: gridOf(await f.text()) }];
      } catch (err) {
        // Another file was chosen while this one was read: its answer is not wanted.
        if (latest.current !== f) return;
        setAside(`Its units could not be read (${readableError(err)}), so it is added as a file only.`);
      }
      if (latest.current !== f) return;
    }
    setSheets(read);
    setFile(f);
  }

  function blankSheet() {
    const url = URL.createObjectURL(new Blob([toCsv(INVENTORY_SHEET_HEADINGS, [])], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "staff-inventory.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function save() {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const done = await addStaffInventoryFile(slug, file, note, rows.filter((r) => !r.problem).map((r) => r.raw));
      setResult({ ...done, name: file.name });
      setFile(null);
      setSheets(null);
      setNote("");
      onAdded();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="op-load">
        <h3>File added</h3>
        <p role="status">
          <strong>{result.name}</strong> is on Staff Inventory for everyone.
          {result.added || result.updated ? ` ${many(result.added, "unit")} listed${result.updated ? `, ${many(result.updated, "unit")} updated` : ""}.` : ""}
        </p>
        {result.problems.length > 0 ? (
          <ul className="wf-board-empty">
            {result.problems.slice(0, 50).map((p) => (
              <li key={`${p.sheet}-${p.line}`}>
                Row {p.sheet ? `${p.sheet}, ${p.line}` : p.line}{p.name ? `, ${p.name}` : ""}: {p.problem}
              </li>
            ))}
            {result.problems.length > 50 ? <li>And {result.problems.length - 50} more.</li> : null}
          </ul>
        ) : null}
        <div className="op-actions">
          <button type="button" className="kit-pill quiet" onClick={() => setResult(null)}>
            Add another file
          </button>
          <button type="button" className="kit-pill op-save" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="op-load">
      <h3>Add an inventory file</h3>
      <p>
        {INVENTORY_FILE_KINDS}, up to 10 MB. An Excel or CSV file is also read into a list everyone can search. Everyone in the business can open the file, owner names and
        numbers included.
      </p>
      <label className="op-field inv-drop">
        <span>{file ? file.name : "Choose a file"}</span>
        <input
          type="file"
          accept={INVENTORY_ACCEPT}
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void choose(f);
            e.target.value = "";
          }}
        />
      </label>
      {!file ? (
        <div className="op-actions">
          <button type="button" className="kit-pill quiet" onClick={blankSheet}>
            Download a blank sheet
          </button>
        </div>
      ) : null}
      {aside ? <p className="inv-say">{aside}</p> : null}
      {file && sheet ? <InventoryReading sheet={sheet} purpose={purpose} onPurpose={setPurpose} /> : null}
      {file ? (
        <label className="op-field">
          <span>A note for the team (optional)</span>
          <input className="ld-search op-input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </label>
      ) : null}
      {error ? (
        <p className="op-bad" role="alert">
          {error}
        </p>
      ) : null}
      <div className="op-actions">
        <button type="button" className="kit-pill quiet" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="kit-pill op-save" disabled={busy || !file} onClick={() => void save()}>
          {busy ? "Adding…" : ready > 0 ? `Add file and list ${many(ready, "unit")}` : "Add file"}
        </button>
      </div>
    </div>
  );
}
