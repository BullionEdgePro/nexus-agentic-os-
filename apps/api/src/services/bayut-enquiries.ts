import { bayutBusinesses, bayutToken, captureBayutEnquiries, listEmployees, tieBayutLeads, type CapturedEnquiry } from "@nexus/db";
import { bayutEnquiriesFrom, readBayutEnquiry, type BayutEnquiry, type BayutEnquiryChannel } from "@nexus/shared";
import type { BayutClient } from "../lib/bayut.js";
import { bayutBudget, bayutRedis, type BayutRedis, type Budget } from "../lib/bayut-budget.js";
import { logger } from "../lib/logger.js";
import { notifyNewLead } from "./push-dispatcher.js";

/**
 * Bayut enquiries become leads (16 Dec 2026, listing plus). On the Bayut
 * cycle, every ten minutes at most for each business, Nexus reads the buyer
 * and tenant enquiries on its listings — email, WhatsApp and phone, since
 * yesterday in the business's own time zone — inside the same call budget as
 * the listing sync. Each new one becomes a lead (with the listing's agent
 * first, see `captureBayutEnquiries`) and that agent gets a push. One that
 * names nobody is never given to just anyone (26 Dec 2026): the business's
 * admins are told, and it goes to its agent by itself once Nexus knows them.
 *
 * Kept apart from the listing sync on purpose: a channel Bayut cannot answer
 * stops only that channel, a refused token or a 429 stops only this business's
 * enquiries for this run, and nothing here can hold back a take-down.
 *
 * Spec: docs/superpowers/specs/2026-12-16-listing-plus-design.md
 */

const CHANNELS: BayutEnquiryChannel[] = ["email", "whatsapp", "phone"];
const PAGES_MAX = 5;
const EVERY_SECONDS = 600;
const DEFAULT_RETRY_AFTER = 60;
const CHANNEL_WORDS: Record<BayutEnquiryChannel, string> = { email: "email", whatsapp: "WhatsApp", phone: "phone call" };

type Options = {
  client: Pick<BayutClient, "leads">;
  budget?: Budget;
  redis?: BayutRedis;
  now?: () => Date;
  notify?: (employeeId: string, text: string) => Promise<void>;
};

class StopBusiness extends Error {}

export async function runBayutEnquiries(opts: Options): Promise<{ businesses: number; leads: number }> {
  const result = { businesses: 0, leads: 0 };
  for (const business of await bayutBusinesses()) {
    try {
      const got = await readBusiness(business, opts);
      if (got === null) continue;
      result.businesses += 1;
      result.leads += got;
    } catch (err) {
      logger.warn({ organizationId: business.organizationId, err: err instanceof Error ? err.message : String(err) }, "Could not read Bayut enquiries — tried again next cycle");
    }
  }
  return result;
}

/** Null when it was not this business's turn (read under ten minutes ago, or Bayut asked to wait). */
async function readBusiness(business: { organizationId: string; timezone: string }, opts: Options): Promise<number | null> {
  const { organizationId, timezone } = business;
  const held = await bayutToken(organizationId);
  if (!held || held.agencyId === null) return null;
  const budget = opts.budget ?? bayutBudget({ redis: opts.redis, now: opts.now });
  if (await budget.paused(organizationId)) return null;
  // One reader at a time, once in ten minutes. Redis down: skip rather than ask Bayut every cycle.
  const turn = await bayutRedis({ redis: opts.redis })
    .set(`bayut-enquiries:${organizationId}`, "1", "EX", EVERY_SECONDS, "NX")
    .catch(() => null);
  if (turn !== "OK") return null;

  const now = opts.now?.() ?? new Date();
  const from = bayutEnquiriesFrom(now, timezone);
  const found: BayutEnquiry[] = [];
  try {
    for (const channel of CHANNELS) {
      for (let page = 1; page <= PAGES_MAX; page += 1) {
        if (!(await budget.take(organizationId, 1))) throw new StopBusiness("the call budget for this minute is spent");
        const answer = await opts.client.leads(held.token, held.agencyId, from, channel, page);
        if (!answer.ok) {
          if (answer.kind === "token-refused") throw new StopBusiness("Bayut refused the token");
          if (answer.kind === "rate-limited") {
            await budget.pause(organizationId, answer.retryAfter ?? DEFAULT_RETRY_AFTER);
            throw new StopBusiness("Bayut asked Nexus to wait (429)");
          }
          logger.info({ organizationId, channel, why: answer.message }, "Bayut enquiries: this channel could not be read — the others go on");
          break;
        }
        for (const raw of answer.data.items) {
          const e = readBayutEnquiry(raw);
          if (e) found.push({ ...e, channel: e.channel ?? channel });
        }
        if (!answer.data.next) break;
      }
    }
  } catch (err) {
    if (!(err instanceof StopBusiness)) throw err;
    logger.info({ organizationId, why: err.message }, "Bayut enquiries stopped for this business — what was read is kept");
  }
  const kept = found.length ? await captureBayutEnquiries(organizationId, found) : [];
  const notify = opts.notify ?? notifyNewLead;
  const admins = kept.some((l) => !l.assignedTo) ? (await listEmployees(organizationId)).filter((e) => e.isActive && e.businessAdmin).map((e) => e.id) : [];
  for (const lead of kept) {
    for (const to of lead.assignedTo ? [lead.assignedTo.id] : admins) {
      await notify(to, pushText(lead)).catch((err: unknown) =>
        logger.warn({ organizationId, err: err instanceof Error ? err.message : String(err) }, "Could not push a new Bayut lead")
      );
    }
  }
  const tied = await tieBayutLeads(organizationId);
  if (tied > 0) logger.info({ organizationId, tied }, "Bayut leads nobody had went to their own agents");
  return kept.length;
}

function pushText(lead: CapturedEnquiry): string {
  const about = lead.unitTitle ? ` — ${lead.unitTitle}` : "";
  const how = lead.channel ? ` (${CHANNEL_WORDS[lead.channel]})` : "";
  if (!lead.assignedTo) return `New Bayut lead with no agent: ${lead.name}${about}${how}. Give it to the right person.`;
  return `New Bayut lead: ${lead.name}${about}${how}${lead.returningCustomer ? ", returning customer" : ""}`;
}
