"use client";

import { LEAD_FUNNEL, LEAD_ORIGINS, shortAed, telLink, type CapturedLead, type LeadBoard, type LeadBoardFilter, type LeadStatusKey } from "@nexus/shared";
import type { CSSProperties } from "react";
import { Avatar } from "@/app/kit/avatar";
import { useBoardDrag, type CardHandlers } from "@/app/kit/board";
import { followUpWords, funnelStatus, whenWords } from "@/lib/leads/board";

/** What the one Leads screen draws (26 Dec 2026): the status strip, the board, the list and the filters. */

const TEMP = { hot: "Hot", warm: "Warm", cold: "Cold" } as const;
export const ORIGIN_WORDS: Record<string, string> = Object.fromEntries(LEAD_ORIGINS.map((o) => [o.key, o.label]));
const colour = (c: string) => ({ "--st": c }) as CSSProperties;
/** "Bayut", "WhatsApp", "Zapier": the lead's own source, which says more than its kind. */
const sourceOf = (l: CapturedLead) => l.source || ORIGIN_WORDS[l.origin ?? "form"];

export type Who = { me: string | null; admin: boolean; teamLead: boolean };
/** Who moves a lead: its holder, their team leader, or an admin. */
export const mayMove = (l: CapturedLead, who: Who) => who.admin || (l.assignedTo !== null && (l.assignedTo.id === who.me || who.teamLead));

