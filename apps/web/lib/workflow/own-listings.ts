import type { BoardUnit } from "@nexus/shared";

/**
 * Staff see only the properties they list (5 Dec 2026). A deal may still have
 * been offered a unit another agent lists: the deal says how many, so nobody
 * thinks the offer was lost.
 */
export function offeredElsewhere(unitIds: string[], visible: BoardUnit[]): number {
  const seen = new Set(visible.map((u) => u.id));
  return unitIds.filter((id) => !seen.has(id)).length;
}
