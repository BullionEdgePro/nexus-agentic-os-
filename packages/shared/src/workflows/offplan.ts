/**
 * REM-style off-plan projects (16 Dec 2026, migration 131). A business keeps
 * its own list of off-plan projects - name, developer, area, handover, a
 * starting price and the payment plan - and staff filter it by what a buyer
 * asks for and send one to a customer. No outside project database: each
 * business types its own.
 */

export type OffPlanStatus = "launching" | "selling" | "sold_out" | "completed";
export const OFFPLAN_STATUSES: readonly { key: OffPlanStatus; label: string }[] = [
  { key: "launching", label: "Launching soon" },
  { key: "selling", label: "Selling" },
  { key: "sold_out", label: "Sold out" },
  { key: "completed", label: "Completed" },
];
const STATUS_KEYS = new Set<string>(OFFPLAN_STATUSES.map((s) => s.key));

/** Shares of the price, in whole percent, that together make 100. */
export type PaymentPlan = { booking: number; construction: number; handover: number; postHandover: number; postHandoverMonths: number };

export type OffPlanFields = {
  name: string;
  developer: string | null;
  area: string | null;
  /** "2028-Q2", or null when not announced. */
  handover: string | null;
  startingPriceAed: number | null;
  bedrooms: string | null;
  status: OffPlanStatus;
  plan: PaymentPlan;
  brochureUrl: string | null;
  notes: string | null;
};
export type OffPlanProject = OffPlanFields & { id: string };

const text = (v: unknown, max: number): string | null | undefined => {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (!t) return null;
  return t.length > max ? undefined : t;
};
const share = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
};

export function parseOffPlan(raw: unknown): { ok: true; value: OffPlanFields } | { ok: false; error: string } {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const name = text(r.name, 120);
  if (!name) return { ok: false, error: "Give the project a name (up to 120 characters)." };
  const developer = text(r.developer, 80);
  const area = text(r.area, 80);
  const bedrooms = text(r.bedrooms, 40);
  const notes = text(r.notes, 2000);
  if (developer === undefined || area === undefined || bedrooms === undefined) return { ok: false, error: "Keep developer and area under 80 characters, bedrooms under 40." };
  if (notes === undefined) return { ok: false, error: "Keep the notes under 2,000 characters." };

  const handover = text(r.handover, 7);
  if (handover === undefined || (handover !== null && !/^20\d\d-Q[1-4]$/.test(handover))) {
    return { ok: false, error: "Handover is a year and quarter, like 2028-Q2." };
  }

  let startingPriceAed: number | null = null;
  if (r.startingPriceAed !== null && r.startingPriceAed !== undefined && r.startingPriceAed !== "") {
    const n = typeof r.startingPriceAed === "string" ? Number(r.startingPriceAed.replace(/[,\s]/g, "")) : r.startingPriceAed;
    if (typeof n !== "number" || !Number.isFinite(n) || n <= 0 || n > 1_000_000_000) return { ok: false, error: "The starting price is an AED amount above 0." };
    startingPriceAed = Math.round(n);
  }

  const status = r.status ?? "selling";
  if (typeof status !== "string" || !STATUS_KEYS.has(status)) return { ok: false, error: "Pick the project's status from the list." };

  const p = r.plan && typeof r.plan === "object" ? (r.plan as Record<string, unknown>) : {};
  const plan = { booking: share(p.booking ?? 0), construction: share(p.construction ?? 0), handover: share(p.handover ?? 0), postHandover: share(p.postHandover ?? 0) };
  if (Object.values(plan).some((v) => v === null)) return { ok: false, error: "Each part of the payment plan is a whole percent from 0 to 100." };
  const total = plan.booking! + plan.construction! + plan.handover! + plan.postHandover!;
  if (total !== 100) return { ok: false, error: `The payment plan must add up to 100%. It adds up to ${total}% now.` };
  const months = p.postHandoverMonths === undefined || p.postHandoverMonths === null || p.postHandoverMonths === "" ? 0 : Number(p.postHandoverMonths);
  if (!Number.isInteger(months) || months < 0 || months > 120) return { ok: false, error: "Months after handover is a whole number up to 120." };
  if (plan.postHandover! > 0 && months === 0) return { ok: false, error: "Say over how many months the after-handover share is paid." };

  const brochure = text(r.brochureUrl, 500);
  if (brochure === undefined || (brochure !== null && !/^https:\/\/[^\s]+$/i.test(brochure))) {
    return { ok: false, error: "The brochure link must start with https://." };
  }

  return {
    ok: true,
    value: {
      name,
      developer,
      area,
      handover,
      startingPriceAed,
      bedrooms,
      status: status as OffPlanStatus,
      plan: { booking: plan.booking!, construction: plan.construction!, handover: plan.handover!, postHandover: plan.postHandover!, postHandoverMonths: plan.postHandover! > 0 ? months : 0 },
      brochureUrl: brochure,
      notes,
    },
  };
}

/** "10% booking · 50% during construction · 40% after handover over 24 months". */
export function planLabel(plan: PaymentPlan): string {
  const parts: string[] = [];
  if (plan.booking) parts.push(`${plan.booking}% booking`);
  if (plan.construction) parts.push(`${plan.construction}% during construction`);
  if (plan.handover) parts.push(`${plan.handover}% on handover`);
  if (plan.postHandover) parts.push(`${plan.postHandover}% after handover over ${plan.postHandoverMonths} months`);
  return parts.join(" · ");
}

/** "2028-Q2" -> "Q2 2028". */
export const handoverLabel = (h: string | null): string => (h ? `${h.slice(5)} ${h.slice(0, 4)}` : "To be announced");

export type OffPlanPlanFilter = "any" | "post_handover" | "booking_10";
export type OffPlanFilter = {
  q: string;
  area: string;
  plan: OffPlanPlanFilter;
  /** Handover in or before this year. */
  handoverBy: number | null;
  maxPriceAed: number | null;
  hideSoldOut: boolean;
};

export function offPlanShown<T extends OffPlanFields>(projects: T[], f: OffPlanFilter): T[] {
  const q = f.q.trim().toLowerCase();
  return projects.filter((p) => {
    if (f.area !== "all" && p.area !== f.area) return false;
    if (f.plan === "post_handover" && p.plan.postHandover === 0) return false;
    if (f.plan === "booking_10" && p.plan.booking > 10) return false;
    if (f.handoverBy !== null && (!p.handover || Number(p.handover.slice(0, 4)) > f.handoverBy)) return false;
    if (f.maxPriceAed !== null && (p.startingPriceAed === null || p.startingPriceAed > f.maxPriceAed)) return false;
    if (f.hideSoldOut && (p.status === "sold_out" || p.status === "completed")) return false;
    if (q && ![p.name, p.developer, p.area, p.bedrooms].some((v) => v && v.toLowerCase().includes(q))) return false;
    return true;
  });
}

/** The message an agent sends a customer about one project. */
export function offPlanShareText(p: OffPlanFields, businessName: string): string {
  const lines = [
    `${p.name}${p.developer ? ` by ${p.developer}` : ""}${p.area ? `, ${p.area}` : ""}`,
    p.startingPriceAed !== null ? `From AED ${p.startingPriceAed.toLocaleString("en-US")}` : null,
    p.bedrooms ? `Bedrooms: ${p.bedrooms}` : null,
    `Handover: ${handoverLabel(p.handover)}`,
    `Payment plan: ${planLabel(p.plan)}`,
    p.brochureUrl ? `Brochure: ${p.brochureUrl}` : null,
    "",
    `${businessName}`,
  ];
  return lines.filter((l) => l !== null).join("\n");
}
