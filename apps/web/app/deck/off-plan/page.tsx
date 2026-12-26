"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, NO_OFFPLAN_FILTER, offPlanShown, type BusinessSlug, type LiveListing, type OffPlanFilter, type OffPlanProject, type OffPlanStatusFilter } from "@nexus/shared";
import { BusinessTabs, useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { asksForNew } from "@/lib/menu-links";
import { deleteOffPlanProject, getLiveListings, getOffPlanProjects, readableError, saveOffPlanProject, setOffPlanOnWebsite } from "@/lib/api";
import { PageLoading } from "@/app/kit/load-states";
import { LoadProjects } from "./load-projects";
import { OffPlanSearch, useSteps } from "./offplan-search";
import { OffPlanAreas, OffPlanCards, OffPlanEditor, OurOffPlanUnits, type OffPlanLook } from "./offplan-view";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";
import "../leads/leads.css";
import "./offplan-search.css";
import "./offplan.css";

/**
 * Off-plan (16 Dec 2026): the business's own off-plan projects, sent to a
 * customer on WhatsApp. An admin keeps the list. Since 26 Dec 2026 it is
 * searched as Bayut's project search is, an admin loads many at once from a
 * spreadsheet, and the agency's own off-plan units live on Bayut show below.
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;
const STATUSES: OffPlanStatusFilter[] = ["open", "selling", "launching", "all"];
const LOOKS: [OffPlanLook, string][] = [
  ["cards", "Cards"],
  ["list", "List"],
  ["areas", "Areas"],
];

export default function OffPlanPage() {
  const { isOperator, known, mySlug } = useVisibleBusinesses();
  const [picked, setPicked] = useState<BusinessSlug | null>(null);
  const slug = (!known ? null : isOperator ? (picked ?? (BUSINESSES_WITH_WORKFLOW[0] as BusinessSlug | undefined) ?? null) : (mySlug as BusinessSlug | null)) as BusinessSlug | null;
  const [projects, setProjects] = useState<OffPlanProject[] | null>(null);
  const [ours, setOurs] = useState<LiveListing[] | "failed" | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [filter, setFilter] = useState<OffPlanFilter>(NO_OFFPLAN_FILTER);
  const [look, setLook] = useState<OffPlanLook>("cards");
  const [editing, setEditing] = useState<OffPlanProject | "new" | "sheet" | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");

  // The side menu's Create off-plan project (?new=1, 17 Dec 2026): the form
  // opens once, as soon as the page knows this person may add one.
  const wantsNew = useRef(false);
  useEffect(() => {
    wantsNew.current = asksForNew(window.location.search);
  }, []);

  // The business on screen now: an answer for one picked before it is dropped.
  const onScreen = useRef(slug);
  onScreen.current = slug;

  const load = useCallback(async () => {
    if (!slug) return;
    try {
      const r = await getOffPlanProjects(slug);
      if (onScreen.current !== slug) return;
      setProjects(r.projects);
      setCanEdit(r.canEdit);
      if (wantsNew.current && r.canEdit) {
        wantsNew.current = false;
        setEditing("new");
      }
      setProblem("");
    } catch (err) {
      if (onScreen.current === slug) setProblem(readableError(err));
    }
  }, [slug]);
  useEffect(() => {
    if (known) void load();
  }, [known, load]);

  useEffect(() => {
    if (!known || !slug) return;
    let left = false;
    getLiveListings(slug)
      .then((r) => !left && setOurs(r.listings.filter((l) => l.offPlan)))
      .catch(() => !left && setOurs("failed"));
    return () => {
      left = true;
    };
  }, [known, slug]);

  const shown = useMemo(() => (projects ? offPlanShown(projects, filter) : []), [projects, filter]);
  const [steps, more] = useSteps(shown.length, filter);

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <header className="act-head wf-title">
          <h1>Off-plan{slug ? ` · ${nameOf(slug)}` : ""}</h1>
          {canEdit && !editing ? (
            <div className="op-heads">
              <button type="button" className="kit-pill quiet" onClick={() => setEditing("sheet")}>
                Load many projects
              </button>
              <button type="button" className="kit-pill op-save" onClick={() => (setMessage(""), setEditing("new"))}>
                Add a project
              </button>
            </div>
          ) : null}
        </header>
        {isOperator && slug ? (
          <BusinessTabs
            value={slug}
            includeAll={false}
            onChange={(b) => b && b !== slug && (setPicked(b), setProjects(null), setOurs(null), setCanEdit(false), setEditing(null), setFilter(NO_OFFPLAN_FILTER))}
          />
        ) : null}
        {canEdit ? (
          <p className="wf-board-empty">
            Bayut does not offer a Dev Connect link for CRMs yet, so projects come from your own Bayut listings, a spreadsheet, or by hand.
          </p>
        ) : null}
        {problem ? <p className="wf-board-portal-warn">{problem}</p> : null}
        {!slug || projects === null ? (
          problem ? null : <PageLoading />
        ) : (
          <>
            {editing === "sheet" ? (
              <section className="wf-window-part">
                <LoadProjects slug={slug} onLoaded={() => void load()} onClose={() => setEditing(null)} />
              </section>
            ) : editing ? (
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
            <section className="wf-window-part" aria-label="Projects">
              {projects.length === 0 ? (
                <p className="wf-board-empty">
                  No off-plan projects yet.
                  {canEdit ? " Add the projects you sell, or load many from a spreadsheet, and your team can search and send them." : " Your admin adds them here."}
                </p>
              ) : (
                <>
                  <OffPlanSearch projects={projects} filter={filter} onChange={setFilter} shown={shown.length} statuses={STATUSES} note={`of ${projects.length.toLocaleString("en-US")}`} />
                  <div className="kit-pills op-views" role="group" aria-label="View">
                    {LOOKS.map(([k, w]) => (
                      <button key={k} type="button" className="ops-pill" aria-pressed={look === k} onClick={() => setLook(k)}>
                        {w}
                      </button>
                    ))}
                  </div>
                  {shown.length === 0 ? (
                    <p className="wf-board-empty">No projects match. Take a filter off, or press Clear all.</p>
                  ) : look === "areas" ? (
                    <OffPlanAreas projects={shown} onPick={(area) => (setFilter((f) => ({ ...f, area })), setLook("cards"))} />
                  ) : (
                    <>
                      <OffPlanCards
                        projects={shown.slice(0, steps)}
                        business={nameOf(slug)}
                        canEdit={canEdit}
                        look={look}
                        onEdit={(p) => (setMessage(""), setEditing(p), window.scrollTo({ top: 0 }))}
                        onDelete={(p) => {
                          if (!window.confirm(`Delete ${p.name}? This cannot be undone.`)) return;
                          deleteOffPlanProject(slug, p.id)
                            .then(() => load())
                            .catch((err) => setProblem(readableError(err)));
                        }}
                        onWebsite={(p, on) => {
                          // Shown at once; put back if it could not be saved.
                          const show = (v: boolean) => setProjects((all) => all && all.map((x) => (x.id === p.id ? { ...x, onWebsite: v } : x)));
                          show(on);
                          setOffPlanOnWebsite(slug, p.id, on).catch((err) => (show(!on), setProblem(readableError(err))));
                        }}
                      />
                      {more}
                    </>
                  )}
                </>
              )}
            </section>
            {ours === "failed" ? (
              <p className="wf-board-portal-warn">We could not load your Bayut listings just now. Open the page again in a moment.</p>
            ) : ours ? (
              <OurOffPlanUnits listings={ours} seesAll={canEdit} cardHref={(id) => `/deck/workflow?business=${encodeURIComponent(slug)}&card=${encodeURIComponent(id)}`} />
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
