import { pastChatsByNumber, staffAccountRows, withTenant } from "@nexus/db";
import type { StaffAccounts } from "@nexus/shared";
import { readSendingHealth } from "../lib/whatsapp-client.js";
import { pastChats, readHistoryStatus } from "../lib/whatsapp-history.js";

/** Meta's code for an account it cannot bill. */
const UNPAID = 141006;
const NO_CARD = "WhatsApp has no working card for this account. Replies still go; campaigns and new conversations do not, until a card is added at Meta.";

/**
 * Every connected account on one board (24 Dec 2026): working or not, why, and
 * how far back its chats go. The owner: "check the synchronization is working,
 * make sure for all staff connected account".
 */
export async function staffAccounts(organizationId: string | null, now = Date.now()): Promise<StaffAccounts> {
  const { accounts, without } = await staffAccountRows(organizationId);
  const businesses = [...new Set(accounts.filter((a) => a.provider === "whatsapp").map((a) => a.organizationId))];
  const held = new Map((await Promise.all(businesses.map((id) => withTenant(id, () => pastChatsByNumber(id))))).flatMap((m) => [...m]));
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  return {
    at: new Date(now).toISOString(),
    without,
    accounts: await Promise.all(
      accounts.map(async (a) => {
        const line = a.provider === "whatsapp" ? a.externalId : null;
        const [note, health] = line ? await Promise.all([readHistoryStatus(line).catch(() => null), readSendingHealth(line)]) : [null, null];
        return {
          id: a.id,
          provider: a.provider,
          person: a.employeeId ? { id: a.employeeId, name: a.fullName ?? "" } : null,
          businessSlug: a.slug,
          businessName: a.businessName,
          name: a.name,
          connectedAt: a.connectedAt.toISOString(),
          lastReadAt: iso(a.lastSyncedAt),
          problem: a.lastError ?? (a.hasKey ? null : "The stored sign-in can no longer be read. Connect it again."),
          cannotStart: health?.problem ? (health.problem.code === UNPAID ? NO_CARD : health.problem.description) : null,
          lastInAt: iso(a.lastIn),
          lastOutAt: iso(a.lastOut),
          inWeek: a.inWeek,
          outWeek: a.outWeek,
          oldestAt: iso(a.oldest),
          past: line ? pastChats(note, held.get(line), new Date(now)) : null,
          broughtIn: a.brought,
        };
      })
    ),
  };
}
