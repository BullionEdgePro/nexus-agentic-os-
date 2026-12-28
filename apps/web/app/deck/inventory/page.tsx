"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, NO_INVENTORY_FILTER, inventoryShown, inventoryTitle, type BusinessSlug, type InventoryFile, type InventoryFilter, type InventoryUnit } from "@nexus/shared";
import { BusinessTabs, useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import {
  getStaffInventory,
  readableError,
  removeStaffInventoryFile,
  removeStaffInventoryUnit,
  saveStaffInventoryUnit,
  staffInventoryFileUrl,
  type StaffInventory,
} from "@/lib/api";
import { PageLoading } from "@/app/kit/load-states";
import { AddInventoryFile } from "./add-file";
import { InventoryEditor, InventoryFiles, InventorySearch, InventoryUnits } from "./inventory-view";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";
import "../leads/leads.css";
import "../off-plan/offplan-search.css";
import "../off-plan/offplan.css";
import "./inventory.css";

/**
 * Staff Inventory (28 Dec 2026): the owner asked for one place where staff add an
 * inventory file, or list a unit by hand, and everyone in the business sees it.
 * Whoever added something, or an admin, changes it. Nothing goes to Bayut from here.
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;
const STEP = 50;

export default function StaffInventoryPage() {
  const { isOperator, known, mySlug } = useVisibleBusinesses();
  const [picked, setPicked] = useState<BusinessSlug | null>(null);
  const slug = (!known ? null : isOperator ? (picked ?? (BUSINESSES_WITH_WORKFLOW[0] as BusinessSlug | undefined) ?? null) : (mySlug as BusinessSlug | null)) as BusinessSlug | null;
  const [data, setData] = useState<StaffInventory | null>(null);
  const [filter, setFilter] = useState<InventoryFilter>(NO_INVENTORY_FILTER);
  const [steps, setSteps] = useState(STEP);
  const [editing, setEditing] = useState<InventoryUnit | "new" | "file" | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState("");

  // The business on screen now: an answer for one picked before it is dropped.
  const onScreen = useRef(slug);
  onScreen.current = slug;

  const load = useCallback(async () => {
    if (!slug) return;
    try {
      const r = await getStaffInventory(slug);
      if (onScreen.current !== slug) return;
      setData(r);
      setProblem("");
    } catch (err) {
      if (onScreen.current === slug) setProblem(readableError(err));
    }
  }, [slug]);
  useEffect(() => {
    if (known) void load();
  }, [known, load]);

  const units = data?.units ?? [];
  const shown = useMemo(() => inventoryShown(units, filter), [units, filter]);
  const names = useMemo(() => new Map(data?.files.map((f) => [f.id, f.fileName])), [data]);
  const open = (what: InventoryUnit | "new" | "file") => (setMessage(""), setSaid(""), setEditing(what), window.scrollTo({ top: 0 }));

  function removeFile(f: InventoryFile) {
    if (!slug) return;
    const also = f.units ? ` Its ${f.units.toLocaleString("en-US")} ${f.units === 1 ? "unit leaves" : "units leave"} the list too.` : "";
    if (!window.confirm(`Remove ${f.fileName} for everyone?${also}`)) return;
    removeStaffInventoryFile(slug, f.id)
      .then(() => (setSaid(`${f.fileName} was removed.`), load()))
      .catch((err) => setProblem(readableError(err)));
  }
  function removeUnit(u: InventoryUnit) {
    if (!slug || !window.confirm(`Remove ${inventoryTitle(u)} from the list for everyone?`)) return;
    removeStaffInventoryUnit(slug, u.id)
      .then(() => (setSaid(`${inventoryTitle(u)} was removed.`), load()))
      .catch((err) => setProblem(readableError(err)));
  }

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page inv-page">
        <header className="act-head wf-title">
          <h1>Staff Inventory{slug ? ` · ${nameOf(slug)}` : ""}</h1>
          {data && !editing ? (
            <div className="op-heads">
              <button type="button" className="kit-pill quiet" onClick={() => open("new")}>
                List a unit
              </button>
              <button type="button" className="kit-pill op-save" onClick={() => open("file")}>
                Add a file
              </button>
            </div>
          ) : null}
        </header>
        {isOperator && slug && BUSINESSES_WITH_WORKFLOW.length > 1 ? (
          <BusinessTabs value={slug} includeAll={false} onChange={(b) => b && b !== slug && (setPicked(b), setData(null), setEditing(null), setSaid(""), setFilter(NO_INVENTORY_FILTER))} />
        ) : null}
        <p className="wf-board-empty">Everyone in the business sees what is here. Nothing here goes to Bayut or the website.</p>
        {problem ? (
          <p className="wf-board-portal-warn" role="alert">
            {problem}
          </p>
        ) : null}
        {said ? (
          <p className="wf-board-empty" role="status">
            {said}
          </p>
        ) : null}
        {!slug || data === null ? (
          problem ? null : <PageLoading />
        ) : (
          <>
            {editing === "file" ? (
              <section className="wf-window-part">
                <AddInventoryFile slug={slug} onAdded={() => void load()} onClose={() => setEditing(null)} />
              </section>
            ) : editing ? (
              <section className="wf-window-part">
                <InventoryEditor
                  key={editing === "new" ? "new" : editing.id}
                  unit={editing === "new" ? null : editing}
                  busy={busy}
                  message={message}
                  onCancel={() => setEditing(null)}
                  onSave={(fields) => {
                    setBusy(true);
                    setMessage("");
                    saveStaffInventoryUnit(slug, editing === "new" ? null : editing.id, fields)
                      .then(({ unit }) => (setEditing(null), setSaid(`${inventoryTitle(unit)} is ${editing === "new" ? "on the list for everyone" : "saved"}.`), load()))
                      .catch((err) => setMessage(readableError(err)))
                      .finally(() => setBusy(false));
                  }}
                />
              </section>
            ) : null}
            <section className="wf-window-part" aria-label="Files">
              <h2 className="inv-h">Files</h2>
              <InventoryFiles files={data.files} url={(id) => staffInventoryFileUrl(slug, id)} onRemove={removeFile} />
            </section>
            <section className="wf-window-part" aria-label="Units">
              <h2 className="inv-h">Units</h2>
              {units.length === 0 ? (
                <p className="wf-board-empty">No units yet. Add an Excel or CSV file, or list one by hand.</p>
              ) : (
                <>
                  <InventorySearch filter={filter} onChange={(f) => (setFilter(f), setSteps(STEP))} shown={shown.length} total={data.total} />
                  {data.total > units.length ? <p className="wf-board-empty">The newest {units.length.toLocaleString("en-US")} units are searched here.</p> : null}
                  {shown.length === 0 ? (
                    <p className="wf-board-empty">
                      No units match.{" "}
                      <button type="button" className="ops-clear" onClick={() => setFilter({ ...NO_INVENTORY_FILTER, status: "" })}>
                        Show all units
                      </button>
                    </p>
                  ) : (
                    <InventoryUnits units={shown.slice(0, steps)} fileName={(id) => names.get(id) ?? null} onEdit={open} onRemove={removeUnit} />
                  )}
                  {shown.length > steps ? (
                    <div className="ops-more">
                      <span>
                        Showing {steps.toLocaleString("en-US")} of {shown.length.toLocaleString("en-US")}
                      </span>
                      <button type="button" className="kit-pill quiet" onClick={() => setSteps((s) => s + STEP)}>
                        Show more
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
