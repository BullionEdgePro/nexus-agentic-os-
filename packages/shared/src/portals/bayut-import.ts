import type { PropertyType, Purpose } from "../workflows/board.js";
import { BAYUT_CATEGORY, type BayutPortal } from "./bayut-listing.js";

/**
 * A listing SFS already has on Bayut, brought onto the board (5 Dec 2026). Bayut's
 * `GET /v1/properties` gives each listing in the shape its docs show; this turns
 * one into a card's fields, and the facts the card's "From Bayut" box shows.
 * Read defensively: a field Bayut leaves out, or gives in another shape, is
 * simply not set. Nexus never writes to a listing it brought in (spec §2).
 * Spec: docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md §4
 */

/** At most this many of Bayut's photo URLs are kept on a card. */
export const BAYUT_IMPORT_PHOTOS = 30;

/**
 * How a listing is read into a card. A card saved by an older version is
 * copied again once, even if Bayut's listing did not change. 2 (6 Dec 2026):
 * descriptions are plain text, not Profolio's HTML.
 */
export const BAYUT_IMPORT_VERSION = 2;

/** Bayut's word for a portal: active, draft, inactive (others kept as given); "gone" once missing from Bayut's whole list. */
export type BayutImportState = string | null;

/** What the card's "From Bayut" box shows. */
export type BayutImportBox = {
  bayutId: string;
  bayutReference: string | null;
  portals: Record<BayutPortal, BayutImportState>;
  permitStatus: string | null;
  photos: string[];
  /** Bayut's own last change (ISO); a change here is what copies the listing again. */
  updatedAt: string | null;
  /**
   * Bayut's completion_status as it gives it, and whether that means off-plan
   * (26 Dec 2026). The box is saved again on every sync, so cards from before
   * get both on the next one; no new version is needed.
   */
  completion?: string | null;
  offPlan?: boolean;
  /** BAYUT_IMPORT_VERSION when it was read; missing on cards from before 6 Dec 2026. */
  v?: number;
};

/** On the board: the box, with when Nexus last saw it on Bayut and whether it has left. */
export type BayutImportView = BayutImportBox & {
  seenAt: string;
  gone: boolean;
  /** When a person took it off Bayut from Nexus (ISO), until Bayut lists it again. */
  takenOffAt?: string | null;
  /** Nexus closed the card because the listing left Bayut (10 Dec 2026); it opens again when it is back. */
  closedByNexus?: boolean;
  /** When a person put it back on Bayut from Nexus (10 Dec 2026). */
  putBackAt?: string;
  /** A person closed the card while it was on Bayut (28 Dec 2026): the sync takes it off, until Bayut shows it off. */
  closeTakesOff?: boolean;
  /** Bayut's refusal of that take-off, and when: asked again later. */
  takeOffProblem?: { message: string; at: string } | null;
  /** What a person changed in Nexus that Bayut does not have yet (28 Dec 2026), and when. */
  edits?: { fields: string[]; at: string } | null;
  /** Why that change is not on Bayut; the next edit asks again. */
  editProblem?: { message: string; at: string } | null;
};

export type BayutImportFields = {
  reference: string;
  purpose: Purpose;
  priceAed: number | null;
  title: string | null;
  description: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sizeSqft: number | null;
  furnishing: "furnished" | "semi_furnished" | "unfurnished" | null;
  propertyType: PropertyType | null;
  permitNumber: string | null;
  city: string;
  community: string | null;
  subCommunity: string | null;
  building: string | null;
  bayutLocationId: number | null;
  bayutLocationName: string | null;
};

export type BayutImportCard = {
  bayutId: string;
  /** The Bayut user who posts it: the Nexus agent linked to them becomes the card's agent. */
  bayutUserId: number | null;
  fields: BayutImportFields;
  box: BayutImportBox;
};

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => {
  const s = typeof v === "string" ? v : isObj(v) && typeof v.en === "string" ? v.en : null;
  const t = s?.trim();
  return t ? t : null;
};
const number = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};
const clamp = (n: number | null, lo: number, hi: number) => (n === null ? null : Math.min(hi, Math.max(lo, Math.round(n))));
const cut = (s: string | null, max: number) => (s === null ? null : s.slice(0, max));
const iso = (v: unknown): string | null => {
  const ms = typeof v === "string" ? Date.parse(v) : Number.NaN;
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", bull: "•" };
const entity = (_: string, name: string): string => {
  if (name[0] === "#") {
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code === 160 ? 32 : code) : "";
  }
  return ENTITIES[name.toLowerCase()] ?? `&${name};`;
};

