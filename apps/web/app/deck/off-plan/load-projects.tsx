"use client";

import { useMemo, useState } from "react";
import {
  OFFPLAN_SHEET_EXAMPLE,
  OFFPLAN_SHEET_HEADINGS,
  handoverLabel,
  parseTabs,
  planSplit,
  readOffPlanSheet,
  toCsv,
  typesLabel,
  type BusinessSlug,
  type OffPlanSheetRow,
} from "@nexus/shared";
import { parseCsv } from "@/lib/csv-parse";
import { readXlsxRows } from "@/lib/xlsx-read";
import { loadOffPlanProjects, readableError, type OffPlanLoadResult } from "@/lib/api";

/**
 * Loading many off-plan projects at once (26 Dec 2026, admins): rows pasted
 * from Excel, or an Excel or CSV file. Nothing is saved before the preview has
 * shown what was read, what was left out of a row, and which rows cannot load
 * (the house rule from the customer import).
 */

/** Rows from Excel come with tabs; a CSV file or its text with commas. */
export const gridOf = (text: string): string[][] => (text.split("\n", 1)[0].includes("\t") ? parseTabs(text) : parseCsv(text));

const PREVIEW = 50;

/** Each row as it will be saved, with what the sheet gave that could not be used. */
export function LoadPreview({ rows }: { rows: OffPlanSheetRow[] }) {
  // The rows that need a look come first, so none hides under the first fifty.
  const ordered = [...rows].sort((a, b) => Number(!a.problem) - Number(!b.problem) || Number(!a.notes.length) - Number(!b.notes.length) || a.line - b.line);
  return (
    <>
      <div className="op-scroll" tabIndex={0} role="group" aria-label="Preview of the projects">
        <table className="op-table">
          <thead>
            <tr>
              {["Row", "Project", "What to know", "Developer", "Area", "Type", "Beds", "From", "Handover", "Plan", "% complete"].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ordered.slice(0, PREVIEW).map(({ line, raw, notes, problem }) => (
              <tr key={line}>
                <td>{line}</td>
                <td dir="auto">{raw.name || "No name"}</td>
                <td className="op-says">{problem ? <span className="op-bad">Will not load. {problem}</span> : notes.length ? notes.join(". ") : "Ready"}</td>
                <td dir="auto">{raw.developer ?? ""}</td>
                <td dir="auto">{raw.area ?? ""}</td>
                <td>{typesLabel(raw.propertyTypes ?? [])}</td>
                <td>{raw.bedrooms ?? ""}</td>
                <td>{raw.startingPriceAed ? raw.startingPriceAed.toLocaleString("en-US") : ""}</td>
                <td>{raw.handover ? handoverLabel(raw.handover) : ""}</td>
                <td>{planSplit(raw.plan ?? null) ?? "On request"}</td>
                <td>{raw.percentComplete != null ? `${raw.percentComplete}%` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > PREVIEW ? <p className="wf-board-empty">Showing {PREVIEW} of {rows.length.toLocaleString("en-US")} rows, the ones to look at first.</p> : null}
    </>
  );
}

export function LoadProjects({ slug, onLoaded, onClose }: { slug: BusinessSlug; onLoaded: () => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<{ name: string; grid: string[][] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<OffPlanLoadResult | null>(null);

  const grid = useMemo(() => file?.grid ?? (text.trim() ? gridOf(text) : null), [file, text]);
  const sheet = useMemo(() => (grid ? readOffPlanSheet(grid) : null), [grid]);
  const ready = sheet?.rows.filter((r) => !r.problem).length ?? 0;

  async function choose(f: File) {
    setError("");
    setResult(null);
    try {
      if (/\.xls$/i.test(f.name)) throw new Error("That is the old Excel format. In Excel choose File, Save As, Excel Workbook (.xlsx) or CSV, then add that file.");
      const rows = /\.xlsx$/i.test(f.name) ? await readXlsxRows(await f.arrayBuffer()) : gridOf(await f.text());
      setText("");
      setFile({ name: f.name, grid: rows });
    } catch (err) {
      setFile(null);
      setError(readableError(err));
    }
  }

  function blankSheet() {
    const url = URL.createObjectURL(new Blob([toCsv(OFFPLAN_SHEET_HEADINGS, [])], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "off-plan-projects.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function save() {
    if (!sheet) return;
    setBusy(true);
    setError("");
    try {
      // Every row goes, the ones that cannot load too: the server says which it left out.
      setResult(await loadOffPlanProjects(slug, sheet.rows.map((r) => r.raw)));
      setText("");
      setFile(null);
      onLoaded();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="op-load">
      <h3>Load many projects</h3>
      {result ? (
        <>
          <p role="status">
            <strong>{result.added}</strong> added, <strong>{result.updated}</strong> updated, <strong>{result.skipped}</strong> skipped.
          </p>
          {result.problems.length > 0 ? (
            <ul className="wf-board-empty">
              {result.problems.slice(0, 50).map((p) => (
                <li key={`${p.line}-${p.name}`}>
                  Row {p.line}, {p.name || "no name"}: {p.problem}
                </li>
              ))}
              {result.problems.length > 50 ? <li>And {result.problems.length - 50} more.</li> : null}
            </ul>
          ) : null}
          <div className="op-actions">
            <button type="button" className="kit-pill quiet" onClick={() => setResult(null)}>
              Load another sheet
            </button>
            <button type="button" className="kit-pill op-save" onClick={onClose}>
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Copy the rows in Excel with their headings and paste them here, or choose an Excel or CSV file. Up to 1,000 projects at a time. A project already here, with the same
            reference or name, is updated and never added twice; an empty cell leaves it as it is.
          </p>
          <div className="op-scroll" tabIndex={0} role="group" aria-label="An example row">
            <table className="op-table">
              <thead>
                <tr>
                  {OFFPLAN_SHEET_EXAMPLE.map(([h]) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {OFFPLAN_SHEET_EXAMPLE.map(([h, v]) => (
                    <td key={h}>{v}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="wf-board-empty">
            Only Project is needed. A payment plan is 60/40 (during construction, then on handover) or 10/50/40 with the booking first. Photo, Brochure and Link take addresses that
            start with https://.
          </p>
          <div className="op-actions">
            <button type="button" className="kit-pill quiet" onClick={blankSheet}>
              Download a blank sheet
            </button>
          </div>
          <label className="op-field">
            <span>Choose a file, Excel (.xlsx) or CSV</span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls,text/csv"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void choose(f);
                e.target.value = "";
              }}
            />
          </label>
          {file ? (
            <p>
              Reading {file.name}.{" "}
              <button type="button" className="ops-clear" onClick={() => setFile(null)}>
                Take it out
              </button>
            </p>
          ) : (
            <label className="op-field">
              <span>Or paste the rows here</span>
              <textarea value={text} onChange={(e) => (setText(e.target.value), setError(""))} spellCheck={false} />
            </label>
          )}
          {sheet?.problem ? <p className="op-bad">{sheet.problem}</p> : null}
          {sheet && sheet.rows.length > 0 ? (
            <>
              <p role="status">
                <strong>
                  {ready} of {sheet.rows.length} {sheet.rows.length === 1 ? "project" : "projects"} ready to load.
                </strong>{" "}
                Headings read: {sheet.used.join(", ")}.{sheet.unused.length ? ` Not used: ${sheet.unused.join(", ")}.` : ""}
              </p>
              <LoadPreview rows={sheet.rows} />
            </>
          ) : sheet && !sheet.problem ? (
            <p className="wf-board-empty">There are no projects under the headings yet.</p>
          ) : null}
          {error ? <p className="op-bad" role="alert">{error}</p> : null}
          <div className="op-actions">
            <button type="button" className="kit-pill quiet" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="kit-pill op-save" disabled={busy || ready === 0 || !!sheet?.problem} onClick={() => void save()}>
              {busy ? "Loading…" : ready > 0 ? `Load ${ready} ${ready === 1 ? "project" : "projects"}` : "Load projects"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
