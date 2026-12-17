"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, offPlanShown, type BusinessSlug, type OffPlanFilter, type OffPlanProject } from "@nexus/shared";
import { BusinessTabs, useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { asksForNew } from "@/lib/menu-links";
import { deleteOffPlanProject, getOffPlanProjects, readableError, saveOffPlanProject } from "@/lib/api";
import { PageLoading } from "@/app/kit/load-states";
import { OffPlanCards, OffPlanEditor } from "./offplan-view";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";
import "../leads/leads.css";
import "./offplan.css";

/**
 * Off-plan (16 Dec 2026): the business's own off-plan projects, filtered the
 * way buyers ask ("post-handover plan", "10% booking", "handover by 2028",
 * "under AED 1.5M") and sent to a customer on WhatsApp. An admin keeps the list.
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;
const START: OffPlanFilter = { q: "", area: "all", plan: "any", handoverBy: null, maxPriceAed: null, hideSoldOut: true };

export default function OffPlanPage() {
  const { isOperator, known, mySlug } = useVisibleBusinesses();
  const [picked, setPicked] = useState<BusinessSlug | null>(null);
  const slug = (!known ? null : isOperator ? (picked ?? (BUSINESSES_WITH_WORKFLOW[0] as BusinessSlug | undefined) ?? null) : (mySlug as BusinessSlug | null)) as BusinessSlug | null;
  const [projects, setProjects] = useState<OffPlanProject[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [filter, setFilter] = useState<OffPlanFilter>(START);
  const [editing, setEditing] = useState<OffPlanProject | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");

  // The side menu's Create off-plan project (?new=1, 17 Dec 2026): the form
  // opens once, as soon as the page knows this person may add one.
  const wantsNew = useRef(false);
  useEffect(() => {
    wantsNew.current = asksForNew(window.location.search);
  }, []);

  const load = useCallback(async () => {
    if (!slug) return;
    try {
      const r = await getOffPlanProjects(slug);
      setProjects(r.projects);
      setCanEdit(r.canEdit);
      if (wantsNew.current && r.canEdit) {
        wantsNew.current = false;
        setEditing("new");
      }
      setProblem("");
    } catch (err) {
      setProblem(readableError(err));
    }
  }, [slug]);
  useEffect(() => {
    if (known) void load();
  }, [known, load]);

  const areas = useMemo(() => [...new Set((projects ?? []).map((p) => p.area).filter((a): a is string => !!a))].sort(), [projects]);
  const years = useMemo(() => [...new Set((projects ?? []).map((p) => p.handover && Number(p.handover.slice(0, 4))).filter((y): y is number => !!y))].sort(), [projects]);
  const shown = projects ? offPlanShown(projects, filter) : [];

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <header className="act-head wf-title">
          <h1>Off-plan{slug ? ` · ${nameOf(slug)}` : ""}</h1>
          {canEdit && !editing ? (
            <button type="button" className="kit-pill op-save" onClick={() => (setMessage(""), setEditing("new"))}>
              Add a project
            </button>
          ) : null}
        </header>
        {isOperator && slug ? <BusinessTabs value={slug} includeAll={false} onChange={(b) => b && (setPicked(b), setProjects(null), setEditing(null))} /> : null}
        {problem ? <p className="wf-board-portal-warn">{problem}</p> : null}
        {!slug || projects === null ? (
          problem ? null : <PageLoading />
        ) : (
          <>
            {editing ? (
              <section className="wf-window-part">
                <OffPlanEditor
                  key={editing === "new" ? "new" : editing.id}
                  project={editing === "new" ? null : editing}
                  busy={busy}
                  message={message}
                  onCancel={() => setEditing(null)}
                  onSave={(fields) => {
                    setBusy(true);
                    setMessage("");
                    saveOffPlanProject(slug, editing === "new" ? null : editing.id, fields)
                      .then(() => (setEditing(null), load()))
                      .catch((err) => setMessage(readableError(err)))
                      .finally(() => setBusy(false));
                  }}
                />
              </section>
            ) : null}
            <section className="wf-window-part">
              <div className="ld-filters">
                <input
                  type="search"
                  className="ld-search"
                  placeholder="Search by project, developer, area or bedrooms"
                  aria-label="Search off-plan projects"
                  value={filter.q}
                  onChange={(e) => setFilter((f) => ({ ...f, q: e.target.value }))}
                />
                <div className="kit-pills" role="group" aria-label="Payment plan">
                  {(
                    [
                      ["any", "Any plan"],
                      ["post_handover", "Post-handover plan"],
                      ["booking_10", "10% booking or less"],
                    ] as const
                  ).map(([k, w]) => (
                    <button key={k} type="button" className="kit-pill quiet" aria-pressed={filter.plan === k} onClick={() => setFilter((f) => ({ ...f, plan: k }))}>
                      {w}
                    </button>
                  ))}
                </div>
                <div className="op-selects">
                  <select className="ld-search op-input" aria-label="Area" value={filter.area} onChange={(e) => setFilter((f) => ({ ...f, area: e.target.value }))}>
                    <option value="all">Every area</option>
                    {areas.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                  <select
                    className="ld-search op-input"
                    aria-label="Handover by"
                    value={filter.handoverBy ?? ""}
                    onChange={(e) => setFilter((f) => ({ ...f, handoverBy: e.target.value ? Number(e.target.value) : null }))}
                  >
                    <option value="">Any handover</option>
                    {years.map((y) => (
                      <option key={y} value={y}>
                        Handover by {y}
                      </option>
                    ))}
                  </select>
                  <input
                    className="ld-search op-input"
                    inputMode="numeric"
                    aria-label="Budget up to, in AED"
                    placeholder="Budget up to (AED)"
                    value={filter.maxPriceAed ?? ""}
                    onChange={(e) => {
                      const n = Number(e.target.value.replace(/[,\s]/g, ""));
                      setFilter((f) => ({ ...f, maxPriceAed: e.target.value.trim() && Number.isFinite(n) && n > 0 ? n : null }));
                    }}
                  />
                  <label className="op-check">
                    <input type="checkbox" checked={filter.hideSoldOut} onChange={(e) => setFilter((f) => ({ ...f, hideSoldOut: e.target.checked }))} />
                    Hide sold out
                  </label>
                </div>
              </div>
              <h2 className="wf-live-title">
                {shown.length} of {projects.length} project{projects.length === 1 ? "" : "s"}
              </h2>
              <OffPlanCards
                projects={shown}
                business={nameOf(slug)}
                canEdit={canEdit}
                onEdit={(p) => (setMessage(""), setEditing(p), window.scrollTo({ top: 0 }))}
                onDelete={(p) => {
                  if (!window.confirm(`Delete ${p.name}? This cannot be undone.`)) return;
                  deleteOffPlanProject(slug, p.id)
                    .then(() => load())
                    .catch((err) => setProblem(readableError(err)));
                }}
              />
            </section>
          </>
        )}
      </div>
    </div>
  );
}
