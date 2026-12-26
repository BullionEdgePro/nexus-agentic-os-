"use client";

import { useState } from "react";
import { hasWants, matchCandidates, matchUnits, type BoardDeal, type BoardUnit, type LiveListing } from "@nexus/shared";

/**
 * Matches in a deal's window (matchmaking, 16 Dec 2026): the open units and
 * live listings this viewer may see (an agent their own, an admin every one,
 * since 26 Dec 2026) that fit what the buyer or tenant wants,
 * best first, each with its reasons in words and an Offer button. Follows what
 * the deal has saved, so a change shows after Save.
 * Spec: docs/superpowers/specs/2026-12-16-matchmaking-design.md "Screen"
 */

const SHOWN = 6;

const UNKNOWN_WORDS: Record<string, string> = {
  price: "no price",
  type: "no type",
  bedrooms: "no bedrooms",
  place: "no community",
};

export function MatchesSection({
  deal,
  units,
  live,
  photoSrc,
  canOffer,
  onOffer,
}: {
  deal: BoardDeal;
  units: BoardUnit[];
  live: LiveListing[];
  photoSrc: (unitId: string, photoId: string) => string;
  canOffer: boolean;
  onOffer: (unitId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const wants = {
    purpose: deal.purpose,
    budgetMinAed: deal.budgetMinAed ?? null,
    budgetAed: deal.budgetAed,
    wantCommunities: deal.wantCommunities ?? [],
    wantPropertyTypes: deal.wantPropertyTypes ?? [],
    wantBedroomsMin: deal.wantBedroomsMin ?? null,
    wantBedroomsMax: deal.wantBedroomsMax ?? null,
    unitIds: deal.unitIds,
  };
  const matches = hasWants(wants) ? matchUnits(wants, matchCandidates(units, live, photoSrc)) : [];
  const shown = all ? matches : matches.slice(0, SHOWN);

  return (
    <section className="wf-window-part">
      <h3>Matches</h3>
      {!hasWants(wants) ? (
        <p className="wf-board-empty">Fill in What they want and Save to see units that fit.</p>
      ) : matches.length === 0 ? (
        <p className="wf-board-empty">Nothing fits yet. Units added later show here by themselves.</p>
      ) : (
        <>
          <p className="wf-board-hint">
            {matches.length === 1 ? "1 unit fits" : `${matches.length} units fit`}, best first, from the listings you can see.
          </p>
          <ul className="wf-matches">
            {shown.map((m) => {
              const c = m.candidate;
              return (
                <li key={c.unitId} className="wf-match">
                  {c.cover ? (
                    // Bayut's photo addresses are asked for without saying which page asked (QA, 16 Dec 2026).
                    <img className="wf-match-photo" src={c.cover} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  ) : (
                    <span className="wf-match-photo none" aria-hidden="true" />
                  )}
                  <div className="wf-match-text">
                    <p className="wf-match-title" dir="auto">
                      {c.title ?? c.place ?? "A unit"}
                      {c.fresh ? <span className={`wf-match-fresh ${c.fresh === "new" ? "new" : "drop"}`}>{c.fresh === "new" ? "New" : "Price dropped"}</span> : null}
                      <span className={`wf-match-fit ${m.fit}`}>{m.fit === "fits" ? "Fits" : "Stretch"}</span>
                    </p>
                    <p className="wf-match-why" dir="auto">
                      {m.reasons.join(" · ")}
                      {m.unknown.length ? ` · ${m.unknown.map((u) => UNKNOWN_WORDS[u] ?? u).join(", ")}` : ""}
                    </p>
                    {!c.canOpen && c.agentName ? <p className="wf-match-who">Listed by {c.agentName}</p> : null}
                  </div>
                  {canOffer ? (
                    <button type="button" className="kit-pill" onClick={() => onOffer(c.unitId)}>
                      Offer
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {!all && matches.length > SHOWN ? (
            <button type="button" className="kit-pill quiet" onClick={() => setAll(true)}>
              Show all {matches.length}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
