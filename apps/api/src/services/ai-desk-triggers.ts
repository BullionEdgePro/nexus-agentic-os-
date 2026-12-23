import { aiDeskFileForInbound, getAiDeskMode, isolated } from "@nexus/db";
import { logger } from "../lib/logger.js";
import { AFTER_HOLD_MS, queueFileRun, queueInboundDocument } from "../queue/juris-ai-desk-queue.js";

/**
 * What wakes the AI desk manager for one file (23 Dec 2026), the JurisPrime
 * family only: a client's message or document, a lead form that opened a file,
 * a person's edit. Each queues a run; none runs the manager inline.
 *
 * NEVER THROWS, AND NEVER WAITS ON REDIS. A failure (the database, Redis) is
 * logged and the sweep, every 15 minutes, is the floor. For ABR, SFS, Zipicka
 * or a family business switched off, nothing is queued.
 *
 * - The message pipeline fires aiDeskAfterInbound after the reply's
 *   transaction has closed, and does not wait on it at all.
 * - A route awaits aiDeskAfterStaffEdit / aiDeskAfterLead for the switch check
 *   alone: one read, in the request's own transaction and in a savepoint, so a
 *   failed read cannot roll back the person's edit. A continuation left running
 *   after the response would query a connection the request has given back.
 *   The add to Redis is then fired and not waited on (Redis down would hang).
 */

const MEDIA = new Set(["image", "document"]);

/** In-flight triggers, so a test can wait for them; production never does. */
const inFlight = new Set<Promise<void>>();

function track(work: () => Promise<void>, what: string, context: Record<string, unknown>): Promise<void> {
  const p = (async () => {
    try {
      await work();
    } catch (err) {
      logger.warn({ err, ...context }, `AI desk manager: ${what} could not be queued`);
    }
  })();
  inFlight.add(p);
  void p.finally(() => inFlight.delete(p));
  return p;
}

/** Resolves when every trigger already started has finished. */
export async function aiDeskTriggersSettled(): Promise<void> {
  while (inFlight.size > 0) await Promise.all([...inFlight]);
}

/**
 * A client's message, after the pipeline has recorded and answered it. A photo
 * or PDF is filed in the worker (job `doc-<messageId>`, so a redelivered
 * webhook files nothing twice) and the file's run queued after it; anything
 * else queues the run now.
 */
export function aiDeskAfterInbound(input: { conversationId: string; contactId: string; messageId: string; messageType: string }): Promise<void> {
  return track(
    async () => {
      const target = await aiDeskFileForInbound(input);
      if (!target) return;
      if (MEDIA.has(input.messageType)) {
        await queueInboundDocument({
          organizationId: target.chatOrganizationId,
          conversationId: input.conversationId,
          messageId: input.messageId,
          contactId: input.contactId,
          fileOrganizationId: target.organizationId,
          fileId: target.fileId,
        });
        return;
      }
      await queueFileRun(target.organizationId, target.fileId);
    },
    "a client's message",
    { conversationId: input.conversationId, messageId: input.messageId }
  );
}

/** A lead form opened (or joined) a desk file. Awaited by the route: see above. */
export async function aiDeskAfterLead(organizationId: string, fileId: string): Promise<void> {
  if (await managerOn(organizationId, fileId)) void track(() => queueFileRun(organizationId, fileId), "a new lead's file", { organizationId, fileId });
}

/**
 * A person changed a file. A fact edit (paid, documents, quote, other party…)
 * queues the file now. A move, close or reassignment holds the AI off the file
 * for 30 minutes, so its run waits 31 (`held`). Awaited by the route: see above.
 */
export async function aiDeskAfterStaffEdit(organizationId: string, fileId: string, held: boolean): Promise<void> {
  if (await managerOn(organizationId, fileId)) {
    void track(() => queueFileRun(organizationId, fileId, held ? AFTER_HOLD_MS : 0), "a person's edit", { organizationId, fileId });
  }
}

/** The switch, read so that a failure is logged and taken as off. */
async function managerOn(organizationId: string, fileId: string): Promise<boolean> {
  try {
    return (await isolated(() => getAiDeskMode(organizationId))) !== "off";
  } catch (err) {
    logger.warn({ err, organizationId, fileId }, "AI desk manager: the switch could not be read; nothing queued");
    return false;
  }
}
