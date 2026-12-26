"use client";

import { useRef, useState } from "react";
import { useFindShortcut } from "@/lib/find-shortcut";
import { rowMatches, type BayutRow } from "@/lib/workflow/bayut-listings";
import { Property, notLiveItem } from "./property-row";

/**
 * The Not live tab (26 Dec 2026): drafts, listings waiting for Bayut, refused,
 * taken off or never sent, each with the reason in plain words.
 */
export function NotLiveSection({
  rows,
  showAgents,
  empty,
  cardHref,
  onTakeOff,
}: {
  rows: BayutRow[];
  showAgents: boolean;
  empty: string;
  cardHref: (unitId: string) => string;
  onTakeOff: (unitId: string) => Promise<boolean>;
}) {
  const [query, setQuery] = useState("");
  const searchBox = useRef<HTMLInputElement>(null);
  useFindShortcut(searchBox);
  const shown = rows.filter((r) => rowMatches(r, query));
  if (rows.length === 0) return <p className="mp-empty">{empty}</p>;
  return (
    <section className="mp-list-part" aria-label="Not live">
      <div className="mp-tools">
        <label htmlFor="off-search" className="mp-sr">
          Search the listings that are not live
        </label>
        <input
          id="off-search"
          ref={searchBox}
          className="mp-search"
          type="search"
          placeholder={`Search reference, building, area,${showAgents ? " agent," : ""} Bayut ref or permit (Ctrl+F)`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="wf-finder-bar">
        <span className="wf-finder-count">{shown.length === 1 ? "1 listing" : `${shown.length} listings`}</span>
      </div>
      {shown.length === 0 ? (
        <p className="mp-empty">Nothing matches “{query}”.</p>
      ) : (
        <ul className="mp-rows">
          {shown.map((row) => (
            <Property key={row.unit.id} item={notLiveItem(row)} shape="row" showPurpose showAgent={showAgents} cardHref={cardHref} onTakeOff={onTakeOff} />
          ))}
        </ul>
      )}
    </section>
  );
}
