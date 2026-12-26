import type { LeadOrigin } from "./lead-board.js";
import type { LeadStatusKey, LeadTemperature } from "./lead-status.js";
/**
 * Lead capture and routing (16 Dec 2026): the rules both sides share — who
 * gets the next lead, what a lead must carry, what a lead form may set.
 * Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */

export const LEAD_MODES = ["rotation", "open", "one", "manual"] as const;
export type LeadMode = (typeof LEAD_MODES)[number];
export const LEAD_MODE_WORDS: Record<LeadMode, string> = {
  rotation: "Fair rotation",
  open: "Everyone can take it",
  one: "One agent",
  manual: "By hand",
};
/** A form takes at most this many leads an hour. */
export const LEADS_PER_HOUR = 60;

export type RotationSeat = { id: string; name: string; waiting: number; lastGivenAt: string | null };

/**
 * Fair rotation: fewest untouched leads, then whoever was given one longest ago
 * (never first), then name. `tried` are those who already had this lead; once
 * everyone has, it goes round again without the one holding it now.
 */
export function nextAgent(pool: RotationSeat[], tried: string[], holder: string | null = null): string | null {
  let seats = pool.filter((p) => !tried.includes(p.id));
  if (seats.length === 0) seats = pool.filter((p) => p.id !== holder);
  if (seats.length === 0) return null;
  const at = (s: RotationSeat) => (s.lastGivenAt === null ? -Infinity : Date.parse(s.lastGivenAt));
  return [...seats].sort((a, b) => a.waiting - b.waiting || at(a) - at(b) || a.name.localeCompare(b.name))[0].id;
}

/** Where a lead's ad ran (22 Dec 2026); the last three come from the form's own source. */
export const LEAD_PLATFORMS = ["google", "meta", "tiktok", "linkedin", "organic", "referral", "other"] as const;
export type LeadPlatform = (typeof LEAD_PLATFORMS)[number];
export const LEAD_PLATFORM_WORDS: Record<LeadPlatform, string> = {
  google: "Google",
  meta: "Facebook / Instagram",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
  organic: "Website",
  referral: "Referral",
  other: "Other",
};
export const CLICK_ID_KINDS = ["gclid", "gbraid", "wbraid", "fbclid", "ctwa_clid", "ttclid", "li_fat_id"] as const;
export type ClickIdKind = (typeof CLICK_ID_KINDS)[number];

/**
 * A lead's ad words (22 Dec 2026), each set only when the lead carried it, so
 * a plain lead is exactly the four fields it always was.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §1
 */
export type LeadAdFields = {
  platform?: LeadPlatform;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  clickId?: string;
  clickIdKind?: ClickIdKind;
  adCampaignId?: string;
  adGroupId?: string;
  adId?: string;
  /** "You may contact me about my enquiry" was ticked (or the platform's own lead form was sent). */
  consentContact?: boolean;
  consentMarketing?: boolean;
  /** A desk service's name or id, as the lead gave it. */
  service?: string;
  /** The platform's own lead id: a resent lead is kept once. */
  externalId?: string;
  /** Google's "send test data": answered, never kept. */
  isTest?: boolean;
};

export type LeadInput = { name: string; phone: string | null; email: string | null; message: string | null } & LeadAdFields;

const pick = (raw: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) {
    const v = raw[k];
    if (typeof v === "string" && v.trim() !== "") return v.trim();
    if (typeof v === "number") return String(v);
  }
  return null;
};

const TRUTHY = new Set(["true", "yes", "on", "1"]);
const truthy = (v: unknown) => v === true || v === 1 || (typeof v === "string" && TRUTHY.has(v.trim().toLowerCase()));

/** Click ids in the order they are trusted, with the platform each one names. */
const CLICK_KEYS: [string, ClickIdKind, LeadPlatform][] = [
  ["gclid", "gclid", "google"],
  ["gcl_id", "gclid", "google"],
  ["gbraid", "gbraid", "google"],
  ["wbraid", "wbraid", "google"],
  ["fbclid", "fbclid", "meta"],
  ["ctwa_clid", "ctwa_clid", "meta"],
  ["ttclid", "ttclid", "tiktok"],
  ["li_fat_id", "li_fat_id", "linkedin"],
];

