/**
 * REM's teams and permission sets (16 Dec 2026, migration 130). A team has a
 * name, a leader and members; its leader sees the team's leads. A permission
 * set is a named bundle of rights an admin gives staff. An agent with neither
 * sees only their own leads, as before. Business admins and operators keep
 * every right.
 */
export type PermissionKey = "see_all_leads" | "assign_leads" | "manage_lead_settings";

export const PERMISSIONS: readonly { key: PermissionKey; label: string; help: string }[] = [
  { key: "see_all_leads", label: "See every lead", help: "Sees all of the business's leads, not only their own and their team's." },
  { key: "assign_leads", label: "Hand leads to others", help: "Can give a lead they can see to another member of staff." },
  { key: "manage_lead_settings", label: "Run lead settings", help: "Can change the lead forms, the email follow-ups and the report email." },
];
const KEYS = new Set<string>(PERMISSIONS.map((p) => p.key));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TeamFields = { name: string; leaderId: string | null; memberIds: string[] };
export type PermissionSetFields = { name: string; permissions: PermissionKey[] };

export function parseTeam(raw: unknown): { ok: true; value: TeamFields } | { ok: false; error: string } {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!name || name.length > 60) return { ok: false, error: "Give the team a name (up to 60 characters)." };
  const memberIds = Array.isArray(r.memberIds) ? [...new Set(r.memberIds)] : [];
  if (!memberIds.every((id) => typeof id === "string" && UUID.test(id))) return { ok: false, error: "Pick the team's members from your staff." };
  if (memberIds.length > 200) return { ok: false, error: "A team has at most 200 members." };
  const leaderId = r.leaderId === null || r.leaderId === undefined || r.leaderId === "" ? null : r.leaderId;
  if (leaderId !== null && (typeof leaderId !== "string" || !memberIds.includes(leaderId))) {
    return { ok: false, error: "The team leader must be one of its members." };
  }
  return { ok: true, value: { name, leaderId, memberIds: memberIds as string[] } };
}

export function parsePermissionSet(raw: unknown): { ok: true; value: PermissionSetFields } | { ok: false; error: string } {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!name || name.length > 60) return { ok: false, error: "Give the permission set a name (up to 60 characters)." };
  const list = Array.isArray(r.permissions) ? [...new Set(r.permissions)] : [];
  if (!list.every((p) => typeof p === "string" && KEYS.has(p))) return { ok: false, error: "Pick rights from the list." };
  return { ok: true, value: { name, permissions: list as PermissionKey[] } };
}

export type StaffAccess = { employeeId: string | null; admin: boolean; permissions: PermissionKey[]; ledTeamMemberIds: string[] };

/** What someone sees of the leads: everything (admin, or the right), else their own plus the team they lead. */
export function leadViewer(a: StaffAccess): { employeeId: string | null; seesAll: boolean; team: string[] } {
  const seesAll = a.admin || a.permissions.includes("see_all_leads");
  return { employeeId: a.employeeId, seesAll, team: seesAll ? [] : a.ledTeamMemberIds.filter((id) => id !== a.employeeId) };
}

/**
 * Who may change a lead (launch review, 16 Dec 2026): seeing every lead is a
 * right to look, not to act. Only an admin acts on anyone's lead; everyone
 * else on their own, and a leader on their team's.
 */
export function leadActor(a: StaffAccess): { employeeId: string | null; seesAll: boolean; team: string[] } {
  return { employeeId: a.employeeId, seesAll: a.admin, team: a.admin ? [] : a.ledTeamMemberIds.filter((id) => id !== a.employeeId) };
}

export const can = (a: StaffAccess, key: PermissionKey) => a.admin || a.permissions.includes(key);
