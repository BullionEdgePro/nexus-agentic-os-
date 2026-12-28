import type { BoardUnit } from "../workflows/board.js";
import { bayutCategorySlug, plainText } from "./bayut-import.js";

/**
 * An edit made in Nexus to a listing that came from Bayut (28 Dec 2026). Bayut's
 * update replaces the WHOLE listing, and Nexus does not hold all of it (the
 * Arabic text, the amenities, Bayut's photos…). So the body is Bayut's own copy,
 * read a moment before, sent back as it is, with only what a person changed laid
 * over it. A detail Bayut gives that its update cannot carry stops the edit:
 * better a change that is not made than a listing that loses something.
 * The request's fields: docs/reference/bayut-profolio-api.md
 */

/** The card's fields that are the listing's on Bayut. */
export const BAYUT_EDIT_FIELDS = [
  "title", "description", "titleAr", "descriptionAr", "priceAed", "bedrooms", "bathrooms", "sizeSqft", "furnishing", "permitNumber", "bayutLocationId", "agentEmployeeId", "propertyType",
] as const;
export type BayutEditField = (typeof BAYUT_EDIT_FIELDS)[number];
const LABEL: Record<BayutEditField, string> = {
  title: "title", description: "description", titleAr: "Arabic title", descriptionAr: "Arabic description", priceAed: "price", bedrooms: "bedrooms", bathrooms: "bathrooms",
  sizeSqft: "size", furnishing: "furnishing", permitNumber: "permit number", bayutLocationId: "location", agentEmployeeId: "agent", propertyType: "property type",
};
export const bayutEditWords = (fields: readonly string[]): string => fields.map((f) => LABEL[f as BayutEditField] ?? f).join(", ");

export type BayutEditValues = Pick<BoardUnit, "title" | "description" | "priceAed" | "bedrooms" | "bathrooms" | "sizeSqft" | "furnishing" | "permitNumber"> & {
  titleAr: string | null;
  descriptionAr: string | null;
  bayutLocationId: number | null;
  /** The Bayut user of the card's agent; null when the agent is not linked. */
  bayutUserId: number | null;
};

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const empty = (v: unknown): boolean => v === null || v === undefined || v === "" || (Array.isArray(v) ? v.length === 0 : isObj(v) && Object.values(v).every(empty));
const kept = (o: unknown): Json => (isObj(o) ? Object.fromEntries(Object.entries(o).filter(([, v]) => !empty(v))) : {});
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** What Bayut's answer holds that is its own, not the agency's: nothing to send back. */
const BAYUTS_OWN = new Set(["id", "area_unit", "portals", "verification_state", "created_at", "updated_at", "user_detail", "location", "permit", "agency_id"]);
/** What the update can carry. */
const CARRIED = new Set([
  "reference", "title", "description", "bedrooms", "bathrooms", "area", "price", "purpose", "category", "rental_details", "sale_details", "furnishing_status", "completion_status",
  "offplan_details", "images", "amenities",
]);
const RENTAL = new Set(["rent_frequency", "occupancy_status", "minimum_contract_period", "vacating_notice_period", "maintenance_fee", "maintenance_fee_paid_by"]);
const SALE = new Set(["financing_available", "financing_institute", "sale_type"]);

/** Plain text as the simple HTML Bayut keeps; `plainText` of it is the same text again. */
export function bayutHtml(text: string): string {
  const safe = text.replace(/\r\n?/g, "\n").trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return safe.split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");
}

export type BayutEdit = { body: Json; changes: boolean } | { problem: string };

