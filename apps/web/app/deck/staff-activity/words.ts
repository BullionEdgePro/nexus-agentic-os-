import {
  deskFor,
  workflowFor,
  type StaffAccount,
  type StaffAct,
  type StaffActCount,
  type StaffActGroup,
  type StaffActKind,
  type StaffPulse,
  type StaffPulsePerson,
  type StaffRange,
} from "@nexus/shared";
import { broughtInSaid, dayOf, pastChatsSaid } from "@/lib/old-chats";

/** The Staff activity page's words (24 Dec 2026). Every one of them is said of something recorded. */

export const RANGE: Record<StaffRange, { tab: string; said: string }> = {
  day: { tab: "24 hours", said: "in the last 24 hours" },
  week: { tab: "7 days", said: "in the last 7 days" },
  month: { tab: "30 days", said: "in the last 30 days" },
};
export const GROUP: Record<StaffActGroup, string> = { whatsapp: "WhatsApp replies", chats: "Email, Facebook, Instagram", nexus: "Work in Nexus" };
export const CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", email: "email", facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok" };
const app = (channel: string | null) => CHANNEL[channel ?? "whatsapp"] ?? channel ?? "WhatsApp";

export const count = (n: number) => n.toLocaleString("en-US");
export const many = (n: number, one: string, more = `${one}s`) => `${count(n)} ${n === 1 ? one : more}`;
export const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;
export const did = (counts: StaffActCount[]) => counts.reduce((sum, c) => sum + c.n, 0);
export const replies = (counts: StaffActCount[]) => did(counts.filter((c) => c.kind === "reply"));

/** One line for the whole page: how many did something, and who did the most. */
export function headline({ people, range }: Pick<StaffPulse, "people" | "range">): string {
  const said = RANGE[range].said;
  const busy = people.filter((p) => did(p.counts) > 0);
  if (!busy.length) return `Nobody did anything that Nexus can see ${said}.`;
  const total = busy.reduce((sum, p) => sum + did(p.counts), 0);
  const top = busy.reduce((a, b) => (did(b.counts) > did(a.counts) ? b : a));
  const who = people.length === 1 ? top.fullName : `${busy.length} of ${people.length} people`;
  const most = busy.length > 1 ? ` ${top.fullName} did the most: ${count(did(top.counts))}.` : "";
  return `${who} did ${many(total, "piece")} of work ${said}.${most}`;
}

const MINUTE = 60_000;
/** Within the last ten minutes, somebody is at work. */
export const isAtWork = (p: Pick<StaffPulsePerson, "lastAt">, at: string) => p.lastAt !== null && Date.parse(at) - Date.parse(p.lastAt) < 10 * MINUTE;

export function ago(iso: string, at: string): string {
  const minutes = Math.max(0, Math.round((Date.parse(at) - Date.parse(iso)) / MINUTE));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(minutes / 1440);
  return days < 14 ? `${days} ${days === 1 ? "day" : "days"} ago` : dayOf(iso);
}

/** Under a name. A flat line with nothing connected is not somebody idle: Nexus cannot see their phone. */
export function standing(p: Pick<StaffPulsePerson, "lastAt" | "connected">, at: string): string {
  if (isAtWork(p, at)) return "At work now";
  if (p.lastAt) return `Last work ${ago(p.lastAt, at)}`;
  return p.connected ? "Nothing done in Nexus yet" : "No account connected";
}

const PIECES: Record<StaffActKind, [string, string]> = {
  reply: ["reply", "replies"],
  note: ["note", "notes"],
  chat: ["chat handed over or closed", "chats handed over or closed"],
  task: ["task done", "tasks done"],
  call: ["call logged", "calls logged"],
  booking: ["appointment", "appointments"],
  campaign: ["campaign", "campaigns"],
  team: ["team chat message", "team chat messages"],
  listing: ["step on the board", "steps on the board"],
  photo: ["set of photos", "sets of photos"],
  portal: ["listing advertised or taken off", "listings advertised or taken off"],
  document: ["document", "documents"],
  pocket: ["pocket link", "pocket links"],
  proposal: ["proposal", "proposals"],
  agreement: ["agreement", "agreements"],
  file: ["step on a client file", "steps on client files"],
  customer: ["customer added", "customers added"],
  connected: ["account connected", "accounts connected"],
};
/** "72 WhatsApp replies", "1 set of photos". */
export function pieces(c: StaffActCount): string {
  const [one, more] = PIECES[c.kind];
  const of = c.kind === "reply" ? `${app(c.channel)} ` : "";
  return `${count(c.n)} ${of}${c.n === 1 ? one : more}`;
}
/** The same without its number, for beside a bar. */
export const pieceName = (c: StaffActCount) => {
  const said = pieces(c).replace(/^[\d,]+ /, "");
  return said[0]!.toUpperCase() + said.slice(1);
};

