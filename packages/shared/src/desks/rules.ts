import { LANES, isLawyerLane } from "./lanes.js";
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

  const lawyer = LANES[f.lane].lawyer;
  if (lawyer) {
    if (toIdx >= stepIndex(f.lane, lawyer.conflictFrom) && !(f.otherParty && f.conflictCheckedAt)) {
      return "Record the conflict check first: the other party and who checked.";
    }
    if (toIdx >= stepIndex(f.lane, lawyer.engagedFrom) && !(f.engagementSignedOn && f.paidAed != null && f.paidOn)) {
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

/** Whether `step` is `target` or a later step on the lane; false when `target` is not on it. */
export function atOrAfterStep(lane: LaneId, step: string, target: string): boolean {
  const t = stepIndex(lane, target);
  return t >= 0 && stepIndex(lane, step) >= t;
}

/**
 * Whether a client may be told this file's quote (final review, 1 Dec 2026):
 * never on a legal file; only once the file has reached its lane's quote step
 * (a figure typed earlier is a draft), and only while the quote is sent, unpaid
 * and not past QUOTE_EXPIRES_DAYS.
 */
export function quoteIsLive(
  f: { lane: LaneId; step: string; quoteAed: number | null; quoteSentAt: string | null; paidOn: string | null },
  now: Date,
): boolean {
  const { quoteStep } = LANES[f.lane];
  if (isLawyerLane(f.lane) || !quoteStep) return false;
  return atOrAfterStep(f.lane, f.step, quoteStep) && quoteStatus(f, now) === "sent";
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
  if (isLawyerLane(s.lane) && s.feeKind !== "lawyer_sets") {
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
