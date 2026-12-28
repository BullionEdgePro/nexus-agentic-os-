import { BAYUT_PORTALS, onBayut } from "@nexus/shared";
import { bayutImportOf, bayutToken, permitOnBayutElsewhere, recordBayutPutBack, recordBayutTakeOff, recordBayutTakeOffProblem } from "@nexus/db";
import type { BayutClient } from "../lib/bayut.js";
import { bayutBudget, type BayutRedis, type Budget } from "../lib/bayut-budget.js";
import { logger } from "../lib/logger.js";

const DEFAULT_RETRY_AFTER = 60;

type Options = { client: BayutClient; budget?: Budget; now?: () => Date; redis?: BayutRedis };

/**
 * "Take off Bayut" on a card brought in from Bayut (5 Dec 2026): Bayut's soft
 * delete (`DELETE /properties/{id}`) on the portals it is live or in draft on,
 * asked because a person asked — with the button, or by closing the card (28 Dec
 * 2026, by the sync) — inside the call budget. Besides Put back, the only write
 * Nexus makes to a brought-in listing. A 404 means it is already off.
 * Bayut's refusal comes back in Bayut's words, and nothing is recorded.
 */
export async function takeOffBayut(
  organizationId: string,
  unitId: string,
  opts: Options
): Promise<{ ok: true } | { refused: string }> {
  const card = await bayutImportOf(organizationId, unitId);
  if (!card) return { refused: "That card was not brought in from Bayut." };
  const held = await bayutToken(organizationId);
  if (!held || held.agencyId === null) return { refused: "Bayut is not connected. An admin connects it in Portal settings." };
  const on = BAYUT_PORTALS.filter((p) => onBayut(card.portals[p]));
  const portals = on.length > 0 ? on : [...BAYUT_PORTALS];
  const budget = opts.budget ?? bayutBudget({ redis: opts.redis, now: opts.now });
  const wait = { refused: "Nexus has used this minute's Bayut calls. Try again in a minute." };
  if ((await budget.paused(organizationId)) || !(await budget.take(organizationId, 1))) return wait;
  const answer = await opts.client.remove(held.token, card.bayutId, portals);
  if (answer.ok || answer.notFound) {
    await recordBayutTakeOff(organizationId, unitId, card.bayutId, portals, opts.now?.() ?? new Date());
    logger.info({ organizationId, unitId, portals }, "A brought-in listing was taken off Bayut from Nexus");
    return { ok: true };
  }
  if (answer.kind === "rate-limited") {
    await budget.pause(organizationId, answer.retryAfter ?? DEFAULT_RETRY_AFTER);
    return wait;
  }
  if (answer.kind === "token-refused") return { refused: "Bayut refused the token. An admin checks it in Portal settings." };
  if (answer.kind === "unreachable") return { refused: "Bayut could not be reached. Try again in a minute." };
  // Kept on a closed card, so staff see why it is still there; the sync asks again later.
  await recordBayutTakeOffProblem(organizationId, unitId, card.bayutId, answer.message, opts.now?.() ?? new Date());
  return { refused: `Bayut did not take it off: ${answer.message}` };
}

/** On Bayut now, or on its way there: nothing to put back. */
const ON_BAYUT = ["active", "draft", "pending"];

/**
 * "Put back on Bayut" (10 Dec 2026): a listing brought in from Bayut that is off
 * Bayut (taken off from Nexus, or deactivated) is published again on the same
 * Bayut listing (`POST /properties/{id}/products/attach`), asked because a
 * person asked. It uses Bayut credits, as any publish does. On the
 * Exposure-based plan Bayut refuses both portals at once and carries dubizzle
 * with Bayut alone, so Bayut alone is asked then. Bayut checks it again, permit
 * included, before it shows.
 */
export async function putBackOnBayut(
  organizationId: string,
  unitId: string,
  opts: Options
): Promise<{ ok: true } | { refused: string }> {
  const card = await bayutImportOf(organizationId, unitId);
  if (!card) return { refused: "That card was not brought in from Bayut." };
  if (BAYUT_PORTALS.some((p) => ON_BAYUT.includes(card.portals[p] ?? ""))) return { refused: "It is already on Bayut." };
  // 10 Dec 2026, live: staff had re-listed these as new units on the same permits.
  const holder = card.permit ? await permitOnBayutElsewhere(organizationId, unitId, card.permit) : null;
  if (holder) {
    return { refused: `Permit ${card.permit} is already on Bayut for "${holder}". Bayut keeps one listing per DLD permit: take that one off first if this one should show instead.` };
  }
  const held = await bayutToken(organizationId);
  if (!held || held.agencyId === null) return { refused: "Bayut is not connected. An admin connects it in Portal settings." };
  const budget = opts.budget ?? bayutBudget({ redis: opts.redis, now: opts.now });
  const wait = { refused: "Nexus has used this minute's Bayut calls. Try again in a minute." };
  if ((await budget.paused(organizationId)) || !(await budget.take(organizationId, 2))) return wait;
  let answer = await opts.client.publish(held.token, card.bayutId, [...BAYUT_PORTALS]);
  if (!answer.ok && answer.kind === "refused" && /exposure/i.test(answer.message)) {
    answer = await opts.client.publish(held.token, card.bayutId, ["bayut"]);
  }
  if (answer.ok) {
    await recordBayutPutBack(organizationId, unitId, card.bayutId, [...BAYUT_PORTALS], opts.now?.() ?? new Date());
    logger.info({ organizationId, unitId }, "A brought-in listing was put back on Bayut from Nexus");
    return { ok: true };
  }
  if (answer.kind === "rate-limited") {
    await budget.pause(organizationId, answer.retryAfter ?? DEFAULT_RETRY_AFTER);
    return wait;
  }
  if (answer.kind === "token-refused") return { refused: "Bayut refused the token. An admin checks it in Portal settings." };
  if (answer.kind === "unreachable") return { refused: "Bayut could not be reached. Try again in a minute." };
  return { refused: `Bayut did not put it back: ${answer.message}` };
}
