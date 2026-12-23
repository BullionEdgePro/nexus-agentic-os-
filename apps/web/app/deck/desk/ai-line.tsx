"use client";

import type { ReactNode } from "react";
import { LANES, type LaneId } from "@nexus/shared";
import type { AiDeskActionRow } from "@/lib/api";
import { aed } from "../workflow/board/board-card";
import { DESK_TIMEZONE } from "./file-card";

/**
 * One AI desk manager action in words (23 Dec 2026), for the dashboard card and
 * a client file's window alike. What was only watched reads "Would do", and a
 * quote or notice that was held says it was not sent, and why.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */

const BADGE: Record<AiDeskActionRow["result"], [string, string]> = {
  done: ["Done", "closed"],
  watched: ["Would do", "soon"],
  refused: ["Refused", "moved"],
  failed: ["Failed", "late"],
  handed: ["For a person", "chat"],
};

const text = (v: unknown) => (typeof v === "string" && v ? v : null);

/** What the AI did, or picked, in a few words. */
export function aiActionWords(a: AiDeskActionRow, lane: LaneId | null = a.lane): string {
  const rules = lane ? LANES[lane] : null;
  const to = text(a.input.to);
  const closeReason = text(a.input.closeReason);
  const quote = typeof a.input.quoteAed === "number" ? a.input.quoteAed : null;
  switch (a.action) {
    case "assign":
      return "Assign the file";
    case "move":
      return to ? `Move to ${rules?.steps.find((s) => s.id === to)?.name ?? to}` : "Move the file";
    case "close":
      return closeReason ? `Close as ${rules?.closes.find((c) => c.id === closeReason)?.name ?? closeReason}` : "Close the file";
    case "set_facts":
      return "Record file facts";
    case "conflict_decision": {
      const found = text(a.input.decision);
      return found ? `Conflict check: ${found}` : "Conflict check";
    }
    case "send_quote":
      if (a.result !== "done" || quote === null) return "Send a quote";
      return `Quote of ${aed(quote)} put on the file${a.input.sent === false ? "" : " and sent"}`;
    case "message_client":
      return "Message to the client";
    case "hand_to_person":
      return "Hand to a person";
    default:
      return "Wait";
  }
}

/** The extra line: what was not sent and why, or the words that went (or would go). */
function sendLine(a: AiDeskActionRow): string | null {
  const notice = a.input.heldNotice as { heldWhy?: string } | undefined;
  if (notice) return `Client not told: ${notice.heldWhy ?? "the notice was not sent."}`;
  if (a.input.sent === false) return `Not sent: ${text(a.input.heldWhy) ?? "the message was held."}`;
  const message = text(a.input.message);
  if (a.action === "message_client" && message) {
    if (a.result === "watched") return `Would send: “${message}”`;
    if (a.result === "done") return `Sent: “${message}”`;
  }
  if (a.action === "close" && a.result === "done" && a.input.messageKind) return "The client was told.";
  return null;
}

export const aiTime = (iso: string, withDay = false) =>
  new Date(iso).toLocaleString("en-GB", {
    ...(withDay ? { day: "numeric", month: "short" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    timeZone: DESK_TIMEZONE,
  });

export function AiLine({
  action: a,
  lane,
  who,
  when,
  error,
  children,
}: {
  action: AiDeskActionRow;
  lane?: LaneId;
  /** The client, where the list spans files. */
  who?: ReactNode;
  when: string;
  /** Why the last Undo was refused, in the server's words. */
  error?: string;
  /** The Undo button, where this person may press it. */
  children?: ReactNode;
}) {
  const [badge, tone] = a.undoneAt ? ["Undone", "reopened"] : BADGE[a.result];
  const extra = sendLine(a);
  return (
    <li className="ai-line">
      <div className="ai-line-head">
        <span className={`dash-tag ${tone}`}>{badge}</span>
        <strong>{aiActionWords(a, lane ?? a.lane)}</strong>
        {who}
        <time dateTime={a.at}>{when}</time>
        {children}
      </div>
      <p dir="auto">{a.reason}</p>
      {(a.result === "refused" || a.result === "failed") && a.refusedWhy ? <p dir="auto">{a.refusedWhy}</p> : null}
      {extra ? (
        <p dir="auto" className="ai-line-extra">
          {extra}
        </p>
      ) : null}
      {error ? (
        <p className="ai-line-error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}
