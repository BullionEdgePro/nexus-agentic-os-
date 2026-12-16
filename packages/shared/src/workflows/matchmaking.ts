import type { BoardUnit, Purpose } from "./board.js";
import type { LiveListing } from "../portals/live-listings.js";

/**
 * Matchmaking (16 Dec 2026): what a buyer or tenant wants, matched against the
 * business's open units and every listing live on Bayut or dubizzle, best
 * first, each with its reasons in words. The pure rules both sides share.
 * Spec: docs/superpowers/specs/2026-12-16-matchmaking-design.md "Rules"
 */

/** What a deal says the person wants; `budgetAed` is the most they pay. */
export type DealWants = {
  purpose: Purpose;
  budgetMinAed: number | null;
  budgetAed: number | null;
  wantCommunities: string[];
  wantPropertyTypes: string[];
  wantBedroomsMin: number | null;
  wantBedroomsMax: number | null;
  /** Units already offered to the deal: never matched again. */
  unitIds: string[];
};

/** A unit as matchmaking sees it: only what the portals show anyway. */
export type MatchCandidate = {
  unitId: string;
  purpose: Purpose;
  priceAed: number | null;
  propertyType: string | null;
  bedrooms: number | null;
  /** Building, sub-community, community: the parts that are set. */
  place: string | null;
  title: string | null;
  cover: string | null;
  agentName: string | null;
  /** The card opens for this viewer (theirs, or an admin). */
  canOpen: boolean;
  updatedAt: string;
  /** New this week, or cheaper this week (16 Dec 2026, listing plus). */
  fresh?: "new" | "price_drop" | null;
};

export type UnitMatch = {
  candidate: MatchCandidate;
  fit: "fits" | "stretch";
  /** AED over the budget, for a stretch. */
  overBy: number | null;
  /** Wanted facts the unit does not have: "price", "type", "bedrooms", "place". */
  unknown: string[];
  reasons: string[];
};

/**
 * A range the wrong way round, in words, or null. Given what one save sends
 * (the API) or that merged with what the deal already has (the database).
 */
export function rangeRefusal(f: {
  budgetMinAed?: number | null;
  budgetAed?: number | null;
  wantBedroomsMin?: number | null;
  wantBedroomsMax?: number | null;
}): string | null {
  if (f.wantBedroomsMin != null && f.wantBedroomsMax != null && f.wantBedroomsMin > f.wantBedroomsMax) return "Bedrooms from is more than bedrooms to.";
  if (f.budgetMinAed != null && f.budgetAed != null && f.budgetMinAed > f.budgetAed) return "Budget from is more than budget to.";
  return null;
}

/** Up to this share over the budget is shown as a stretch. */
export const STRETCH = 0.1;

/** Something wanted beyond rent-or-buy: without it there is nothing to match on. */
export function hasWants(w: DealWants): boolean {
  return (
    w.budgetAed !== null ||
    w.budgetMinAed !== null ||
    w.wantCommunities.length > 0 ||
    w.wantPropertyTypes.length > 0 ||
    w.wantBedroomsMin !== null ||
    w.wantBedroomsMax !== null
  );
}

/** Lower case, letters and digits only, single spaces: "Arabian  Ranches" = "arabian ranches". */
const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, " ").trim();

/** The place names one wanted community, or the wanted name contains the place. */
function placeFits(place: string, wanted: string[]): boolean {
  const p = fold(place);
  const parts = place.split(",").map(fold).filter(Boolean);
  return wanted.some((w) => {
    const f = fold(w);
    if (!f) return false;
    return p.includes(f) || parts.some((part) => part.length >= 3 && f.includes(part));
  });
}

const aed = (n: number) => `AED ${Math.round(n).toLocaleString("en-US")}`;

