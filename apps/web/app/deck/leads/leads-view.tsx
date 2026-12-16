"use client";

import { readableError } from "@/lib/api";
import { useState } from "react";
import QRCode from "qrcode";
import { LEAD_MODE_WORDS, LEAD_MODES, whatsappLink, type CapturedLead, type LeadFormFields, type LeadFormView, type LeadMode } from "@nexus/shared";

/**
 * The Leads page's parts (16 Dec 2026): the leads list and an admin's lead
 * forms. Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */

export type TeamPick = { id: string; fullName: string };
export type FormWithLinks = LeadFormView & { url: string; webhookUrl: string };

const CHANNEL_WORDS = { email: "by email", whatsapp: "by WhatsApp", phone: "by phone" } as const;

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" });

/**
 * The status tiles across the top of Leads (16 Dec 2026), as REM CRM shows its
 * lead statuses: one bold colour per state with its count; a tap shows only
 * those leads, a second tap on the same tile (or All) shows them all again.
 */
export type LeadTileKey = "all" | "waiting" | "with-agent" | "contacted" | "portals" | "forms";
const TILE_WORDS: Record<LeadTileKey, string> = {
  all: "All",
  waiting: "Waiting",
  "with-agent": "With an agent",
  contacted: "Contacted",
  portals: "Bayut / dubizzle",
  forms: "Forms and website",
};
const TILE_KEYS = Object.keys(TILE_WORDS) as LeadTileKey[];
const fromPortal = (l: CapturedLead) => /bayut|dubizzle|property ?finder/i.test(l.source);

export function leadsOnTile(leads: CapturedLead[], key: LeadTileKey): CapturedLead[] {
  switch (key) {
    case "waiting":
      return leads.filter((l) => !l.assignedTo && !l.contactedAt);
    case "with-agent":
      return leads.filter((l) => l.assignedTo && !l.contactedAt);
    case "contacted":
      return leads.filter((l) => l.contactedAt);
    case "portals":
      return leads.filter(fromPortal);
    case "forms":
      return leads.filter((l) => !fromPortal(l));
    default:
      return leads;
  }
}

export function leadTiles(leads: CapturedLead[]): { key: LeadTileKey; label: string; count: number }[] {
  return TILE_KEYS.map((key) => ({ key, label: TILE_WORDS[key], count: leadsOnTile(leads, key).length }));
}

export function LeadTiles({ leads, value, onPick }: { leads: CapturedLead[]; value: LeadTileKey; onPick: (k: LeadTileKey) => void }) {
  return (
    <div className="ld-tiles" role="group" aria-label="Leads by status">
      {leadTiles(leads).map((t) => (
        <button
          key={t.key}
          type="button"
          className={`ld-tile ld-tile-${t.key}`}
          aria-pressed={value === t.key}
          onClick={() => onPick(value === t.key ? "all" : t.key)}
        >
          <span className="ld-tile-label">
            <span className="ld-tile-dot" aria-hidden="true" />
            {t.label}
          </span>
          <span className="ld-tile-count">{t.count.toLocaleString("en-GB")}</span>
        </button>
      ))}
    </div>
  );
}