/**
 * Profolio's HTML as plain text (6 Dec 2026): paragraphs become blank lines,
 * <br> a line break, list items "• " lines, entities their characters. Text
 * with no tags or entities is returned as it was.
 */
export function plainText(raw: string | null): string | null {
  if (raw === null) return null;
  if (!/<[a-z!/][^>]*>|&(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(raw)) return raw;
  const s = raw
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|ul|ol|h[1-6]|table|tr|blockquote)>/gi, "\n\n")
    .replace(/<(p|div|ul|ol|h[1-6]|table|tr|blockquote)[^>]*>/gi, "\n\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, entity)
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return s ? s : null;
}

/** Bayut's permit status in plain words: "partially_invalid" → "Permit partly invalid". */
export function bayutPermitWords(status: string | null | undefined): string | null {
  const s = (status ?? "").trim().toLowerCase().replace(/[_\s-]+/g, " ");
  if (!s) return null;
  return `Permit ${s.replace(/^partially /, "partly ")}`;
}

function purposeOf(v: unknown): Purpose | null {
  const s = (text(v) ?? "").toLowerCase();
  if (s.includes("rent")) return "rent";
  if (s.includes("sale") || s.includes("buy")) return "sale";
  return null;
}

const PER_YEAR: Record<string, number> = { yearly: 1, monthly: 12, weekly: 52, daily: 365 };

function typeOf(category: unknown): PropertyType | null {
  const raw = typeof category === "string" ? category : isObj(category) ? (text(category.slug) ?? text(category.title) ?? text(category.name)) : null;
  if (!raw) return null;
  const s = raw.toLowerCase();
  if (s.includes("penthouse")) return "penthouse";
  if (s.includes("townhouse")) return "townhouse";
  if (s.includes("plot") || s.includes("land")) return "land";
  if (s.includes("villa")) return "villa";
  if (s.includes("apartment") || s === "residential-floor" || s === "residential floor") return "apartment";
  if (s.includes("office")) return "office";
  if (s.includes("shop") || s.includes("showroom")) return "shop";
  if (s.includes("warehouse") || s.includes("factor")) return "warehouse";
  return "other";
}

/**
 * The slug Bayut takes for the category it gives a listing. Its answers carry a
 * title and an id ({"id":3,"title":{"en":"Villa"}}, seen live 28 Dec 2026), never the
 * slug it asks for ("villas"). Null when it is none Nexus sends.
 */
export function bayutCategorySlug(category: unknown): string | null {
  const type = typeOf(category);
  return type === null ? null : BAYUT_CATEGORY[type];
}

function furnishingOf(v: unknown): BayutImportFields["furnishing"] {
  const s = (text(v) ?? "").toLowerCase().replace(/[\s_]+/g, "-");
  if (s.startsWith("semi")) return "semi_furnished";
  if (s === "unfurnished" || s === "not-furnished") return "unfurnished";
  if (s === "furnished") return "furnished";
  return null;
}

function portalsOf(v: unknown): Record<BayutPortal, BayutImportState> {
  const out: Record<BayutPortal, BayutImportState> = { bayut: null, dubizzle: null };
  if (!Array.isArray(v)) return out;
  for (const p of v) {
    if (!isObj(p)) continue;
    const name = String(p.name ?? "").toLowerCase();
    const state = typeof p.state === "string" && p.state ? p.state.toLowerCase() : null;
    if (name === "bayut" || name === "dubizzle") out[name] = state;
  }
  return out;
}

/**
 * Not completed yet, by Bayut's completion_status ("completed" or
 * "under-construction"). When it gives none, off-plan details with a sale type
 * (new or resale) say the same.
 */
function offPlanOf(item: Json): boolean {
  const status = text(item.completion_status)?.toLowerCase().replace(/[\s_]+/g, "-") ?? null;
  if (status) return ["under-construction", "off-plan", "offplan", "not-completed", "incomplete"].includes(status);
  return isObj(item.offplan_details) && text(item.offplan_details.sale_type) !== null;
}

