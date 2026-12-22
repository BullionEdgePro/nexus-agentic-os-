import type { Desk, DeskLane, DeskStep, LaneId } from "./types.js";

const steps = (rows: [string, string, string][]): DeskStep[] =>
  rows.map(([id, name, plain]) => ({ id, name, plain }));

const PAID = "Payment received; we will collect your documents next.";
const QUOTE = "Your quote has been sent and is waiting for payment.";
const ENQUIRY = "We have your enquiry.";
const DOCS = "We are collecting and checking your documents.";

export const LANES: Record<LaneId, DeskLane> = {
  legal: {
    id: "legal",
    name: "Legal consultation",
    steps: steps([
      ["L1", "Enquiry", "We have your enquiry and a lawyer will review it."],
      ["L2", "Facts taken", "A lawyer is reviewing the details you shared."],
      ["L3", "Conflict check", "We are running our standard conflict check."],
      ["L4", "Consultation booked", "Your consultation is booked."],
      ["L5", "Consultation held", "Your consultation has taken place; the engagement letter comes next."],
      ["L6", "Engaged", "You are engaged with us; your lawyer will be in touch."],
      ["L7", "Matter in progress", "Your matter is in progress with your lawyer."],
    ]),
    closes: [
      { id: "completed", name: "Completed" },
      { id: "passed_to_abr", name: "Passed to ABR (court)" },
      { id: "not_engaged", name: "Not engaged" },
      { id: "conflict", name: "Conflict found" },
      { id: "no_response", name: "No response" },
    ],
    quoteStep: null,
    paidStep: null,
    lawyer: { conflictFrom: "L4", engagedFrom: "L6" },
  },
  setup: {
    id: "setup",
    name: "Business setup",
    steps: steps([
      ["B1", "Enquiry", ENQUIRY],
      ["B2", "Requirements", "We are working out your company setup requirements."],
      ["B3", "Quote sent", QUOTE],
      ["B4", "Paid", PAID],
      ["B5", "Documents", DOCS],
      ["B6", "Licence in process", "Your licence application is in process."],
      ["B7", "Licence issued", "Your licence has been issued."],
    ]),
    closes: [
      { id: "completed", name: "Completed" },
      { id: "lost", name: "Lost" },
      { id: "no_response", name: "No response" },
    ],
    quoteStep: "B3",
    paidStep: "B4",
    lawyer: null,
  },
  visa: {
    id: "visa",
    name: "Visa services",
    steps: steps([
      ["V1", "Enquiry", ENQUIRY],
      ["V2", "Eligibility", "We are checking eligibility for your visa."],
      ["V3", "Quote sent", QUOTE],
      ["V4", "Paid", PAID],
      ["V5", "Documents", DOCS],
      ["V6", "Applied", "Your visa application has been submitted."],
      ["V7", "Issued", "Your visa has been issued."],
    ]),
    closes: [
      { id: "completed", name: "Completed" },
      { id: "refused", name: "Visa refused" },
      { id: "lost", name: "Lost" },
      { id: "no_response", name: "No response" },
    ],
    quoteStep: "V3",
    paidStep: "V4",
    lawyer: null,
  },
  attestation: {
    id: "attestation",
    name: "Attestation & true copy",
    steps: steps([
      ["A1", "Enquiry", ENQUIRY],
      ["A2", "Quote sent", QUOTE],
      ["A3", "Paid", PAID],
      ["A4", "Documents in", "We have received your documents."],
      ["A5", "In attestation", "Your documents are being attested."],
      ["A6", "Ready", "Your documents are ready for collection."],
    ]),
    closes: [
      { id: "delivered", name: "Delivered" },
      { id: "lost", name: "Lost" },
      { id: "no_response", name: "No response" },
    ],
    quoteStep: "A2",
    paidStep: "A3",
    lawyer: null,
  },
  // ABR Advocates' court work (20 Dec 2026), in the steps its website gives: a
  // free, confidential review; the strategy; representation before the courts.
  litigation: {
    id: "litigation",
    name: "Litigation",
    steps: steps([
      ["C1", "Enquiry", "We have your enquiry and a lawyer will review it."],
      ["C2", "Free review", "A lawyer is giving your matter a free, confidential review."],
      ["C3", "Conflict check", "We are running our standard conflict check."],
      ["C4", "Strategy", "Your lawyer is reviewing the evidence and preparing the plan for your case."],
      ["C5", "Engaged", "You are engaged with us; your lawyer will prepare the power of attorney."],
      ["C6", "Filed", "Your case has been filed."],
      ["C7", "Before the court", "Your case is before the court; your lawyer will update you after each hearing."],
    ]),
    closes: [
      { id: "resolved", name: "Resolved" },
      { id: "settled", name: "Settled" },
      { id: "not_engaged", name: "Not engaged" },
      { id: "conflict", name: "Conflict found" },
      { id: "no_response", name: "No response" },
    ],
    quoteStep: null,
    paidStep: null,
    lawyer: { conflictFrom: "C4", engagedFrom: "C5" },
  },
};

/** Whether a lawyer runs this lane: its fee is the lawyer's, and its gates are the conflict check and the engagement. */
export function isLawyerLane(lane: LaneId): boolean {
  return LANES[lane]?.lawyer != null;
}

/** Which businesses have a client desk, and which lanes each one runs. */
const REGISTRY: Record<string, Desk> = {
  "juris-prime-legal": {
    slug: "juris-prime-legal",
    lanes: [LANES.legal, LANES.setup, LANES.visa],
  },
  "juris-prime": {
    slug: "juris-prime",
    lanes: [LANES.attestation],
  },
  // ABR Advocates (20 Dec 2026, the owner: "Yes, add the Desk"). A firm of its
  // own: not in the JurisPrime family below.
  abr: {
    slug: "abr",
    lanes: [LANES.litigation],
  },
};

/** The two JurisPrime businesses share one client's files; every other desk stands alone. */
const JURISPRIME_FAMILY: readonly string[] = ["juris-prime-legal", "juris-prime"];

export const BUSINESSES_WITH_DESK: readonly string[] = Object.keys(REGISTRY);

export function deskFor(slug: string): Desk | null {
  return REGISTRY[slug] ?? null;
}

/**
 * The businesses whose files a client's status reads together: the two
 * JurisPrime businesses share one client; any other desk (ABR) is its own
 * family; a business with no desk has none.
 */
export function deskFamily(slug: string): string[] {
  if (!REGISTRY[slug]) return [];
  return JURISPRIME_FAMILY.includes(slug) ? [...JURISPRIME_FAMILY] : [slug];
}

/**
 * Whether this business is one of the two JurisPrime businesses (22 Dec 2026):
 * the growth pieces (follow-ups, conflict search, Tell the client) run for
 * these alone; ABR and every other business stay as they were.
 */
export function inJurisPrimeFamily(slug: string): boolean {
  return JURISPRIME_FAMILY.includes(slug);
}

/** The family business whose desk runs this lane, or null when `slug` has no desk. */
export function businessForLane(slug: string, lane: LaneId): string | null {
  for (const b of deskFamily(slug)) {
    if (REGISTRY[b]?.lanes.some((l) => l.id === lane)) return b;
  }
  return null;
}
