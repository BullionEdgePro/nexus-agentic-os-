"use client";

import { useState } from "react";
import { MAX_SEQUENCE_STEPS, type LeadSequenceFields, type SequenceSource, type SequenceStep } from "@nexus/shared";

/**
 * REM's email follow-up sequences (16 Dec 2026), the admin's side: a list of
 * the business's follow-ups and an editor for one. The hourly job sends them
 * (apps/api/src/services/lead-sequence-mail.ts).
 */
export type FollowUp = LeadSequenceFields & { id: string; activeSince: string | null; sent: number; failed: number };

const FOR: Record<SequenceSource, string> = { all: "All new leads", bayut: "Bayut / dubizzle leads", form: "Form and website leads" };

/** What a new follow-up starts with: three short emails to change, not a blank page. */
export const STARTER_STEPS: SequenceStep[] = [
  { delayDays: 0, subject: "Thanks for your enquiry, {name}", body: "Hi {name},\n\nThank you for asking about {listing}. I will call you shortly — or reply here with a good time.\n\n{agent}" },
  { delayDays: 2, subject: "Still looking, {name}?", body: "Hi {name},\n\nI wanted to check in. Would you like to view {listing}, or should I send you similar options?\n\n{agent}" },
  { delayDays: 7, subject: "New options for you", body: "Hi {name},\n\nNew listings have come in that may suit you. Reply and I will send the details.\n\n{agent}" },
];

export function FollowUpsCard({
  sequences,
  onSave,
  onDelete,
  busy = false,
  message = "",
  businessMailbox,
}: {
  sequences: FollowUp[];
  /** False: no business mailbox, so follow-ups for leads whose agent has none wait (REM polish, 17 Dec 2026). */
  businessMailbox?: boolean;
  onSave: (id: string | null, fields: LeadSequenceFields, done: () => void) => void;
  onDelete: (id: string, done: () => void) => void;
  busy?: boolean;
  message?: string;
}) {
  const [editing, setEditing] = useState<FollowUp | "new" | null>(null);
  return (
    <section className="kit-chart-card ld-report ld-follow" aria-labelledby="ld-follow-title">
      <header className="kit-chart-head">
        <div>
          <h3 id="ld-follow-title">Email follow-ups</h3>
          <p className="kit-chart-note">Emails that go to each new lead on the days you set, from their agent&apos;s mailbox, until the lead is closed or unsubscribes.</p>
        </div>
        {editing ? null : (
          <button type="button" className="ld-pill ld-save" disabled={busy} onClick={() => setEditing("new")}>
            New follow-up
          </button>
        )}
      </header>
      {businessMailbox === false ? (
        <p className="ld-follow-warn" role="status">
          No business mailbox is connected, so follow-ups wait for any lead whose agent has no mailbox of their own. Connect one in Channels.
        </p>
      ) : null}
      {editing ? (
        <FollowUpEditor
          initial={editing === "new" ? null : editing}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={(fields) => onSave(editing === "new" ? null : editing.id, fields, () => setEditing(null))}
          onDelete={editing === "new" ? undefined : () => onDelete(editing.id, () => setEditing(null))}
        />
      ) : sequences.length === 0 ? (
        <p className="ld-follow-empty">No follow-ups yet. Write one and every new lead with an email gets it, on the days you choose.</p>
      ) : (
        <ul className="ld-follow-list">
          {sequences.map((s) => (
            <li key={s.id} className="ld-follow-row">
              <div className="ld-follow-main">
                <strong>{s.name}</strong>
                <span className={`ld-follow-state${s.active ? " on" : ""}`}>{s.active ? "On" : "Off"}</span>
                <span className="ld-follow-meta">
                  {FOR[s.source]} · {s.steps.length} {s.steps.length === 1 ? "email" : "emails"} · {s.steps.length === 1 ? "day" : "days"} {s.steps.map((x) => x.delayDays).join(", ")}
                </span>
                <span className="ld-follow-meta">
                  {s.sent} sent · {s.failed} failed
                </span>
              </div>
              <button type="button" className="ld-pill quiet" aria-label={`Edit ${s.name}`} disabled={busy} onClick={() => setEditing(s)}>
                Edit
              </button>
            </li>
          ))}
        </ul>
      )}
      {message ? (
        <p className="ld-email-last" role="status">
          {message}
        </p>
      ) : null}
    </section>
  );
}

