/**
 * Staff work as a monitor (6 Dec 2026): the pure parts, so they are tested
 * directly. The owner: "i can browse each [staff] and see all their chat and
 * all activity", for "all staff in all businesses".
 */

interface DirectoryPerson {
  employeeId: string;
  fullName: string;
  jobTitle: string | null;
  businessSlug: string;
  businessName: string;
  whatsappNumber: string | null;
  waiting: number;
}

export interface StaffGroup<P extends DirectoryPerson> {
  businessSlug: string;
  businessName: string;
  people: P[];
}

const digits = (value: string) => value.replace(/\D/g, "");
/** A UAE number without its prefix, so "050 480 5436", "+971 50 480 5436" and "00971…" match (review fix). */
const local = (d: string) => d.replace(/^00/, "").replace(/^971/, "").replace(/^0/, "");

/**
 * Everyone, grouped by business (businesses by name), people with customers
 * waiting on them first, then by name. `query` matches a name, job, business,
 * or a number however it is spaced.
 */
export function groupStaff<P extends DirectoryPerson>(people: P[], query: string): StaffGroup<P>[] {
  const q = query.trim().toLowerCase();
  const qDigits = local(digits(q));
  const matches = (p: P) =>
    !q ||
    [p.fullName, p.jobTitle ?? "", p.businessName].some((field) => field.toLowerCase().includes(q)) ||
    (qDigits.length >= 4 && local(digits(p.whatsappNumber ?? "")).includes(qDigits));
  const groups = new Map<string, StaffGroup<P>>();
  for (const p of people.filter(matches)) {
    const group = groups.get(p.businessSlug) ?? { businessSlug: p.businessSlug, businessName: p.businessName, people: [] };
    group.people.push(p);
    groups.set(p.businessSlug, group);
  }
  for (const group of groups.values()) {
    group.people.sort((a, b) => (b.waiting > 0 ? 1 : 0) - (a.waiting > 0 ? 1 : 0) || a.fullName.localeCompare(b.fullName));
  }
  return [...groups.values()].sort((a, b) => a.businessName.localeCompare(b.businessName));
}

/** Chats with something in them, and the ones nobody has written in yet (folded). */
export function splitChats<C extends { lastAt: string | null }>(chats: C[]): { active: C[]; notYet: C[] } {
  return { active: chats.filter((c) => c.lastAt), notYet: chats.filter((c) => !c.lastAt) };
}

function dayKey(at: Date, timeZone: string): string {
  return at.toLocaleDateString("en-CA", { timeZone }); // YYYY-MM-DD
}

/** Items grouped by day in the business's time: Today, Yesterday, then "Tue 1 Dec". Newest first, as given. */
export function dayGroups<T extends { at: string }>(items: T[], now: Date, timeZone: string): { label: string; items: T[] }[] {
  const today = dayKey(now, timeZone);
  const yesterday = dayKey(new Date(now.getTime() - 86_400_000), timeZone);
  const groups: { key: string; label: string; items: T[] }[] = [];
  for (const item of items) {
    const at = new Date(item.at);
    const key = dayKey(at, timeZone);
    let group = groups.find((g) => g.key === key);
    if (!group) {
      const label =
        key === today
          ? "Today"
          : key === yesterday
            ? "Yesterday"
            : at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone }).replace(",", "");
      group = { key, label, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups.map(({ label, items: list }) => ({ label, items: list }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The person chosen, from the address (?staff=<id>); anything that is not an id is ignored. */
export function staffFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get("staff");
  return id && UUID.test(id) ? id : null;
}

/** Who wrote a message, in the read-only reader. */
export function senderLabel(
  message: { direction: string; senderType: string; senderName?: string | null },
  customerName: string | null
): string {
  if (message.direction === "inbound") return customerName?.trim() || "Customer";
  if (message.senderType === "ai_agent") return "AI agent";
  if (message.senderType === "system") return "Nexus";
  return message.senderName?.trim() || "Staff";
}