/** What a row of the wall says to somebody who cannot see it. */
export function spoken(p: StaffPulsePerson, pulse: Pick<StaffPulse, "at" | "range">): string {
  const work = p.counts.length ? p.counts.map(pieces).join(", ") : "nothing";
  const wait = p.waiting ? ` ${many(p.waiting, "customer")} waiting for a reply.` : "";
  return `${p.fullName}, ${p.businessName}. ${standing(p, pulse.at)}. ${RANGE[pulse.range].said.replace("in the", "In the")}: ${work}.${wait}`;
}

// ---------------------------------------------------------------- the list

const CLOSED: Record<string, string> = { let: "let", sold: "sold", withdrawn: "withdrawn", won: "won", lost: "lost" };
const stepOf = (slug: string, id: string | null) => {
  if (!id) return null;
  const step = workflowFor(slug)?.steps.find((s) => s.id === id)?.name;
  return step ?? deskFor(slug)?.lanes.flatMap((l) => l.steps).find((s) => s.id === id)?.name ?? id;
};
const PORTAL: Record<string, string> = { bayut: "Bayut", dubizzle: "dubizzle", property_finder: "Property Finder" };
const TIME = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Dubai" });

/** One piece of work in words, and the words that were written, when there were any. */
export function actSaid(a: StaffAct): { text: string; quote: string | null } {
  const who = a.contact ?? "a customer";
  const unit = a.unit ?? "a listing";
  const plain = (text: string) => ({ text, quote: null });
  switch (a.kind) {
    case "reply":
      return { text: `Replied to ${who} on ${app(a.channel)}`, quote: a.detail };
    case "note":
      return { text: `Wrote a note about ${who}`, quote: a.detail };
    case "chat": {
      const verb = { assigned: a.detail ? `Gave the chat with ${who} to ${a.detail}` : `Took the chat with ${who}`, unassigned: `Put the chat with ${who} back in the queue`, resolved: `Closed the chat with ${who}`, reopened: `Opened the chat with ${who} again` }[a.what ?? ""];
      return plain(verb ?? `Changed the chat with ${who}`);
    }
    case "task":
      return { text: "Finished a task", quote: a.detail };
    case "call":
      return { text: `Logged a call with ${who}${a.what ? ` (${a.what.replace(/_/g, " ")})` : ""}`, quote: a.detail };
    case "booking":
      return plain(`Booked ${a.detail ?? "an appointment"}${a.contact ? ` with ${a.contact}` : ""}${a.what ? ` for ${TIME.format(new Date(a.what))}` : ""}`);
    case "campaign":
      return plain(`Made a campaign${a.detail ? ` with “${a.detail}”` : ""} for ${many(a.n, "person", "people")}${a.what ? ` (${a.what})` : ""}`);
    case "team":
      return { text: "Wrote in Team chat", quote: a.detail };
    case "listing": {
      const what = a.unit ?? (a.contact ? `the deal with ${a.contact}` : "a card");
      if (a.what === "created") return plain(`Added ${what} to the board`);
      if (a.what === "closed") return plain(`Closed ${what}${a.detail ? ` as ${CLOSED[a.detail] ?? a.detail.replace(/_/g, " ")}` : ""}`);
      return plain(`Moved ${what} to ${stepOf(a.businessSlug, a.detail) ?? "another step"}`);
    }
    case "photo":
      return plain(`Added ${many(a.n, "photo")} to ${unit}`);
    case "portal": {
      const portals = (a.detail ?? "").split(",").filter(Boolean).map((p) => PORTAL[p] ?? p).join(" and ") || "the portals";
      return plain(a.what === "off" ? `Took ${unit} off ${portals}` : `Advertised ${unit} on ${portals}`);
    }
    case "document":
      return plain(`Added a document${a.detail ? `, ${a.detail},` : ""} to ${a.unit ?? who}`);
    case "pocket":
      return plain(`Made a private link for ${unit}`);
    case "proposal":
      return plain(`Made a proposal of ${many(a.n, "listing")}${a.contact ? ` for ${a.contact}` : ""}`);
    case "agreement":
      return plain(`Made an agreement${a.detail ? `, ${a.detail}` : ""}${a.contact ? `, for ${a.contact}` : ""}`);
    case "file": {
      const of = a.contact ? `the file of ${a.contact}` : "a client file";
      if (a.what === "open") return plain(`Opened ${of}`);
      if (a.what === "reopen") return plain(`Opened ${of} again`);
      if (a.what === "close") return plain(`Closed ${of}${a.detail ? `: ${closedAs(a.businessSlug, a.detail)}` : ""}`);
      return plain(`Moved ${of} to ${stepOf(a.businessSlug, a.detail) ?? "another step"}`);
    }
    case "customer":
      return plain(`Added a customer${a.contact ? `, ${a.contact}` : ""}`);
    case "connected":
      return plain(`Connected ${PROVIDER[a.what ?? ""] ?? "an account"}${a.detail ? `, ${phone(a.detail)}` : ""}`);
  }
}
const closedAs = (slug: string, reason: string) => {
  const name = deskFor(slug)?.lanes.flatMap((l) => l.closes).find((c) => c.id === reason)?.name;
  return name ?? reason.replace(/_/g, " ");
};