export function FollowUpEditor({
  initial,
  onSave,
  onCancel,
  onDelete,
  busy = false,
}: {
  initial: FollowUp | null;
  onSave: (fields: LeadSequenceFields) => void;
  onCancel: () => void;
  onDelete?: () => void;
  busy?: boolean;
}) {
  const [name, setName] = useState(initial?.name ?? "New lead welcome");
  const [source, setSource] = useState<SequenceSource>(initial?.source ?? "all");
  const [active, setActive] = useState(initial?.active ?? false);
  const [stopWhenContacted, setStopWhenContacted] = useState(initial?.stopWhenContacted ?? true);
  // Sends are kept by position: once a sequence has sent, emails are reworded or re-timed, never added or removed.
  const locked = (initial?.sent ?? 0) + (initial?.failed ?? 0) > 0;
  const [steps, setSteps] = useState<SequenceStep[]>(initial?.steps ?? STARTER_STEPS.map((s) => ({ ...s })));
  const change = (i: number, patch: Partial<SequenceStep>) => setSteps((all) => all.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  return (
    <form
      className="ld-follow-edit"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name, source, active, stopWhenContacted, steps });
      }}
    >
      <div className="ld-follow-grid">
        <label>
          Name
          <input className="ld-search ld-follow-input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label>
          Send to
          <select className="ld-search ld-follow-input" value={source} onChange={(e) => setSource(e.target.value as SequenceSource)}>
            {(Object.keys(FOR) as SequenceSource[]).map((k) => (
              <option key={k} value={k}>
                {FOR[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="ld-follow-switch">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        Send it to new leads. Only leads that come in after you switch it on get it.
      </label>
      <label className="ld-follow-switch">
        <input type="checkbox" checked={stopWhenContacted} onChange={(e) => setStopWhenContacted(e.target.checked)} />
        Stop once an agent has contacted the lead, so nobody being worked gets automatic emails.
      </label>
      {locked ? (
        <p className="ld-follow-hint">This sequence has already sent emails, so you can reword or re-time them but not add or remove them. For a different set, make a new sequence.</p>
      ) : null}
      <p className="ld-follow-hint">
        Use {"{name}"}, {"{listing}"} and {"{agent}"} — they are filled in for each lead. Every email ends with an unsubscribe link.
      </p>
      <ol className="ld-follow-steps">
        {steps.map((s, i) => (
          <li key={i} className="ld-follow-step">
            <div className="ld-follow-step-head">
              <span className="ld-follow-num">Email {i + 1}</span>
              <label className="ld-follow-day">
                Day
                <input
                  className="ld-search ld-follow-input"
                  type="number"
                  min={0}
                  max={60}
                  aria-label={`Day of email ${i + 1}`}
                  value={s.delayDays}
                  onChange={(e) => change(i, { delayDays: Number(e.target.value) })}
                />
              </label>
              {steps.length > 1 && !locked ? (
                <button type="button" className="ld-follow-remove" aria-label={`Remove email ${i + 1}`} onClick={() => setSteps((all) => all.filter((_, k) => k !== i))}>
                  Remove
                </button>
              ) : null}
            </div>
            <input className="ld-search ld-follow-input" aria-label={`Subject of email ${i + 1}`} value={s.subject} maxLength={150} onChange={(e) => change(i, { subject: e.target.value })} required />
            <textarea className="ld-search ld-follow-input" aria-label={`Message of email ${i + 1}`} rows={4} value={s.body} maxLength={4000} onChange={(e) => change(i, { body: e.target.value })} required />
          </li>
        ))}
      </ol>
      <div className="ld-email-actions">
        {steps.length < MAX_SEQUENCE_STEPS && !locked ? (
          <button
            type="button"
            className="ld-pill quiet"
            onClick={() => setSteps((all) => [...all, { delayDays: (all.at(-1)?.delayDays ?? 0) + 3, subject: "", body: "" }])}
          >
            Add an email
          </button>
        ) : null}
        <span className="ld-follow-gap" />
        {onDelete ? (
          <button type="button" className="ld-pill ld-danger" disabled={busy} onClick={onDelete}>
            Delete
          </button>
        ) : null}
        <button type="button" className="ld-pill quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="ld-pill ld-save" disabled={busy}>
          Save
        </button>
      </div>
    </form>
  );
}
