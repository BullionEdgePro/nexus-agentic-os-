"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  NO_OFFPLAN_FILTER,
  OFFPLAN_BUILT_WORDS,
  OFFPLAN_PLAN_WORDS,
  OFFPLAN_SORT_WORDS,
  OFFPLAN_STATUSES,
  OFFPLAN_STATUS_WORDS,
  bedsWord,
  handoverLabel,
  offPlanChips,
  offPlanChoices,
  offPlanMapUrl,
  planLabel,
  planSplit,
  typesLabel,
  type OffPlanBuilt,
  type OffPlanFilter,
  type OffPlanPlanFilter,
  type OffPlanSort,
  type OffPlanStatusFilter,
  type OffPlanType,
  type PublicOffPlan,
} from "@nexus/shared";

/**
 * The off-plan search and project card (26 Dec 2026), like Bayut's project
 * search. One set for the CRM's Off-plan page and the agency website: each
 * page's own colours reach it through offplan-search.css.
 */

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;
const BEDS = [0, 1, 2, 3, 4, 5];
const digits = (s: string) => Number(s.replace(/[^0-9]/g, "")) || null;

export function OffPlanSearch({
  projects,
  filter,
  onChange,
  shown,
  statuses,
  note,
}: {
  /** Everything being searched: the pickers offer what these have. */
  projects: PublicOffPlan[];
  filter: OffPlanFilter;
  onChange: (f: OffPlanFilter) => void;
  shown: number;
  statuses: readonly OffPlanStatusFilter[];
  /** Said beside the count, e.g. while the rest of the list loads. */
  note?: string;
}) {
  const [open, setOpen] = useState(false);
  const choices = useMemo(() => offPlanChoices(projects), [projects]);
  const set = (patch: Partial<OffPlanFilter>) => onChange({ ...filter, ...patch });
  const chips = offPlanChips(filter);
  const clearAll = () => onChange({ ...NO_OFFPLAN_FILTER, sort: filter.sort });

  const select = (label: string, value: string, options: readonly (readonly [string, string])[], pick: (v: string) => void) => (
    <label className="ops-field">
      <span>{label}</span>
      <select value={value} onChange={(e) => pick(e.target.value)}>
        {options.map(([v, w]) => (
          <option key={v} value={v}>
            {w}
          </option>
        ))}
      </select>
    </label>
  );
  const price = (label: string, key: "priceMin" | "priceMax", hint: string) => (
    <label className="ops-field">
      <span>{label}</span>
      <input
        inputMode="numeric"
        placeholder={hint}
        value={filter[key]?.toLocaleString("en-US") ?? ""}
        onChange={(e) => set({ [key]: digits(e.target.value) } as Partial<OffPlanFilter>)}
      />
    </label>
  );
  const quick = (label: string, picks: { word: string; on: boolean; pick: Partial<OffPlanFilter> }[]) =>
    picks.length > 0 ? (
      <div className="ops-quick" role="group" aria-label={label}>
        <span className="ops-quick-label">{label}</span>
        {picks.map((p) => (
          <button key={p.word} type="button" className="ops-pill" aria-pressed={p.on} onClick={() => set(p.pick)}>
            {p.word}
          </button>
        ))}
      </div>
    ) : null;

  return (
    <div className="ops" role="search" aria-label="Off-plan projects">
      <div className="ops-top">
        <input
          type="search"
          className="ops-words"
          placeholder="Project, developer or area"
          aria-label="Search by project, developer or area"
          value={filter.q}
          onChange={(e) => set({ q: e.target.value })}
        />
        <button type="button" className="ops-pill ops-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide filters" : chips.length ? `Filters · ${chips.length}` : "Filters"}
        </button>
      </div>
      <div className={`ops-fields${open ? " open" : ""}`}>
        {select("Area", filter.area ?? "", [["", "Every area"], ...choices.areas.map((a) => [a, a] as const)], (v) => set({ area: v || null }))}
        {select("Developer", filter.developer ?? "", [["", "Every developer"], ...choices.developers.map((d) => [d, d] as const)], (v) => set({ developer: v || null }))}
        {select("Property type", filter.type ?? "", [["", "Any type"], ...choices.types.map((t) => [t.key, t.label] as const)], (v) => set({ type: (v || null) as OffPlanType | null }))}
        {price("Price from (AED)", "priceMin", "No minimum")}
        {price("Price up to (AED)", "priceMax", "No maximum")}
        {select("Handover by", String(filter.handoverBy ?? ""), [["", "Any year"], ...choices.years.map((y) => [String(y), `By ${y}`] as const)], (v) => set({ handoverBy: v ? Number(v) : null }))}
        {select("Plan type", filter.plan, Object.entries(OFFPLAN_PLAN_WORDS), (v) => set({ plan: v as OffPlanPlanFilter }))}
        {select("% complete", filter.built, Object.entries(OFFPLAN_BUILT_WORDS), (v) => set({ built: v as OffPlanBuilt }))}
        {select("Status", filter.status, statuses.map((s) => [s, OFFPLAN_STATUS_WORDS[s]] as const), (v) => set({ status: v as OffPlanStatusFilter }))}
        <div className="ops-field ops-beds" role="group" aria-label="Bedrooms">
          <span>Bedrooms</span>
          <div>
            {BEDS.map((n) => (
              <button
                key={n}
                type="button"
                className="ops-pill"
                aria-pressed={filter.beds.includes(n)}
                onClick={() => set({ beds: filter.beds.includes(n) ? filter.beds.filter((x) => x !== n) : [...filter.beds, n] })}
              >
                {bedsWord(n)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="ops-quicks">
        {quick(
          "Payment plan",
          choices.splits.map((s) => ({ word: s, on: filter.split === s, pick: { split: filter.split === s ? null : s } }))
        )}
        {quick(
          "Handover by",
          choices.years.slice(0, 8).map((y) => ({ word: String(y), on: filter.handoverBy === y, pick: { handoverBy: filter.handoverBy === y ? null : y } }))
        )}
      </div>
      {chips.length > 0 ? (
        <div className="ops-chips" role="group" aria-label="Filters in use">
          {chips.map((c) => (
            <button key={c.key} type="button" className="ops-chip" aria-label={`Remove ${c.label}`} onClick={() => set(c.clear)}>
              {c.label} <span aria-hidden="true">×</span>
            </button>
          ))}
          <button type="button" className="ops-clear" onClick={clearAll}>
            Clear all
          </button>
        </div>
      ) : null}
      <div className="ops-bar">
        <p className="ops-count" aria-live="polite">
          <strong>
            {shown.toLocaleString("en-US")} {shown === 1 ? "project" : "projects"}
          </strong>
          {note ? <span> {note}</span> : null}
        </p>
        <label className="ops-sort">
          <span>Sort by</span>
          <select value={filter.sort} onChange={(e) => set({ sort: e.target.value as OffPlanSort })}>
            {Object.entries(OFFPLAN_SORT_WORDS).map(([k, w]) => (
              <option key={k} value={k}>
                {w}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

const SEGMENTS = [
  ["booking", "Booking"],
  ["construction", "Construction"],
  ["handover", "Handover"],
  ["postHandover", "After handover"],
] as const;

/** One project as Bayut shows it; the page adds its own buttons as children. */
export function OffPlanCard({ project: p, children }: { project: PublicOffPlan; children?: ReactNode }) {
  const types = typesLabel(p.propertyTypes);
  const split = planSplit(p.plan);
  return (
    <article className={`opc opc-${p.status}`}>
      <div className={`opc-photo${p.coverUrl ? "" : " none"}`}>
        {p.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={p.coverUrl} src={p.coverUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
        ) : null}
        <span className="opc-status">{OFFPLAN_STATUSES.find((s) => s.key === p.status)?.label ?? p.status}</span>
      </div>
      <div className="opc-body">
        <h3 className="opc-name" dir="auto">
          {p.name}
        </h3>
        {p.developer ? (
          <p className="opc-quiet" dir="auto">
            by {p.developer}
          </p>
        ) : null}
        <p className="opc-quiet" dir="auto">
          {p.locationText ?? p.area ?? "Area not added"}
        </p>
        <p className="opc-price">{p.startingPriceAed !== null ? `From ${aed(p.startingPriceAed)}` : "Price on request"}</p>
        <dl className="opc-facts">
          <div>
            <dt>Payment plan</dt>
            <dd>{split ?? "Plan on request"}</dd>
          </div>
          <div>
            <dt>Handover</dt>
            <dd>{handoverLabel(p.handover)}</dd>
          </div>
          {types ? (
            <div>
              <dt>Type</dt>
              <dd>{types}</dd>
            </div>
          ) : null}
          {p.bedrooms ? (
            <div>
              <dt>Bedrooms</dt>
              <dd>{p.bedrooms}</dd>
            </div>
          ) : null}
          {p.sizeFromSqft !== null ? (
            <div>
              <dt>Size from</dt>
              <dd>{p.sizeFromSqft.toLocaleString("en-US")} sq ft</dd>
            </div>
          ) : null}
        </dl>
        {p.plan ? (
          <>
            <div className="op-bar" role="img" aria-label={`Payment plan: ${planLabel(p.plan)}`}>
              {SEGMENTS.map(([k, w]) => {
                const pct = p.plan?.[k] ?? 0;
                return pct > 0 ? <span key={k} className={`op-seg-${k}`} style={{ width: `${pct}%` }} title={`${w} ${pct}%`} /> : null;
              })}
            </div>
            <p className="opc-plan">{planLabel(p.plan)}</p>
          </>
        ) : null}
        {p.percentComplete !== null ? (
          <div className="opc-built">
            <span>{p.percentComplete}% complete</span>
            <progress max={100} value={p.percentComplete} aria-label={`${p.percentComplete}% complete`} />
          </div>
        ) : null}
        <div className="opc-actions">
          {children}
          <a className="ops-pill" href={offPlanMapUrl(p)} target="_blank" rel="noopener noreferrer">
            Map
          </a>
          {p.brochureUrl ? (
            <a className="ops-pill" href={p.brochureUrl} target="_blank" rel="noopener noreferrer">
              Brochure
            </a>
          ) : null}
        </div>
      </div>
    </article>
  );
}

/** Long lists open 24 at a time; a new search starts again at 24. */
export const OFFPLAN_STEP = 24;
export function useSteps(total: number, search: unknown): [number, ReactNode] {
  const [n, setN] = useState(OFFPLAN_STEP);
  useEffect(() => setN(OFFPLAN_STEP), [search]);
  const more =
    total > n ? (
      <div className="ops-more">
        <button type="button" className="ops-pill" onClick={() => setN(n + OFFPLAN_STEP)}>
          Show {Math.min(OFFPLAN_STEP, total - n)} more
        </button>
        <span>
          {n} of {total.toLocaleString("en-US")}
        </span>
      </div>
    ) : null;
  return [n, more];
}