/** A utm_source or a form's source, in words, to a platform; null when it names none. */
function platformOfWords(words: string): LeadPlatform | null {
  const w = words.toLowerCase();
  if (/\b(google|adwords|gads|youtube)\b/.test(w)) return "google";
  if (/\b(facebook|fb|instagram|ig|meta|messenger)\b/.test(w)) return "meta";
  if (/\btik ?tok\b/.test(w)) return "tiktok";
  if (/\b(linkedin|li)\b/.test(w)) return "linkedin";
  return null;
}

/**
 * The platform a form's own source names, for a lead that carried no ad words
 * (22 Dec 2026): an ad platform, else "referral", else the website ("organic"),
 * else "other".
 */
export function platformFromSource(source: string): LeadPlatform {
  const named = platformOfWords(source);
  if (named) return named;
  const w = source.toLowerCase();
  if (/\b(referr\w*|referred|word of mouth|friend)\b/.test(w)) return "referral";
  if (/\b(website|web site|site|organic|seo|search)\b/.test(w)) return "organic";
  return "other";
}

/**
 * Google Ads' lead-form webhook (`user_column_data`) and Meta's lead
 * `field_data`, as Zapier/Make pass them, laid flat: the known fields under
 * the names the plain form uses, any other question as "question: answer".
 */
function flattenPlatformForm(raw: Record<string, unknown>): { flat: Record<string, unknown>; platform: LeadPlatform | null } {
  const google = Array.isArray(raw.user_column_data) ? raw.user_column_data : null;
  const meta = !google && Array.isArray(raw.field_data) ? raw.field_data : null;
  if (!google && !meta) return { flat: raw, platform: null };
  const flat: Record<string, unknown> = { ...raw };
  const extra: string[] = [];
  const GOOGLE_KEYS: Record<string, string> = {
    FULL_NAME: "full_name",
    FIRST_NAME: "first_name",
    LAST_NAME: "last_name",
    PHONE_NUMBER: "phone",
    EMAIL: "email",
  };
  const META_KEYS: Record<string, string> = {
    full_name: "full_name",
    first_name: "first_name",
    last_name: "last_name",
    phone_number: "phone",
    phone: "phone",
    email: "email",
  };
  const rows = (google ?? meta ?? []).slice(0, 50);
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const id = typeof (google ? r.column_id : r.name) === "string" ? String(google ? r.column_id : r.name) : "";
    const label = google ? (typeof r.column_name === "string" && r.column_name.trim() ? r.column_name.trim() : id) : id.replace(/_/g, " ");
    const value = google
      ? typeof r.string_value === "string" ? r.string_value.trim() : ""
      : Array.isArray(r.values) ? r.values.filter((v) => typeof v === "string").join(", ").trim() : "";
    if (!id || !value) continue;
    const known = google ? GOOGLE_KEYS[id.toUpperCase()] : META_KEYS[id.toLowerCase()];
    if (known) flat[known] = value;
    else if (/service/i.test(id) || /service/i.test(label)) flat.service = value;
    // A question about offers is marketing consent: a "No" there is no "No" to being contacted (review, 22 Dec 2026).
    else if (/marketing|offer|promo|newsletter/i.test(id)) flat.marketing_consent = value;
    else if (/consent|contact_me|agree/i.test(id)) flat.consent = value;
    else extra.push(`${label}: ${value}`);
  }
  // The platform's own form says the business will contact them: sending it is consent to be contacted.
  if (flat.consent === undefined) flat.consent = true;
  if (extra.length && !pick(flat, ["message", "comments", "note", "notes"])) flat.message = extra.join("\n");
  return { flat, platform: google ? "google" : "meta" };
}

