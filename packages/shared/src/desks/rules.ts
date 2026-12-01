import { LANES } from "./lanes.js";
import type { DeskService, FileFacts, LaneId } from "./types.js";

export const STUCK_DAYS = 7;
export const QUOTE_EXPIRES_DAYS = 14;

const DAY_MS = 86_400_000;

function stepIndex(lane: LaneId, step: string): number {
  return LANES[lane].steps.findIndex((s) => s.id === step);
}

/** Why a file cannot move to `to`, in plain words, or null when it can. */
export function moveProblem(f: FileFacts, to: string): string | null {
  if (f.closedAt) return "This file is closed.";
  const toIdx = stepIndex(f.lane, to);
  if (toIdx < 0) return "That step is not on this lane.";
  const fromIdx = stepIndex(f.lane, f.step);
  if (toIdx === fromIdx) return "The file is already on that step.";
  if (toIdx < fromIdx) return null; // moving back is always allowed

  if (f.lane === "legal") {
    if (toIdx >= stepIndex("legal", "L4") && !(f.otherParty && f.conflictCheckedAt)) {
      return "Record the conflict check first: the other party and who checked.";
    }
    if (toIdx >= stepIndex("legal", "L6") && !(f.engagementSignedOn && f.paidAed != null && f.paidOn)) {
      return "Record the signed engagement and the payment first.";
    }
    return null;
  }

  const { quoteStep, paidStep } = LANES[f.lane];
  if (quoteStep && toIdx >= stepIndex(f.lane, quoteStep) && f.quoteAed == null) {
    return "Add the quote amount first.";
  }
  if (paidStep && toIdx >= stepIndex(f.lane, paidStep) && !(f.paidAed != null && f.paidOn)) {
    return "Record the payment first.";
  }
  return null;
}

export function closeProblem(lane: LaneId, reason: string): string | null {
  return LANES[lane].closes.some((c) => c.id === reason) ? null : "That is not a way to close this lane.";
}

export function quoteStatus(
  f: { quoteAed: number | null; quoteSentAt: string | null; paidOn: string | null },
  now: Date,
): "none" | "sent" | "expired" | "paid" {
  if (f.paidOn) return "paid";
  if (f.quoteAed == null || !f.quoteSentAt) return "none";
  const days = (now.getTime() - new Date(f.quoteSentAt).getTime()) / DAY_MS;
  return days > QUOTE_EXPIRES_DAYS ? "expired" : "sent";
}

export function isStuck(f: { inStepSince: string; closedAt: string | null }, now: Date): boolean {
  if (f.closedAt) return false;
  return (now.getTime() - new Date(f.inStepSince).getTime()) / DAY_MS >= STUCK_DAYS;
}

export function missingDocuments(required: string[], received: string[]): string[] {
  const have = new Set(received.map((d) => d.trim().toLowerCase()));
  return required.filter((d) => !have.has(d.trim().toLowerCase()));
}

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;

export function formatFee(s: Pick<DeskService, "feeKind" | "feeFromAed" | "feeToAed">): string | null {
  if (s.feeKind === "fixed" && s.feeFromAed != null) return aed(s.feeFromAed);
  if (s.feeKind === "range" && s.feeFromAed != null && s.feeToAed != null) {
    return `${aed(s.feeFromAed)} to ${aed(s.feeToAed)}`;
  }
  return null;
}

export function serviceProblem(
  s: Pick<DeskService, "lane" | "feeKind" | "feeFromAed" | "feeToAed">,
): string | null {
  if (s.lane === "legal" && s.feeKind !== "lawyer_sets") {
    return "A lawyer sets legal fees; legal services take no fee.";
  }
  if (s.feeKind === "fixed" && (s.feeFromAed == null || s.feeToAed != null)) {
    return "A fixed fee needs one amount.";
  }
  if (s.feeKind === "range" && (s.feeFromAed == null || s.feeToAed == null || s.feeToAed < s.feeFromAed)) {
    return "A range needs a from and a to amount, from the lower.";
  }
  if ((s.feeKind === "lawyer_sets" || s.feeKind === "staff_confirms") && (s.feeFromAed != null || s.feeToAed != null)) {
    return "This fee kind takes no amount.";
  }
  return null;
}
