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
  },
};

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
};

export const BUSINESSES_WITH_DESK: readonly string[] = Object.keys(REGISTRY);

export function deskFor(slug: string): Desk | null {
  return REGISTRY[slug] ?? null;
}

/** The two JurisPrime businesses share one client; any other business has no family. */
export function deskFamily(slug: string): string[] {
  return REGISTRY[slug] ? ["juris-prime-legal", "juris-prime"] : [];
}

/** The family business whose desk runs this lane, or null when `slug` has no desk. */
export function businessForLane(slug: string, lane: LaneId): string | null {
  for (const b of deskFamily(slug)) {
    if (REGISTRY[b]?.lanes.some((l) => l.id === lane)) return b;
  }
  return null;
}
