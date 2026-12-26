import type { Board, BoardUnit, LiveListing } from "@nexus/shared";
import { bayutRefusalLine } from "./bayut-refusal";

/**
 * The admin's Bayut page (5 Dec 2026): every Bayut listing on the board in one
 * list — the ones brought in from Bayut and the ones Nexus made and sent —
 * with where each is, counts, and a search.
 * Spec: docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md §2b
 */

export type BayutWhere = "live" | "draft" | "waiting" | "off" | "refused";
export type BayutRow = {
  unit: BoardUnit;
  /** "bayut": brought in from Bayut (managed there); "nexus": made in Nexus and sent. */
  source: "bayut" | "nexus";
  bayut: BayutWhere;
  dubizzle: BayutWhere;
  cover: string | null;
};

const fromImport = (s: string | null | undefined): BayutWhere => (s === "active" ? "live" : s === "draft" ? "draft" : "off");
const fromSync = (s: string | null | undefined): BayutWhere =>
  s === "live" ? "live" : s === "pending" ? "waiting" : s === "draft" ? "draft" : s === "refused" || s === "failed" ? "refused" : "off";

type PhotoSrc = (unitId: string, photoId: string) => string;

/** One unit with where it is on Bayut and dubizzle. */
function rowOf(unit: BoardUnit, photoSrc: PhotoSrc): BayutRow {
  const box = unit.bayutImport;
  if (box) {
    return {
      unit,
      source: "bayut",
      bayut: box.gone ? "off" : fromImport(box.portals.bayut),
      dubizzle: box.gone ? "off" : fromImport(box.portals.dubizzle),
      cover: box.photos[0] ?? null,
    };
  }
  return {
    unit,
    source: "nexus",
    bayut: fromSync(unit.portals.bayut.state),
    dubizzle: fromSync(unit.portals.dubizzle.state),
    cover: unit.photos[0] ? photoSrc(unit.id, unit.photos[0].id) : null,
  };
}

/** Whether it was ever put on Bayut or dubizzle, or switched on for them. */
export function everSent(unit: BoardUnit): boolean {
  const { bayut: b, dubizzle: d } = unit.portals;
  return !!unit.bayutImport || b.wanted || d.wanted || !!b.state || !!d.state;
}

/** Every open unit with a Bayut side, brought-in ones first, then by reference. */
export function bayutRows(board: Board, photoSrc: PhotoSrc): BayutRow[] {
  const rows = board.units.filter(everSent).map((unit) => rowOf(unit, photoSrc));
  return rows.sort((a, b) => (a.source === b.source ? a.unit.reference.localeCompare(b.unit.reference) : a.source === "bayut" ? -1 : 1));
}

export type BayutCounts = { all: number; liveBayut: number; liveDubizzle: number; draft: number; off: number; fromBayut: number };

export function bayutCounts(rows: BayutRow[]): BayutCounts {
  return {
    all: rows.length,
    liveBayut: rows.filter((r) => r.bayut === "live").length,
    liveDubizzle: rows.filter((r) => r.dubizzle === "live").length,
    draft: rows.filter((r) => r.bayut !== "live" && r.dubizzle !== "live" && (r.bayut === "draft" || r.dubizzle === "draft")).length,
    off: rows.filter((r) => r.bayut === "off" && r.dubizzle === "off").length,
    fromBayut: rows.filter((r) => r.source === "bayut").length,
  };
}

/** Reference, title, building, community, agent, Bayut reference or Bayut id — any word, any case. */
export function rowMatches(row: BayutRow, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const u = row.unit;
  const hay = [u.reference, u.title, u.building, u.community, u.subCommunity, u.agent?.name, u.bayutImport?.bayutReference, u.bayutImport?.bayutId, u.permitNumber]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return words.every((w) => hay.includes(w));
}

export const WHERE_WORD: Record<BayutWhere, string> = {
  live: "Live",
  draft: "Draft",
  waiting: "Waiting for Bayut",
  off: "Off",
  refused: "Refused",
};

/** Whether "Take off Bayut" applies: brought in, and live or in draft somewhere. */
export const canTakeOff = (row: BayutRow) =>
  row.source === "bayut" && (["live", "draft"] as BayutWhere[]).some((w) => w === row.bayut || w === row.dubizzle);

