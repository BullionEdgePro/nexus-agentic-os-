"use client";

import { useEffect, useState } from "react";
import { BUSINESSES_WITH_DESK, deskFor, type BusinessSlug } from "@nexus/shared";
import { useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { PageLoading } from "@/app/kit/load-states";
import { PageHead } from "@/app/kit/page-head";
import { DeskPanel } from "./desk-panel";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../../kit/load-states.css";
// The desk wears the SFS board's cards, windows and picker (1 Dec 2026).
import "../workflow/workflow.css";
import "./desk.css";

/**
 * The client desk (1 Dec 2026): JurisPrime's client files, one card per client
 * per service lane, moved through the lane's steps — enquiry to quote, payment,
 * documents and done; for the law firm, the conflict check and engagement.
 *
 * WHO SEES WHAT. Staff always see their own business's desk; an admin picks
 * either JurisPrime business (`?business=`, as the workflow page does). The
 * server enforces the same through requireTenantScope. Everything below the
 * header is the panel (desk-panel.tsx), shared with Business HQ's Desk tab.
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export default function DeskPage() {
  const { isOperator, known, mySlug } = useVisibleBusinesses();
  // The admin's ?business=, read once in the browser; undefined until read.
  const [requested, setRequested] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setRequested(new URLSearchParams(window.location.search).get("business"));
  }, []);

  // Whose desk: an admin's choice (else the first business with one), staff
  // their own. Undefined while who is asking is still being read.
  const slug = (!known || requested === undefined
    ? undefined
    : isOperator
      ? (requested && BUSINESSES_WITH_DESK.includes(requested) ? requested : BUSINESSES_WITH_DESK[0] ?? null)
      : mySlug) as BusinessSlug | null | undefined;

  function chooseBusiness(next: string) {
    setRequested(next);
    window.history.replaceState(null, "", `/deck/desk?business=${encodeURIComponent(next)}`);
  }

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <PageHead
          title={slug ? `${nameOf(slug)} desk` : "Desk"}
          about={
            <>
              Every client file, one card per client and service, on the step it has reached. Drag a card, or open it
              and use Move to…, to move it on. Amber means it needs someone: stuck a week, papers missing, nobody on
              it, or a quote gone unpaid.
            </>
          }
        />

        {isOperator && BUSINESSES_WITH_DESK.length > 1 ? (
          <div className="kit-pills wf-pills" role="group" aria-label="Business">
            {BUSINESSES_WITH_DESK.map((b) => (
              <button key={b} type="button" className="kit-pill quiet" aria-pressed={b === slug} onClick={() => chooseBusiness(b)}>
                {nameOf(b)}
              </button>
            ))}
          </div>
        ) : null}

        {slug === undefined ? (
          <PageLoading />
        ) : !slug || !deskFor(slug) ? (
          <div className="act-empty">
            <strong>This business has no client desk.</strong>
            <br />
            The desk keeps client files for the law and attestation businesses: Juris Prime, Juris Prime Legal and ABR Advocates.
          </div>
        ) : (
          <DeskPanel key={slug} slug={slug} />
        )}
      </div>
    </div>
  );
}
