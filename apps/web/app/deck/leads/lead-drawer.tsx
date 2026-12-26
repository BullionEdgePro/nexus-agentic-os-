"use client";

import { useState } from "react";
import { LEAD_COMMENT_MAX, LEAD_FUNNEL, telLink, whatsappLink, type LeadStatusChange, type LeadStatusKey } from "@nexus/shared";
import type { LeadDetail } from "@/lib/api";
import { SlidePanel } from "@/app/kit/slide-panel";
import { Avatar } from "@/app/kit/avatar";
import { followUpWords, forInput, funnelStatus, noteWords, whenWords } from "@/lib/leads/board";

/**
 * One lead, opened (26 Dec 2026): how to reach them, their status, the day to
 * follow up, the amount, the agent, and the comments with the whole history.
 */
export function LeadDrawer({
  slug,
  detail,
  busy,
  error,
  agents,
  onClose,
  onMove,
  onChange,
  onComment,
  onGive,
  onOpenOther,
  onMyPhone,
}: {
  slug: string;
  detail: LeadDetail;
  busy: boolean;
  error: string;
  /** Who the lead may be given to; empty when this viewer may not give leads. */
  agents: { id: string; name: string }[];
  onClose: () => void;
  onMove: (to: LeadStatusKey) => void;
  onChange: (change: LeadStatusChange) => void;
  /** Settles true when it was saved, so the box clears only then. */
  onComment: (body: string) => Promise<boolean>;
  onGive: (employeeId: string) => void;
  onOpenOther: (id: string) => void;
  /** Their own chat, written from the agent's own WhatsApp; null when it is not theirs. */
  onMyPhone: (() => void) | null;
}) {
  const { lead, notes, conversationId, others, canChange } = detail;
  const [comment, setComment] = useState("");
  const [amount, setAmount] = useState(lead.amountAed != null ? String(lead.amountAed) : "");
  const status = funnelStatus(lead.status ?? "uncontacted");
  const tel = telLink(lead.phone);
  const wa = whatsappLink(lead.phone, "");
  const due = lead.followUpAt ? followUpWords(lead.followUpAt) : null;
  const shownAmount = lead.amountAed != null ? String(lead.amountAed) : "";
  const saveAmount = () => {
    const clean = amount.replace(/[,\s]/g, "");
    if (clean === shownAmount) return;
    if (clean !== "" && !/^\d+$/.test(clean)) return setAmount(shownAmount);
    onChange({ amountAed: clean === "" ? null : Number(clean) });
  };
  return (
    <SlidePanel open title={lead.name} onClose={onClose}>
      <div className="ol-drawer">
        <header>
          <Avatar name={lead.name} size={44} />
          <div>
            <h2 dir="auto">{lead.name}</h2>
            <p className="ol-sub">
              {lead.source} · {whenWords(lead.createdAt)}
              {lead.past ? " · Past enquiry" : ""}
            </p>
          </div>
        </header>
        {error ? <p className="ol-error" role="alert">{error}</p> : null}

        <div className="ol-reach">
          {conversationId ? <a className="ol-btn main" href={`/inbox?business=${slug}&conversation=${conversationId}`}>Open the chat</a> : null}
          {tel ? <a className="ol-btn" href={tel}>Call</a> : null}
          {onMyPhone ? <button type="button" className="ol-btn" disabled={busy} onClick={onMyPhone} title="Opens your own WhatsApp. The AI stops answering this chat.">Use my WhatsApp</button> : null}
          {!conversationId && wa ? <a className="ol-btn" href={wa} target="_blank" rel="noreferrer">WhatsApp</a> : null}
          {lead.email ? <a className="ol-btn" href={`mailto:${lead.email}`}>Email</a> : null}
        </div>
        <dl className="ol-facts">
          {lead.phone ? <div><dt>Phone</dt><dd>+{lead.phone.replace(/^\+/, "")}</dd></div> : null}
          {lead.email ? <div><dt>Email</dt><dd>{lead.email}</dd></div> : null}
          {lead.unit?.title ? <div><dt>Listing</dt><dd dir="auto">{lead.unit.title}</dd></div> : null}
          {lead.message ? <div><dt>Wrote</dt><dd dir="auto">{lead.message}</dd></div> : null}
          {lead.contactId && conversationId ? <div><dt>Record</dt><dd><a href={`/deck/customers?business=${slug}&contact=${lead.contactId}`}>Customer record</a></dd></div> : null}
        </dl>

        <section>
          <h3>Status</h3>
          <p>
            <span className="ol-status" style={{ background: status.colour }}>{status.label}</span>
            {lead.subStatus ? <span className="ol-sub"> {lead.subStatus}</span> : null}
          </p>
          {canChange ? (
            <div className="ol-statuses" role="group" aria-label="Move to">
              {LEAD_FUNNEL.filter((s) => s.key !== status.key).map((s) => (
                <button key={s.key} type="button" disabled={busy} style={{ "--st": s.colour } as React.CSSProperties} onClick={() => onMove(s.key)}>
                  {s.label}
                </button>
              ))}
            </div>
          ) : (
            <p className="ol-sub">Only the agent who has this lead, their team leader or an admin can change it.</p>
          )}
        </section>

        {canChange ? (
          <section className="ol-two">
            <div className="ol-field">
              <span>Hot, warm or cold</span>
              <div className="ol-picks">
                {(["hot", "warm", "cold"] as const).map((t) => (
                  <button key={t} type="button" className={`ol-pick ${t}`} aria-pressed={lead.temperature === t} disabled={busy} onClick={() => onChange({ temperature: lead.temperature === t ? null : t })}>
                    {t[0].toUpperCase() + t.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <label className="ol-field">
              <span>Amount in AED</span>
              <input className="ol-input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} onBlur={saveAmount} />
            </label>
            <label className="ol-field">
              <span>
                Follow up {due ? <b className={`ol-due ${due.state}`}>{due.text}</b> : null}
              </span>
              <input
                key={lead.followUpAt ?? "none"}
                type="datetime-local"
                className="ol-input"
                defaultValue={lead.followUpAt ? forInput(new Date(lead.followUpAt)) : ""}
                onBlur={(e) => {
                  const was = lead.followUpAt ? forInput(new Date(lead.followUpAt)) : "";
                  if (e.target.value !== was) onChange({ followUpAt: e.target.value ? new Date(e.target.value).toISOString() : null });
                }}
              />
            </label>
            {agents.length ? (
              <label className="ol-field">
                <span>Agent</span>
                <select className="ol-input" value={lead.assignedTo?.id ?? ""} disabled={busy} onChange={(e) => e.target.value && onGive(e.target.value)}>
                  <option value="">No agent yet</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </label>
            ) : null}
          </section>
        ) : null}

        <section>
          <h3>Comments</h3>
          {canChange ? (
            <form
              className="ol-write"
              onSubmit={(e) => {
                e.preventDefault();
                if (comment.trim() && !busy) void onComment(comment.trim()).then((ok) => ok && setComment(""));
              }}
            >
              <textarea className="ol-input" rows={3} maxLength={LEAD_COMMENT_MAX} aria-label="Write a comment" placeholder="Write a comment" value={comment} onChange={(e) => setComment(e.target.value)} />
              <button type="submit" className="ol-btn main" disabled={busy || !comment.trim()}>Add comment</button>
            </form>
          ) : null}
          <ol className="ol-history">
            {notes.map((n) => (
              <li key={n.id} className={n.body && n.kind !== "given" ? "said" : undefined}>
                <Avatar name={n.author} size={28} />
                <div>
                  <p className="ol-sub">
                    <strong>{n.mine ? "You" : n.author}</strong> {n.kind === "given" ? (n.body ?? "").replace(/^./, (c) => c.toLowerCase()) : noteWords(n)} · {whenWords(n.at)}
                  </p>
                  {n.body && n.kind !== "given" ? <p dir="auto">{n.body}</p> : null}
                </div>
              </li>
            ))}
            <li>
              <span className="ol-dot" aria-hidden="true" />
              <p className="ol-sub">Came in from {lead.source} · {whenWords(lead.createdAt)}</p>
            </li>
          </ol>
        </section>

        {others.length ? (
          <section>
            <h3>Their other enquiries</h3>
            <ul className="ol-others">
              {others.map((o) => (
                <li key={o.id}>
                  <button type="button" className="ol-link" onClick={() => onOpenOther(o.id)} dir="auto">{o.title}</button>
                  <span className="ol-sub">{funnelStatus(o.status).label} · {whenWords(o.at)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </SlidePanel>
  );
}
