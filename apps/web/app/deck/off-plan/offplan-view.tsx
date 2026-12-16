"use client";

import { useState } from "react";
import {
  OFFPLAN_STATUSES,
  handoverLabel,
  offPlanShareText,
  planLabel,
  type OffPlanFields,
  type OffPlanProject,
  type OffPlanStatus,
} from "@nexus/shared";
import { useLang } from "@/lib/use-lang";
import { translate } from "@/lib/lang";

/**
 * The Off-plan page's parts (16 Dec 2026): project cards with the payment plan
 * as a bar, and an admin's editor. REM's look; the data is the business's own.
 */

/** The plan in Arabic, for the Arabic screens. */
export function planWordsAr(plan: OffPlanProject["plan"]): string {
  const parts: string[] = [];
  if (plan.booking) parts.push(`${plan.booking}% عند الحجز`);
  if (plan.construction) parts.push(`${plan.construction}% أثناء البناء`);
  if (plan.handover) parts.push(`${plan.handover}% عند التسليم`);
  if (plan.postHandover) parts.push(`${plan.postHandover}% بعد التسليم على ${plan.postHandoverMonths} شهرًا`);
  return parts.join(" · ");
}

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;
const statusWord = (s: OffPlanStatus) => OFFPLAN_STATUSES.find((x) => x.key === s)?.label ?? s;
const SEGMENTS = [
  ["booking", "Booking"],
  ["construction", "Construction"],
  ["handover", "Handover"],
  ["postHandover", "After handover"],
] as const;

