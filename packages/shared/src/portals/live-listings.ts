/**
 * A listing live on Bayut or dubizzle (8 Dec 2026). Since 26 Dec 2026 an agent
 * is given only their own (a team leader their team's too), an admin every one.
 *
 * Only what the portals show anyway: never the owner, the notes or the card's
 * own reference (which names the unit number). `canOpen` says whether the card
 * opens for this viewer: the one who lists it, or an admin.
 */
/** A listing new this week, or cheaper this week (16 Dec 2026, listing plus). */
export type ListingFresh = "new" | "price_drop" | null;

export type LiveListing = {
  unitId: string;
  canOpen: boolean;
  /** "bayut": brought in from Bayut; "nexus": made in Nexus and sent. */
  source: "bayut" | "nexus";
  title: string | null;
  /** The reference Bayut and dubizzle show (e.g. "SFS-D3197111"). */
  reference: string | null;
  propertyType: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sizeSqft: number | null;
  purpose: "rent" | "sale";
  priceAed: number | null;
  /** Building, sub-community, community: the parts that are set. */
  place: string | null;
  /** The community alone, for the finder's area filter (16 Dec 2026). */
  community: string | null;
  agentName: string | null;
  fresh?: ListingFresh;
  permitNumber: string | null;
  onBayut: boolean;
  onDubizzle: boolean;
  /** A public image address, or null. */
  cover: string | null;
  updatedAt: string;
  /** For sale and, Bayut says, not completed yet (26 Dec 2026). */
  offPlan: boolean;
};

/**
 * The listing finder (16 Dec 2026): REM-style filters over the live listings.
 * A range leaves out a listing whose figure is not known; "area" matches the
 * community, ignoring case. Spec: docs/superpowers/specs/2026-12-16-listing-finder-design.md
 */
export type ListingSort = "newest" | "price-up" | "price-down";
export type ListingFilters = {
  purpose: "rent" | "sale" | null;
  type: string | null;
  area: string | null;
  priceMin: number | null;
  priceMax: number | null;
  bedsMin: number | null;
  bedsMax: number | null;
  sizeMin: number | null;
  sizeMax: number | null;
  sort: ListingSort;
};

export const NO_FILTERS: ListingFilters = {
  purpose: null,
  type: null,
  area: null,
  priceMin: null,
  priceMax: null,
  bedsMin: null,
  bedsMax: null,
  sizeMin: null,
  sizeMax: null,
  sort: "newest",
};

const within = (v: number | null, min: number | null, max: number | null) =>
  (min === null && max === null) || (v !== null && (min === null || v >= min) && (max === null || v <= max));

export function findListings(listings: LiveListing[], f: ListingFilters): LiveListing[] {
  const area = f.area?.trim().toLowerCase() || null;
  const kept = listings.filter(
    (l) =>
      (f.purpose === null || l.purpose === f.purpose) &&
      (f.type === null || l.propertyType === f.type) &&
      (area === null || (l.community ?? "").toLowerCase() === area) &&
      within(l.priceAed, f.priceMin, f.priceMax) &&
      within(l.bedrooms, f.bedsMin, f.bedsMax) &&
      within(l.sizeSqft, f.sizeMin, f.sizeMax)
  );
  if (f.sort === "newest") return kept;
  const dir = f.sort === "price-up" ? 1 : -1;
  return [...kept].sort((a, b) => {
    if (a.priceAed === null || b.priceAed === null) return a.priceAed === null ? (b.priceAed === null ? 0 : 1) : -1;
    return (a.priceAed - b.priceAed) * dir;
  });
}

export type ListingArea = { name: string; count: number; priceMin: number | null; priceMax: number | null; mapUrl: string | null };

/** The listings grouped by community, A to Z, with a map link; listings with no community last. */
export function listingAreas(listings: LiveListing[]): ListingArea[] {
  const by = new Map<string, LiveListing[]>();
  for (const l of listings) {
    const key = l.community?.trim() || "";
    by.set(key, [...(by.get(key) ?? []), l]);
  }
  const areas = [...by.entries()].map(([name, ls]) => {
    const prices = ls.map((l) => l.priceAed).filter((p): p is number => p !== null);
    return {
      name: name || "Area not given",
      count: ls.length,
      priceMin: prices.length ? Math.min(...prices) : null,
      priceMax: prices.length ? Math.max(...prices) : null,
      mapUrl: name ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, Dubai`)}` : null,
    };
  });
  return areas.sort((a, b) => (a.mapUrl === null ? 1 : b.mapUrl === null ? -1 : a.name.localeCompare(b.name)));
}