function Phone({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const PHONE = "M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A15.5 15.5 0 0 1 4.500 5.500a2 2 0 0 1 2-2Z";
const NOTE = "M4 5h16v11H9l-5 4V5Z";

export function LeadCard({
  lead,
  showAgent,
  movable,
  dragging,
  handlers,
  onOpen,
  onMove,
}: {
  lead: CapturedLead;
  showAgent: boolean;
  movable: boolean;
  dragging?: boolean;
  handlers?: CardHandlers;
  onOpen: () => void;
  onMove: (to: LeadStatusKey) => void;
}) {
  const tel = telLink(lead.phone);
  const due = lead.followUpAt ? followUpWords(lead.followUpAt) : null;
  const about = lead.unit?.title || lead.message;
  return (
    <article className={`ol-card${dragging ? " kit-placeholder" : ""}${movable ? " can-drag" : ""}`} data-card={lead.id} {...(movable ? handlers : {})}>
      <button type="button" className="ol-card-open" onClick={onOpen} aria-label={`Open ${lead.name}`}>
        <span className="ol-card-top">
          <strong dir="auto">{lead.name}</strong>
          {lead.temperature ? <span className={`ol-temp ${lead.temperature}`}>{TEMP[lead.temperature]}</span> : null}
        </span>
        {about ? <span className="ol-card-about" dir="auto">{about}</span> : null}
        <span className="ol-card-meta">
          <span className={`ol-src ${lead.origin ?? "form"}`}>{sourceOf(lead)}</span>
          {lead.subStatus ? <span>{lead.subStatus}</span> : null}
          {lead.past ? <span>Past enquiry</span> : null}
          <span>{whenWords(lead.createdAt)}</span>
        </span>
        {lead.amountAed ? <span className="ol-card-aed">AED {shortAed(lead.amountAed)}</span> : null}
        {due ? <span className={`ol-due ${due.state}`}>Follow up: {due.text}</span> : null}
        {lead.note ? (
          <span className="ol-card-note" dir="auto">
            <Phone d={NOTE} />
            <span>{lead.note.body}</span>
          </span>
        ) : null}
      </button>
      <footer>
        {showAgent ? (
          lead.assignedTo ? (
            <span className="ol-agent">
              <Avatar name={lead.assignedTo.name} size={22} />
              <span>{lead.assignedTo.name}</span>
            </span>
          ) : (
            <span className="ol-agent none">No agent yet</span>
          )
        ) : (
          <span className="ol-agent">{lead.phone ? `+${lead.phone.replace(/^\+/, "")}` : lead.email}</span>
        )}
        {tel ? (
          <a className="ol-icon" href={tel} aria-label={`Call ${lead.name}`} title="Call">
            <Phone d={PHONE} />
          </a>
        ) : null}
        {movable ? <MoveTo value={lead.status ?? "uncontacted"} name={lead.name} onMove={onMove} /> : null}
      </footer>
    </article>
  );
}

/** The same move without dragging: for a keyboard, a small phone, or a far column. */
export function MoveTo({ value, name, onMove }: { value: LeadStatusKey; name: string; onMove: (to: LeadStatusKey) => void }) {
  return (
    <select className="ol-moveto" aria-label={`Move ${name} to`} value="" onChange={(e) => e.target.value && onMove(e.target.value as LeadStatusKey)}>
      <option value="">Move to</option>
      {LEAD_FUNNEL.filter((s) => s.key !== value).map((s) => (
        <option key={s.key} value={s.key}>
          {s.label}
        </option>
      ))}
    </select>
  );
}

/**
 * The board: a strip of every status with its count, which also takes a drop,
 * and a column for each. A card dragged by mouse or finger lands on either;
 * the page then asks for the comment, and only a saved move moves the card.
 */
export function BoardOfLeads({
  board,
  who,
  onOpen,
  onMove,
  onMore,
}: {
  board: LeadBoard;
  who: Who;
  onOpen: (id: string) => void;
  /** Settles when the move is saved, rejects when it is not. */
  onMove: (id: string, to: LeadStatusKey) => Promise<void>;
  onMore: () => void;
}) {
  const { dragging, over, cardHandlers } = useBoardDrag({ canDrop: () => true, onDrop: (id, _from, to) => onMove(id, to as LeadStatusKey) });
  const go = (key: string) => document.getElementById(`ol-col-${key}`)?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "start" });
  const showAgent = who.admin || who.teamLead;
  return (
    <div className={`kit-board ol-board${dragging ? " dragging" : ""}`}>
      <nav className="ol-strip" aria-label="Statuses">
        {LEAD_FUNNEL.map((s) => (
          <button key={s.key} type="button" data-column={s.key} className={over === s.key ? "over" : undefined} style={colour(s.colour)} onClick={() => go(s.key)}>
            <span>{s.label}</span>
            <b>{board.totals.byStatus[s.key].count}</b>
          </button>
        ))}
      </nav>
      <div className="ol-cols">
        {LEAD_FUNNEL.map((s) => {
          const cards = board.leads.filter((l) => funnelStatus(l.status ?? "uncontacted").key === s.key);
          const total = board.totals.byStatus[s.key];
          return (
            <section key={s.key} id={`ol-col-${s.key}`} data-column={s.key} className={`ol-col${over === s.key ? " over" : ""}`} style={colour(s.colour)} aria-label={`${s.label}, ${total.count}`}>
              <header>
                <h3>{s.label}</h3>
                <b>{total.count}</b>
                {total.amountAed > 0 ? <small>AED {shortAed(total.amountAed)}</small> : null}
              </header>
              <div className="ol-cards">
                {cards.map((l) => (
                  <LeadCard
                    key={l.id}
                    lead={l}
                    showAgent={showAgent}
                    movable={mayMove(l, who)}
                    dragging={dragging === l.id}
                    handlers={cardHandlers(l.id, s.key)}
                    onOpen={() => onOpen(l.id)}
                    onMove={(to) => void onMove(l.id, to).catch(() => undefined)}
                  />
                ))}
                {cards.length === 0 ? <p className="ol-none">Nothing here</p> : null}
                {total.count > cards.length ? (
                  <button type="button" className="ol-more" onClick={onMore}>
                    Show more ({total.count - cards.length} left)
                  </button>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function ListOfLeads({ board, who, more, onOpen, onMore }: { board: LeadBoard; who: Who; more: boolean; onOpen: (id: string) => void; onMore: () => void }) {
  const showAgent = who.admin || who.teamLead;
  if (!board.leads.length) return <p className="wf-board-empty">No leads match.</p>;
  return (
    <>
      <div className="rem-table-wrap">
        <table className="rem-table ld-table">
          <thead>
            <tr>
              <th scope="col">Lead</th>
              <th scope="col">Source</th>
              <th scope="col">Status</th>
              <th scope="col">Follow up</th>
              <th scope="col">Last comment</th>
              <th scope="col">AED</th>
              {showAgent ? <th scope="col">Agent</th> : null}
              <th scope="col">Came in</th>
            </tr>
          </thead>
          <tbody>
            {board.leads.map((l) => {
              const s = funnelStatus(l.status ?? "uncontacted");
              const due = l.followUpAt ? followUpWords(l.followUpAt) : null;
              const tel = telLink(l.phone);
              return (
                <tr key={l.id}>
                  <td data-label="Lead">
                    <button type="button" className="ld-row-open" aria-label={`Open ${l.name}`} onClick={() => onOpen(l.id)}>
                      <strong dir="auto">{l.name}</strong>
                    </button>
                    {tel ? <a className="ld-row-phone" href={tel}>{l.phone}</a> : l.email ? <span className="ld-row-phone">{l.email}</span> : null}
                  </td>
                  <td data-label="Source">
                    <span className={`ol-src ${l.origin ?? "form"}`}>{sourceOf(l)}</span>
                    {l.unit?.title ? <span className="ld-row-phone" dir="auto">{l.unit.title}</span> : null}
                  </td>
                  <td data-label="Status">
                    <span className="ol-status" style={{ background: s.colour }}>{s.label}</span>
                    {l.subStatus ? <span className="ld-row-phone">{l.subStatus}</span> : null}
                  </td>
                  <td data-label="Follow up">{due ? <span className={`ol-due ${due.state}`}>{due.text}</span> : <span className="rem-muted">None</span>}</td>
                  <td data-label="Last comment" className="ol-list-note" dir="auto">{l.note?.body ?? <span className="rem-muted">None</span>}</td>
                  <td data-label="AED" className="rem-num">{l.amountAed != null ? l.amountAed.toLocaleString("en-US") : <span className="rem-muted">None</span>}</td>
                  {showAgent ? (
                    <td data-label="Agent">
                      {l.assignedTo ? (
                        <span className="rem-person"><Avatar name={l.assignedTo.name} size={26} /><span>{l.assignedTo.name}</span></span>
                      ) : (
                        <span className="rem-muted">No agent yet</span>
                      )}
                    </td>
                  ) : null}
                  <td data-label="Came in">{whenWords(l.createdAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {more ? <button type="button" className="ol-more wide" onClick={onMore}>Show more</button> : null}
    </>
  );
}

export function LeadFilters({
  filter,
  board,
  view,
  who,
  onFilter,
  onView,
  onAdd,
}: {
  filter: LeadBoardFilter;
  board: LeadBoard | null;
  view: "board" | "list";
  who: Who;
  onFilter: (change: Partial<LeadBoardFilter>) => void;
  onView: (view: "board" | "list") => void;
  onAdd: () => void;
}) {
  const active = filter.origin !== "all" || filter.age !== "all" || filter.temperature !== "all" || filter.agent !== "all" || filter.status !== "all" || filter.due || filter.q !== "";
  return (
    <div className="ol-filters">
      <div className="ol-filters-top">
        <input type="search" className="ld-search" placeholder="Search name, phone, email or listing" aria-label="Search leads" value={filter.q} onChange={(e) => onFilter({ q: e.target.value })} />
        <button type="button" className={`ol-chip${filter.due ? " on" : ""}${board?.due ? " due" : ""}`} aria-pressed={filter.due} onClick={() => onFilter({ due: !filter.due })}>
          Follow-ups due <b>{board?.due ?? 0}</b>
        </button>
        {who.admin && (board?.unheld || filter.agent === "none") ? (
          <button type="button" className={`ol-chip${filter.agent === "none" ? " on" : ""}`} aria-pressed={filter.agent === "none"} onClick={() => onFilter({ agent: filter.agent === "none" ? "all" : "none" })}>
            No agent yet <b>{board?.unheld ?? 0}</b>
          </button>
        ) : null}
        <span className="ol-gap" />
        <div className="ol-switch" role="group" aria-label="How to show them">
          {(["board", "list"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => onView(v)}>
              {v === "board" ? "Board" : "List"}
            </button>
          ))}
        </div>
        <button type="button" className="ol-btn main" onClick={onAdd}>
          Add a lead
        </button>
      </div>
      <div className="ol-filters-row">
        <select aria-label="Source" value={filter.origin} onChange={(e) => onFilter({ origin: e.target.value as LeadBoardFilter["origin"] })}>
          <option value="all">All sources</option>
          {LEAD_ORIGINS.map((o) => (
            <option key={o.key} value={o.key}>{o.label}</option>
          ))}
        </select>
        <select aria-label="New or past" value={filter.age} onChange={(e) => onFilter({ age: e.target.value as LeadBoardFilter["age"] })}>
          <option value="all">New and past</option>
          <option value="live">New only</option>
          <option value="past">Past enquiries only</option>
        </select>
        <select aria-label="Hot, warm or cold" value={filter.temperature} onChange={(e) => onFilter({ temperature: e.target.value as LeadBoardFilter["temperature"] })}>
          <option value="all">Hot, warm and cold</option>
          <option value="hot">Hot</option>
          <option value="warm">Warm</option>
          <option value="cold">Cold</option>
        </select>
        {view === "list" ? (
          <select aria-label="Status" value={filter.status} onChange={(e) => onFilter({ status: e.target.value as LeadBoardFilter["status"] })}>
            <option value="all">All statuses</option>
            {LEAD_FUNNEL.map((s) => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
        ) : null}
        {board && board.agents.length ? (
          <select aria-label="Agent" value={filter.agent === "none" ? "all" : filter.agent} onChange={(e) => onFilter({ agent: e.target.value })}>
            <option value="all">All agents</option>
            {board.agents.map((a) => (
              <option key={a.id} value={a.id}>{a.name} ({a.leads})</option>
            ))}
          </select>
        ) : null}
        {active ? (
          <button type="button" className="ol-link" onClick={() => onFilter({ q: "", origin: "all", age: "all", temperature: "all", agent: "all", status: "all", due: false })}>
            Clear filters
          </button>
        ) : null}
        <span className="ol-count" role="status">{board ? `${board.totals.all.count.toLocaleString("en-US")} ${board.totals.all.count === 1 ? "lead" : "leads"}` : ""}</span>
      </div>
    </div>
  );
}
