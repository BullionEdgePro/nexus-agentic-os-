
/**
 * "Write it for me" in the add-unit form (SFS staff CRM piece 4, 7 Dec 2026).
 *
 * The staff member has typed the unit's facts; Claude writes a Bayut title and
 * description from those facts alone. The text fills the form's fields for the
 * staff member to read and edit — nothing is saved or sent until they press
 * Save. What this file guarantees, and tests without the model: the writer is
 * told only the facts entered, and what comes back keeps Bayut's limits (title
 * 10–100 characters, description at least 50) with no phone number, link,
 * email or emoji in it (Bayut refuses contact details in listing text).
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §4
 */

export type ListingFactsIn = {
  purpose: "rent" | "sale" | null;
  propertyType: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sizeSqft: number | null;
  furnishing: string | null;
  community: string | null;
  building: string | null;
  priceAed: number | null;
};

const NO_BEDROOMS = ["office", "shop", "warehouse", "land"];

/** Why the helper cannot write yet, or null. */
export function listingFactsGap(f: ListingFactsIn): string | null {
  const roomsKnown = f.bedrooms !== null || (f.propertyType !== null && NO_BEDROOMS.includes(f.propertyType));
  return f.purpose && f.propertyType && roomsKnown && f.community?.trim() ? null : "Fill type, rooms and community first.";
}

const AED = (n: number) => `AED ${Math.round(n).toLocaleString("en-US")}`;

export function listingSystemPrompt(): string {
  return [
    "You write property listings for a Dubai real estate agency's Bayut and dubizzle adverts, in English.",
    "Use only the facts given. Never add a view, amenity, distance, nearby place, floor, condition, date, price or claim that is not in the facts.",
    "No phone numbers, links, email addresses or names of people: the portals refuse contact details in listing text.",
    "Name the property type exactly as given, and never name another property type anywhere, not even about the community (an apartment's text never says villa or townhouse): Bayut refuses a listing whose title or description says another type.",
    "Say the bedrooms exactly as given (a studio is a studio), and for rent or for sale exactly as given.",
    "No emoji, no words in all capital letters, no exclamation marks.",
    "The title is 30 to 90 characters and never more than 100 characters, e.g. \"Unfurnished 2 Bed Apartment in Dubai Marina\".",
    "The description is plain text of 2 to 4 short paragraphs, at least 300 characters, saying the facts clearly.",
    "Then write the same title and description again in Modern Standard Arabic, with the same facts and the same rules: the Arabic title at most 100 characters, the Arabic description at least 200 characters.",
    'Answer with JSON only: {"title": "...", "description": "...", "titleAr": "...", "descriptionAr": "..."}',
  ].join("\n");
}

const TYPE: Record<string, string> = {
  apartment: "apartment",
  villa: "villa",
  townhouse: "townhouse",
  penthouse: "penthouse",
  office: "office",
  shop: "shop",
  warehouse: "warehouse",
  land: "plot of land",
  other: "property",
};

/** The facts, one per line, only those entered. */
export function listingRequest(f: ListingFactsIn): string {
  const lines: string[] = [];
  if (f.purpose) lines.push(`For ${f.purpose === "rent" ? "rent" : "sale"}`);
  if (f.propertyType) lines.push(`Type: ${TYPE[f.propertyType] ?? "property"}`);
  if (f.bedrooms !== null) lines.push(f.bedrooms === 0 ? "Studio" : `${f.bedrooms} bedroom${f.bedrooms === 1 ? "" : "s"}`);
  if (f.bathrooms !== null) lines.push(`${f.bathrooms} bathroom${f.bathrooms === 1 ? "" : "s"}`);
  if (f.sizeSqft !== null) lines.push(`Size: ${Math.round(f.sizeSqft).toLocaleString("en-US")} sq ft`);
  if (f.furnishing) lines.push(`Furnishing: ${f.furnishing.replace("_", "-")}`);
  if (f.building?.trim()) lines.push(`Building: ${f.building.trim()}`);
  if (f.community?.trim()) lines.push(`Community: ${f.community.trim()}`);
  if (f.priceAed !== null) lines.push(`Price: ${AED(f.priceAed)}${f.purpose === "rent" ? " a year" : ""}`);
  return `Write the listing from these facts only:\n${lines.map((l) => `- ${l}`).join("\n")}`;
}

