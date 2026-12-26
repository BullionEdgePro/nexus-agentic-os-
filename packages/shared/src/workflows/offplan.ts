/**
 * REM-style off-plan projects (16 Dec 2026, migration 131). A business keeps
 * its own list of off-plan projects - name, developer, area, handover, a
 * starting price and the payment plan - and staff filter it by what a buyer
 * asks for and send one to a customer. Bayut gives a CRM no project list, so
 * each business types its own or loads a spreadsheet (26 Dec 2026, migration
 * 145: types, photo, % complete, size, the full location, on the website or not).
 */

export type OffPlanStatus = "launching" | "selling" | "sold_out" | "completed";
export const OFFPLAN_STATUSES: readonly { key: OffPlanStatus; label: string }[] = [
  { key: "launching", label: "Launching soon" },
  { key: "selling", label: "Selling" },
  { key: "sold_out", label: "Sold out" },
  { key: "completed", label: "Completed" },
];
const STATUS_KEYS = new Set<string>(OFFPLAN_STATUSES.map((s) => s.key));

export type OffPlanType = "apartment" | "villa" | "townhouse" | "penthouse" | "duplex" | "office" | "other";
export const OFFPLAN_TYPES: readonly { key: OffPlanType; label: string }[] = [
  { key: "apartment", label: "Apartments" },
  { key: "villa", label: "Villas" },
  { key: "townhouse", label: "Townhouses" },
  { key: "penthouse", label: "Penthouses" },
  { key: "duplex", label: "Duplexes" },
  { key: "office", label: "Offices" },
  { key: "other", label: "Other" },
];
const TYPE_KEYS = new Set<string>(OFFPLAN_TYPES.map((t) => t.key));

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
  /** Null only on a project from a spreadsheet that gave none: "Plan on request". */
  plan: PaymentPlan | null;
  brochureUrl: string | null;
  notes: string | null;
  propertyTypes: OffPlanType[];
  /** A photo's https address, or null. */
  coverUrl: string | null;
  percentComplete: number | null;
  sizeFromSqft: number | null;
  /** The full location, for search and the map: "Sobha Hartland 2, MBR City, Dubai". */
  locationText: string | null;
  /** The project's own page, for the team only. */
  sourceUrl: string | null;
  onWebsite: boolean;
};
export type OffPlanSource = "own" | "sheet" | "dev_connect";
export type OffPlanProject = OffPlanFields & { id: string; source: OffPlanSource; externalRef: string | null; createdAt: string };

/** What anyone may see of a project: the website gets these fields and no others. */
export type PublicOffPlan = Pick<
  OffPlanProject,
  | "id" | "name" | "developer" | "area" | "locationText" | "handover" | "startingPriceAed" | "bedrooms" | "status" | "plan"
  | "brochureUrl" | "propertyTypes" | "coverUrl" | "percentComplete" | "sizeFromSqft"
>;
export const publicOffPlan = (p: OffPlanProject): PublicOffPlan => ({
  id: p.id,
  name: p.name,
  developer: p.developer,
  area: p.area,
  locationText: p.locationText,
  handover: p.handover,
  startingPriceAed: p.startingPriceAed,
  bedrooms: p.bedrooms,
  status: p.status,
  plan: p.plan,
  brochureUrl: p.brochureUrl,
  propertyTypes: p.propertyTypes,
  coverUrl: p.coverUrl,
  percentComplete: p.percentComplete,
  sizeFromSqft: p.sizeFromSqft,
});
/** The website shows a project that is switched on and still to be sold. */
export const offPlanOnWebsite = (p: OffPlanProject): boolean => p.onWebsite && (p.status === "launching" || p.status === "selling");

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

/** An https address up to 1,000 characters; null when empty, undefined when it is not one. */
const httpsLink = (v: unknown): string | null | undefined => {
  const t = text(v, 1000);
  return t && !/^https:\/\/[^\s"'<>]+$/i.test(t) ? undefined : t;
};
/** A whole number in range; null when empty, undefined when it is not one. */
const wholeOrNull = (v: unknown, min: number, max: number): number | null | undefined => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "string" ? Number(v.replace(/[,\s]/g, "")) : v;
  return typeof n === "number" && Number.isFinite(n) && Math.round(n) >= min && Math.round(n) <= max ? Math.round(n) : undefined;
};

