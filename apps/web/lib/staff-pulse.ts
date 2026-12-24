import type { StaffNow } from "@nexus/shared";
import { keptFigures } from "./kept-figures";

/**
 * What the Staff activity tab in the header shows (24 Dec 2026): how many people
 * did something in the last 24 hours, and the beat of all of them together.
 */
export type StaffPulseNow = StaffNow & { readAt: number };
export const STAFF_EVENT = "nexus:staff-now";
export const STAFF_KEY = "nexus.staffNow";
/** Where the figure of all businesses together is kept. */
export const EVERY_BUSINESS = "*";

const isNow = (value: unknown): value is StaffPulseNow => {
  const v = value as StaffPulseNow | null;
  return Number.isFinite(v?.active) && Number.isFinite(v?.staff) && Number.isFinite(v?.pieces) && Number.isFinite(v?.readAt) && Array.isArray(v?.beats) && v.beats.length === 24 && v.beats.every(Number.isFinite);
};
export const staffFigures = keptFigures(STAFF_KEY, STAFF_EVENT, isNow);

export const staffWords = (p: Pick<StaffNow, "active">): { tone: "good" | "quiet"; text: string } => ({ tone: p.active ? "good" : "quiet", text: `${p.active} active` });

/** For whoever points at the tab. */
export function staffTitle(p: StaffNow): string {
  if (!p.staff) return "No staff in Nexus yet";
  const pieces = `${p.pieces.toLocaleString("en-US")} ${p.pieces === 1 ? "piece" : "pieces"} of work`;
  return `${p.active} of ${p.staff} ${p.staff === 1 ? "person" : "people"} did ${pieces} in the last 24 hours`;
}