/** The ad words a lead carried, each cut to what the database keeps. */
function adFields(raw: Record<string, unknown>, formPlatform: LeadPlatform | null): LeadAdFields {
  const out: LeadAdFields = {};
  const set = <K extends keyof LeadAdFields>(key: K, value: LeadAdFields[K] | null | undefined) => {
    if (value !== null && value !== undefined && value !== "") out[key] = value;
  };
  const cut = (v: string | null, max: number) => (v ? v.slice(0, max) : null);
  set("utmSource", cut(pick(raw, ["utm_source"]), 200));
  set("utmMedium", cut(pick(raw, ["utm_medium"]), 200));
  set("utmCampaign", cut(pick(raw, ["utm_campaign"]), 200));
  set("utmContent", cut(pick(raw, ["utm_content"]), 200));
  set("utmTerm", cut(pick(raw, ["utm_term"]), 200));
  let platform: LeadPlatform | null = null;
  for (const [key, kind, named] of CLICK_KEYS) {
    const v = pick(raw, [key]);
    // Letters, digits, - _ and . (TikTok's have dots), starting with a letter or digit: never a spreadsheet formula.
    if (!v || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(v)) continue;
    set("clickId", v.slice(0, 500));
    set("clickIdKind", kind);
    platform = named;
    break;
  }
  platform = platform ?? formPlatform ?? (out.utmSource ? platformOfWords(out.utmSource) : null);
  set("platform", platform);
  set("adCampaignId", cut(pick(raw, ["campaign_id", "campaignId"]), 80));
  set("adGroupId", cut(pick(raw, ["adgroup_id", "ad_group_id", "adset_id", "adsetId"]), 80));
  set("adId", cut(pick(raw, ["ad_id", "adId", "creative_id"]), 80));
  if (truthy(raw.consent)) set("consentContact", true);
  if (truthy(raw.marketing_consent)) set("consentMarketing", true);
  set("service", cut(pick(raw, ["service", "service_id"]), 160));
  const leadId = pick(raw, ["lead_id", "leadgen_id"]);
  if (leadId) set("externalId", `${formPlatform ?? platform ?? "form"}:${leadId}`.slice(0, 200));
  if (truthy(raw.is_test)) set("isTest", true);
  return out;
}

/** A lead from the form, a QR, Zapier, Google Ads or a Meta lead form. `spam` when the hidden field is filled. */
export function parseLeadInput(body: Record<string, unknown>): { lead: LeadInput } | { error: string } | { spam: true } {
  if (typeof body.website === "string" && body.website.trim() !== "") return { spam: true };
  const { flat: raw, platform: formPlatform } = flattenPlatformForm(body);
  const first = pick(raw, ["first_name", "firstName"]);
  const last = pick(raw, ["last_name", "lastName"]);
  const name = (pick(raw, ["name", "full_name", "fullName"]) ?? [first, last].filter(Boolean).join(" ")).replace(/\s+/g, " ").trim();
  if (!name) return { error: "Give your name." };
  if (name.length > 100) return { error: "The name is too long." };
  const phoneRaw = pick(raw, ["phone", "phone_number", "phoneNumber", "mobile", "whatsapp"]);
  const emailRaw = pick(raw, ["email", "email_address", "emailAddress"]);
  const messageRaw = pick(raw, ["message", "comments", "note", "notes"]);
  let phone: string | null = null;
  if (phoneRaw) {
    let digits = phoneRaw.replace(/\D/g, "");
    if (digits.startsWith("00")) digits = digits.slice(2);
    if (digits.length < 7) return { error: "That phone number looks too short." };
    if (digits.length > 15) return { error: "That phone number looks too long." };
    // A UAE number written the local way (05x…) gets the country code.
    phone = /^05\d{8}$/.test(digits) ? `971${digits.slice(1)}` : digits;
  }
  let email: string | null = null;
  if (emailRaw) {
    if (emailRaw.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) return { error: "That email does not look right." };
    email = emailRaw.toLowerCase();
  }
  if (!phone && !email) return { error: "Give a phone number or an email." };
  const message = messageRaw ? messageRaw.slice(0, 2000) : null;
  return { lead: { name, phone, email, message, ...adFields(raw, formPlatform) } };
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wordsOf = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => w.length > 1) ?? [];

/**
 * The desk service a lead asked for (22 Dec 2026): its id, its exact name, or
 * the one service whose name shares the most words with what was written (all
 * of the shorter side's words). Two that fit equally: none is guessed.
 */
export function matchDeskService(services: { id: string; name: string }[], wanted: string): string | null {
  const w = wanted.trim();
  if (!w) return null;
  if (UUID_SHAPE.test(w)) return services.find((s) => s.id.toLowerCase() === w.toLowerCase())?.id ?? null;
  const exact = services.find((s) => s.name.trim().toLowerCase() === w.toLowerCase());
  if (exact) return exact.id;
  const asked = new Set(wordsOf(w));
  if (asked.size === 0) return null;
  let best: { id: string; score: number } | null = null;
  let tie = false;
  for (const s of services) {
    const name = new Set(wordsOf(s.name));
    const shared = [...asked].filter((x) => name.has(x)).length;
    const shorter = Math.min(asked.size, name.size);
    if (shared === 0 || shared < shorter) continue;
    if (!best || shared > best.score) {
      best = { id: s.id, score: shared };
      tie = false;
    } else if (shared === best.score) tie = true;
  }
  return best && !tie ? best.id : null;
}

