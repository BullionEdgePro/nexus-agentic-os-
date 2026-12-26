"use client";

import { useEffect, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, workflowFor, type BusinessSlug } from "@nexus/shared";
import { useVisibleBusinesses } from "@/lib/business-tabs";
import { askedView, type WorkflowView } from "@/lib/workflow/board-link";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { WorkflowPanel } from "./panel";
import { NoWorkflow } from "./empty";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "./workflow.css";
import { PageLoading } from "@/app/kit/load-states";
import "../../kit/load-states.css";

/**
 * The workflow (2 Nov 2026; one panel with Business HQ's Workflow tab since
 * 3 Nov): a business's own drawn workflow — for SFS International, the boss's
 * 20-step "AI agent workflow" — checked step by step against what Nexus
 * actually recorded, then the period's figures and charts.
 *
 * WHO SEES WHAT. Admins pick any business with a workflow (`?business=` from
 * Business HQ); staff see their own Board in their own business, and only an
 * admin sees the whole team's figures (the owner, 26 Dec 2026). The
 * server enforces the same through requireTenantScope. Everything below the
 * header is the panel (panel.tsx), shared with Business HQ.
 * Spec: docs/superpowers/specs/2026-11-02-sfs-audit-design.md,
 * docs/superpowers/specs/2026-11-03-sfs-workflow-tab-design.md
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export default function WorkflowPage() {
  const { isOperator, businessAdmin, known, mySlug } = useVisibleBusinesses();
  // The admin's ?business=, read once in the browser; undefined until read.
  const [requested, setRequested] = useState<string | null | undefined>(undefined);
  // Compact header (25 Nov 2026): the explanation waits behind an ⓘ.
  const [about, setAbout] = useState(false);
  // A link from My board (?card= or ?view=board, 25 Nov 2026) lands on the Board
  // tab; undefined when the link asks for no view, and the panel then opens on
  // this browser's last one.
  const [view, setView] = useState<WorkflowView | undefined>(undefined);

  // Read together, before the panel mounts (it waits for `requested`), so the
  // panel starts on the view the link asked for.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const asked = askedView(window.location.search);
    if (asked) setView(asked);
    setRequested(params.get("business"));
  }, []);

  // Whose workflow: an admin's choice (else the first business with one),
  // staff their own. Undefined while who is asking is still being read.
  const slug = (!known || requested === undefined
    ? undefined
    : isOperator
      ? (requested ?? BUSINESSES_WITH_WORKFLOW[0] ?? null)
      : mySlug) as BusinessSlug | null | undefined;

  function chooseBusiness(next: string) {
    // A link's view was for the business it landed on; another opens on this browser's last view.
    setView(undefined);
    setRequested(next);
    window.history.replaceState(null, "", `/deck/workflow?business=${encodeURIComponent(next)}`);
  }

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <header className="act-head wf-title">
          <h1>{slug ? nameOf(slug) : "Workflow"}</h1>
          <button
            type="button"
            className="wf-about"
            aria-label="About this page"
            aria-expanded={about}
            onClick={() => setAbout((v) => !v)}
          >
            ⓘ
          </button>
        </header>
        {about ? (
          <p className="act-lede">
            {isOperator || businessAdmin ? null : <>This is your own board: your units, your deals, your customers. </>}
            The workflow drawn for this business, step by step, against what Nexus actually recorded —
            conversations, scores, viewings, and the units and deals your team keeps on the Board — then the
            period&rsquo;s own figures. A step Nexus does not track yet says so, with what tracking it would need.
          </p>
        ) : null}

        {isOperator && BUSINESSES_WITH_WORKFLOW.length > 0 ? (
          <div className="kit-pills wf-pills" role="group" aria-label="Business">
            {BUSINESSES_WITH_WORKFLOW.map((b) => (
              <button key={b} type="button" className="kit-pill quiet" aria-pressed={b === slug} onClick={() => chooseBusiness(b)}>
                {nameOf(b)}
              </button>
            ))}
          </div>
        ) : null}

        {slug === undefined ? (
          <PageLoading />
        ) : !slug || !workflowFor(slug) ? (
          <NoWorkflow />
        ) : (
          <WorkflowPanel key={slug} slug={slug} initialView={view} boardOnly={!isOperator && !businessAdmin} />
        )}
      </div>
    </div>
  );
}
