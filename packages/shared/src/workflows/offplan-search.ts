import { OFFPLAN_TYPES, offPlanMapUrl, planSplit, type OffPlanType, type PublicOffPlan } from "./offplan.js";

/**
 * Finding an off-plan project (26 Dec 2026), the way Bayut's project search
 * does: place, developer, type, bedrooms, price, handover, payment plan and how
 * much is built. The CRM's Off-plan page and the agency website both use this.
 * A range or a pick leaves out a project whose figure is not known.
 */

export type OffPlanPlanFilter = "any" | "post_handover" | "booking_10";
export type OffPlanBuilt = "any" | "under_25" | "25_50" | "50_75" | "over_75";
export type OffPlanStatusFilter = "open" | "selling" | "launching" | "all";
export type OffPlanSort = "newest" | "handover" | "price-up" | "price-down";
export type OffPlanFilter = {
  q: string;
  area: string | null;
  developer: string | null;
  type: OffPlanType | null;
  /** 0 is a studio, 5 is five or more; a project with any of them matches. */
  beds: number[];
  priceMin: number | null;
  priceMax: number | null;
  /** Handover in or before this year. */
  handoverBy: number | null;
  plan: OffPlanPlanFilter;
  /** "60/40": paid by the end of construction / on or after handover. */
  split: string | null;
  built: OffPlanBuilt;
  status: OffPlanStatusFilter;
  sort: OffPlanSort;
};
export const NO_OFFPLAN_FILTER: OffPlanFilter = {
  q: "",
  area: null,
  developer: null,
  type: null,
  beds: [],
  priceMin: null,
  priceMax: null,
  handoverBy: null,
  plan: "any",
  split: null,
  built: "any",
  status: "open",
  sort: "newest",
};

export const OFFPLAN_PLAN_WORDS: Record<OffPlanPlanFilter, string> = { any: "Any plan", post_handover: "Post-handover plan", booking_10: "Booking 10% or less" };
export const OFFPLAN_BUILT_WORDS: Record<OffPlanBuilt, string> = { any: "Any % complete", under_25: "Under 25% complete", "25_50": "25 to 50% complete", "50_75": "50 to 75% complete", over_75: "Over 75% complete" };
export const OFFPLAN_STATUS_WORDS: Record<OffPlanStatusFilter, string> = { open: "Selling and launching", selling: "Selling now", launching: "Launching soon", all: "All, with sold out" };
export const OFFPLAN_SORT_WORDS: Record<OffPlanSort, string> = { newest: "Newest first", handover: "Handover, soonest", "price-up": "Price, low to high", "price-down": "Price, high to low" };
export const bedsWord = (n: number): string => (n === 0 ? "Studio" : n >= 5 ? "5+" : String(n));

type Searchable = PublicOffPlan & { createdAt?: string };
const MOST_BEDS = 12;

