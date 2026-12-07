import type { ConversationSource } from "@nexus/shared";
import { sourceLabel } from "./chat-source";

/**
 * Where a customer came from, in one line for their record (7 Dec 2026):
 * "Came from Bayut · SFS-1023 · 3 Dec". The day is Dubai's, where SFS works,
 * whatever the browser's clock says.
 */
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dubai" });

export function cameFromLine(source: ConversationSource, unitRef: string | null, firstWroteAt: string): string {
  const detail = source.detail?.trim() || null;
  let phrase: string;
  switch (source.kind) {
    case "bayut":
    case "dubizzle":
    case "property_finder":
      phrase = unitRef ? `${sourceLabel(source.kind)} · ${unitRef}` : sourceLabel(source.kind);
      break;
    case "ad":
      phrase = detail ? `a Meta ad · ${detail}` : "a Meta ad";
      break;
    case "campaign":
      phrase = detail ? `a campaign · ${detail}` : "a campaign";
      break;
    case "staff_link":
      phrase = detail ? `${detail}'s link` : "a staff link";
      break;
    case "staff_number":
      phrase = detail ? `${detail}'s number` : "a staff number";
      break;
    default:
      phrase = sourceLabel(source.kind);
  }
  const day = DAY.format(new Date(firstWroteAt));
  return `Came from ${phrase} · ${day}`;
}

/**
 * "Follow-up in 20h" / "Follow-up overdue 2h". A follow-up is usually in the
 * future, so the list's "ago" wording read "Follow-up 0m ago" for one due
 * tomorrow (found in the preview, 7 Dec 2026).
 */
export function followUpLine(iso: string, now: number = Date.now()): { text: string; late: boolean } {
  const diff = new Date(iso).getTime() - now;
  const late = diff < 0;
  const minutes = Math.max(1, Math.round(Math.abs(diff) / 60000));
  const hours = Math.round(minutes / 60);
  const span = minutes < 60 ? `${minutes}m` : hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
  return { text: late ? `Follow-up overdue ${span}` : `Follow-up in ${span}`, late };
}
