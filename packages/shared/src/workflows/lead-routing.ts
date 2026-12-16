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

export type LeadInput = { name: string; phone: string | null; email: string | null; message: string | null };

const pick = (raw: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) {
    const v = raw[k];
    if (typeof v === "string" && v.trim() !== "") return v.trim();
    if (typeof v === "number") return String(v);
  }
  return null;
};

/** A lead from the form, a QR, Zapier or Google Ads. `spam` when the hidden field is filled. */
export function parseLeadInput(raw: Record<string, unknown>): { lead: LeadInput } | { error: string } | { spam: true } {
  if (typeof raw.website === "string" && raw.website.trim() !== "") return { spam: true };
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
  return { lead: { name, phone, email, message } };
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
};