/** Bayut's own copy with the changed fields laid over it, ready for its update; or why it cannot be sent. */
export function bayutEditBody(raw: unknown, fields: readonly string[], v: BayutEditValues): BayutEdit {
  if (!isObj(raw)) return { problem: "Bayut's copy of the listing could not be read." };
  const lost = [
    ...Object.entries(raw).flatMap(([k, x]) => (empty(x) || BAYUTS_OWN.has(k) || CARRIED.has(k) ? [] : [k])),
    ...Object.keys(kept(raw.rental_details)).filter((k) => !RENTAL.has(k)),
    ...Object.keys(kept(raw.sale_details)).filter((k) => !SALE.has(k)),
    ...Object.keys(kept(raw.offplan_details)).filter((k) => k !== "sale_type"),
  ];
  if (lost.length) return { problem: `Bayut holds a detail Nexus cannot send back (${lost.join(", ").replace(/_/g, " ")}), so nothing was changed there.` };

  const purposeWords = String((isObj(raw.purpose) ? raw.purpose.en : raw.purpose) ?? "").toLowerCase();
  const purpose = /rent/.test(purposeWords) ? "rent" : /sale/.test(purposeWords) ? "sale" : null;
  const category = bayutCategorySlug(raw.category);
  const location = num(isObj(raw.location) ? raw.location.id : null);
  const user = num(isObj(raw.user_detail) ? raw.user_detail.id : null);
  const images = Array.isArray(raw.images) ? raw.images.filter(isObj).flatMap((i) => (typeof i.url === "string" && i.url ? [{ path: i.url, is_main: i.is_main === true }] : [])) : [];
  const title = kept(raw.title);
  const description = kept(raw.description);
  const price = num(raw.price);
  const area = num(raw.area);
  if (!purpose || !category || !location || !user || !images.length || images.length !== (raw.images as unknown[]).length || !title.en || !description.en || !raw.reference || price === null || area === null) {
    return { problem: "Bayut's copy of the listing is missing something its update needs, so nothing was changed there." };
  }
  // New or resale is never sent: "Off-plan sale type cannot be set for Dubai properties. Sale type is determined
  // automatically by the permit validation process." (Bayut's 422, trial of 28 Dec 2026.) It is checked after.
  const { sale_type: _permits, ...saleDetails } = kept(raw.sale_details);
  const rental = kept(raw.rental_details);
  for (const k of ["minimum_contract_period", "vacating_notice_period", "maintenance_fee"]) if (k in rental && num(rental[k]) !== null) rental[k] = num(rental[k]);
  // Bayut answers 0 for a period never given, and refuses 0 back ("must be at least 1 month", the same trial).
  for (const k of ["minimum_contract_period", "vacating_notice_period"]) if (rental[k] === 0) delete rental[k];
  const permit = isObj(raw.permit) ? raw.permit.number : null;
  const body: Json = {
    reference: raw.reference,
    user_id: user,
    title,
    description,
    purpose,
    category,
    location_id: location,
    price,
    area,
    ...(num(raw.bedrooms) === null ? {} : { bedrooms: num(raw.bedrooms) }),
    ...(num(raw.bathrooms) === null ? {} : { bathrooms: num(raw.bathrooms) }),
    ...(empty(raw.furnishing_status) ? {} : { furnishing_status: raw.furnishing_status }),
    ...(empty(raw.completion_status) ? {} : { construction_status: raw.completion_status }),
    ...(empty(permit) ? {} : { permit_number: String(permit) }),
    ...(purpose === "rent" ? { rental_details: { rent_frequency: "yearly", ...rental } } : {}),
    ...(purpose === "sale" && Object.keys(saleDetails).length ? { sale_details: saleDetails } : {}),
    ...(Array.isArray(raw.amenities) && raw.amenities.length ? { amenities: raw.amenities.filter(isObj).map((a) => ({ id: String(a.id), value: String(a.value ?? "true") })) } : {}),
    images,
  };

  const before = JSON.stringify(body);
  const changed = new Set(fields);
  const need = (what: string): BayutEdit => ({ problem: `Bayut needs ${what}, so nothing was changed there.` });
  if (changed.has("title")) {
    const t = v.title?.trim();
    if (!t) return need("a title");
    if (t.length > 100) return need("a title of at most 100 characters");
    body.title = { ...title, en: t };
  }
  if (changed.has("titleAr") && v.titleAr?.trim()) {
    if (v.titleAr.trim().length > 100) return need("an Arabic title of at most 100 characters");
    body.title = { ...(body.title as Json), ar: v.titleAr.trim() };
  }
  if (changed.has("description")) {
    if (!v.description?.trim()) return need("a description");
    // The same words as Bayut's keep Bayut's own formatting.
    if (plainText(String(description.en)) !== v.description.trim()) body.description = { ...description, en: bayutHtml(v.description) };
  }
  if (changed.has("descriptionAr") && v.descriptionAr?.trim()) body.description = { ...(body.description as Json), ar: bayutHtml(v.descriptionAr) };
  for (const lang of ["en", "ar"]) if (String((body.description as Json)[lang] ?? "").length > 8000) return need("a description of at most 8,000 characters");
  if (changed.has("priceAed")) {
    if (!v.priceAed) return need("a price");
    body.price = v.priceAed;
    // Nexus prices rent by the year, whatever Bayut had it by.
    if (purpose === "rent") body.rental_details = { ...(body.rental_details as Json), rent_frequency: "yearly" };
  }
  if (changed.has("sizeSqft")) {
    if (!v.sizeSqft) return need("a size");
    body.area = v.sizeSqft;
  }
  if (changed.has("bedrooms") && v.bedrooms !== null) body.bedrooms = v.bedrooms === 0 ? (raw.bedrooms === 0 ? 0 : -1) : v.bedrooms;
  if (changed.has("bathrooms") && v.bathrooms !== null) body.bathrooms = v.bathrooms;
  if (changed.has("furnishing") && (v.furnishing === "furnished" || v.furnishing === "unfurnished")) body.furnishing_status = v.furnishing;
  if (changed.has("permitNumber")) {
    if (!v.permitNumber?.trim()) return need("a permit number");
    body.permit_number = v.permitNumber.trim();
  }
  if (changed.has("bayutLocationId")) {
    if (!v.bayutLocationId) return need("a Bayut location");
    body.location_id = v.bayutLocationId;
  }
  if (changed.has("agentEmployeeId")) {
    if (!v.bayutUserId) return need("an agent who is linked to a Bayut user");
    body.user_id = v.bayutUserId;
  }
  return { body, changes: JSON.stringify(body) !== before };
}

