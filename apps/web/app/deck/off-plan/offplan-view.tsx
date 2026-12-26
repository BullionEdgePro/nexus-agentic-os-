"use client";

import { useState } from "react";
import {
  OFFPLAN_STATUSES,
  OFFPLAN_TYPES,
  handoverLabel,
  offPlanAreas,
  offPlanMapUrl,
  offPlanShareText,
  planSplit,
  typesLabel,
  type LiveListing,
  type OffPlanFields,
  type OffPlanProject,
  type OffPlanStatus,
  type OffPlanType,
} from "@nexus/shared";
import { OffPlanCard } from "./offplan-search";

/**
 * The Off-plan page's parts (16 Dec 2026): project cards with the payment plan
 * as a bar, and an admin's editor. REM's look; the data is the business's own.
 * Since 26 Dec 2026 also a list, the areas, and the agency's own off-plan units
 * live on Bayut.
 */

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;
const statusWord = (s: OffPlanStatus) => OFFPLAN_STATUSES.find((x) => x.key === s)?.label ?? s;

export type OffPlanLook = "cards" | "list" | "areas";

export function OffPlanCards(props: {
  projects: OffPlanProject[];
  business: string;
  canEdit: boolean;
  look?: "cards" | "list";
  onEdit: (p: OffPlanProject) => void;
  onDelete: (p: OffPlanProject) => void;
  onWebsite: (p: OffPlanProject, on: boolean) => void;
}) {
  const buttons = (p: OffPlanProject) => (
    <>
      <a className="ops-pill op-main" href={`https://wa.me/?text=${encodeURIComponent(offPlanShareText(p, props.business))}`} target="_blank" rel="noopener noreferrer">
        Send on WhatsApp
      </a>
      {p.sourceUrl ? (
        <a className="ops-pill" href={p.sourceUrl} target="_blank" rel="noopener noreferrer">
          Project page
        </a>
      ) : null}
      {props.canEdit ? (
        <>
          <button type="button" className="ops-pill" onClick={() => props.onEdit(p)}>
            Edit
          </button>
          <button type="button" className="ops-pill op-danger" onClick={() => props.onDelete(p)}>
            Delete
          </button>
          <label className="op-check">
            <input type="checkbox" checked={p.onWebsite} onChange={(e) => props.onWebsite(p, e.target.checked)} />
            On website
          </label>
        </>
      ) : null}
    </>
  );
  if (props.look === "list") {
    return (
      <ul className="op-list">
        {props.projects.map((p) => (
          <li key={p.id}>
            <div className="op-list-main">
              <strong dir="auto">{p.name}</strong>
              <span dir="auto">{[p.developer && `by ${p.developer}`, p.area].filter(Boolean).join(" · ") || "Developer and area not added"}</span>
            </div>
            <div className="op-list-facts">
              <strong>{p.startingPriceAed !== null ? `From ${aed(p.startingPriceAed)}` : "Price on request"}</strong>
              <span>
                {[statusWord(p.status), planSplit(p.plan) ?? "Plan on request", `Handover ${handoverLabel(p.handover)}`, typesLabel(p.propertyTypes), p.bedrooms && `Beds ${p.bedrooms}`, p.percentComplete !== null && `${p.percentComplete}% complete`]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            <div className="opc-actions">
              {buttons(p)}
              <a className="ops-pill" href={offPlanMapUrl(p)} target="_blank" rel="noopener noreferrer">
                Map
              </a>
              {p.brochureUrl ? (
                <a className="ops-pill" href={p.brochureUrl} target="_blank" rel="noopener noreferrer">
                  Brochure
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul className="op-grid">
      {props.projects.map((p) => (
        <li key={p.id}>
          <OffPlanCard project={p}>
            {p.notes ? (
              <p className="op-notes" dir="auto">
                {p.notes}
              </p>
            ) : null}
            {buttons(p)}
          </OffPlanCard>
        </li>
      ))}
    </ul>
  );
}

/** The projects by area: how many, the lowest price, a map; picking one shows its cards. */
export function OffPlanAreas({ projects, onPick }: { projects: OffPlanProject[]; onPick: (area: string) => void }) {
  return (
    <ul className="wf-finder-areas op-areas">
      {offPlanAreas(projects).map((a) => (
        <li key={a.name}>
          <button type="button" className="wf-finder-area" disabled={a.area === null} onClick={() => a.area && onPick(a.area)}>
            <strong>{a.name}</strong>
            <span>
              {a.count === 1 ? "1 project" : `${a.count} projects`}
              {a.priceFrom !== null ? ` · from ${aed(a.priceFrom)}` : ""}
            </span>
          </button>
          {a.mapUrl ? (
            <a className="ops-pill" href={a.mapUrl} target="_blank" rel="noopener noreferrer">
              Map
            </a>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * The agency's own units that Bayut marks as not completed (26 Dec 2026). They
 * come in with the Bayut sync; a staff member is given only their own.
 */
export function OurOffPlanUnits({ listings, cardHref, seesAll }: { listings: LiveListing[]; cardHref: (unitId: string) => string; seesAll: boolean }) {
  return (
    <section className="wf-window-part" aria-labelledby="op-ours">
      <h2 id="op-ours" className="wf-live-title">
        {seesAll ? "Our off-plan units on Bayut" : "My off-plan units on Bayut"} · {listings.length}
      </h2>
      {listings.length === 0 ? (
        <p className="wf-board-empty">
          {seesAll ? "None of the listings live on Bayut now is marked as under construction." : "None of your listings live on Bayut now is marked as under construction."} A unit
          marked that way on Bayut shows here by itself.
        </p>
      ) : (
        <ul className="wf-finder-cards">
          {listings.map((l) => (
            <li key={l.unitId} className="wf-finder-card">
              {l.cover ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={l.cover} alt="" loading="lazy" referrerPolicy="no-referrer" />
              ) : (
                <span className="wf-finder-nophoto" aria-hidden="true" />
              )}
              <div className="wf-finder-card-text">
                <strong>{l.priceAed !== null ? aed(Math.round(l.priceAed)) : "No price"}</strong>
                <span dir="auto">{l.title ?? "No title"}</span>
                <span className="wf-bayut-meta">
                  {[l.place, l.bedrooms === null ? null : l.bedrooms === 0 ? "Studio" : `${l.bedrooms} bed`, l.sizeSqft !== null ? `${Math.round(l.sizeSqft).toLocaleString("en-US")} sq ft` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {l.agentName ? <span className="wf-bayut-meta">Listed by {l.agentName}</span> : null}
                {l.canOpen ? (
                  <a className="kit-pill quiet" href={cardHref(l.unitId)}>
                    Open card
                  </a>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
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
  propertyTypes: OffPlanType[];
  coverUrl: string;
  percentComplete: string;
  sizeFromSqft: string;
  locationText: string;
  sourceUrl: string;
  onWebsite: boolean;
};
/** The draft's fields that are typed as text. */
type TextKey = Exclude<keyof Draft, "propertyTypes" | "onWebsite">;
const draftOf = (p: OffPlanProject | null): Draft => ({
  name: p?.name ?? "",
  developer: p?.developer ?? "",
  area: p?.area ?? "",
  handover: p?.handover ?? "",
  startingPriceAed: p?.startingPriceAed != null ? String(p.startingPriceAed) : "",
  bedrooms: p?.bedrooms ?? "",
  status: p?.status ?? "selling",
  booking: p?.plan ? String(p.plan.booking) : "",
  construction: p?.plan ? String(p.plan.construction) : "",
  handoverShare: p?.plan ? String(p.plan.handover) : "",
  postHandover: p?.plan ? String(p.plan.postHandover) : "",
  postHandoverMonths: p?.plan?.postHandoverMonths ? String(p.plan.postHandoverMonths) : "",
  brochureUrl: p?.brochureUrl ?? "",
  notes: p?.notes ?? "",
  propertyTypes: p?.propertyTypes ?? [],
  coverUrl: p?.coverUrl ?? "",
  percentComplete: p?.percentComplete != null ? String(p.percentComplete) : "",
  sizeFromSqft: p?.sizeFromSqft != null ? String(p.sizeFromSqft) : "",
  locationText: p?.locationText ?? "",
  sourceUrl: p?.sourceUrl ?? "",
  onWebsite: p?.onWebsite ?? true,
});
const num = (s: string) => (s.trim() === "" ? 0 : Number(s));
const numOrNull = (s: string) => (s.trim() === "" ? null : Number(s.replace(/[,%\s]/g, "")));

export function OffPlanEditor(props: {
  project: OffPlanProject | null;
  busy: boolean;
  message: string;
  onSave: (fields: OffPlanFields) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState<Draft>(() => draftOf(props.project));
  const set = (k: TextKey) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value }));
  const total = num(d.booking) + num(d.construction) + num(d.handoverShare) + num(d.postHandover);
  // A project from a spreadsheet may have no plan: "Plan on request" (26 Dec 2026).
  const mayHaveNoPlan = props.project !== null && props.project.source !== "own";
  const field = (label: string, k: TextKey, extra: Record<string, unknown> = {}) => (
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
          plan: mayHaveNoPlan && total === 0 ? null : {
            booking: num(d.booking),
            construction: num(d.construction),
            handover: num(d.handoverShare),
            postHandover: num(d.postHandover),
            postHandoverMonths: num(d.postHandoverMonths),
          },
          brochureUrl: d.brochureUrl || null,
          notes: d.notes || null,
          propertyTypes: d.propertyTypes,
          coverUrl: d.coverUrl || null,
          percentComplete: numOrNull(d.percentComplete),
          sizeFromSqft: numOrNull(d.sizeFromSqft),
          locationText: d.locationText || null,
          sourceUrl: d.sourceUrl || null,
          onWebsite: d.onWebsite,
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
        {field("Size from (sq ft)", "sizeFromSqft", { inputMode: "numeric" })}
        {field("% complete", "percentComplete", { inputMode: "numeric", placeholder: "0 to 100" })}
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
        <legend>Property types</legend>
        <div className="op-types">
          {OFFPLAN_TYPES.map((t) => (
            <label key={t.key} className="op-check">
              <input
                type="checkbox"
                checked={d.propertyTypes.includes(t.key)}
                onChange={(e) => setD((x) => ({ ...x, propertyTypes: e.target.checked ? [...x.propertyTypes, t.key] : x.propertyTypes.filter((k) => k !== t.key) }))}
              />
              {t.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="op-planset">
        <legend>Payment plan</legend>
        <div className="op-fields">
          {field("Booking %", "booking", { inputMode: "numeric" })}
          {field("During construction %", "construction", { inputMode: "numeric" })}
          {field("On handover %", "handoverShare", { inputMode: "numeric" })}
          {field("After handover %", "postHandover", { inputMode: "numeric" })}
          {field("Months after handover", "postHandoverMonths", { inputMode: "numeric" })}
        </div>
        {total === 0 ? (
          <p className="op-total hint">{mayHaveNoPlan ? 'Leave it empty to show "Plan on request", or fill in parts that add up to 100%' : "The four parts must add up to 100%"}</p>
        ) : (
          <p className={`op-total${total === 100 ? " ok" : ""}`}>{total === 100 ? "Adds up to 100%" : `Adds up to ${total}%. It must be 100%`}</p>
        )}
      </fieldset>
      <div className="op-fields">
        {field("Full location (for search and the map)", "locationText", { maxLength: 200, placeholder: "Sobha Hartland 2, MBR City, Dubai" })}
        {field("Photo link", "coverUrl", { placeholder: "https://", type: "url" })}
        {field("Brochure link", "brochureUrl", { placeholder: "https://", type: "url" })}
        {field("Project page link (your team only)", "sourceUrl", { placeholder: "https://", type: "url" })}
      </div>
      <label className="op-check">
        <input type="checkbox" checked={d.onWebsite} onChange={(e) => setD((x) => ({ ...x, onWebsite: e.target.checked }))} />
        Show it on the agency website while it is selling
      </label>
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
