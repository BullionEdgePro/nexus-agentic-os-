import { Queue } from "bullmq";
import { getRedisConnection } from "./queue.js";

/**
 * Juris Prime's desk follow-up plan (22 Dec 2026): every hour at :15 the job
 * makes a task for each JurisPrime file that is due a follow-up. It never
 * messages a client. See packages/db/src/desk-growth.ts.
 */
// BullMQ rejects queue names containing ":" — hyphens only (see queue.ts).
export const DESK_FOLLOWUP_QUEUE = "desk-followups";

const REPEAT_JOB_ID = "desk-followups-hourly";

let queue: Queue | undefined;
export function getDeskFollowUpQueue(): Queue {
  if (!queue) {
    queue = new Queue(DESK_FOLLOWUP_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        // No retry: each follow-up fires once (desk_followups), and the next hour picks up the rest.
        attempts: 1,
        removeOnComplete: 24,
        removeOnFail: 50,
      },
    });
  }
  return queue;
}

export async function scheduleDeskFollowUps(): Promise<void> {
  await getDeskFollowUpQueue().add("hourly", {}, { jobId: REPEAT_JOB_ID, repeat: { pattern: "15 * * * *" } });
}