/** After an update: what Bayut's copy no longer holds as it was sent, in words. Empty: all of it is there. */
export function bayutEditLost(sent: Record<string, unknown>, after: unknown, before: unknown): string[] {
  const again = bayutEditBody(after, [], { title: null, description: null, titleAr: null, descriptionAr: null, priceAed: null, bedrooms: null, bathrooms: null, sizeSqft: null, furnishing: null, permitNumber: null, bayutLocationId: null, bayutUserId: null });
  if ("problem" in again) return ["the whole listing could not be read back"];
  const got = again.body;
  const words: Record<string, string> = {
    title: "title", description: "description", price: "price", area: "size", bedrooms: "bedrooms", bathrooms: "bathrooms", furnishing_status: "furnishing", construction_status: "ready or off-plan",
    permit_number: "permit number", location_id: "location", user_id: "agent", category: "property type", purpose: "sale or rent", rental_details: "rental details", sale_details: "sale details",
  };
  const text = (x: unknown) => (isObj(x) ? Object.entries(x).map(([k, y]) => `${k}:${plainText(String(y)) ?? ""}`).sort().join("|") : String(x ?? ""));
  const lost = Object.entries(words).flatMap(([k, w]) => (text(sent[k]) === text(got[k]) ? [] : [w]));
  const saleType = (r: unknown) => (isObj(r) && isObj(r.offplan_details) && r.offplan_details.sale_type) || null;
  if (saleType(before) !== saleType(after)) lost.push("new or resale");
  // Bayut keeps its own copy of a photo, so its address may change: how many, and the main one, are what matter.
  const photos = (b: Json) => (b.images as Json[]).length;
  if (photos(got) !== photos(sent)) lost.push("photos");
  const ids = (b: Json) => ((b.amenities as Json[] | undefined) ?? []).map((a) => String(a.id)).sort().join();
  if (ids(got) !== ids(sent)) lost.push("amenities");
  return lost;
}
