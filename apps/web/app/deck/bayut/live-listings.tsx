"use client";

import { useState } from "react";
import type { LiveListing } from "@nexus/shared";

/**
 * Live on Bayut and dubizzle (8 Dec 2026). The owner: "make the bayut tab
 * bayut/duzbizzle so all staff can seen it all live lising in both website".
 * Every listing of the business live on Bayut or dubizzle, colleagues' too,
 * with what the portals show; a search and Bayut/dubizzle filters. A card
 * opens only for the one who lists it (an admin: every one) — the board shows
 * staff only their own; a colleague's says who lists it.
 */

export type LiveWhere = "all" | "bayut" | "dubizzle";

export const liveCounts = (listings: LiveListing[]) => ({
  all: listings.length,
  bayut: listings.filter((l) => l.onBayut).length,
  dubizzle: listings.filter((l) => l.onDubizzle).length,
});

/** On the chosen portal, every word of the search somewhere in what is shown. */
export function liveShown(listings: LiveListing[], where: LiveWhere, query: string): LiveListing[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return listings.filter((l) => {
    if (where === "bayut" && !l.onBayut) return false;
    if (where === "dubizzle" && !l.onDubizzle) return false;
    const hay = [l.title, l.place, l.agentName, l.reference, l.permitNumber, l.propertyType, sizeWords(l)].filter(Boolean).join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

const aed = (n: number | null) => (n === null ? null : `AED ${Math.round(n).toLocaleString("en-US")}`);

function sizeWords(l: LiveListing): string {
  const beds = l.bedrooms === null ? null : l.bedrooms === 0 ? "Studio" : `${l.bedrooms} bed`;
  const size = l.sizeSqft === null ? null : `${Math.round(l.sizeSqft).toLocaleString("en-US")} sq ft`;
  return [beds, size].filter(Boolean).join(" · ");
}

export function LiveListingsSection({
  listings,
  cardHref,
}: {
  /** Null while it loads. */
  listings: LiveListing[] | null;
  cardHref: (unitId: string) => string;
}) {
  const [where, setWhere] = useState<LiveWhere>("all");
  const [query, setQuery] = useState("");
  const counts = liveCounts(listings ?? []);
  const shown = listings ? liveShown(listings, where, query) : [];
  const FILTERS: [LiveWhere, string, number][] = [
    ["all", "All", counts.all],
    ["bayut", "Bayut", counts.bayut],
    ["dubizzle", "dubizzle", counts.dubizzle],
  ];

  return (
    <section className="wf-window-part wf-live" aria-labelledby="wf-live-title">
      <h2 id="wf-live-title" className="wf-live-title">
        Live on Bayut and dubizzle{listings ? <span className="wf-live-count"> · {counts.all} live</span> : null}
      </h2>
      <p className="wf-board-empty">Every listing of the business that is live now, yours and your colleagues'.</p>
      {listings === null ? (
        <p className="wf-board-empty">Loading the live listings…</p>
      ) : listings.length === 0 ? (
        <p className="wf-board-empty">Nothing is live on Bayut or dubizzle right now.</p>
      ) : (
        <>
          <div className="kit-pills" role="group" aria-label="Where it is live">
            {FILTERS.map(([key, label, n]) => (
              <button key={key} type="button" className="kit-pill quiet" aria-pressed={where === key} onClick={() => setWhere(key)}>
                {label} · {n}
              </button>
            ))}
          </div>
          <label htmlFor="live-search" className="wf-bayut-search-label">
            Search the live listings
          </label>
          <input
            id="live-search"
            className="wf-bayut-search"
            type="search"
            placeholder="Title, building, area, agent or reference"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {shown.length === 0 ? (
            <p className="wf-board-empty">Nothing matches.</p>
          ) : (
            <ul className="wf-bayut-list">
              {shown.map((l) => {
                const price = aed(l.priceAed);
                const facts = [price ? `${price}${l.purpose === "rent" ? " / year" : ""}` : null, sizeWords(l) || null].filter(Boolean).join(" · ");
                return (
                  <li key={l.unitId} className="wf-bayut-row">
                    {l.cover ? (
                      <img src={l.cover} alt="" loading="lazy" referrerPolicy="no-referrer" className="wf-bayut-cover" />
                    ) : (
                      <span className="wf-bayut-cover wf-bayut-nocover" aria-hidden="true" />
                    )}
                    <div className="wf-bayut-main">
                      <span className="wf-bayut-ref" dir="auto">
                        {l.title ?? "No title"}
                      </span>
                      {l.place ? (
                        <span className="wf-bayut-title" dir="auto">
                          {l.place}
                        </span>
                      ) : null}
                      <span className="wf-bayut-meta">
                        {facts}
                        {l.reference ? ` · Ref ${l.reference}` : ""}
                        {l.permitNumber ? ` · Permit ${l.permitNumber}` : ""}
                      </span>
                    </div>
                    <div className="wf-bayut-where">
                      {l.onBayut ? <span className="wf-bayut-chip is-live">Live on Bayut</span> : null}
                      {l.onDubizzle ? <span className="wf-bayut-chip is-live">Live on dubizzle</span> : null}
                    </div>
                    <div className="wf-bayut-actions">
                      {l.canOpen ? (
                        <a className="kit-pill quiet" href={cardHref(l.unitId)}>
                          Open card
                        </a>
                      ) : (
                        <span className="wf-board-empty">Listed by {l.agentName ?? "a colleague"}</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
