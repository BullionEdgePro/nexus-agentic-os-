import {
  bayutBusinesses,
  bayutHistoryCursor,
  bayutToken,
  captureBayutEnquiries,
  saveBayutHistoryCursor,
  type BayutHistoryChannel,
  type BayutHistoryCursor,
} from "@nexus/db";
import { bayutEnquiriesFrom, readBayutEnquiry, type BayutEnquiry } from "@nexus/shared";
import type { BayutClient } from "../lib/bayut.js";
import { bayutBudget, bayutRedis, type BayutRedis, type Budget } from "../lib/bayut-budget.js";
import { logger } from "../lib/logger.js";

/**
 * Past Bayut leads (17 Dec 2026). The owner: "make also the staff all previous
 * leads from their bayut account ... came into nexus sfs international".
 *
 * The live read (bayut-enquiries.ts) asks only since yesterday. This walks
 * back from the day before that, one calendar month at a time, each channel
 * and every page, at most CALLS_PER_TURN calls a business every ten minutes —
 * well inside Bayut's 40 a minute, so the listing sync never waits. It stops
 * after twelve empty months in a row, or at FLOOR. Where it got to is kept
 * (bayut_lead_history), so a stop, a refused token or a deploy loses nothing.
 *
 * What it brings in is marked from_history and keeps its Bayut date, goes to
 * the member of staff who got it on Bayut (see captureBayutEnquiries), and is
 * never pushed, passed on, followed up, or counted as needing someone.
 */

const CHANNELS: BayutHistoryChannel[] = ["email", "whatsapp", "phone"];
const CALLS_PER_TURN = 15;
const EVERY_SECONDS = 600;
const EMPTY_MONTHS_TO_STOP = 12;
const FLOOR = "2018-01-01";
const DEFAULT_RETRY_AFTER = 60;

type Options = {
  client: Pick<BayutClient, "leads">;
  budget?: Budget;
  redis?: BayutRedis;
  now?: () => Date;
  /** Never called: past leads push nobody. Accepted so the cycle can pass one set of options. */
  notify?: unknown;
};

const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;

/** The walk's next place once a channel's pages are read. */
function nextChannel(c: BayutHistoryCursor, from: string, now: Date): BayutHistoryCursor {
  const i = CHANNELS.indexOf(c.channel);
  if (i < CHANNELS.length - 1) return { ...c, channel: CHANNELS[i + 1]!, page: 1 };
  const emptyWindows = c.windowFound === 0 ? c.emptyWindows + 1 : 0;
  const nextTo = dayBefore(from);
  const done = emptyWindows >= EMPTY_MONTHS_TO_STOP || nextTo < FLOOR;
  return { ...c, channel: "email", page: 1, windowFound: 0, emptyWindows, nextTo, doneAt: done ? now.toISOString() : null };
}

export async function runBayutHistory(opts: Options): Promise<{ businesses: number; imported: number }> {
  const result = { businesses: 0, imported: 0 };
  for (const business of await bayutBusinesses()) {
    try {
      const got = await walkBusiness(business, opts);
      if (got === null) continue;
      result.businesses += 1;
      result.imported += got;
    } catch (err) {
      logger.warn({ organizationId: business.organizationId, err: err instanceof Error ? err.message : String(err) }, "Could not read past Bayut leads — tried again next cycle");
    }
  }
  return result;
}

/** Null when it was not this business's turn, or its past leads are all in. */
async function walkBusiness(business: { organizationId: string; timezone: string }, opts: Options): Promise<number | null> {
  const { organizationId, timezone } = business;
  const held = await bayutToken(organizationId);
  if (!held || held.agencyId === null) return null;
  const now = opts.now?.() ?? new Date();
  let c = await bayutHistoryCursor(organizationId, dayBefore(bayutEnquiriesFrom(now, timezone)));
  if (c.doneAt) return null;
  const budget = opts.budget ?? bayutBudget({ redis: opts.redis, now: opts.now });
  if (await budget.paused(organizationId)) return null;
  const turn = await bayutRedis({ redis: opts.redis })
    .set(`bayut-history:${organizationId}`, "1", "EX", EVERY_SECONDS, "NX")
    .catch(() => null);
  if (turn !== "OK") return null;

  let imported = 0;
  for (let call = 0; call < CALLS_PER_TURN && !c.doneAt; call += 1) {
    if (!(await budget.take(organizationId, 1))) break;
    const from = monthStart(c.nextTo) < FLOOR ? FLOOR : monthStart(c.nextTo);
    const answer = await opts.client.leads(held.token, held.agencyId, from, c.channel, c.page, c.nextTo);
    if (!answer.ok) {
      if (answer.kind === "token-refused") {
        await saveBayutHistoryCursor(organizationId, { ...c, lastError: "Bayut refused the token" });
        break;
      }
      if (answer.kind === "rate-limited") {
        await budget.pause(organizationId, answer.retryAfter ?? DEFAULT_RETRY_AFTER);
        break;
      }
      // This channel cannot be read for this month: note why and go on with the rest.
      c = { ...nextChannel(c, from, now), lastError: answer.message };
      await saveBayutHistoryCursor(organizationId, c);
      continue;
    }
    const found: BayutEnquiry[] = [];
    for (const raw of answer.data.items) {
      const e = readBayutEnquiry(raw);
      if (e) found.push({ ...e, channel: e.channel ?? c.channel });
    }
    const kept = found.length ? await captureBayutEnquiries(organizationId, found, { history: true }) : [];
    imported += kept.length;
    c = { ...c, windowFound: c.windowFound + answer.data.items.length, imported: c.imported + kept.length, lastError: null };
    c = answer.data.next ? { ...c, page: c.page + 1 } : nextChannel(c, from, now);
    await saveBayutHistoryCursor(organizationId, c);
  }
  if (imported > 0) logger.info({ organizationId, imported, reached: c.nextTo }, "Past Bayut leads brought in");
  return imported;
}
