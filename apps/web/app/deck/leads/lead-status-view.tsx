"use client";

import { useState } from "react";
import {
  LEAD_STATUSES,
  LEAD_TEMPERATURES,
  leadStatus,
  shortAed,
  type CapturedLead,
  type LeadReport,
  type LeadStatusChange,
  type LeadStatusKey,
  type LeadTemperature,
  type LeadTotal,
} from "@nexus/shared";
import { BarChart } from "@/app/kit/charts";

/**
 * REM CRM's leads look (16 Dec 2026): the status wall (All and every status,
 * each a bold colour with its count and AED total), the status and sub-status
 * pills on each lead with hot / warm / cold, and REM's lead reports. Used by
 * Leads and by the dashboard.
 */

export type StatusPick = "all" | LeadStatusKey;
export type LeadFilter = {
  status?: StatusPick;
  source?: "all" | "portals" | "forms";
  temperature?: "all" | LeadTemperature;
  q?: string;
};

const fromPortal = (l: CapturedLead) => /bayut|dubizzle|property ?finder/i.test(l.source);
const digits = (s: string) => s.replace(/\D/g, "");

/** The leads a filter shows: status, source, temperature and a name, email or phone search. */
export function leadsShown(leads: CapturedLead[], f: LeadFilter): CapturedLead[] {
  const q = (f.q ?? "").trim().toLowerCase();
  const qDigits = digits(q);
  return leads.filter((l) => {
    if (f.status && f.status !== "all" && leadStatus(l.status).key !== f.status) return false;
    if (f.source === "portals" && !fromPortal(l)) return false;
    if (f.source === "forms" && fromPortal(l)) return false;
    if (f.temperature && f.temperature !== "all" && l.temperature !== f.temperature) return false;
    if (!q) return true;
    const words = [l.name, l.email ?? "", l.source, l.unit?.title ?? "", l.message ?? ""].join(" ").toLowerCase();
    if (words.includes(q)) return true;
    if (qDigits.length < 3) return false;
    // A UAE number typed the local way (050…) finds one saved as 97150….
    const phone = digits(l.phone ?? "");
    return phone.includes(qDigits) || (qDigits.startsWith("0") && phone.includes(qDigits.slice(1)));
  });
}

const aedWords = (n: number) => (n > 0 ? `${shortAed(n)} AED` : "");

/**
 * The wall of status tiles. With `hrefFor` the tiles are links (the dashboard
 * opens Leads on that status); otherwise a tap picks the status, and a second
 * tap on the same tile shows them all again.
 */
export function StatusWall({
  totals,
  value,
  onPick,
  hrefFor,
}: {
  totals: { all: LeadTotal; byStatus: Record<LeadStatusKey, LeadTotal> };
  value?: StatusPick;
  onPick?: (s: StatusPick) => void;
  hrefFor?: (s: StatusPick) => string;
}) {
  const tiles: Array<{ key: StatusPick; label: string; colour: string | null; t: LeadTotal }> = [
    { key: "all", label: "All", colour: null, t: totals.all },
    ...LEAD_STATUSES.map((s) => ({ key: s.key as StatusPick, label: s.label, colour: s.colour, t: totals.byStatus[s.key] })),
  ];
  return (
    <div className="ld-tiles" role="group" aria-label="Leads by status">
      {tiles.map(({ key, label, colour, t }) => {
        const inner = (
          <>
            <span className="ld-tile-label">
              <span className="ld-tile-dot" aria-hidden="true" />
              {label}
            </span>
            <span className="ld-tile-foot">
              <span className="ld-tile-count">{t.count.toLocaleString("en-GB")}</span>
              {t.amountAed > 0 ? <span className="ld-tile-aed">{aedWords(t.amountAed)}</span> : null}
            </span>
          </>
        );
        const cls = `ld-tile ld-tile-${key}`;
        const style = colour ? { background: colour } : undefined;
        return hrefFor ? (
          <a key={key} className={cls} style={style} href={hrefFor(key)}>
            {inner}
          </a>
        ) : (
          <button
            key={key}
            type="button"
            className={cls}
            style={style}
            aria-pressed={value === key}
            onClick={() => onPick?.(value === key && key !== "all" ? "all" : key)}
          >
            {inner}
          </button>
        );
      })}
    </div>
  );
}

const TEMP_WORDS: Record<LeadTemperature, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };

/**
 * A lead's status, sub-status, hot / warm / cold and AED amount. Its holder or
 * an admin changes them in place; anyone else sees the pills.
 */
