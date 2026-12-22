import { isLawyerLane, LANES } from "./lanes.js";
import { quoteIsLive, QUOTE_EXPIRES_DAYS } from "./rules.js";
import type { LaneId } from "./types.js";

/**
 * The desk's follow-up plan (22 Dec 2026), JurisPrime only. An hourly job asks
 * these rules which follow-up each file is due and makes a task for a person;
 * nothing here ever messages a client (blueprint P1, WhatsApp's 24 hours).
 *
 * ONE OF EACH, THE LATEST ONLY. A kind fires once per file (desk_followups is
 * unique on file and kind). A file found late — the job was down, or it just
 * went live — gets the latest kind it is due, not every earlier one at once, and
 * a kind already fired stops the earlier ones of its plan.
 *
 * WINDOWS. An enquiry is chased for 14 days, a quote until it expires, a
 * delivered file is offered its next service from day 7 to day 30: older files
 * are not dug up the day this went live.
 *
 * PRIVACY. On a legal file (or when the next service is a legal one) the words
 * say "legal enquiry", never the service or the matter. A follow-up about an
 * enquiry or a cross-sell is left out for anyone who opted out; the cross-sell
 * also needs marketing consent. A quote they asked for is service, and stays.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §2
 */

export const FOLLOW_UP_KINDS = ["enquiry_d1", "enquiry_d3", "enquiry_d7", "quote_d3", "quote_d10", "cross_sell"] as const;
export type FollowUpKind = (typeof FOLLOW_UP_KINDS)[number];

/** Each plan in order; a later kind fired stops the earlier ones. */
const ENQUIRY: { kind: FollowUpKind; days: number }[] = [
  { kind: "enquiry_d1", days: 1 },
  { kind: "enquiry_d3", days: 3 },
  { kind: "enquiry_d7", days: 7 },
];
const QUOTE: { kind: FollowUpKind; days: number }[] = [
  { kind: "quote_d3", days: 3 },
  { kind: "quote_d10", days: 10 },
];
const CROSS_SELL_DAYS = 7;
const ENQUIRY_STOP_DAYS = 14;
const CROSS_SELL_STOP_DAYS = 30;

/** Each lane's close that means the client got what they came for. */
export const DELIVERED_CLOSE: Record<LaneId, string> = {
  legal: "completed",
  setup: "completed",
  visa: "completed",
  attestation: "delivered",
  litigation: "resolved",
};

export type FollowUpFacts = {
  lane: LaneId;
  step: string;
  createdAt: string;
  quoteAed: number | null;
  quoteSentAt: string | null;
  paidOn: string | null;
  closedAt: string | null;
  closedReason: string | null;
  clientName: string | null;
  serviceName: string | null;
  /** The file's service's next service, when it has an active one. */
  nextServiceName: string | null;
  nextServiceLane: LaneId | null;
  /** reengagement_opted_out, or opted out of email campaigns. */
  optedOut: boolean;
  marketingConsent: boolean;
  /** The kinds already fired for this file. */
  fired: string[];
};

const DAY_MS = 86_400_000;

/** The latest kind of a plan that is due by `days`, unless it or a later one has fired. */
function latestDue(plan: { kind: FollowUpKind; days: number }[], days: number, fired: string[]): FollowUpKind | null {
  let at = -1;
  plan.forEach((p, i) => {
    if (days >= p.days) at = i;
  });
  if (at < 0) return null;
  return plan.slice(at).some((p) => fired.includes(p.kind)) ? null : plan[at].kind;
}

