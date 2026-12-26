"use client";

import { useEffect, useRef, useState } from "react";
import { useFindShortcut } from "@/lib/find-shortcut";
import { findListings, listingAreas, NO_FILTERS, type ListingFilters, type ListingSort, type LiveListing } from "@nexus/shared";
import type { BayutRow } from "@/lib/workflow/bayut-listings";
import { Property, aed, liveItem, sizeWords } from "./property-row";

/**
 * The live tabs of My properties: All live, Sale and Rent (8 Dec 2026, one page
 * since 26 Dec 2026). The listings live on Bayut or dubizzle that the server
 * gave this viewer (an agent their own, an admin every one), with a search,
 * filters, and as a list, photo cards or areas.
 */

export type LiveWhere = "all" | "bayut" | "dubizzle";

export const liveCounts = (listings: LiveListing[]) => ({
  all: listings.length,
  bayut: listings.filter((l) => l.onBayut).length,
  dubizzle: listings.filter((l) => l.onDubizzle).length,
});

/** On the chosen portal, every word of the search somewhere in what is shown; `rows` adds each card's own reference. */
export function liveShown(listings: LiveListing[], where: LiveWhere, query: string, rows?: Map<string, BayutRow>): LiveListing[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return listings.filter((l) => {
    if (where === "bayut" && !l.onBayut) return false;
    if (where === "dubizzle" && !l.onDubizzle) return false;
    const unit = rows?.get(l.unitId)?.unit;
    const hay = [l.title, l.place, l.agentName, l.reference, l.permitNumber, l.propertyType, sizeWords(l), unit?.reference, unit?.bayutImport?.bayutId]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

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
  purposeToo,
}: {
  filters: ListingFilters;
  set: (patch: Partial<ListingFilters>) => void;
  types: string[];
  areas: string[];
  /** Rent or sale too: not where the tab already decides it. */
  purposeToo: boolean;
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
      {purposeToo ? (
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
      ) : null}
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
  listings: all,
  cardHref,
  purpose = null,
  rows,
  showAgents = false,
  empty = "Nothing is live on Bayut or dubizzle right now.",
  onTakeOff,
}: {
  /** Null while it loads. */
  listings: LiveListing[] | null;
  cardHref: (unitId: string) => string;
  /** The Sale or Rent tab; null for All live. */
  purpose?: "sale" | "rent" | null;
  /** The viewer's own cards, for what the portals do not show and for Take off Bayut. */
  rows?: Map<string, BayutRow>;
  /** Say who lists each one: an admin, or a team leader. */
  showAgents?: boolean;
  empty?: string;
  onTakeOff?: (unitId: string) => Promise<boolean>;
}) {
  const [where, setWhere] = useState<LiveWhere>("all");
  const [query, setQuery] = useState("");
  const searchBox = useRef<HTMLInputElement>(null);
  useFindShortcut(searchBox);
  const [filters, setFilters] = useState<ListingFilters>(NO_FILTERS);
  const [view, setView] = useState<FinderView>("list");
  // The filters are open on a computer and folded on a phone, where they fill the screen.
  const [filtersOpen, setFiltersOpen] = useState(true);
  useEffect(() => {
    if (window.matchMedia("(max-width: 640px)").matches) setFiltersOpen(false);
  }, []);
  // Another tab: a sale price range or area means nothing for rent. The order, search and view stay.
  useEffect(() => setFilters((f) => ({ ...NO_FILTERS, sort: f.sort })), [purpose]);

  const listings = all && purpose ? all.filter((l) => l.purpose === purpose) : all;
  const counts = liveCounts(listings ?? []);
  const shown = listings ? findListings(liveShown(listings, where, query, rows), filters) : [];
  const types = [...new Set((listings ?? []).map((l) => l.propertyType).filter((t): t is string => !!t))].sort();
  const areas = [...new Set((listings ?? []).map((l) => l.community).filter((a): a is string => !!a))].sort((a, b) => a.localeCompare(b));
  const set = (patch: Partial<ListingFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const on = (Object.keys(NO_FILTERS) as (keyof ListingFilters)[]).filter((k) => k !== "sort" && filters[k] !== null).length;
  const FILTERS: [LiveWhere, string, number][] = [
    ["all", "All", counts.all],
    ["bayut", "Bayut", counts.bayut],
    ["dubizzle", "dubizzle", counts.dubizzle],
  ];

  return (
    <section className="mp-list-part" aria-label={purpose === "sale" ? "Live for sale" : purpose === "rent" ? "Live for rent" : "All live listings"}>
      {listings === null ? (
        <p className="wf-board-empty">Loading the live listings…</p>
      ) : listings.length === 0 ? (
        <p className="mp-empty">{empty}</p>
      ) : (
        <>
          <div className="mp-tools">
            <label htmlFor="live-search" className="mp-sr">
              Search the live listings
            </label>
            <input
              id="live-search"
              ref={searchBox}
              className="mp-search"
              type="search"
              placeholder={`Search title, building, area,${showAgents ? " agent," : ""} reference or permit (Ctrl+F)`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="kit-pills" role="group" aria-label="View">
              {VIEWS.map(([key, label]) => (
                <button key={key} type="button" className="kit-pill quiet" aria-pressed={view === key} onClick={() => setView(key)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <details className="mp-filters" open={filtersOpen} onToggle={(e) => setFiltersOpen(e.currentTarget.open)}>
            <summary>Filters{on > 0 ? ` · ${on} on` : ""}</summary>
            <div className="kit-pills" role="group" aria-label="Where it is live">
              {FILTERS.map(([key, label, n]) => (
                <button key={key} type="button" className="kit-pill quiet" aria-pressed={where === key} onClick={() => setWhere(key)}>
                  {label} · {n}
                </button>
              ))}
            </div>
            <FinderFilters filters={filters} set={set} types={types} areas={areas} purposeToo={purpose === null} />
          </details>
          <div className="wf-finder-bar">
            <span className="wf-finder-count">{shown.length === 1 ? "1 listing" : `${shown.length} listings`}</span>
            {on > 0 || where !== "all" || query ? (
              <button
                type="button"
                className="kit-pill quiet"
                onClick={() => {
                  setFilters((f) => ({ ...NO_FILTERS, sort: f.sort }));
                  setWhere("all");
                  setQuery("");
                }}
              >
                Clear filters
              </button>
            ) : null}
          </div>
          {shown.length === 0 ? (
            <p className="mp-empty">Nothing matches.</p>
          ) : view === "areas" ? (
            <ul className="wf-finder-areas">
              {listingAreas(shown).map((a) => (
                <li key={a.name}>
                  <button type="button" className="wf-finder-area" onClick={() => a.mapUrl && (set({ area: a.name }), setView("cards"))} disabled={!a.mapUrl}>
                    <strong>{a.name}</strong>
                    <span>
                      {a.count === 1 ? "1 listing" : `${a.count} listings`}
                      {a.priceMin !== null ? ` · ${aed(a.priceMin)}${a.priceMax !== a.priceMin ? ` to ${aed(a.priceMax)}` : ""}` : ""}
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
            <ul className={view === "cards" ? "mp-cards" : "mp-rows"}>
              {shown.map((l) => (
                <Property
                  key={l.unitId}
                  item={liveItem(l, rows?.get(l.unitId))}
                  shape={view === "cards" ? "card" : "row"}
                  showPurpose={purpose === null}
                  showAgent={showAgents}
                  cardHref={cardHref}
                  onTakeOff={onTakeOff}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