export function StatusControls({
  lead,
  canEdit,
  onStatus,
}: {
  lead: CapturedLead;
  canEdit: boolean;
  onStatus?: (change: LeadStatusChange) => void;
}) {
  const def = leadStatus(lead.status);
  const [amount, setAmount] = useState(lead.amountAed != null ? lead.amountAed.toLocaleString("en-US") : "");
  if (!canEdit || !onStatus) {
    return (
      <span className="ld-status">
        <span className="ld-pill" style={{ background: def.colour }}>
          {def.label}
        </span>
        {lead.subStatus ? <span className="ld-pill quiet">{lead.subStatus}</span> : null}
        {lead.temperature ? <span className={`ld-temp on ${lead.temperature}`}>{TEMP_WORDS[lead.temperature]}</span> : null}
        {lead.amountAed != null ? <span className="ld-amount-read">{lead.amountAed.toLocaleString("en-US")} AED</span> : null}
      </span>
    );
  }
  const saveAmount = () => {
    const now = amount.replace(/[,\s]/g, "");
    const before = lead.amountAed != null ? String(lead.amountAed) : "";
    if (now === before) return;
    if (now !== "" && !(Number(now) >= 0)) return;
    onStatus({ amountAed: now === "" ? null : Number(now) });
  };
  return (
    <span className="ld-status">
      <select
        className="ld-pill ld-pick"
        aria-label="Status"
        style={{ background: def.colour }}
        value={def.key}
        onChange={(e) => onStatus({ status: e.target.value as LeadStatusKey, subStatus: null })}
      >
        {LEAD_STATUSES.map((s) => (
          <option key={s.key} value={s.key}>
            {s.label}
          </option>
        ))}
      </select>
      <select
        className="ld-pill quiet ld-pick"
        aria-label="Sub-status"
        value={lead.subStatus ?? ""}
        onChange={(e) => onStatus({ status: def.key, subStatus: e.target.value || null })}
      >
        <option value="">Sub-status…</option>
        {def.subs.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <span className="ld-temps" role="group" aria-label="Hot, warm or cold">
        {LEAD_TEMPERATURES.map((t) => (
          <button
            key={t}
            type="button"
            className={`ld-temp ${t}${lead.temperature === t ? " on" : ""}`}
            aria-pressed={lead.temperature === t}
            onClick={() => onStatus({ temperature: lead.temperature === t ? null : t })}
          >
            {TEMP_WORDS[t]}
          </button>
        ))}
      </span>
      <label className="ld-amount">
        <span>AED</span>
        <input
          inputMode="numeric"
          aria-label="Amount in AED"
          placeholder="Budget"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onBlur={saveAmount}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
        />
      </label>
    </span>
  );
}

const timeWords = (hours: number) => (hours < 24 ? `${Math.round(hours)} h` : `${(hours / 24).toFixed(1)} days`);
const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * REM's lead reports: how many leads sit in each status (share, AED, how long
 * they have sat there), new and closed leads by day, and for an admin how many
 * leads each agent received and passed on.
 */
export function LeadReports({ report, admin }: { report: LeadReport; admin: boolean }) {
  const total = report.byStatus.reduce((a, s) => a + s.leads, 0);
  const rows = report.byStatus.filter((s) => s.leads > 0);
  const most = Math.max(1, ...report.agents.map((a) => Math.max(a.received, a.passedOn)));
  return (
    <div className="ld-reports">
      <section className="kit-chart-card ld-report">
        <header className="kit-chart-head">
          <div>
            <h3>Status breakdown</h3>
            <p className="kit-chart-note">All time: how many leads sit in each status now, and how long they typically stay there.</p>
          </div>
        </header>
        {rows.length === 0 ? (
          <p className="kit-chart-empty">No leads yet.</p>
        ) : (
          <table className="kit-table ld-breakdown">
            <thead>
              <tr>
                <th scope="col">Status</th>
                <th scope="col">Leads</th>
                <th scope="col">Share</th>
                <th scope="col">AED</th>
                <th scope="col">Avg time</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const def = leadStatus(s.status);
                return (
                  <tr key={s.status}>
                    <td>
                      <span className="ld-dot" style={{ background: def.colour }} aria-hidden="true" />
                      {def.label}
                    </td>
                    <td>{s.leads.toLocaleString("en-GB")}</td>
                    <td>{Math.round((s.leads / Math.max(1, total)) * 100)}%</td>
                    <td>{s.amountAed > 0 ? shortAed(s.amountAed) : "—"}</td>
                    <td>{timeWords(s.avgHours)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      <section className="kit-chart-card ld-report">
        <header className="kit-chart-head">
          <div>
            <h3>Leads trend</h3>
            <p className="kit-chart-note">Last {report.days.length} days: new leads per day; the darker part of each bar is sales closed that day.</p>
          </div>
        </header>
        <BarChart
          bars={report.days.map((d) => ({ label: dayLabel(d.day), value: d.newLeads, part: d.closed }))}
          ariaLabel="New leads and sales closed per day"
          partLabel="closed"
        />
      </section>
      {admin && report.agents.length ? (
        <section className="kit-chart-card ld-report ld-report-wide">
          <header className="kit-chart-head">
            <div>
              <h3>Received vs passed on by agent</h3>
              <p className="kit-chart-note">All time: how many leads each person received, and how many moved on to someone else.</p>
            </div>
          </header>
          <ul className="ld-agents-chart">
            {report.agents.map((a) => (
              <li key={a.id}>
                <span className="ld-agent-name">{a.name}</span>
                <span className="ld-agent-bars" aria-hidden="true">
                  {a.received > 0 ? <i className="got" style={{ width: `${(a.received / most) * 100}%` }} /> : null}
                  {a.passedOn > 0 ? <i className="passed" style={{ width: `${(a.passedOn / most) * 100}%` }} /> : null}
                </span>
                <span className="ld-agent-figs">
                  Received {a.received} · Passed on {a.passedOn}
                  {a.closed ? ` · Closed ${a.closed}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
