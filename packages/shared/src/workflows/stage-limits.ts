/**
 * REM's pipeline columns (16 Dec 2026): each board column shows its card count
 * and an AED total, and an admin can set a stage limit; a column holding more
 * than its limit turns red. The limits are kept per business (migration 127).
 */
import { boardColumns } from "./board.js";
import type { Workflow } from "./types.js";

/** A column's AED: listings by asking price, buyers by budget; blanks count nothing. */
export function columnAed(
  cards: ReadonlyArray<{ kind: "unit"; priceAed: number | null } | { kind: "deal"; budgetAed: number | null }>
): number {
  return cards.reduce((sum, c) => sum + ((c.kind === "unit" ? c.priceAed : c.budgetAed) ?? 0), 0);
}

/** Over its limit only when it holds more than the limit. */
export function overLimit(count: number, limit: number | null | undefined): boolean {
  return limit != null && count > limit;
}

export const MAX_STAGE_LIMIT = 500;

/** A limit sent by an admin: a step that takes cards, and a whole number 1–500 (empty clears it). */
export function parseStageLimit(
  raw: unknown,
  workflow: Workflow
): { ok: true; value: { step: string; limit: number | null } } | { ok: false; error: string } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const steps = [...boardColumns(workflow, "supply"), ...boardColumns(workflow, "demand")].map((s) => s.id as string);
  if (typeof r.step !== "string" || !steps.includes(r.step)) return { ok: false, error: "Pick a column of the board." };
  if (r.limit === null || r.limit === "" || r.limit === undefined) return { ok: true, value: { step: r.step, limit: null } };
  const n = typeof r.limit === "number" ? r.limit : typeof r.limit === "string" && /^\d+$/.test(r.limit.trim()) ? Number(r.limit) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_STAGE_LIMIT) return { ok: false, error: `A limit is a whole number from 1 to ${MAX_STAGE_LIMIT}.` };
  return { ok: true, value: { step: r.step, limit: n } };
}
