"use client";

import { useEffect, useRef, useState } from "react";
import { LEAD_COMMENT_MAX, type CapturedLead, type LeadStatusChange, type LeadStatusKey } from "@nexus/shared";
import { CardWindow } from "@/app/kit/card-window";
import { ASKS_AMOUNT, followUpPresets, forInput, funnelStatus, moveChange, moveProblem, type MoveDraft } from "@/lib/leads/board";

/**
 * The comment window (26 Dec 2026). The owner: "keep comments section tap pop
 * up to write comment when changing lead status". Every change of status opens
 * it: how they were contacted, the day to follow up, the amount, a quick
 * reason, and a comment. Cancel leaves the lead where it was.
 */
export function MoveWindow({
  lead,
  to,
  busy,
  error,
  onCancel,
  onSave,
}: {
  lead: CapturedLead;
  to: LeadStatusKey;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSave: (change: LeadStatusChange) => void;
}) {
  const def = funnelStatus(to);
  const [draft, setDraft] = useState<MoveDraft>({ subStatus: "", followUp: "", amount: lead.amountAed != null ? lead.amountAed.toLocaleString("en-US") : "", comment: "" });
  const [asked, setAsked] = useState(false);
  const box = useRef<HTMLTextAreaElement | null>(null);
  const set = (change: Partial<MoveDraft>) => setDraft((d) => ({ ...d, ...change }));
  const problem = moveProblem(to, draft);
  const wantsDay = to === "follow_up" || to === "no_answer";

  // Straight to the comment, unless something has to be picked first.
  useEffect(() => {
    if (to !== "contacted" && to !== "follow_up") box.current?.focus();
  }, [to]);

  const save = () => {
    setAsked(true);
    if (!problem && !busy) onSave(moveChange(to, draft));
  };

  return (
    <CardWindow open title={`Move ${lead.name} to ${def.label}`} onClose={onCancel}>
      <form
        className="ol-move"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          }
        }}
      >
        <h2 dir="auto">{lead.name}</h2>
        <p className="ol-move-path">
          <span className="ol-status" style={{ background: funnelStatus(lead.status).colour }}>{funnelStatus(lead.status).label}</span>
          <span aria-hidden="true">→</span>
          <span className="visually-hidden">to</span>
          <span className="ol-status" style={{ background: def.colour }}>{def.label}</span>
        </p>

        {def.subs.length ? (
          <fieldset className="ol-field">
            <legend>{to === "contacted" ? "How did you contact them?" : "Reason (if it helps)"}</legend>
            <div className="ol-picks">
              {def.subs.map((s) => (
                <button key={s} type="button" className="ol-pick" aria-pressed={draft.subStatus === s} onClick={() => set({ subStatus: draft.subStatus === s ? "" : s })}>
                  {s}
                </button>
              ))}
            </div>
          </fieldset>
        ) : null}

        {wantsDay ? (
          <fieldset className="ol-field">
            <legend>{to === "follow_up" ? "When do you follow up?" : "Try again on (if you want a reminder)"}</legend>
            <div className="ol-picks">
              {followUpPresets().map((p) => (
                <button key={p.key} type="button" className="ol-pick" aria-pressed={draft.followUp === forInput(p.at)} onClick={() => set({ followUp: draft.followUp === forInput(p.at) ? "" : forInput(p.at) })}>
                  {p.label}
                </button>
              ))}
            </div>
            <input type="datetime-local" className="ol-input" aria-label="Day and time to follow up" value={draft.followUp} onChange={(e) => set({ followUp: e.target.value })} />
          </fieldset>
        ) : null}

        {ASKS_AMOUNT.includes(to) ? (
          <label className="ol-field">
            <span>{to === "sale_closed" ? "Final amount in AED" : "Amount in AED"}</span>
            <input type="text" inputMode="numeric" className="ol-input" placeholder="1,400,000" value={draft.amount} onChange={(e) => set({ amount: e.target.value })} />
          </label>
        ) : null}

        <label className="ol-field">
          <span>Comment</span>
          <textarea
            ref={box}
            className="ol-input"
            rows={4}
            maxLength={LEAD_COMMENT_MAX}
            placeholder="What was said? What happens next?"
            value={draft.comment}
            onChange={(e) => set({ comment: e.target.value })}
          />
        </label>

        {(asked && problem) || error ? <p className="ol-error" role="alert">{(asked && problem) || error}</p> : null}
        <div className="ol-actions">
          <button type="button" className="ol-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="ol-btn main" disabled={busy}>
            {busy ? "Saving" : `Move to ${def.label}`}
          </button>
        </div>
      </form>
    </CardWindow>
  );
}
