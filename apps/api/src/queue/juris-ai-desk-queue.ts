import { Queue } from "bullmq";
import { getRedisConnection } from "./queue.js";

/**
 * The AI desk manager's queue (23 Dec 2026), the JurisPrime family only: a
 * sweep every 15 minutes, one run per file queued by an event (a client's
 * message or document, a lead form, a person's edit), and the filing of a
 * client's WhatsApp document. See juris-ai-desk-processor.ts.
 *
 * JOB IDS USE HYPHENS. BullMQ 5 refuses a custom id with a ":" unless it has
 * exactly three parts ("Custom Id cannot contain :", bullmq job.js), so
 * `file:<id>` would throw on every add. The ids keep the plan's meaning:
 *
 * - `file-<fileId>`: a run now (in five seconds, so the change that queued it
 *   has committed: a person's edit commits with its request, after the route
 *   answers). A burst of events (five photos, three messages) joins the one
 *   waiting job. Removed when it ends, so the next event after a run gets a
 *   run of its own.
 * - `file-held-<fileId>`: a run after a person's move, close or reassignment,
 *   31 minutes on, when their 30-minute hold has passed. Its own id, so a
 *   waiting immediate run does not swallow it (and it does not swallow one).
 * - `file-again-<fileId>`: an event while that file's run is already going: one
 *   more run a minute later, so what arrived mid-run is not missed until the
 *   sweep. A run that starts while the other still holds the file's lock does
 *   nothing; the sweep is the floor.
 * - `doc-<messageId>`: filing one WhatsApp document. Kept a day after it ends,
 *   so Meta redelivering the webhook within the day files nothing twice.
 */
// BullMQ rejects queue names containing ":" — hyphens only (see queue.ts).
export const JURIS_AI_DESK_QUEUE = "juris-ai-desk";

const SWEEP_JOB_ID = "juris-ai-desk-sweep";
const DAY_S = 86_400;
const AGAIN_DELAY_MS = 60_000;
/** An immediate run waits this long, so the write that queued it has committed. */
export const SETTLE_MS = 5_000;
/** A person's move, close or reassignment holds the AI off the file for 30 minutes; the run comes a minute after. */
export const AFTER_HOLD_MS = 31 * 60_000;

export const fileJobId = (fileId: string) => `file-${fileId}`;
export const heldFileJobId = (fileId: string) => `file-held-${fileId}`;
export const againFileJobId = (fileId: string) => `file-again-${fileId}`;
export const documentJobId = (messageId: string) => `doc-${messageId}`;

export type FileRunJob = { organizationId: string; fileId: string };
export type DocumentJob = { organizationId: string; conversationId: string; messageId: string; contactId: string; fileOrganizationId: string; fileId: string };

/** The part of a BullMQ queue used here: injectable in tests. */
export type DeskQueue = Pick<Queue, "add" | "getJob">;

let queue: Queue | undefined;
export function getJurisAiDeskQueue(): Queue {
  if (!queue) {
    queue = new Queue(JURIS_AI_DESK_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        // No retry: a run records its own failure, and the next sweep looks again.
        attempts: 1,
        removeOnComplete: 50,
        removeOnFail: 100,
      },
    });
  }
  return queue;
}

export async function scheduleJurisAiDesk(q: DeskQueue = getJurisAiDeskQueue()): Promise<void> {
  await q.add("sweep", {}, { jobId: SWEEP_JOB_ID, repeat: { pattern: "*/15 * * * *" } });
}

/**
 * One manager run on one file, now or after `delayMs`. A run already waiting
 * under the same id takes this one in (BullMQ drops a duplicate id).
 */
export async function queueFileRun(organizationId: string, fileId: string, delayMs = 0, q: DeskQueue = getJurisAiDeskQueue()): Promise<void> {
  const data: FileRunJob = { organizationId, fileId };
  const once = { attempts: 1, removeOnComplete: true, removeOnFail: true };
  if (delayMs > 0) {
    await q.add("file", data, { ...once, jobId: heldFileJobId(fileId), delay: delayMs });
    return;
  }
  const running = await q.getJob(fileJobId(fileId));
  if (running && (await running.isActive())) {
    await q.add("file", data, { ...once, jobId: againFileJobId(fileId), delay: AGAIN_DELAY_MS });
    return;
  }
  await q.add("file", data, { ...once, jobId: fileJobId(fileId), delay: SETTLE_MS });
}

/** Files one client document in the worker; its run is queued once it is filed. */
export async function queueInboundDocument(job: DocumentJob, q: DeskQueue = getJurisAiDeskQueue()): Promise<void> {
  await q.add("document", job, {
    jobId: documentJobId(job.messageId),
    attempts: 1,
    removeOnComplete: { age: DAY_S },
    removeOnFail: { age: DAY_S },
  });
}