export function OffPlanCards(props: {
  projects: OffPlanProject[];
  business: string;
  canEdit: boolean;
  onEdit: (p: OffPlanProject) => void;
  onDelete: (p: OffPlanProject) => void;
}) {
  const lang = useLang();
  const tr = (text: string) => translate(text, lang);
  if (props.projects.length === 0) {
    return (
      <p className="wf-board-empty">
        No off-plan projects yet.{props.canEdit ? " Add the projects you sell, with their payment plans, and your team can filter and send them." : ""}
      </p>
    );
  }
  return (
    <ul className="op-grid">
      {props.projects.map((p) => (
        <li key={p.id} className={`op-card op-${p.status}`}>
          <div className="op-top">
            <span className="op-status">{tr(statusWord(p.status))}</span>
            <span className="op-handover">{tr("Handover")} {handoverLabel(p.handover)}</span>
          </div>
          <h3 dir="auto">{p.name}</h3>
          <p className="op-meta" dir="auto">
            {[p.developer, p.area].filter(Boolean).join(" · ") || "Developer and area not added"}
          </p>
          <div className="op-facts">
            <span>
              <small>{tr("From")}</small>
              <strong dir="ltr">{p.startingPriceAed !== null ? aed(p.startingPriceAed) : tr("Price on request")}</strong>
            </span>
            {p.bedrooms ? (
              <span>
                <small>{tr("Bedrooms")}</small>
                <strong dir="auto">{p.bedrooms}</strong>
              </span>
            ) : null}
          </div>
          <div className="op-bar" role="img" aria-label={`Payment plan: ${planLabel(p.plan)}`}>
            {SEGMENTS.filter(([k]) => p.plan[k] > 0).map(([k, w]) => (
              <span key={k} className={`op-seg op-seg-${k}`} style={{ width: `${p.plan[k]}%` }} title={`${w} ${p.plan[k]}%`} />
            ))}
          </div>
          <p className="op-plan">{lang === "ar" ? planWordsAr(p.plan) : planLabel(p.plan)}</p>
          {p.notes ? (
            <p className="op-notes" dir="auto">
              {p.notes}
            </p>
          ) : null}
          <div className="op-actions">
            <a className="kit-pill" href={`https://wa.me/?text=${encodeURIComponent(offPlanShareText(p, props.business))}`} target="_blank" rel="noopener noreferrer">
              {tr("Send on WhatsApp")}
            </a>
            {p.brochureUrl ? (
              <a className="kit-pill quiet" href={p.brochureUrl} target="_blank" rel="noopener noreferrer">
                {tr("Brochure")}
              </a>
            ) : null}
            {props.canEdit ? (
              <>
                <button type="button" className="kit-pill quiet" onClick={() => props.onEdit(p)}>
                  {tr("Edit")}
                </button>
                <button type="button" className="kit-pill quiet op-danger" onClick={() => props.onDelete(p)}>
                  {tr("Delete")}
                </button>
              </>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

type Draft = {
  name: string;
  developer: string;
  area: string;
  handover: string;
  startingPriceAed: string;
  bedrooms: string;
  status: OffPlanStatus;
  booking: string;
  construction: string;
  handoverShare: string;
  postHandover: string;
  postHandoverMonths: string;
  brochureUrl: string;
  notes: string;
};
const draftOf = (p: OffPlanProject | null): Draft => ({
  name: p?.name ?? "",
  developer: p?.developer ?? "",
  area: p?.area ?? "",
  handover: p?.handover ?? "",
  startingPriceAed: p?.startingPriceAed != null ? String(p.startingPriceAed) : "",
  bedrooms: p?.bedrooms ?? "",
  status: p?.status ?? "selling",
  booking: p ? String(p.plan.booking) : "",
  construction: p ? String(p.plan.construction) : "",
  handoverShare: p ? String(p.plan.handover) : "",
  postHandover: p ? String(p.plan.postHandover) : "",
  postHandoverMonths: p && p.plan.postHandoverMonths ? String(p.plan.postHandoverMonths) : "",
  brochureUrl: p?.brochureUrl ?? "",
  notes: p?.notes ?? "",
});
const num = (s: string) => (s.trim() === "" ? 0 : Number(s));

export function OffPlanEditor(props: {
  project: OffPlanProject | null;
  busy: boolean;
  message: string;
  onSave: (fields: OffPlanFields) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState<Draft>(() => draftOf(props.project));
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value }));
  const total = num(d.booking) + num(d.construction) + num(d.handoverShare) + num(d.postHandover);
  const field = (label: string, k: keyof Draft, extra: Record<string, unknown> = {}) => (
    <label className="op-field">
      <span>{label}</span>
      <input className="ld-search op-input" value={d[k]} onChange={set(k)} {...extra} />
    </label>
  );
  return (
    <form
      className="op-editor"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSave({
          name: d.name,
          developer: d.developer || null,
          area: d.area || null,
          handover: d.handover || null,
          startingPriceAed: d.startingPriceAed ? Number(d.startingPriceAed.replace(/[,\s]/g, "")) : null,
          bedrooms: d.bedrooms || null,
          status: d.status,
          plan: {
            booking: num(d.booking),
            construction: num(d.construction),
            handover: num(d.handoverShare),
            postHandover: num(d.postHandover),
            postHandoverMonths: num(d.postHandoverMonths),
          },
          brochureUrl: d.brochureUrl || null,
          notes: d.notes || null,
        });
      }}
    >
      <h3>{props.project ? `Edit ${props.project.name}` : "Add an off-plan project"}</h3>
      <div className="op-fields">
        {field("Project name", "name", { required: true, maxLength: 120 })}
        {field("Developer", "developer", { maxLength: 80 })}
        {field("Area", "area", { maxLength: 80 })}
        {field("Handover", "handover", { placeholder: "2028-Q2", pattern: "20[0-9]{2}-Q[1-4]" })}
        {field("Starting price (AED)", "startingPriceAed", { inputMode: "numeric" })}
        {field("Bedrooms", "bedrooms", { placeholder: "Studio to 3", maxLength: 40 })}
        <label className="op-field">
          <span>Status</span>
          <select className="ld-search op-input" value={d.status} onChange={set("status")}>
            {OFFPLAN_STATUSES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="op-planset">
        <legend>Payment plan</legend>
        <div className="op-fields">
          {field("Booking %", "booking", { inputMode: "numeric" })}
          {field("During construction %", "construction", { inputMode: "numeric" })}
          {field("On handover %", "handoverShare", { inputMode: "numeric" })}
          {field("After handover %", "postHandover", { inputMode: "numeric" })}
          {field("Months after handover", "postHandoverMonths", { inputMode: "numeric" })}
        </div>
        <p className={`op-total${total === 100 ? " ok" : ""}`}>{total === 100 ? "Adds up to 100%" : `Adds up to ${total}% — it must be 100%`}</p>
      </fieldset>
      {field("Brochure link", "brochureUrl", { placeholder: "https://", type: "url" })}
      <label className="op-field">
        <span>Notes for your team</span>
        <textarea className="ld-search op-input" rows={3} maxLength={2000} value={d.notes} onChange={set("notes")} />
      </label>
      {props.message ? <p className="op-msg">{props.message}</p> : null}
      <div className="op-actions">
        <button type="button" className="kit-pill quiet" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="submit" className="kit-pill op-save" disabled={props.busy}>
          Save project
        </button>
      </div>
    </form>
  );
}