/** The bedroom counts a project's words name: "Studio to 3" is 0, 1, 2, 3; "4+" is 4 and more. */
export function bedroomsOf(words: string | null): number[] {
  if (!words) return [];
  const s = words
    .toLowerCase()
    .replace(/studios?/g, " 0 ")
    .replace(/bed\s*rooms?|beds?|b\/r|brs?|bhk/g, " ")
    .replace(/\s+(to|till|until|through)\s+|\s*[–—]\s*/g, "-");
  const out = new Set<number>();
  for (const m of s.matchAll(/(\d+)(?:\s*-\s*(\d+)|\s*(\+))?/g)) {
    const from = Number(m[1]);
    const to = m[2] !== undefined ? Number(m[2]) : m[3] ? MOST_BEDS : from;
    for (let n = from; n <= Math.min(to, MOST_BEDS); n++) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

const same = (a: string | null, b: string) => (a ?? "").trim().toLowerCase() === b.trim().toLowerCase();
const inRange = (v: number | null, min: number | null, max: number | null) =>
  (min === null && max === null) || (v !== null && (min === null || v >= min) && (max === null || v <= max));
const BUILT: Record<Exclude<OffPlanBuilt, "any">, (n: number) => boolean> = {
  under_25: (n) => n < 25,
  "25_50": (n) => n >= 25 && n <= 50,
  "50_75": (n) => n >= 50 && n <= 75,
  over_75: (n) => n > 75,
};

/** Unknown values last, whichever way the list runs. */
const by = <T, V>(value: (p: T) => V | null, order: (a: V, b: V) => number) => (a: T, b: T) => {
  const x = value(a);
  const y = value(b);
  return x === null ? (y === null ? 0 : 1) : y === null ? -1 : order(x, y);
};

export function offPlanShown<T extends Searchable>(projects: T[], f: OffPlanFilter): T[] {
  const words = f.q.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const kept = projects.filter((p) => {
    if (f.status === "open" ? p.status !== "selling" && p.status !== "launching" : f.status !== "all" && p.status !== f.status) return false;
    if (f.area !== null && !same(p.area, f.area)) return false;
    if (f.developer !== null && !same(p.developer, f.developer)) return false;
    if (f.type !== null && !p.propertyTypes.includes(f.type)) return false;
    if (f.beds.length && !bedroomsOf(p.bedrooms).some((n) => f.beds.includes(Math.min(n, 5)))) return false;
    if (!inRange(p.startingPriceAed, f.priceMin, f.priceMax)) return false;
    if (f.handoverBy !== null && (!p.handover || Number(p.handover.slice(0, 4)) > f.handoverBy)) return false;
    if (f.plan === "post_handover" && !p.plan?.postHandover) return false;
    // A plan read from "60/40" does not say its booking share, so it is not called a small one.
    if (f.plan === "booking_10" && !(p.plan && p.plan.booking > 0 && p.plan.booking <= 10)) return false;
    if (f.split !== null && planSplit(p.plan) !== f.split) return false;
    if (f.built !== "any" && (p.percentComplete === null || !BUILT[f.built](p.percentComplete))) return false;
    if (words.length) {
      const types = OFFPLAN_TYPES.filter((t) => p.propertyTypes.includes(t.key)).map((t) => `${t.key} ${t.label}`);
      const hay = [p.name, p.developer, p.area, p.locationText, p.bedrooms, ...types].filter(Boolean).join(" ").toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
  if (f.sort === "handover") return kept.sort(by((p) => p.handover, (a, b) => a.localeCompare(b)));
  if (f.sort === "price-up") return kept.sort(by((p) => p.startingPriceAed, (a, b) => a - b));
  if (f.sort === "price-down") return kept.sort(by((p) => p.startingPriceAed, (a, b) => b - a));
  // The website is sent no dates: its list arrives newest first and stays so.
  return kept.sort(by((p) => p.createdAt ?? null, (a, b) => b.localeCompare(a)));
}

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;

/** What is being filtered by, one chip each; `clear` is what taking the chip off sets. */
export function offPlanChips(f: OffPlanFilter): { key: string; label: string; clear: Partial<OffPlanFilter> }[] {
  const chips: { key: string; label: string; clear: Partial<OffPlanFilter> }[] = [];
  const add = (on: boolean, key: string, label: string, clear: Partial<OffPlanFilter>) => on && chips.push({ key, label, clear });
  add(f.q.trim() !== "", "q", `"${f.q.trim()}"`, { q: "" });
  add(f.area !== null, "area", f.area ?? "", { area: null });
  add(f.developer !== null, "developer", `By ${f.developer}`, { developer: null });
  add(f.type !== null, "type", OFFPLAN_TYPES.find((t) => t.key === f.type)?.label ?? "", { type: null });
  for (const n of [...f.beds].sort((a, b) => a - b)) add(true, `beds-${n}`, n === 0 ? "Studio" : `${bedsWord(n)} bed`, { beds: f.beds.filter((x) => x !== n) });
  add(f.priceMin !== null, "priceMin", `From ${aed(f.priceMin ?? 0)}`, { priceMin: null });
  add(f.priceMax !== null, "priceMax", `Up to ${aed(f.priceMax ?? 0)}`, { priceMax: null });
  add(f.handoverBy !== null, "handoverBy", `Handover by ${f.handoverBy}`, { handoverBy: null });
  add(f.plan !== "any", "plan", OFFPLAN_PLAN_WORDS[f.plan], { plan: "any" });
  add(f.split !== null, "split", `${f.split} plan`, { split: null });
  add(f.built !== "any", "built", OFFPLAN_BUILT_WORDS[f.built], { built: "any" });
  add(f.status !== "open", "status", OFFPLAN_STATUS_WORDS[f.status], { status: "open" });
  return chips;
}

/** Each value once however it is capitalised, A to Z. */
function names(values: (string | null)[]): string[] {
  const seen = new Map<string, string>();
  for (const v of values) {
    const t = v?.trim();
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

export type OffPlanChoices = { areas: string[]; developers: string[]; types: { key: OffPlanType; label: string }[]; splits: string[]; years: number[] };

/** What the pickers offer: only what the projects have, so no pick is empty by itself. */
export function offPlanChoices(projects: Searchable[]): OffPlanChoices {
  const types = new Set(projects.flatMap((p) => p.propertyTypes));
  const splits = new Set(projects.map((p) => planSplit(p.plan)).filter((s): s is string => s !== null));
  const years = new Set(projects.flatMap((p) => (p.handover ? [Number(p.handover.slice(0, 4))] : [])));
  return {
    areas: names(projects.map((p) => p.area)),
    developers: names(projects.map((p) => p.developer)),
    types: OFFPLAN_TYPES.filter((t) => types.has(t.key)),
    splits: [...splits].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)),
    years: [...years].sort((a, b) => a - b),
  };
}

export type OffPlanArea = { name: string; area: string | null; count: number; priceFrom: number | null; mapUrl: string | null };

/** The projects grouped by area, A to Z, with the lowest starting price; no area last. */
export function offPlanAreas(projects: Searchable[]): OffPlanArea[] {
  const groups = new Map<string, Searchable[]>();
  for (const p of projects) {
    const key = p.area?.trim().toLowerCase() ?? "";
    const group = groups.get(key);
    if (group) group.push(p);
    else groups.set(key, [p]);
  }
  return [...groups.entries()]
    .map(([key, ps]) => {
      const area = key ? ps[0].area!.trim() : null;
      const prices = ps.flatMap((p) => (p.startingPriceAed === null ? [] : [p.startingPriceAed]));
      return {
        name: area ?? "Area not given",
        area,
        count: ps.length,
        priceFrom: prices.length ? prices.reduce((a, b) => Math.min(a, b)) : null,
        mapUrl: area ? offPlanMapUrl({ name: area, area, locationText: null }) : null,
      };
    })
    .sort((a, b) => (a.area === null ? 1 : b.area === null ? -1 : a.name.localeCompare(b.name)));
}