/** Whose it is: a person, or the shared account it was typed in. Meta never says who typed there. */
export function doer(a: Pick<StaffAct, "person" | "channel">): string {
  if (a.person) return a.person.left ? `${a.person.name} (has left)` : a.person.name;
  return a.channel === "facebook" ? "The Facebook Page" : a.channel === "instagram" ? "The Instagram account" : a.channel === "email" ? "The shared mailbox" : "A shared number";
}

/**
 * A run of the same work by one person is one line of the list: messages to one
 * customer, everything done to one listing, or many listings closed one after
 * another. `run` holds every piece of it, newest first, so nothing is hidden.
 */
export type ActRow = StaffAct & { run: StaffAct[] };
const TOGETHER = 30 * MINUTE;
const isClosing = (a: StaffAct) => a.kind === "listing" && a.what === "closed";
function goesWith(a: StaffAct, row: ActRow): boolean {
  const last = row.run.at(-1)!;
  if (!a.person || a.person.id !== last.person?.id || a.businessSlug !== last.businessSlug || Date.parse(last.at) - Date.parse(a.at) >= TOGETHER) return false;
  if (a.kind === "reply" || last.kind === "reply") return a.kind === last.kind && a.conversationId !== null && a.conversationId === last.conversationId && a.old === last.old;
  if (row.run.every(isClosing) && isClosing(a)) return a.detail === last.detail;
  return a.unitId !== null && row.run.every((x) => x.unitId === a.unitId);
}
export function gather(acts: StaffAct[]): ActRow[] {
  const out: ActRow[] = [];
  for (const a of acts) {
    const row = out.at(-1);
    if (row && goesWith(a, row)) row.run.push(a);
    else out.push({ ...a, run: [a] });
  }
  return out;
}

const small = (text: string) => text[0]!.toLowerCase() + text.slice(1);
/** A whole row in words. After a name it goes on in small letters. */
export function rowSaid(row: ActRow, named: boolean): { text: string; quote: string | null; steps: string | null } {
  const { run } = row;
  const units = new Set(run.map((a) => a.unitId ?? a.id));
  const said = (): { text: string; quote: string | null; steps: string | null } => {
    if (run.length === 1) return { ...actSaid(row), steps: null };
    if (row.kind === "reply") return { text: `${actSaid(row).text}, ${many(run.length, "message")}`, quote: row.detail, steps: null };
    if (units.size > 1) return { text: `Closed ${many(units.size, "listing")}${row.detail ? ` as ${CLOSED[row.detail] ?? row.detail.replace(/_/g, " ")}` : ""}`, quote: null, steps: run.map((a) => a.unit ?? "a listing").join(", ") };
    const steps = [...run].reverse().map((a, i) => (i ? small : String)(actSaid({ ...a, unit: "it" }).text));
    return { text: `Worked on ${row.unit ?? "a listing"}`, quote: null, steps: `${steps.join(", ")}.` };
  };
  const all = said();
  return { ...all, text: named ? small(all.text) : all.text };
}

const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Dubai" });
const KEY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" });
export const dayKey = (iso: string) => KEY.format(new Date(iso));
export function dayName(iso: string, at: string): string {
  const key = dayKey(iso);
  if (key === dayKey(at)) return "Today";
  if (key === dayKey(new Date(Date.parse(at) - 86_400_000).toISOString())) return "Yesterday";
  return DAY.format(new Date(iso));
}
/** The end of a day somebody picked, to begin the list from. */
export const endOfDay = (day: string) => new Date(Date.parse(`${day}T00:00:00+04:00`) + 86_400_000 - 1).toISOString();

