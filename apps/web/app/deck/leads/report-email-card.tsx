"use client";

import { useState } from "react";
import { MAX_REPORT_RECIPIENTS, type ReportFrequency } from "@nexus/shared";

/**
 * REM's scheduled email report (16 Dec 2026): admins choose Off, every morning
 * or every Monday and up to five addresses. From 8:00 business time the lead
 * report (last 7 days) goes out from the business mailbox; "Send now" sends it
 * straight away. The card says when it last went, or why it could not.
 */
export type ReportScheduleView = { frequency: ReportFrequency; recipients: string[]; lastSentAt: string | null; lastError: string | null };

const CHOICES: { key: ReportFrequency; label: string }[] = [
  { key: "off", label: "Off" },
  { key: "daily", label: "Every morning" },
  { key: "weekly", label: "Every Monday" },
];

export function ReportEmailCard({
  schedule,
  timezone,
  onSave,
  onSendNow,
  busy = false,
  message = "",
}: {
  schedule: ReportScheduleView;
  timezone: string;
  onSave: (frequency: ReportFrequency, recipients: string) => void;
  onSendNow: () => void;
  busy?: boolean;
  /** What the last Save or Send now said. */
  message?: string;
}) {
  const [frequency, setFrequency] = useState<ReportFrequency>(schedule.frequency);
  const [recipients, setRecipients] = useState(schedule.recipients.join(", "));
  const last = schedule.lastSentAt
    ? new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(schedule.lastSentAt))
    : null;
  const changed = frequency !== schedule.frequency || recipients.trim() !== schedule.recipients.join(", ");
  return (
    <section className="kit-chart-card ld-report ld-email" aria-labelledby="ld-email-title">
      <header className="kit-chart-head">
        <div>
          <h3 id="ld-email-title">Email this report</h3>
          <p className="kit-chart-note">
            The lead report for the last 7 days, from the business mailbox at 8:00 your time. Up to {MAX_REPORT_RECIPIENTS} addresses.
          </p>
        </div>
      </header>
      <div className="ld-email-row">
        <div className="ld-temps" role="group" aria-label="How often">
          {CHOICES.map((c) => (
            <button
              key={c.key}
              type="button"
              className={`ld-pill${frequency === c.key ? " on" : " quiet"}`}
              aria-pressed={frequency === c.key}
              onClick={() => setFrequency(c.key)}
            >
              {c.label}
            </button>
          ))}
        </div>
        <input
          className="ld-search ld-email-to"
          type="text"
          inputMode="email"
          value={recipients}
          onChange={(e) => setRecipients(e.target.value)}
          placeholder="boss@example.com, sales@example.com"
          aria-label={`Email addresses, up to ${MAX_REPORT_RECIPIENTS}`}
        />
        <div className="ld-email-actions">
          <button type="button" className="ld-pill ld-save" disabled={busy || !changed} onClick={() => onSave(frequency, recipients)}>
            Save
          </button>
          <button
            type="button"
            className="ld-pill quiet"
            disabled={busy || changed || schedule.recipients.length === 0}
            title={changed ? "Save first" : undefined}
            onClick={onSendNow}
          >
            Send now
          </button>
        </div>
      </div>
      {schedule.lastError ? (
        <p className="ld-email-error" role="alert">
          {schedule.lastError}
        </p>
      ) : last ? (
        <p className="ld-email-last">Last sent {last}.</p>
      ) : null}
      {message && message !== schedule.lastError ? (
        <p className="ld-email-last" role="status">
          {message}
        </p>
      ) : null}
    </section>
  );
}
