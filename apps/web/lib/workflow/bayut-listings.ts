import type { Board, BoardUnit } from "@nexus/shared";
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

/** Every open unit with a Bayut side, brought-in ones first, then by reference. */
export function bayutRows(board: Board, photoSrc: (unitId: string, photoId: string) => string): BayutRow[] {
  const rows: BayutRow[] = [];
  for (const unit of board.units) {
    if (unit.bayutImport) {
      const box = unit.bayutImport;
      rows.push({
        unit,
        source: "bayut",
        bayut: box.gone ? "off" : fromImport(box.portals.bayut),
        dubizzle: box.gone ? "off" : fromImport(box.portals.dubizzle),
        cover: box.photos[0] ?? null,
      });
      continue;
    }
    const b = unit.portals.bayut;
    const d = unit.portals.dubizzle;
    if (!(b.wanted || d.wanted || b.state || d.state)) continue;
    rows.push({
      unit,
      source: "nexus",
      bayut: fromSync(b.state),
      dubizzle: fromSync(d.state),
      cover: unit.photos[0] ? photoSrc(unit.id, unit.photos[0].id) : null,
    });
  }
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
  if (bayut.state === "failed" || dubizzle.state === "failed") return "Could not reach Bayut — Nexus tries again by itself.";
  return null;
}