function photosOf(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const images = v
    .filter(isObj)
    .map((i) => ({ url: typeof i.url === "string" ? i.url : typeof i.path === "string" ? i.path : "", main: i.is_main === true }))
    .filter((i) => /^https:\/\/[^\s"'<>]+$/.test(i.url) && i.url.length <= 2048);
  return [...images.filter((i) => i.main), ...images.filter((i) => !i.main)].slice(0, BAYUT_IMPORT_PHOTOS).map((i) => i.url);
}

/**
 * Whether Bayut's word for a portal means the listing is there: live, or on its
 * way (a draft or a publish waiting on the permit). Anything else — inactive,
 * unpublished, deleted — is off (10 Dec 2026).
 */
export function onBayut(state: BayutImportState): boolean {
  return state === "active" || state === "draft" || state === "pending";
}

/** Where a brought-in listing is live: the portals Bayut shows active. */
export function bayutImportPortals(portals: Record<BayutPortal, BayutImportState>): BayutPortal[] {
  return (["bayut", "dubizzle"] as const).filter((p) => portals[p] === "active");
}

/** One Bayut listing as a card; null when it is left out (no id or purpose, or inactive on every portal). */
export function fromBayutListing(item: unknown): BayutImportCard | null {
  if (!isObj(item)) return null;
  const id = item.id;
  if ((typeof id !== "number" && typeof id !== "string") || String(id).trim() === "") return null;
  const bayutId = String(id).trim();
  const purpose = purposeOf(item.purpose);
  if (!purpose) return null;
  const portals = portalsOf(item.portals);
  // Off every portal (inactive, unpublished, deleted in Profolio…): not on Bayut, so not a card (10 Dec 2026).
  if (!Object.values(portals).some(onBayut)) return null;

  const location = isObj(item.location) ? item.location : {};
  const crumbsRaw = isObj(location.breadcrumb) ? location.breadcrumb.en : location.breadcrumb;
  const crumbs = Array.isArray(crumbsRaw) ? crumbsRaw.filter((c): c is string => typeof c === "string" && c.trim() !== "").map((c) => c.trim()) : [];
  const locationId = number(location.id);
  const building = crumbs.length >= 5 ? crumbs[crumbs.length - 1] : null;
  const place = building ?? (crumbs.length >= 3 ? crumbs[crumbs.length - 1] : null);
  const bayutReference = cut(text(item.reference), 255);
  const name = bayutReference ?? `Bayut ${bayutId}`;

  let price = number(item.price);
  if (price !== null && purpose === "rent") {
    const rental = isObj(item.rental_details) ? item.rental_details : {};
    const per = PER_YEAR[String(rental.rent_frequency ?? "yearly").toLowerCase()] ?? 1;
    price = Math.round(price * per * 100) / 100;
  }
  if (price !== null && (price < 0 || price >= 1e12)) price = null;

  const permit = isObj(item.permit) ? item.permit : null;
  const user = isObj(item.user_detail) ? item.user_detail : {};
  const size = number(item.area);

  return {
    bayutId,
    bayutUserId: number(user.id) ?? number(item.user_id),
    fields: {
      reference: (place ? `${place} · ${name}` : name).slice(0, 120),
      purpose,
      priceAed: price,
      title: cut(text(item.title), 200),
      description: cut(plainText(text(item.description)), 8000),
      bedrooms: clamp(number(item.bedrooms), 0, 50),
      bathrooms: clamp(number(item.bathrooms), 0, 50),
      sizeSqft: size !== null && size > 0 && size < 1e8 ? size : null,
      furnishing: furnishingOf(item.furnishing_status),
      propertyType: typeOf(item.category),
      permitNumber: cut(text(permit?.number) ?? text(item.permit_number), 100),
      city: cut(crumbs[1] ?? null, 100) ?? "Dubai",
      community: cut(crumbs[2] ?? null, 200),
      subCommunity: cut(crumbs.length >= 4 ? crumbs[3] : null, 200),
      building: cut(building, 200),
      bayutLocationId: locationId !== null && locationId > 0 ? locationId : null,
      bayutLocationName: locationId !== null && locationId > 0 && crumbs.length > 0 ? crumbs.join(" › ").slice(0, 300) : null,
    },
    box: {
      bayutId,
      bayutReference,
      portals,
      permitStatus: cut(text(permit?.status), 100),
      photos: photosOf(item.images),
      updatedAt: iso(item.updated_at),
      completion: cut(text(item.completion_status), 60),
      offPlan: offPlanOf(item),
      v: BAYUT_IMPORT_VERSION,
    },
  };
}
