import { Queue } from "bullmq";
import { getRedisConnection } from "./queue.js";

/**
 * The AI desk manager's queue (23 Dec 2026), the JurisPrime family only: a
 * sweep every 15 minutes, one run per file queued by an event (a client's
 * message or document, a lead form, a person's edit), the filing of a
 * client's WhatsApp document, and the morning brief at 08:00 Dubai. See
 * juris-ai-desk-processor.ts.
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
 * - `file-again-<fileId>`: an event while any run on that file is going (now,
 *   held or follow-up): one more run a minute later, so what arrived mid-run is
 *   not missed until the sweep (the plain id when the follow-up is the one
 *   running). A run that starts while the other still holds the file's lock does
 *   nothing; the sweep is the floor.
 * - `doc-<messageId>`: filing one WhatsApp document. Kept a day after it ends,
 *   so Meta redelivering the webhook within the day files nothing twice.
 */
// BullMQ rejects queue names containing ":" — hyphens only (see queue.ts).
export const JURIS_AI_DESK_QUEUE = "juris-ai-desk";

const SWEEP_JOB_ID = "juris-ai-desk-sweep";
const BRIEF_JOB_ID = "juris-ai-desk-brief";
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

/** The morning brief: 04:00 UTC is 08:00 in Dubai all year. */
export async function scheduleJurisAiDeskBrief(q: DeskQueue = getJurisAiDeskQueue()): Promise<void> {
  await q.add("brief", {}, { jobId: BRIEF_JOB_ID, repeat: { pattern: "0 4 * * *", tz: "UTC" } });
}

/**
 * One manager run on one file, now or after `delayMs`. A run already waiting
 * under the same id takes this one in (BullMQ drops a duplicate id).
 *
 * While any run on the file is going (now, held or follow-up), a new run would
 * start, find the file's lock taken and stand down, and the running one read
 * the facts before this event. So one more run is queued a minute later
 * instead. The same when the add itself lands on a job that started between
 * the check and the add: BullMQ drops it, and the follow-up takes its place.
 */
export async function queueFileRun(organizationId: string, fileId: string, delayMs = 0, q: DeskQueue = getJurisAiDeskQueue()): Promise<void> {
  const data: FileRunJob = { organizationId, fileId };
  if (delayMs > 0) {
    await q.add("file", data, { ...ONCE, jobId: heldFileJobId(fileId), delay: delayMs });
    return;
  }
  const ids = [fileJobId(fileId), heldFileJobId(fileId), againFileJobId(fileId)];
  if ((await Promise.all(ids.map((id) => isActive(q, id)))).some(Boolean)) {
    await queueFollowUp(q, data);
    return;
  }
  const job = await q.add("file", data, { ...ONCE, jobId: fileJobId(fileId), delay: SETTLE_MS });
  if (job && (await job.isActive())) await queueFollowUp(q, data);
}

const ONCE = { attempts: 1, removeOnComplete: true, removeOnFail: true };

async function isActive(q: DeskQueue, id: string): Promise<boolean> {
  const job = await q.getJob(id);
  return Boolean(job && (await job.isActive()));
}

/**
 * One more run a minute later, under an id that is not the running one: the
 * follow-up id, or the plain id when the follow-up itself is running. (Should
 * the plain id be waiting then, that waiting run is the one more run.)
 */
async function queueFollowUp(q: DeskQueue, data: FileRunJob): Promise<void> {
  const again = againFileJobId(data.fileId);
  const jobId = (await isActive(q, again)) ? fileJobId(data.fileId) : again;
  await q.add("file", data, { ...ONCE, jobId, delay: AGAIN_DELAY_MS });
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