const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[\w.-]+\.(?:com|ae|net|org|io)\b(?:\/\S*)?/gi;
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g;
const PHONE = /(?:\+|00)?\d[\d\s-]{6,}\d/g;
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;

/** Contact details and emoji out; spaces tidied. */
function clean(text: string): string {
  return text
    .replace(EMAIL, "")
    .replace(LINK, "")
    .replace(PHONE, "")
    .replace(EMOJI, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ +([.,;:])/g, "$1")
    .replace(/\b(?:call|visit|email|or)\s*(?=[.,]|\s*(?:or|today)\b)/gi, "")
    .replace(/(?:اتصل|اتصلوا|تواصل|تواصلوا)\s*(?=[.,،]|$)/gm, "")
    .replace(/ {2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    .trim();
}

/** At most `max` characters, cut at a word. */
function upTo(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  return (at > 0 ? cut.slice(0, at) : text.slice(0, max)).replace(/[\s,;:–-]+$/, "");
}

export type WrittenListing = { title: string; description: string; titleAr: string | null; descriptionAr: string | null };

const ARABIC = /[\u0600-\u06FF]/g;
/** Mostly Arabic letters: an English answer in the Arabic fields is not kept. */
const isArabic = (text: string): boolean => (text.match(ARABIC)?.length ?? 0) >= text.replace(/[\s\d.,،:;()-]/g, "").length * 0.6;

/** The Arabic pair, when the model wrote a usable one; Bayut's limits are 100 and 8,000 characters. */
function readArabic(o: { titleAr?: unknown; descriptionAr?: unknown }): { titleAr: string | null; descriptionAr: string | null } {
  if (typeof o.titleAr !== "string" || typeof o.descriptionAr !== "string") return { titleAr: null, descriptionAr: null };
  const titleAr = upTo(clean(o.titleAr).replace(/\s+/g, " "), 100);
  const descriptionAr = upTo(clean(o.descriptionAr), 8000);
  if (titleAr.length < 10 || descriptionAr.length < 50 || !isArabic(titleAr) || !isArabic(descriptionAr)) return { titleAr: null, descriptionAr: null };
  return { titleAr, descriptionAr };
}

/** The title and description (and their Arabic, when usable) from the model's answer, or null when it is not usable. */
export function readListing(reply: string): WrittenListing | null {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
  const o = parsed as { title?: unknown; description?: unknown; titleAr?: unknown; descriptionAr?: unknown };
  if (typeof o.title !== "string" || typeof o.description !== "string") return null;
  const title = upTo(clean(o.title).replace(/\s+/g, " "), 100);
  const description = clean(o.description);
  if (title.length < 10 || description.length < 50) return null;
  return { title, description, ...readArabic(o) };
}

/**
 * Title and description from the facts, or null when the AI is unavailable or its answer is unusable.
 * The AI package loads on first use, not when the routes load: the workflow board's route tests stand
 * in for the database module, and the AI package reads parts of it they do not provide.
 */
export async function writeListing(f: ListingFactsIn): Promise<WrittenListing | null> {
  const [{ completeText }, { WRITER_MODEL }] = await Promise.all([import("@nexus/agents"), import("./message-writer.js")]);
  const reply = await completeText({
    system: listingSystemPrompt(),
    prompt: listingRequest(f),
    model: WRITER_MODEL,
    effort: "low",
    fallback: true,
    maxTokens: 6000,
    timeoutMs: 45_000,
  });
  return reply ? readListing(reply) : null;
}
