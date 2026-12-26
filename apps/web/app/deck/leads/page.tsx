"use client";

import { useCallback, useEffect, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, LEAD_STATUSES, leadTotals, type BusinessSlug, type CapturedLead, type LeadFormFields, type LeadReport } from "@nexus/shared";
import { BusinessTabs, useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { leadPageFromSearch, type LeadView } from "@/lib/menu-links";
import {
  assignLead,
  getLeadForms,
  getLeadReport,
  getLeadReportSchedule,
  getLeadSequences,
  deleteLeadSequence,
  saveLeadSequence,
  getLeads,
  getTeam,
  markLeadContacted,
  readableError,
  saveLeadForm,
  saveLeadReportSchedule,
  sendLeadReportNow,
  setLeadStatus,
  takeLead,
  type LeadFormWithLinks,
  type LeadReportSchedule,
  type LeadFollowUp,
  type LeadRights,
  type LeadTotals,
} from "@/lib/api";
import { PageLoading } from "@/app/kit/load-states";
import { LeadFormsEditor, type TeamPick } from "./leads-view";
import { LeadPanel, LeadTable } from "./leads-table";
import { LeadReports, StatusWall, leadsShown, type LeadFilter, type StatusPick } from "./lead-status-view";
import { OneLeads } from "./one-leads";
import { ReportEmailCard } from "./report-email-card";
import { FollowUpsCard } from "./follow-ups-card";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";
import "./leads.css";

/**
 * Leads (16 Dec 2026): what lead forms, QR codes, Zapier and Google Ads bring
 * in, each given out by its form's rule. Staff see theirs and the ones they may
 * take; an admin sees all, gives leads out and keeps the forms.
 * Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export default function LeadsPage() {
  const { isOperator, known, businessAdmin, myEmployeeId, mySlug } = useVisibleBusinesses();
  // An admin's pick (from the address or the tabs); staff always their own business (QA W2).
  const [picked, setPicked] = useState<BusinessSlug | null>(null);
  const slug = (!known ? null : isOperator ? (picked ?? (BUSINESSES_WITH_WORKFLOW[0] as BusinessSlug | undefined) ?? null) : (mySlug as BusinessSlug | null)) as BusinessSlug | null;
  const setSlug = setPicked;
  const [leads, setLeads] = useState<CapturedLead[] | null>(null);
  // REM polish (17 Dec 2026): the tiles count every lead the viewer may see, not only the page loaded.
  const [totals, setTotals] = useState<LeadTotals | null>(null);
  // REM's three tabs and the lead open in the right-hand panel.
  const [tab, setTab] = useState<"leads" | "reports" | "settings">("leads");
  // REM's Pool leads and Data leads (side menu, 17 Dec 2026): the same list, narrowed.
  const [view, setView] = useState<LeadView>("live");
  const [openId, setOpenId] = useState<string | null>(null);
  const [businessMailbox, setBusinessMailbox] = useState<boolean | undefined>(undefined);
  // REM's filters (16 Dec 2026): the status wall, source, hot / warm / cold and a search.
  const [filter, setFilter] = useState<LeadFilter>({ status: "all", source: "all", temperature: "all", q: "" });
  const [report, setReport] = useState<LeadReport | null>(null);
  // REM's scheduled email report (16 Dec 2026): admins only.
  const [mailSchedule, setMailSchedule] = useState<LeadReportSchedule | null>(null);
  const [mailBusy, setMailBusy] = useState(false);
  const [mailMessage, setMailMessage] = useState("");
  // REM's email follow-ups (16 Dec 2026): admins only.
  const [followUps, setFollowUps] = useState<LeadFollowUp[]>([]);
  const [followBusy, setFollowBusy] = useState(false);
  const [followMessage, setFollowMessage] = useState("");
  const [admin, setAdmin] = useState(false);
  // REM teams and permission sets (16 Dec 2026): read from the leads list on every load.
  const [rights, setRights] = useState<LeadRights>({ assign: false, settings: false, team: false });
  const [forms, setForms] = useState<LeadFormWithLinks[]>([]);
  const [team, setTeam] = useState<TeamPick[]>([]);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // The side menu's doors: ?view=pool|data and ?tab=reports|settings.
    const page = leadPageFromSearch(window.location.search);
    setView(page.view);
    setTab(page.tab);
    const asked = params.get("business");
    if (asked) setSlug(asked as BusinessSlug);
    // The dashboard's status tiles open Leads on that status.
    const status = params.get("status");
    if (status && LEAD_STATUSES.some((s) => s.key === status)) setFilter((f) => ({ ...f, status: status as StatusPick }));
  }, []);

  const runsSettings = admin || isOperator || businessAdmin || rights.settings;

  /** Real estate has one Leads screen with the owner's funnel (26 Dec 2026); the others keep theirs. */
  const oneScreen = slug !== null && BUSINESSES_WITH_WORKFLOW.includes(slug);

  const load = useCallback(async () => {
    if (!slug) return;
    try {
      const [l, r] = await Promise.all([getLeads(slug, view), getLeadReport(slug, 30).catch(() => null)]);
      setLeads(l.leads);
      setTotals(l.totals ?? null);
      setAdmin(l.admin);
      setRights(l.rights ?? { assign: false, settings: false, team: false });
      setReport(r ? r.report : null);
      if (l.admin || l.rights?.settings) {
        getLeadReportSchedule(slug)
          .then((m) => setMailSchedule(m.schedule))
          .catch(() => setMailSchedule(null));
        getLeadSequences(slug)
          .then((r) => {
            setFollowUps(r.sequences);
            setBusinessMailbox(r.businessMailbox);
          })
          .catch((err) => setFollowMessage(readableError(err)));
        setForms((await getLeadForms(slug)).forms);
      }
      if (l.admin || l.rights?.settings || l.rights?.assign) {
        const t = await getTeam(slug);
        setTeam(t.employees.filter((e) => e.isActive).map((e) => ({ id: e.id, fullName: e.fullName })));
      }
      setProblem("");
    } catch (err) {
      setProblem(readableError(err));
    }
  }, [slug, view]);

  /** Live, pool or data leads, in place: the address follows, so the menu highlights the right door. */
  const setAddress = (key: "view" | "tab", value: string | null) => {
    const params = new URLSearchParams(window.location.search);
    if (value === null) params.delete(key);
    else params.set(key, value);
    const q = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${q ? `?${q}` : ""}${window.location.hash}`);
    window.dispatchEvent(new Event("nexus:address"));
  };
  const pickView = (next: LeadView) => {
    setView(next);
    setLeads(null);
    setAddress("view", next === "live" ? null : next);
  };

  useEffect(() => {
    if (known) void load();
  }, [known, load]);

  const act = (p: Promise<unknown>) =>
    p.then(
      () => load(),
      (err: unknown) => setProblem(readableError(err))
    );

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <header className="act-head wf-title">
          <h1>Leads{slug ? ` · ${nameOf(slug)}` : ""}</h1>
        </header>
        {isOperator && slug ? <BusinessTabs value={slug} includeAll={false} onChange={(b) => b && setSlug(b)} /> : null}
        {problem ? <p className="wf-board-portal-warn">{problem}</p> : null}
        {!slug || leads === null ? (
          problem ? null : <PageLoading />
        ) : (
          <>
            <nav className="rem-tabs" role="tablist" aria-label="Leads">
              {(
                [["leads", "Leads"], ["reports", "Reports"], ...(runsSettings ? [["settings", "Settings"]] : [])] as [typeof tab, string][]
              ).map(([k, w]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : undefined} onClick={() => (setTab(k), setAddress("tab", k === "leads" ? null : k))}>
                  {w}
                </button>
              ))}
            </nav>
            {tab === "leads" && oneScreen ? <OneLeads key={slug} slug={slug} /> : null}
            {tab === "leads" && !oneScreen ? (
            <section className="wf-window-part">
              {/* REM's three lists (side menu, 17 Dec 2026), switched in place. */}
              <div className="kit-pills ld-views" role="group" aria-label="Which leads">
                {(
                  [
                    ["live", "Live leads"],
                    ["pool", "Pool leads"],
                    ["data", "Data leads"],
                  ] as const
                ).map(([k, w]) => (
                  <button key={k} type="button" className="kit-pill quiet" aria-pressed={view === k} onClick={() => pickView(k)}>
                    {w}
                  </button>
                ))}
              </div>
              {view === "pool" ? <p className="wf-board-hint">Leads nobody has yet. Press Take it to make one yours.</p> : null}
              {view === "data" ? <p className="wf-board-hint">Past enquiries brought in from each agent&apos;s Bayut history.</p> : null}
              <StatusWall totals={totals ?? leadTotals(leads)} value={filter.status} onPick={(status) => setFilter((f) => ({ ...f, status }))} />
              <div className="ld-filters">
                <input
                  type="search"
                  className="ld-search"
                  placeholder="Search leads by name, phone, email or listing"
                  aria-label="Search leads"
                  value={filter.q}
                  onChange={(e) => setFilter((f) => ({ ...f, q: e.target.value }))}
                />
                <div className="kit-pills" role="group" aria-label="Where they came from">
                  {(
                    [
                      ["all", "All sources"],
                      ["portals", "Bayut / dubizzle"],
                      ["forms", "Forms and website"],
                    ] as const
                  ).map(([k, w]) => (
                    <button key={k} type="button" className="kit-pill quiet" aria-pressed={filter.source === k} onClick={() => setFilter((f) => ({ ...f, source: k }))}>
                      {w}
                    </button>
                  ))}
                </div>
                <div className="kit-pills" role="group" aria-label="Hot, warm or cold">
                  {(
                    [
                      ["all", "All temperatures"],
                      ["hot", "Hot"],
                      ["warm", "Warm"],
                      ["cold", "Cold"],
                    ] as const
                  ).map(([k, w]) => (
                    <button key={k} type="button" className="kit-pill quiet" aria-pressed={filter.temperature === k} onClick={() => setFilter((f) => ({ ...f, temperature: k }))}>
                      {w}
                    </button>
                  ))}
                </div>
              </div>
              {(() => {
                const shown = leadsShown(leads, filter);
                const opened = openId ? leads.find((l) => l.id === openId) ?? null : null;
                return (
                  <div className={`ld-split${opened ? " open" : ""}`}>
                    <LeadTable leads={shown} view={view} slug={slug} selectedId={opened?.id ?? null} onOpen={(id) => setOpenId((o) => (o === id ? null : id))} />
                    {opened ? (
                      <LeadPanel
                        lead={opened}
                        slug={slug}
                        viewerId={myEmployeeId ?? null}
                        admin={admin || isOperator || businessAdmin}
                        teamLead={rights.team}
                        canAssign={rights.assign}
                        team={team}
                        onTake={(id) => void act(takeLead(slug, id))}
                        onContacted={(id) => void act(markLeadContacted(slug, id))}
                        onAssign={(id, e) => void act(assignLead(slug, id, e))}
                        onStatus={(id, change) => void act(setLeadStatus(slug, id, change))}
                        onClose={() => setOpenId(null)}
                      />
                    ) : null}
                  </div>
                );
              })()}
            </section>
            ) : null}
            {tab === "reports" ? (
              report ? (
                <section className="wf-window-part">
                  <LeadReports slug={slug} report={report} admin={admin || isOperator || businessAdmin || rights.team} />
                </section>
              ) : (
                <p className="wf-board-empty">The reports could not be loaded. Try again in a moment.</p>
              )
            ) : null}
            {tab === "settings" && runsSettings ? (
              <section className="wf-window-part">
                <h2 className="wf-live-title">Report email and follow-ups</h2>
                {runsSettings ? (
                  <ReportEmailCard
                    key={JSON.stringify(mailSchedule)}
                    schedule={mailSchedule ?? { frequency: "off", recipients: [], lastSentAt: null, lastError: null }}
                    timezone="Asia/Dubai"
                    busy={mailBusy || !mailSchedule}
                    message={mailMessage}
                    onSave={(frequency, recipients) => {
                      setMailBusy(true);
                      setMailMessage("");
                      saveLeadReportSchedule(slug, frequency, recipients)
                        .then((m) => {
                          setMailSchedule(m.schedule);
                          setMailMessage(frequency === "off" ? "The report email is off." : "Saved. The report goes out from 8:00.");
                        })
                        .catch((err) => setMailMessage(readableError(err)))
                        .finally(() => setMailBusy(false));
                    }}
                    onSendNow={() => {
                      setMailBusy(true);
                      setMailMessage("");
                      sendLeadReportNow(slug)
                        .then((r) => setMailMessage(`Sent to ${r.sentTo.join(", ")}.`))
                        .catch((err) => setMailMessage(readableError(err)))
                        .finally(() => {
                          setMailBusy(false);
                          getLeadReportSchedule(slug).then((m) => setMailSchedule(m.schedule)).catch(() => undefined);
                        });
                    }}
                  />
                ) : null}
                {runsSettings ? (
                  <FollowUpsCard
                    sequences={followUps}
                    businessMailbox={businessMailbox}
                    busy={followBusy}
                    message={followMessage}
                    onSave={(id, fields, done) => {
                      setFollowBusy(true);
                      setFollowMessage("");
                      saveLeadSequence(slug, id, fields)
                        .then(({ sequence }) => {
                          setFollowUps((all) => (id ? all.map((s) => (s.id === id ? sequence : s)) : [...all, sequence]));
                          setFollowMessage(sequence.active ? `Saved. "${sequence.name}" goes to new leads from now on.` : `Saved. "${sequence.name}" is off.`);
                          done();
                        })
                        .catch((err) => setFollowMessage(readableError(err)))
                        .finally(() => setFollowBusy(false));
                    }}
                    onDelete={(id, done) => {
                      if (!window.confirm("Delete this follow-up? Emails already sent stay sent; no more will go.")) return;
                      setFollowBusy(true);
                      setFollowMessage("");
                      deleteLeadSequence(slug, id)
                        .then(() => {
                          setFollowUps((all) => all.filter((s) => s.id !== id));
                          setFollowMessage("Deleted.");
                          done();
                        })
                        .catch((err) => setFollowMessage(readableError(err)))
                        .finally(() => setFollowBusy(false));
                    }}
                  />
                ) : null}
              </section>
            ) : null}
            {tab === "settings" && runsSettings ? (
              <section className="wf-window-part">
                <h2 className="wf-live-title">Lead forms</h2>
                <p className="wf-board-empty">
                  Each form has its own link and QR code, and takes leads from Zapier, Google Ads or your website at its webhook address.
                </p>
                <LeadFormsEditor
                  forms={forms}
                  team={team}
                  onSave={async (id: string | null, f: LeadFormFields) => {
                    await saveLeadForm(slug, id, f);
                    await load();
                  }}
                />
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