/** planOptional: a spreadsheet row, or a project that came from one, may have no payment plan. */
export function parseOffPlan(raw: unknown, { planOptional = false }: { planOptional?: boolean } = {}): { ok: true; value: OffPlanFields } | { ok: false; error: string } {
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

  const noPlan = planOptional && (r.plan === null || r.plan === undefined);
  const p = noPlan ? { booking: 100 } : r.plan && typeof r.plan === "object" ? (r.plan as Record<string, unknown>) : {};
  const plan: Record<"booking" | "construction" | "handover" | "postHandover", number | null> = { booking: share(p.booking ?? 0), construction: share(p.construction ?? 0), handover: share(p.handover ?? 0), postHandover: share(p.postHandover ?? 0) };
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

  const types = r.propertyTypes ?? [];
  if (!Array.isArray(types) || types.some((t) => typeof t !== "string" || !TYPE_KEYS.has(t))) return { ok: false, error: "Pick the property types from the list." };
  const coverUrl = httpsLink(r.coverUrl);
  if (coverUrl === undefined) return { ok: false, error: "The photo link must start with https://." };
  const sourceUrl = httpsLink(r.sourceUrl);
  if (sourceUrl === undefined) return { ok: false, error: "The project page link must start with https://." };
  const percentComplete = wholeOrNull(r.percentComplete, 0, 100);
  if (percentComplete === undefined) return { ok: false, error: "How much is built is a percent from 0 to 100." };
  const sizeFromSqft = wholeOrNull(r.sizeFromSqft, 1, 1_000_000);
  if (sizeFromSqft === undefined) return { ok: false, error: "The size is a number of sq ft above 0." };
  const locationText = text(r.locationText, 200);
  if (locationText === undefined) return { ok: false, error: "Keep the full location under 200 characters." };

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
      plan: noPlan ? null : { booking: plan.booking!, construction: plan.construction!, handover: plan.handover!, postHandover: plan.postHandover!, postHandoverMonths: plan.postHandover! > 0 ? months : 0 },
      brochureUrl: brochure,
      notes,
      propertyTypes: OFFPLAN_TYPES.map((t) => t.key).filter((k) => types.includes(k)),
      coverUrl,
      percentComplete,
      sizeFromSqft,
      locationText,
      sourceUrl,
      onWebsite: r.onWebsite !== false,
    },
  };
}

/** "10% booking · 50% during construction · 40% after handover over 24 months". */
export function planLabel(plan: PaymentPlan | null): string {
  if (!plan) return "Plan on request";
  const parts: string[] = [];
  if (plan.booking) parts.push(`${plan.booking}% booking`);
  if (plan.construction) parts.push(`${plan.construction}% during construction`);
  if (plan.handover) parts.push(`${plan.handover}% on handover`);
  if (plan.postHandover) parts.push(`${plan.postHandover}% after handover over ${plan.postHandoverMonths} months`);
  return parts.join(" · ");
}

/** "2028-Q2" -> "Q2 2028". */
export const handoverLabel = (h: string | null): string => (h ? `${h.slice(5)} ${h.slice(0, 4)}` : "To be announced");

/** "60/40": paid by the end of construction, then on or after handover. Null with no plan. */
export const planSplit = (plan: PaymentPlan | null): string | null =>
  plan ? `${plan.booking + plan.construction}/${plan.handover + plan.postHandover}` : null;

/** "Apartments & Penthouses". */
export function typesLabel(types: readonly OffPlanType[]): string {
  const words = OFFPLAN_TYPES.filter((t) => types.includes(t.key)).map((t) => t.label);
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} & ${words[words.length - 1]}`;
}

/** Google Maps, searching for where the project is. */
export function offPlanMapUrl(p: Pick<OffPlanProject, "name" | "area" | "locationText">): string {
  const place = p.locationText ?? p.area ?? p.name;
  const placed = /dubai|abu dhabi|sharjah|ajman|ras al|umm al|fujairah|\buae\b/i.test(place) ? place : `${place}, Dubai`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placed)}`;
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
