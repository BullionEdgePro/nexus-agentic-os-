"use client";

import { useCallback, useEffect, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, type BusinessSlug, type CapturedLead, type LeadFormFields } from "@nexus/shared";
import { BusinessTabs, useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import {
  assignLead,
  getLeadForms,
  getLeads,
  getTeam,
  markLeadContacted,
  readableError,
  saveLeadForm,
  takeLead,
  type LeadFormWithLinks,
} from "@/lib/api";
import { PageLoading } from "@/app/kit/load-states";
import { LeadFormsEditor, LeadList, LeadTiles, leadsOnTile, type LeadTileKey, type TeamPick } from "./leads-view";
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
  const [tile, setTile] = useState<LeadTileKey>("all");
  const [admin, setAdmin] = useState(false);
  const [forms, setForms] = useState<LeadFormWithLinks[]>([]);
  const [team, setTeam] = useState<TeamPick[]>([]);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("business");
    if (asked) setSlug(asked as BusinessSlug);
  }, []);

  const load = useCallback(async () => {
    if (!slug) return;
    try {
      const l = await getLeads(slug);
      setLeads(l.leads);
      setAdmin(l.admin);
      if (l.admin) {
        const [f, t] = await Promise.all([getLeadForms(slug), getTeam(slug)]);
        setForms(f.forms);
        setTeam(t.employees.filter((e) => e.isActive).map((e) => ({ id: e.id, fullName: e.fullName })));
      }
      setProblem("");
    } catch (err) {
      setProblem(readableError(err));
    }
  }, [slug]);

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
            <section className="wf-window-part">
              <LeadTiles leads={leads} value={tile} onPick={setTile} />
              <h2 className="wf-live-title">New leads first</h2>
              <LeadList
                leads={leadsOnTile(leads, tile)}
                viewerId={myEmployeeId ?? null}
                admin={admin || isOperator || businessAdmin}
                team={team}
                onTake={(id) => void act(takeLead(slug, id))}
                onContacted={(id) => void act(markLeadContacted(slug, id))}
                onAssign={(id, e) => void act(assignLead(slug, id, e))}
              />
            </section>
            {admin ? (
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