export function LeadList(props: {
  leads: CapturedLead[];
  viewerId: string | null;
  admin: boolean;
  team: TeamPick[];
  onTake: (id: string) => void;
  onContacted: (id: string) => void;
  onAssign: (id: string, employeeId: string) => void;
}) {
  if (props.leads.length === 0) {
    return <p className="wf-board-empty">No leads yet. They arrive here from your lead forms, QR codes and website.</p>;
  }
  return (
    <ul className="ld-list">
      {props.leads.map((l) => {
        const mine = l.assignedTo?.id === props.viewerId;
        const wa = whatsappLink(l.phone, `Hi ${l.name.split(" ")[0]}, thank you for your message`);
        return (
          <li key={l.id} className={`ld-lead${l.contactedAt ? " done" : ""}`}>
            <div className="ld-main">
              <strong dir="auto">{l.name}</strong>
              <span className="ld-meta">
                From {l.source}
                {l.channel ? ` ${CHANNEL_WORDS[l.channel]}` : ""} · {when(l.createdAt)}
                {l.returningCustomer ? " · Returning customer" : ""}
              </span>
              {l.unit ? (
                <span className="ld-meta" dir="auto">
                  About {l.unit.title}
                </span>
              ) : null}
              {l.message ? (
                <span className="ld-message" dir="auto">
                  {l.message}
                </span>
              ) : null}
              <span className="ld-meta">
                {l.assignedTo ? `With ${l.assignedTo.name}` : l.mode === "open" ? "Waiting for someone to take it" : "Not given to anyone yet"}
                {l.contactedAt ? ` · Contacted ${when(l.contactedAt)}` : ""}
              </span>
            </div>
            <div className="kit-pills ld-actions">
              {wa ? (
                <a className="kit-pill quiet" href={wa} target="_blank" rel="noopener noreferrer">
                  WhatsApp
                </a>
              ) : null}
              {l.phone ? (
                <a className="kit-pill quiet" href={`tel:+${l.phone}`}>
                  Call
                </a>
              ) : null}
              {l.email ? (
                <a className="kit-pill quiet" href={`mailto:${l.email}`}>
                  Email
                </a>
              ) : null}
              {l.canTake ? (
                <button type="button" className="kit-pill" onClick={() => props.onTake(l.id)}>
                  Take it
                </button>
              ) : null}
              {!l.contactedAt && (mine || props.admin) && l.assignedTo ? (
                <button type="button" className="kit-pill" onClick={() => props.onContacted(l.id)}>
                  Contacted
                </button>
              ) : null}
              {props.admin && !l.contactedAt ? (
                <label className="ld-give">
                  <span>Give to</span>
                  <select value="" onChange={(e) => e.target.value && props.onAssign(l.id, e.target.value)}>
                    <option value="">Choose…</option>
                    {props.team.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.fullName}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const EMPTY: LeadFormFields = { name: "", source: "", mode: "rotation", agentIds: [], passAfterMinutes: null, active: true };

function FormFields({ value, onChange, team }: { value: LeadFormFields; onChange: (v: LeadFormFields) => void; team: TeamPick[] }) {
  const set = (patch: Partial<LeadFormFields>) => onChange({ ...value, ...patch });
  return (
    <div className="ld-form-fields">
      <label className="wf-finder-field">
        <span>Form name</span>
        <input value={value.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder="Website, Open house QR…" />
      </label>
      <label className="wf-finder-field">
        <span>Came from (shown on the customer)</span>
        <input value={value.source} maxLength={60} onChange={(e) => set({ source: e.target.value })} placeholder="Website, Google Ads…" />
      </label>
      <div className="kit-pills" role="group" aria-label="How leads are given out">
        {LEAD_MODES.map((m) => (
          <button key={m} type="button" className="kit-pill quiet" aria-pressed={value.mode === m} onClick={() => set({ mode: m as LeadMode })}>
            {LEAD_MODE_WORDS[m]}
          </button>
        ))}
      </div>
      {value.mode !== "manual" ? (
        <fieldset className="ld-agents">
          <legend>{value.mode === "one" ? "The agent" : "Agents (none ticked: Every active staff member)"}</legend>
          {team.map((t) => (
            <label key={t.id}>
              <input
                type={value.mode === "one" ? "radio" : "checkbox"}
                name="ld-agent"
                checked={value.agentIds.includes(t.id)}
                onChange={(e) =>
                  set({
                    agentIds: value.mode === "one" ? [t.id] : e.target.checked ? [...value.agentIds, t.id] : value.agentIds.filter((a) => a !== t.id),
                  })
                }
              />{" "}
              {t.fullName}
            </label>
          ))}
        </fieldset>
      ) : null}
      {value.mode === "rotation" ? (
        <label className="wf-finder-field">
          <span>Pass on after (minutes, if not contacted)</span>
          <input
            type="number"
            min={5}
            max={1440}
            value={value.passAfterMinutes ?? ""}
            onChange={(e) => set({ passAfterMinutes: e.target.value === "" ? null : Math.round(Number(e.target.value)) })}
          />
        </label>
      ) : null}
    </div>
  );
}

function FormCard({ form, team, onSave }: { form: FormWithLinks; team: TeamPick[]; onSave: (id: string | null, f: LeadFormFields) => Promise<void> }) {
  const [qr, setQr] = useState<string | null>(null);
  const [editing, setEditing] = useState<LeadFormFields | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { id, url, webhookUrl, token, createdAt, leadsThisWeek, builtIn, ...fields } = form;
  void token;
  void createdAt;
  // Save and Switch say when they fail, and a second tap waits for the first (QA W3).
  const save = (next: LeadFormFields, then?: () => void) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    onSave(id, next)
      .then(() => then?.(), (e: unknown) => setError(readableError(e)))
      .finally(() => setBusy(false));
  };
  const who =
    form.mode === "manual"
      ? "An admin gives each one out"
      : form.agentIds.length === 0
        ? "Every active staff member"
        : form.agentIds.map((a) => team.find((t) => t.id === a)?.fullName ?? "someone who left").join(", ");
  return (
    <li className={`ld-formcard${form.active ? "" : " off"}`}>
      <div className="ld-main">
        <strong>{form.name}</strong>
        <span className="ld-meta">
          {LEAD_MODE_WORDS[form.mode]} · {who}
          {form.passAfterMinutes ? ` · Pass on after ${form.passAfterMinutes} min` : ""} · {leadsThisWeek} this week
          {form.active ? "" : " · switched off"}
        </span>
        {builtIn ? (
          <span className="ld-meta">Enquiries on your Bayut and dubizzle listings come in by themselves, to the listing's own agent first.</span>
        ) : (
          <>
            <span className="ld-meta">Form link: {url}</span>
            <span className="ld-meta">Webhook (Zapier, Google Ads, your website — POST name, phone, email, message): {webhookUrl}</span>
          </>
        )}
      </div>
      <div className="kit-pills">
        {builtIn ? null : (
          <>
            <button type="button" className="kit-pill quiet" onClick={() => navigator.clipboard?.writeText(url)}>
              Copy link
            </button>
            <button
              type="button"
              className="kit-pill quiet"
              onClick={() => QRCode.toString(url, { type: "svg", margin: 1, width: 220 }).then(setQr, () => setQr(null))}
            >
              QR code
            </button>
          </>
        )}
        <button type="button" className="kit-pill quiet" onClick={() => setEditing(fields)}>
          Change
        </button>
        <button type="button" className="kit-pill quiet" disabled={busy} onClick={() => save({ ...fields, active: !form.active })}>
          {form.active ? "Switch off" : "Switch on"}
        </button>
      </div>
      {error ? (
        <p className="wf-board-hint wf-proposal-error" role="alert">
          {error}
        </p>
      ) : null}
      {qr ? (
        // Generated here from the link above; print it for an open house or a sign board.
        <div className="ld-qr" dangerouslySetInnerHTML={{ __html: qr }} />
      ) : null}
      {editing ? (
        <div className="ld-edit">
          <FormFields value={editing} onChange={setEditing} team={team} />
          <div className="kit-pills">
            <button type="button" className="kit-pill" disabled={busy} onClick={() => save(editing, () => setEditing(null))}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" className="kit-pill quiet" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

export function LeadFormsEditor({ forms, team, onSave }: { forms: FormWithLinks[]; team: TeamPick[]; onSave: (id: string | null, f: LeadFormFields) => Promise<void> }) {
  const [draft, setDraft] = useState<LeadFormFields>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState(false);
  return (
    <>
      <ul className="ld-list">
        {forms.map((f) => (
          <FormCard key={f.id} form={f} team={team} onSave={onSave} />
        ))}
      </ul>
      <div className="ld-new">
        <h3>New lead form</h3>
        <FormFields value={draft} onChange={setDraft} team={team} />
        {error ? (
          <p className="wf-board-hint wf-proposal-error" role="alert">
            {error}
          </p>
        ) : null}
        {made ? (
          <p className="wf-board-hint" role="status">
            Made. Its link and QR code are in the list above.
          </p>
        ) : null}
        <button
          type="button"
          className="kit-pill"
          disabled={busy}
          onClick={() => {
            if (busy) return;
            setBusy(true);
            setError(null);
            setMade(false);
            onSave(null, draft)
              .then(
                () => {
                  setDraft(EMPTY);
                  setMade(true);
                },
                (e: unknown) => setError(readableError(e))
              )
              .finally(() => setBusy(false));
          }}
        >
          {busy ? "Making…" : "Make the form"}
        </button>
      </div>
    </>
  );
}