export type LeadFormFields = {
  name: string;
  source: string;
  mode: LeadMode;
  agentIds: string[];
  passAfterMinutes: number | null;
  active: boolean;
};

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What an admin may set on a lead form. */
export function parseLeadForm(raw: Record<string, unknown>): { form: LeadFormFields } | { error: string } {
  const name = typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  if (name.length < 1 || name.length > 80) return { error: "Give the form a name (up to 80 characters)." };
  const source = typeof raw.source === "string" ? raw.source.replace(/\s+/g, " ").trim() : "";
  if (source.length < 1 || source.length > 60) return { error: "Say where these leads come from (up to 60 characters)." };
  const mode = raw.mode ?? "rotation";
  if (!LEAD_MODES.includes(mode as LeadMode)) return { error: "Pick how leads are given out." };
  const agentIds = raw.agentIds ?? [];
  if (!Array.isArray(agentIds) || agentIds.length > 100 || !agentIds.every((a) => typeof a === "string" && ID.test(a))) {
    return { error: "Pick the agents from the list." };
  }
  if (mode === "one" && agentIds.length !== 1) return { error: "One agent: pick the agent." };
  const pass = raw.passAfterMinutes ?? null;
  if (pass !== null && !(Number.isInteger(pass) && (pass as number) >= 5 && (pass as number) <= 1440)) {
    return { error: "Pass on after 5 to 1,440 minutes, or leave it empty." };
  }
  const active = raw.active ?? true;
  if (typeof active !== "boolean") return { error: "active must be true or false." };
  return { form: { name, source, mode: mode as LeadMode, agentIds: [...new Set(agentIds as string[])], passAfterMinutes: pass as number | null, active } };
}

export type LeadFormView = LeadFormFields & {
  id: string;
  token: string;
  createdAt: string;
  leadsThisWeek: number;
  /** A rule Nexus keeps itself (Bayut enquiries): no public link, QR or webhook. */
  builtIn: boolean;
};

export type CapturedLead = {
  id: string;
  formName: string;
  source: string;
  name: string;
  phone: string | null;
  email: string | null;
  message: string | null;
  contactId: string | null;
  returningCustomer: boolean;
  mode: LeadMode;
  assignedTo: { id: string; name: string } | null;
  assignedAt: string | null;
  contactedAt: string | null;
  createdAt: string;
  /** This viewer may press Take it (Everyone can take it, nobody has it yet). */
  canTake: boolean;
  /** The listing a portal enquiry asked about. */
  unit: { id: string; title: string } | null;
  /** How a portal enquiry came: email, WhatsApp or a call; null from a form. */
  channel: "email" | "whatsapp" | "phone" | null;
  /** REM's two-level status (16 Dec 2026). */
  status: LeadStatusKey;
  subStatus: string | null;
  temperature: LeadTemperature | null;
  /** The lead's own AED amount, else the asking price of the listing it asked about. */
  amountAed: number | null;
  statusChangedAt: string;
  /** One Leads list (26 Dec 2026): where it came from, whether it is a past enquiry, when to follow up, and its newest comment. */
  origin?: LeadOrigin;
  past?: boolean;
  followUpAt?: string | null;
  note?: { author: string; body: string; at: string } | null;
  /** Where a JurisPrime lead came from (22 Dec 2026); absent for every other business. */
  ad?: LeadAdSource;
};

/** A JurisPrime lead's ad, consent and the desk file it opened, as the Leads page shows them. */
export type LeadAdSource = {
  platform: LeadPlatform | null;
  /** The UTM campaign, else the ad platform's campaign id. */
  campaign: string | null;
  /** The ad's id, else the UTM content. */
  adId: string | null;
  consentContact: boolean;
  consentMarketing: boolean;
  b2b: boolean;
  service: string | null;
  file: { id: string; lane: string; step: string; closed: boolean } | null;
};