/** The follow-ups this file is due now, at most one per plan. */
export function dueFollowUps(f: FollowUpFacts, now: Date): FollowUpKind[] {
  const daysSince = (iso: string) => (now.getTime() - new Date(iso).getTime()) / DAY_MS;
  const due: FollowUpKind[] = [];
  if (f.closedAt === null) {
    const age = daysSince(f.createdAt);
    if (f.step === LANES[f.lane].steps[0].id && !f.optedOut && age < ENQUIRY_STOP_DAYS) {
      const kind = latestDue(ENQUIRY, age, f.fired);
      if (kind) due.push(kind);
    }
    // Live: a non-legal lane, at or past its quote step, sent, unpaid and in date.
    if (f.quoteSentAt && quoteIsLive(f, now)) {
      const kind = latestDue(QUOTE, daysSince(f.quoteSentAt), f.fired);
      if (kind) due.push(kind);
    }
  } else if (
    f.closedReason === DELIVERED_CLOSE[f.lane] &&
    f.nextServiceName &&
    f.marketingConsent &&
    !f.optedOut &&
    !f.fired.includes("cross_sell")
  ) {
    const since = daysSince(f.closedAt);
    if (since >= CROSS_SELL_DAYS && since < CROSS_SELL_STOP_DAYS) due.push("cross_sell");
  }
  return due;
}

const WINDOW_NOTE =
  "WhatsApp: your own words reach them only within 24 hours of their last message to us. " +
  "Outside that, call them, or send an approved message.";

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;
/** At most 60 characters of a name, so a title stays a title. */
const short = (name: string | null) => {
  const n = (name ?? "").trim();
  return n ? [...n].slice(0, 60).join("") : "the client";
};
const firstName = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] || "there";

/** A follow-up's task: what to do, the suggested words (plain, never pushy) and the 24-hour rule. */
export function followUpTask(kind: FollowUpKind, f: FollowUpFacts): { title: string; notes: string; priority: "normal" | "high" } {
  const name = short(f.clientName);
  const hi = `Hi ${firstName(f.clientName)}`;
  const legal = isLawyerLane(f.lane);
  // Never the matter on a legal file: the words say "legal enquiry".
  const what = legal ? "your legal enquiry" : f.serviceName ? f.serviceName : "your enquiry";
  const quote = f.quoteAed === null ? "their quote" : `their ${aed(f.quoteAed)} quote`;
  const left = QUOTE_EXPIRES_DAYS - 10;
  const words = (title: string, say: string, priority: "normal" | "high" = "normal") => ({
    title,
    notes: `Suggested words: "${say}"\n\n${WINDOW_NOTE}`,
    priority,
  });
  switch (kind) {
    case "enquiry_d1":
      return words(
        legal ? `Check in with ${name} about their legal enquiry` : `Check in with ${name} — send the ${f.serviceName ? `${f.serviceName} ` : ""}checklist`,
        `${hi}, thank you for getting in touch about ${what}. Here is what we need to get started. Any questions, just reply here.`
      );
    case "enquiry_d3":
      return words(
        `Second follow-up with ${name}${legal ? " (legal enquiry)" : ""}: answer their questions`,
        `${hi}, just checking in. Do you have any questions about ${what}? We are happy to help.`
      );
    case "enquiry_d7":
      return words(
        `Last follow-up with ${name}${legal ? " (legal enquiry)" : ""}, then close as no response`,
        `${hi}, we have not heard back, so we will close this for now. If you would still like help with ${what}, just reply and we will pick it up.`
      );
    case "quote_d3":
      return words(
        `Call ${name} about ${quote}`,
        `${hi}, just checking you received our quote${f.quoteAed === null ? "" : ` of ${aed(f.quoteAed)}`}. Happy to answer any questions.`,
        "high"
      );
    case "quote_d10":
      return words(
        `${name}'s quote expires in ${left} days — last reminder`,
        `${hi}, a friendly reminder that your quote is valid for ${left} more days. Let us know if you would like to go ahead.`,
        "high"
      );
    case "cross_sell": {
      const legalNext = legal || (f.nextServiceLane !== null && isLawyerLane(f.nextServiceLane));
      return legalNext
        ? words(
            `Offer ${name} a follow-up on their legal enquiry`,
            `${hi}, we hope all went well. If there is anything else we can help you with, just reply here.`
          )
        : words(
            `Offer ${f.nextServiceName} to ${name}`,
            `${hi}, we hope all went well with ${what}. Many clients also ask us about ${f.nextServiceName} — would that be useful for you?`
          );
    }
  }
}