// ---------------------------------------------------------------- the accounts

export const PROVIDER: Record<string, string> = { whatsapp: "WhatsApp", gmail: "Gmail", imap: "Mailbox", facebook: "Facebook Page", instagram: "Instagram", tiktok: "TikTok", linkedin: "LinkedIn", google: "Google" };

/** 971556493848 as people write it. */
export function phone(name: string): string {
  const m = /^\+?971(5\d)(\d{3})(\d{4})$/.exec(name.replace(/[\s-]/g, ""));
  return m ? `+971 ${m[1]} ${m[2]} ${m[3]}` : name;
}

export type AccountState = { mark: "good" | "warn" | "bad"; word: string; why: string | null; fix: string | null };
/**
 * Whether an account works, from what really went through it. Ten messages in a
 * week without one answer is worth a look: WhatsApp for Windows is the one place
 * a reply can be typed that WhatsApp never tells Nexus about.
 */
export function accountState(a: StaffAccount): AccountState {
  const name = a.person ? first(a.person.name) : null;
  // A mailbox that did not answer this once is asked again by itself.
  if (a.problem && /tries again/.test(a.problem)) return { mark: "warn", word: "Not answering", why: a.problem, fix: null };
  if (a.problem) {
    const own = a.provider === "whatsapp" && name ? "Open Team, and press Connect again beside the name." : name ? `${name} connects it again in Nexus, under Connections.` : "Connect it again on the Channels page.";
    return { mark: "bad", word: "Connect again", why: a.problem, fix: own };
  }
  // A business's AI number has no person: its answers are the AI's.
  if (a.provider === "whatsapp" && a.person && a.inWeek >= 10 && a.outWeek === 0) {
    return {
      mark: "warn",
      word: "No replies seen",
      why: `${many(a.inWeek, "message")} came in this week and no answer shows. Either nobody answered, or the answers were typed in WhatsApp for Windows, which does not tell Nexus.`,
      fix: `Ask ${name ?? "whoever holds it"} to answer from the phone, WhatsApp Web or a Mac.`,
    };
  }
  if (a.cannotStart) return { mark: "warn", word: "Card needed", why: a.cannotStart, fix: null };
  return { mark: "good", word: "Working", why: null, fix: null };
}

/** How far back its chats go, in the same words the connect screens use. */
export function historySaid(a: StaffAccount): { text: string; missing: boolean } {
  if (a.provider === "whatsapp" && !a.person) return { text: "The AI's number: its chats start the day it was connected.", missing: false };
  if (a.provider === "whatsapp") {
    const said = pastChatsSaid(a.past);
    // Some of its chats are older than the connection all the same: it was connected before.
    if (!a.past && a.oldestAt && Date.parse(a.connectedAt) - Date.parse(a.oldestAt) > 1440 * MINUTE) {
      return { text: `Messages go back to ${dayOf(a.oldestAt)}. The rest of the chats from before it was connected are not in Nexus.`, missing: true };
    }
    return { text: said.text, missing: said.state === "none" || said.state === "part" };
  }
  const one = a.provider === "gmail" || a.provider === "imap" ? "email" : "message";
  const said = broughtInSaid(a.broughtIn, one);
  if (said) return { text: said, missing: false };
  return { text: a.problem ? `Old ${one}s come in once it is connected again.` : `Old ${one}s have not been read yet.`, missing: true };
}

/** The last 180 days, WhatsApp's own limit, as a line: from where Nexus has the chats. 0 is the oldest end. */
export function reach(a: Pick<StaffAccount, "oldestAt" | "connectedAt">, at: string): { from: number | null; connected: number } {
  const place = (iso: string) => Math.min(1, Math.max(0, 1 - (Date.parse(at) - Date.parse(iso)) / (180 * 86_400_000)));
  return { from: a.oldestAt ? place(a.oldestAt) : null, connected: place(a.connectedAt) };
}

export const BY_NEED = (a: StaffAccount, b: StaffAccount) => {
  const rank = { bad: 0, warn: 1, good: 2 };
  return rank[accountState(a).mark] - rank[accountState(b).mark];
};

/** The newest page laid over what is already open. With nothing in common, too much happened in between: begin again. */
export function joinActs(fresh: StaffAct[], had: StaffAct[] | null): StaffAct[] {
  if (!had?.length) return fresh;
  const news = new Set(fresh.map((a) => a.id));
  if (!had.some((a) => news.has(a.id))) return fresh;
  const from = had.findIndex((a) => news.has(a.id));
  return [...fresh, ...had.slice(from).filter((a) => !news.has(a.id))];
}
