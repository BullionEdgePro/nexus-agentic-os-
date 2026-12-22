"use client";

import { leadStatus, telLink, type CapturedLead, type LeadStatusChange } from "@nexus/shared";
import { Avatar } from "@/app/kit/avatar";
import { AdSourceBlock, AdSourceChips } from "./ad-source";
import { LeadList, type TeamPick } from "./leads-view";

/**
 * REM's leads table (REM polish, 17 Dec 2026): one row per lead with Lead,
 * Source, Status (and sub-status), Hot / warm / cold, AED, Agent, Created and
 * Last change. A row opens the lead's own panel on the right, which holds the
 * same lead card as before, so every button and right is unchanged. Under
 * 760 px the rows fold into cards (leads.css).
 */

const TEMP_WORDS = { hot: "Hot", warm: "Warm", cold: "Cold" } as const;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dubai" });

const EMPTY_WORDS = {
  live: "New ones arrive here from your lead forms, QR codes, website and the portals.",
  pool: "Leads nobody has taken yet show up here.",
  data: "Past Bayut enquiries show up here once agents bring theirs in with Connect my Bayut, under Connections.",
} as const;

export function LeadTable(props: {
  leads: CapturedLead[];
  selectedId: string | null;
  onOpen: (id: string) => void;
  view?: keyof typeof EMPTY_WORDS;
  /** The business, for the link to a JurisPrime lead's desk file (22 Dec 2026). */
  slug?: string | null;
}) {
  if (props.leads.length === 0) {
    return <p className="wf-board-empty">No leads match. {EMPTY_WORDS[props.view ?? "live"]}</p>;
  }
  return (
    <div className="rem-table-wrap">
      <table className="rem-table ld-table">
        <thead>
          <tr>
            <th scope="col">Lead</th>
            <th scope="col">Source</th>
            <th scope="col">Status</th>
            <th scope="col">Hot / warm / cold</th>
            <th scope="col">AED</th>
            <th scope="col">Agent</th>
            <th scope="col">Created</th>
            <th scope="col">Last change</th>
          </tr>
        </thead>
        <tbody>
          {props.leads.map((l) => {
            const def = leadStatus(l.status);
            const tel = telLink(l.phone);
            const open = props.selectedId === l.id;
            return (
              <tr key={l.id} aria-selected={open} className={open ? "on" : undefined}>
                <td data-label="Lead">
                  <button type="button" className="ld-row-open" aria-label={`Open ${l.name}`} onClick={() => props.onOpen(l.id)}>
                    <strong dir="auto">{l.name}</strong>
                  </button>
                  {tel ? (
                    <a className="ld-row-phone" href={tel}>
                      {l.phone}
                    </a>
                  ) : l.email ? (
                    <span className="ld-row-phone">{l.email}</span>
                  ) : null}
                </td>
                <td data-label="Source">
                  {l.source}
                  {l.ad ? <AdSourceChips ad={l.ad} slug={props.slug} /> : null}
                </td>
                <td data-label="Status">
                  <span className="ld-pill-status" style={{ background: def.colour }}>
                    {def.label}
                  </span>
                  {l.subStatus ? <span className="ld-pill quiet">{l.subStatus}</span> : null}
                </td>
                <td data-label="Hot / warm / cold">{l.temperature ? <span className={`ld-temp on ${l.temperature}`}>{TEMP_WORDS[l.temperature]}</span> : <span className="rem-muted">—</span>}</td>
                <td data-label="AED" className="rem-num">
                  {l.amountAed != null ? l.amountAed.toLocaleString("en-US") : <span className="rem-muted">—</span>}
                </td>
                <td data-label="Agent">
                  {l.assignedTo ? (
                    <span className="rem-person">
                      <Avatar name={l.assignedTo.name} size={26} />
                      <span>{l.assignedTo.name}</span>
                    </span>
                  ) : (
                    <span className="rem-muted">Not given yet</span>
                  )}
                </td>
                <td data-label="Created">{day(l.createdAt)}</td>
                <td data-label="Last change">{day(l.statusChangedAt ?? l.createdAt)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function LeadPanel(props: {
  lead: CapturedLead;
  viewerId: string | null;
  admin: boolean;
  teamLead?: boolean;
  canAssign?: boolean;
  team: TeamPick[];
  onTake: (id: string) => void;
  onContacted: (id: string) => void;
  onAssign: (id: string, employeeId: string) => void;
  onStatus?: (id: string, change: LeadStatusChange) => void;
  onClose: () => void;
  slug?: string | null;
}) {
  const { lead, onClose, slug, ...rest } = props;
  return (
    <aside className="ld-panel" aria-label={lead.name}>
      <div className="ld-panel-head">
        <span className="rem-person">
          <Avatar name={lead.name} size={36} />
          <strong dir="auto">{lead.name}</strong>
        </span>
        <button type="button" className="kit-pill quiet" onClick={onClose}>
          Close
        </button>
      </div>
      {lead.ad ? <AdSourceBlock ad={lead.ad} slug={slug} /> : null}
      <LeadList {...rest} leads={[lead]} />
    </aside>
  );
}
