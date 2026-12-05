import { BAYUT_PORTALS } from "@nexus/shared";
import { bayutImportOf, bayutToken, recordBayutTakeOff } from "@nexus/db";
import type { BayutClient } from "../lib/bayut.js";
import { bayutBudget, type BayutRedis, type Budget } from "../lib/bayut-budget.js";
import { logger } from "../lib/logger.js";

const DEFAULT_RETRY_AFTER = 60;

type Options = { client: BayutClient; budget?: Budget; now?: () => Date; redis?: BayutRedis };

/**
 * "Take off Bayut" on a card brought in from Bayut (5 Dec 2026): Bayut's soft
 * delete (`DELETE /properties/{id}`) on the portals it is live or in draft on,
 * asked at once because a person asked, inside the call budget. The only write
 * Nexus ever makes to a brought-in listing. A 404 means it is already off.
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
  const on = BAYUT_PORTALS.filter((p) => card.portals[p] === "active" || card.portals[p] === "draft");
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
  return { refused: `Bayut did not take it off: ${answer.message}` };
}
