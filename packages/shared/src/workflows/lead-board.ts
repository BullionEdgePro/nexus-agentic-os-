import type { CapturedLead } from "./lead-routing.js";
import { leadComment, type LeadStatusKey, type LeadTotal } from "./lead-status.js";

/**
 * One Leads screen (26 Dec 2026): every lead of a real-estate business in one
 * place, whatever brought it. The owner: "remove Pool leads, Data leads, My
 * clients, Customers and all leads comes to lead segment".
 */

/** What brought a lead: a portal, a lead form or the website, a chat, or someone who added it. */
export type LeadOrigin = "bayut" | "dubizzle" | "form" | "chat" | "hand";
export const LEAD_ORIGINS: readonly { key: LeadOrigin; label: string }[] = [
  { key: "bayut", label: "Bayut" },
  { key: "dubizzle", label: "dubizzle" },
  { key: "form", label: "Website and forms" },
  { key: "chat", label: "Chats" },
  { key: "hand", label: "Added by hand" },
];

export type LeadBoardFilter = {
  q: string;
  origin: LeadOrigin | "all";
  /** New ones only, past ones only, or both. */
  age: "all" | "live" | "past";
  temperature: "all" | "hot" | "warm" | "cold";
  /** An admin's or team leader's pick: one agent, "none" for leads nobody has, or everyone. */
  agent: string;
  /** Only these, when a list is asked for one status. */
  status: LeadStatusKey | "all";
  /** Only leads whose follow-up is today or overdue. */
  due: boolean;
};

export const ALL_LEADS: LeadBoardFilter = { q: "", origin: "all", age: "all", temperature: "all", agent: "all", status: "all", due: false };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS_KEY = /^[a-z_]{3,20}$/;

/** A filter from an address; anything odd in it is ignored. */
export function leadBoardFilter(get: (key: string) => string | null | undefined): LeadBoardFilter {
  const one = <T extends string>(key: string, allowed: readonly T[], or: T): T => {
    const v = get(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : or;
  };
  const agent = get("agent") ?? "";
  const status = get("status") ?? "";
  return {
    q: (get("q") ?? "").trim().slice(0, 80),
    origin: one("origin", ["all", ...LEAD_ORIGINS.map((o) => o.key)], "all"),
    age: one("age", ["all", "live", "past"], "all"),
    temperature: one("temperature", ["all", "hot", "warm", "cold"], "all"),
    agent: agent === "none" || UUID.test(agent) ? agent : "all",
    status: STATUS_KEY.test(status) ? (status as LeadStatusKey) : "all",
    due: get("due") === "1",
  };
}

/** The filter as an address, leaving out what is not set. */
export function leadBoardQuery(f: LeadBoardFilter): URLSearchParams {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  for (const k of ["origin", "age", "temperature", "agent", "status"] as const) if (f[k] !== "all") p.set(k, f[k]);
  if (f.due) p.set("due", "1");
  return p;
}

export type LeadBoard = {
  leads: CapturedLead[];
  /** Over every lead the filter finds, not only those sent. */
  totals: { all: LeadTotal; byStatus: Record<LeadStatusKey, LeadTotal> };
  /** Follow-ups due today or overdue, over everything the viewer sees. */
  due: number;
  /** An admin's or team leader's agents with how many leads each holds, and how many nobody has. */
  agents: { id: string; name: string; leads: number }[];
  unheld: number;
};

export type LeadNoteKind = "comment" | "status" | "given" | "added";
/** One line of a lead's history: a comment, a move, a hand-over. */
export type LeadNote = {
  id: string;
  kind: LeadNoteKind;
  author: string;
  mine: boolean;
  body: string | null;
  fromStatus: LeadStatusKey | null;
  toStatus: LeadStatusKey | null;
  subStatus: string | null;
  at: string;
};

export type NewLead = { name: string; phone: string | null; email: string | null; comment: string | null; employeeId: string | null };

/** A lead someone adds by hand: a name, and a phone number or an email. */
export function parseNewLead(raw: unknown): { ok: true; value: NewLead } | { ok: false; error: string } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const name = text(r.name);
  if (!name || name.length > 120) return { ok: false, error: "Write the person's name." };
  let phone = text(r.phone).replace(/[^\d+]/g, "").replace(/^\+|^00/, "");
  // A UAE mobile typed the local way: 050 123 4567.
  if (/^0\d{8,9}$/.test(phone)) phone = `971${phone.slice(1)}`;
  if (phone && !/^\d{8,15}$/.test(phone)) return { ok: false, error: "Check the phone number. Write it with the country code, like 971501234567." };
  const email = text(r.email).toLowerCase();
  if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return { ok: false, error: "Check the email address." };
  if (!phone && !email) return { ok: false, error: "Write a phone number or an email." };
  const comment = leadComment(r.comment);
  if (!comment.ok) return comment;
  return {
    ok: true,
    value: { name, phone: phone || null, email: email || null, comment: comment.value, employeeId: UUID.test(text(r.employeeId)) ? text(r.employeeId) : null },
  };
}