export function matchUnits(w: DealWants, candidates: MatchCandidate[]): UnitMatch[] {
  if (!hasWants(w)) return [];
  const offered = new Set(w.unitIds);
  const types = new Set(w.wantPropertyTypes);
  const out: UnitMatch[] = [];
  for (const c of candidates) {
    if (c.purpose !== w.purpose || offered.has(c.unitId)) continue;
    const unknown: string[] = [];
    let overBy: number | null = null;

    if (w.budgetAed !== null || w.budgetMinAed !== null) {
      if (c.priceAed === null) unknown.push("price");
      else {
        if (w.budgetMinAed !== null && c.priceAed < w.budgetMinAed) continue;
        if (w.budgetAed !== null && c.priceAed > w.budgetAed) {
          if (c.priceAed > w.budgetAed * (1 + STRETCH)) continue;
          overBy = c.priceAed - w.budgetAed;
        }
      }
    }
    if (types.size > 0) {
      if (c.propertyType === null) unknown.push("type");
      else if (!types.has(c.propertyType)) continue;
    }
    if (w.wantBedroomsMin !== null || w.wantBedroomsMax !== null) {
      if (c.bedrooms === null) unknown.push("bedrooms");
      else if ((w.wantBedroomsMin !== null && c.bedrooms < w.wantBedroomsMin) || (w.wantBedroomsMax !== null && c.bedrooms > w.wantBedroomsMax)) continue;
    }
    if (w.wantCommunities.length > 0) {
      if (!c.place) unknown.push("place");
      else if (!placeFits(c.place, w.wantCommunities)) continue;
    }

    const reasons: string[] = [];
    if (c.bedrooms !== null) reasons.push(c.bedrooms === 0 ? "Studio" : `${c.bedrooms} bed`);
    if (c.place) reasons.push(c.place);
    if (c.priceAed !== null) {
      const where = overBy !== null ? `${aed(overBy)} over budget` : w.budgetAed !== null ? "inside budget" : null;
      reasons.push(where ? `${aed(c.priceAed)} · ${where}` : aed(c.priceAed));
    }
    out.push({ candidate: c, fit: overBy === null ? "fits" : "stretch", overBy, unknown, reasons });
  }

  const gap = (m: UnitMatch) =>
    w.budgetAed !== null && m.candidate.priceAed !== null ? Math.abs(w.budgetAed - m.candidate.priceAed) : Number.POSITIVE_INFINITY;
  return out.sort(
    (a, b) =>
      (a.fit === b.fit ? 0 : a.fit === "fits" ? -1 : 1) ||
      a.unknown.length - b.unknown.length ||
      gap(a) - gap(b) ||
      (a.candidate.updatedAt < b.candidate.updatedAt ? 1 : a.candidate.updatedAt > b.candidate.updatedAt ? -1 : 0)
  );
}

/**
 * The units to match: the board units this viewer has (classified ones), then
 * every live listing not already among them. `photoUrl` makes a board unit's
 * first photo an address the screen can show.
 */
export function matchCandidates(units: BoardUnit[], live: LiveListing[], photoUrl: (unitId: string, photoId: string) => string): MatchCandidate[] {
  const out: MatchCandidate[] = [];
  const seen = new Set<string>();
  for (const u of units) {
    if (u.purpose === null) continue;
    seen.add(u.id);
    const place = [u.building, u.subCommunity, u.community ?? u.bayutLocation?.name ?? null].filter((p): p is string => !!p && p.trim() !== "").join(", ");
    out.push({
      unitId: u.id,
      purpose: u.purpose,
      priceAed: u.priceAed,
      propertyType: u.propertyType,
      bedrooms: u.bedrooms,
      place: place || null,
      title: u.title,
      cover: u.photos[0] ? photoUrl(u.id, u.photos[0].id) : null,
      agentName: u.agent?.name ?? null,
      canOpen: true,
      updatedAt: u.updatedAt,
      fresh: u.fresh ?? null,
    });
  }
  for (const l of live) {
    if (seen.has(l.unitId)) continue;
    seen.add(l.unitId);
    out.push({
      unitId: l.unitId,
      purpose: l.purpose,
      priceAed: l.priceAed,
      propertyType: l.propertyType,
      bedrooms: l.bedrooms,
      place: l.place,
      title: l.title,
      cover: l.cover,
      agentName: l.agentName,
      canOpen: l.canOpen,
      updatedAt: l.updatedAt,
      fresh: l.fresh ?? null,
    });
  }
  return out;
}
