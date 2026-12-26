import { parseLeadInput } from "../workflows/lead-routing.js";

/**
 * Bayut enquiries (16 Dec 2026): one item of Bayut's GET /v1/leads, read into
 * what Nexus keeps — who asked, how, when, and about which listing. The
 * enquirer's phone and email follow the lead forms' rules (a local 05 number
 * gets 971); a bad email is dropped, not the enquiry; with no way to reach the
 * person, or another agent asking, it is no lead.
 * Docs: docs/reference/bayut-profolio-api.md §7
 * Spec: docs/superpowers/specs/2026-12-16-listing-plus-design.md
 */

export type BayutEnquiryChannel = "email" | "whatsapp" | "phone";

export type BayutEnquiry = {
  /** Bayut's lead id, e.g. "email|<uuid>": the same enquiry read twice is one lead. */
  externalId: string;
  channel: BayutEnquiryChannel;
  at: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  message: string | null;
  /** The Bayut property id asked about, and the reference it carries. */
  bayutId: string | null;
  reference: string | null;
  /** The Bayut agent who got it (17 Dec 2026): past leads go back to that member of staff. */
  agentName: string | null;
  agentEmail: string | null;
  /** That agent's number on Bayut, from the link to their Bayut page (26 Dec 2026). */
  agentUserId?: string | null;
};

/** What a message sent from Bayut says it is about. */
export type BayutClues = { bayutId: string | null; reference: string | null; agentUserId: string | null };

/**
 * The listing or agent an enquiry's own words name (26 Dec 2026). Bayut's
 * WhatsApp enquiries reach /v1/leads with no listing_details and no
 * agent_details, but the text Bayut writes for the buyer always carries its
 * link: /pm/<id>/… or /property/details-<id>.html for a listing (and "Ref:" or
 * "Reference no.:"), /brokers/<name>-<id> for an agent's page.
 */
export function bayutClues(message: string | null | undefined): BayutClues {
  const t = message ?? "";
  const site = String.raw`\/\/(?:www\.)?bayut\.com\/(?:[a-z]{2}\/)?`;
  const find = (re: string) => new RegExp(re, "i").exec(t)?.[1] ?? null;
  return {
    bayutId: find(`${site}(?:pm\\/|property\\/details-)(\\d{5,12})\\b`),
    reference: find(String.raw`\bref(?:erence)?(?:\s+no)?\.?\s*:\s*([a-z0-9][a-z0-9_\-\/]{2,60})`),
    agentUserId: find(`${site}brokers\\/[^\\s\\/?#]*?-(\\d{4,12})(?=[\\s\\/?#.]|$)`),
  };
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const CHANNELS: BayutEnquiryChannel[] = ["email", "whatsapp", "phone"];

/** Bayut writes "2026-12-16 09:30:00" (UTC) or an ISO time. */
function when(v: unknown): string | null {
  const s = text(v);
  if (!s) return null;
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s) ? `${s.replace(" ", "T")}Z` : s);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

export function readBayutEnquiry(item: unknown): BayutEnquiry | null {
  if (!isObj(item)) return null;
  const lead = isObj(item.lead) ? item.lead : {};
  const who = isObj(item.inquirer_details) ? item.inquirer_details : {};
  const listing = isObj(item.listing_details) ? item.listing_details : {};
  const agent = isObj(item.agent_details) ? item.agent_details : {};
  const externalId = text(lead.id);
  if (!externalId) return null;
  if (/agent/i.test(text(who.enquirer_type) ?? "")) return null;
  const channelSaid = (text(lead.channel) ?? externalId.split("|")[0]).toLowerCase();
  const channel = (CHANNELS as string[]).includes(channelSaid) ? (channelSaid as BayutEnquiryChannel) : "email";

  const name = text(who.name) ?? "Bayut enquirer";
  const phoneRaw = text(who.cell) ?? text(who.phone) ?? text(who.phone_number);
  const emailRaw = text(who.email);
  // The lead forms' rules, one field at a time: a bad email loses the email, not the enquiry.
  const phoneOk = phoneRaw ? parseLeadInput({ name: "x", phone: phoneRaw }) : null;
  const emailOk = emailRaw ? parseLeadInput({ name: "x", email: emailRaw }) : null;
  const phone = phoneOk && "lead" in phoneOk ? phoneOk.lead.phone : null;
  const email = emailOk && "lead" in emailOk ? emailOk.lead.email : null;
  if (!phone && !email) return null;
  const said = text(who.message);
  const clues = bayutClues(said);
  return {
    externalId: externalId.slice(0, 200),
    channel,
    at: when(lead.date_time),
    name: name.replace(/\s+/g, " ").slice(0, 100),
    phone,
    email,
    message: said ? said.slice(0, 2000) : null,
    bayutId: text(listing.id) ?? clues.bayutId,
    reference: text(listing.reference) ?? clues.reference,
    agentName: text(agent.name)?.replace(/\s+/g, " ").slice(0, 200) ?? null,
    agentEmail: text(agent.email)?.toLowerCase().slice(0, 320) ?? null,
    agentUserId: bayutClues(text(agent.url)).agentUserId ?? clues.agentUserId,
  };
}

/** The first day Nexus asks Bayut for (`created_from`): yesterday, in the business's own calendar. */
export function bayutEnquiriesFrom(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(now.getTime() - 24 * 60 * 60 * 1000));
}