/**
 * Why a listing Nexus made is not on Bayut (8 Dec 2026, the owner: "show to my
 * staff also the reason why bayut if failed to list the property"): Bayut's
 * reason and what to fix, as the unit's own window says it. A brought-in
 * listing is managed in Profolio and has none; null when there is nothing to say.
 */
export function bayutWhy(row: BayutRow): string | null {
  if (row.source !== "nexus") return null;
  const { bayut, dubizzle } = row.unit.portals;
  const refused = [bayut, dubizzle].find((p) => p.state === "refused");
  if (refused) return `Bayut refused it: ${bayutRefusalLine(refused.message)}`;
  const changed = [bayut, dubizzle].find((p) => p.state === "live" && p.message?.trim());
  if (changed) return `Live, but Bayut refused the last change: ${bayutRefusalLine(changed.message)}`;
  const waiting = [bayut, dubizzle].find((p) => p.state === "pending" && p.message?.trim());
  if (waiting) return `Waiting for Bayut, but Bayut refused the last change: ${bayutRefusalLine(waiting.message)}`;
  if (bayut.state === "failed" || dubizzle.state === "failed") return "Could not reach Bayut. Nexus tries again by itself.";
  return null;
}

// --- My properties (26 Dec 2026) -------------------------------------------------

/** The page's tabs: Add property, All live, Sale, Rent, Not live. */
export type PropertiesTab = "add" | "live" | "sale" | "rent" | "off";

/** ?tab=add and ?tab=off; null otherwise (?purpose= names the live ones). */
export function otherTabFromSearch(search: string): "add" | "off" | null {
  const tab = new URLSearchParams(search).get("tab");
  return tab === "add" || tab === "off" ? tab : null;
}

/** The address of a tab, keeping everything else in it (?business=). */
export function tabAddress(at: { pathname: string; search: string; hash: string }, tab: PropertiesTab): string {
  const params = new URLSearchParams(at.search);
  params.delete("tab");
  params.delete("purpose");
  if (tab === "add" || tab === "off") params.set("tab", tab);
  if (tab === "sale" || tab === "rent") params.set("purpose", tab);
  const q = params.toString();
  return `${at.pathname}${q ? `?${q}` : ""}${at.hash}`;
}

const NOT_LIVE_ORDER: BayutWhere[] = ["refused", "waiting", "draft", "off", "live"];
const rank = (r: BayutRow) => Math.min(NOT_LIVE_ORDER.indexOf(r.bayut), NOT_LIVE_ORDER.indexOf(r.dubizzle));

/** Every open unit that is not in the live list, one never sent to Bayut too: what needs a hand first. */
export function notLiveRows(board: Board, live: LiveListing[], photoSrc: PhotoSrc): BayutRow[] {
  const on = new Set(live.map((l) => l.unitId));
  return board.units
    .filter((u) => !on.has(u.id))
    .map((u) => rowOf(u, photoSrc))
    .sort((a, b) => rank(a) - rank(b) || a.unit.reference.localeCompare(b.unit.reference));
}

/** Why it is not live, in plain words: Bayut's reason when it gave one, else where it stands. */
export function notLiveWhy(row: BayutRow): string {
  const why = bayutWhy(row);
  if (why) return why;
  const { unit } = row;
  const states = [row.bayut, row.dubizzle];
  if (row.source === "bayut") {
    if (unit.bayutImport?.gone) return "It is no longer on Bayut.";
    return states.includes("draft") ? "Still a draft on Bayut." : "Switched off on Bayut.";
  }
  if (unit.pocket?.on) return "Pocket listing: kept off Bayut and dubizzle.";
  if (states.includes("waiting")) return "Sent. Waiting for Bayut to publish it.";
  if (states.includes("draft")) return "Still a draft on Bayut.";
  const portals = [unit.portals.bayut, unit.portals.dubizzle];
  // Bayut's own word on when it took it off (bayut-connection.ts).
  const tookOff = portals.find((p) => p.state === "unpublished" && p.message?.startsWith("Bayut took it off"));
  if (tookOff) return `${tookOff.message}.`;
  if (portals.some((p) => p.state)) return "Taken off Bayut.";
  if (portals.some((p) => p.wanted)) return "Switched on for Bayut, not sent yet. Open the card to see what is missing.";
  return "Not sent to Bayut yet. Open the card to finish it.";
}
