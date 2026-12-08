import { conversationVisibleTo } from "@nexus/db";

/**
 * Who hears one live inbox event (8 Dec 2026). Pure, so it can be tested.
 *
 * An event is labelled with the slug of the business that OWNS the number the
 * chat is on, which on a shared number is not the business SERVING it. The
 * admin account hears every business, or the one it watches (?org). A staff
 * member hears their own chats under their business's label, as before. Their
 * business's admin (migration 119) hears every chat their business SERVES,
 * whatever number it came in on -- and never a chat on their own business's
 * number that was routed to another business.
 */
export interface InboxListener {
  stream: "inbox" | "team";
  /** Null only for the admin watching every business. */
  organizationSlug: string | null;
  organizationId: string | null;
  employeeId: string | null;
  wholeBusiness: boolean;
}

export interface InboxEventViewers {
  employeeId: string | null;
  collaboratorIds: string[];
  /** The business serving the chat: routed_organization_id where set, else the owner. */
  servingOrganizationId: string;
}

export function hearsInboxEvent(
  client: InboxListener,
  event: { organizationSlug: string },
  viewers: InboxEventViewers | null
): boolean {
  if (client.stream === "team") return false;
  if (!client.employeeId) return !client.organizationSlug || client.organizationSlug === event.organizationSlug;
  if (client.wholeBusiness) {
    return !!viewers && !!client.organizationId && viewers.servingOrganizationId === client.organizationId;
  }
  return client.organizationSlug === event.organizationSlug && !!viewers && conversationVisibleTo(viewers, client.employeeId);
}
