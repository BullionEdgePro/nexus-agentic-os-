import { colleagueHasContact, conversationViewers, conversationVisibleTo } from "@nexus/db";
import { seesWholeBusiness, type SessionScope } from "./session.js";

/**
 * May this session put a task or an appointment on this customer or chat
 * (26 Dec 2026)? The owner and a business admin: any. A member of staff: not on
 * a colleague's chat, nor on a customer only a colleague has. One nobody has
 * yet is free.
 */
export async function mayActOn(
  scope: SessionScope,
  organizationId: string | null,
  about: { conversationId?: unknown; contactId?: unknown }
): Promise<boolean> {
  if (seesWholeBusiness(scope)) return true;
  if (typeof about.conversationId === "string") {
    const chat = await conversationViewers(about.conversationId);
    if (chat?.employeeId && !conversationVisibleTo(chat, scope.employeeId)) return false;
    // A chat nobody holds can still be with a colleague's customer.
    if (chat && !chat.employeeId && (!scope.employeeId || (await colleagueHasContact(chat.servingOrganizationId, chat.contactId, scope.employeeId)))) return false;
  }
  if (typeof about.contactId === "string" && organizationId) {
    if (!scope.employeeId || (await colleagueHasContact(organizationId, about.contactId, scope.employeeId))) return false;
  }
  return true;
}
