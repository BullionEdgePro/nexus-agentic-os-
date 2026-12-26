import type { Context } from "hono";
import type { StaffAccess } from "@nexus/shared";
import { staffAccess, type Actor } from "@nexus/db";
import { seesWholeBusiness, type SessionScope } from "./session.js";

/** Who is asking about leads, and what they may do there. Shared by the lead routes (26 Dec 2026). */

export const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };
const isAdmin = (scope: SessionScope) => scope.role === "operator" || seesWholeBusiness(scope);

/**
 * What this caller may do here (REM teams and permission sets, 16 Dec 2026):
 * the owner and a business admin everything; other staff their permission
 * set's rights, and the leads of the team they lead. Read on each request, so
 * a change an admin makes applies at once.
 */
export async function accessOf(c: Context, org: { id: string }): Promise<StaffAccess> {
  const scope = scopeOf(c);
  if (isAdmin(scope)) return { employeeId: scope.role === "operator" ? null : scope.employeeId ?? null, admin: true, permissions: [], ledTeamMemberIds: [] };
  const employeeId = scope.employeeId ?? null;
  if (!employeeId || scope.organizationId !== org.id) return { employeeId, admin: false, permissions: [], ledTeamMemberIds: [] };
  return { employeeId, admin: false, ...(await staffAccess(org.id, employeeId)) };
}

export const actorOf = (scope: SessionScope): Actor | null =>
  scope.role === "operator" ? (scope.adminId ? { adminId: scope.adminId } : null) : scope.employeeId ? { employeeId: scope.employeeId } : null;
