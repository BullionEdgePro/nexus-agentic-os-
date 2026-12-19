"use client";

import { useEffect, useRef, useState } from "react";
import { useFindShortcut } from "@/lib/find-shortcut";
import { findListings, listingAreas, NO_FILTERS, type ListingFilters, type ListingSort, type LiveListing } from "@nexus/shared";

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

const priceLine = (l: LiveListing) => {
  const price = aed(l.priceAed);
  return price ? `${price}${l.purpose === "rent" ? " / year" : ""}` : null;
};

type FinderView = "list" | "cards" | "areas";
const VIEWS: [FinderView, string][] = [
  ["list", "List"],
  ["cards", "Photo cards"],
  ["areas", "Areas"],
];
const SORTS: [ListingSort, string][] = [
  ["newest", "Newest first"],
  ["price-up", "Price, low to high"],
  ["price-down", "Price, high to low"],
];
const word = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll("_", " ");
const numberOrNull = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** Rent or sale, type, area, price, bedrooms, size and the order (16 Dec 2026). */
function FinderFilters({
  filters,
  set,
  types,
  areas,
}: {
  filters: ListingFilters;
  set: (patch: Partial<ListingFilters>) => void;
  types: string[];
  areas: string[];
}) {
  const range = (label: string, key: keyof ListingFilters, step: number) => (
    <label className="wf-finder-field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        step={step}
        value={(filters[key] as number | null) ?? ""}
        onChange={(e) => set({ [key]: numberOrNull(e.target.value) } as Partial<ListingFilters>)}
      />
    </label>
  );
  return (
    <div className="wf-finder-filters">
      <div className="kit-pills" role="group" aria-label="Rent or sale">
        {(
          [
            [null, "Rent and sale"],
            ["rent", "Rent"],
            ["sale", "Sale"],
          ] as const
        ).map(([p, label]) => (
          <button key={label} type="button" className="kit-pill quiet" aria-pressed={filters.purpose === p} onClick={() => set({ purpose: p })}>
            {label}
          </button>
        ))}
      </div>
      <label className="wf-finder-field">
        <span>Type</span>
        <select value={filters.type ?? ""} onChange={(e) => set({ type: e.target.value || null })}>
          <option value="">Any type</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {word(t)}
            </option>
          ))}
        </select>
      </label>
      <label className="wf-finder-field">
        <span>Area</span>
        <select value={filters.area ?? ""} onChange={(e) => set({ area: e.target.value || null })}>
          <option value="">Any area</option>
          {areas.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>
      {range("Price from", "priceMin", 10000)}
      {range("Price up to", "priceMax", 10000)}
      {range("Bedrooms from", "bedsMin", 1)}
      {range("Bedrooms to", "bedsMax", 1)}
      {range("Size from, sq ft", "sizeMin", 100)}
      {range("Size up to, sq ft", "sizeMax", 100)}
      <label className="wf-finder-field">
        <span>Order</span>
        <select value={filters.sort} onChange={(e) => set({ sort: e.target.value as ListingSort })}>
          {SORTS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function LiveListingsSection({
  listings,
  cardHref,
  purpose = null,
}: {
  /** Null while it loads. */
  listings: LiveListing[] | null;
  cardHref: (unitId: string) => string;
  /** The side menu's Sale or Rental listings: start on that, and bring the list into view (17 Dec 2026). */
  purpose?: "sale" | "rent" | null;
}) {
  const [where, setWhere] = useState<LiveWhere>("all");
  const [query, setQuery] = useState("");
  const searchBox = useRef<HTMLInputElement>(null);
  useFindShortcut(searchBox);
  const [filters, setFilters] = useState<ListingFilters>(NO_FILTERS);
  const [view, setView] = useState<FinderView>("list");
  useEffect(() => {
    if (!purpose) return;
    setFilters((f) => ({ ...f, purpose }));
    document.getElementById("wf-live-title")?.scrollIntoView({ block: "start" });
  }, [purpose]);
  const counts = liveCounts(listings ?? []);
  const shown = listings ? findListings(liveShown(listings, where, query), filters) : [];
  const types = [...new Set((listings ?? []).map((l) => l.propertyType).filter((t): t is string => !!t))].sort();
  const areas = [...new Set((listings ?? []).map((l) => l.community).filter((a): a is string => !!a))].sort((a, b) => a.localeCompare(b));
  const set = (patch: Partial<ListingFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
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
            ref={searchBox}
            className="wf-bayut-search"
            type="search"
            placeholder="Title, building, area, agent, reference or permit (Ctrl+F)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <FinderFilters filters={filters} set={set} types={types} areas={areas} />
          <div className="wf-finder-bar">
            <span className="wf-finder-count">{shown.length === 1 ? "1 listing" : `${shown.length} listings`}</span>
            {filtered ? (
              <button type="button" className="kit-pill quiet" onClick={() => setFilters(NO_FILTERS)}>
                Clear filters
              </button>
            ) : null}
            <div className="kit-pills" role="group" aria-label="View">
              {VIEWS.map(([key, label]) => (
                <button key={key} type="button" className="kit-pill quiet" aria-pressed={view === key} onClick={() => setView(key)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {shown.length === 0 ? (
            <p className="wf-board-empty">Nothing matches.</p>
          ) : view === "cards" ? (
            <ul className="wf-finder-cards">
              {shown.map((l) => (
                <li key={l.unitId} className="wf-finder-card">
                  {l.cover ? (
                    <img src={l.cover} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  ) : (
                    <span className="wf-finder-nophoto" aria-hidden="true" />
                  )}
                  <div className="wf-finder-card-text">
                    <strong>{priceLine(l) ?? "No price"}</strong>
                    <span dir="auto">{l.title ?? "No title"}</span>
                    <span className="wf-bayut-meta">{[l.place, sizeWords(l)].filter(Boolean).join(" · ")}</span>
                    {l.canOpen ? (
                      <a className="kit-pill quiet" href={cardHref(l.unitId)}>
                        Open card
                      </a>
                    ) : (
                      <span className="wf-bayut-meta">Listed by {l.agentName ?? "a colleague"}</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : view === "areas" ? (
            <ul className="wf-finder-areas">
              {listingAreas(shown).map((a) => (
                <li key={a.name}>
                  <button type="button" className="wf-finder-area" onClick={() => a.mapUrl && (set({ area: a.name }), setView("cards"))} disabled={!a.mapUrl}>
                    <strong>{a.name}</strong>
                    <span>
                      {a.count === 1 ? "1 listing" : `${a.count} listings`}
                      {a.priceMin !== null ? ` · ${aed(a.priceMin)}${a.priceMax !== a.priceMin ? ` – ${aed(a.priceMax)}` : ""}` : ""}
                    </span>
                  </button>
                  {a.mapUrl ? (
                    <a className="kit-pill quiet" href={a.mapUrl} target="_blank" rel="noopener noreferrer">
                      See on map ↗
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <ul className="wf-bayut-list">
              {shown.map((l) => {
                const facts = [priceLine(l), sizeWords(l) || null].filter(Boolean).join(" · ");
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
