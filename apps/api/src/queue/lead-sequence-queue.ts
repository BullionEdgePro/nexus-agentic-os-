import { Queue } from "bullmq";
import { getRedisConnection } from "./queue.js";

/**
 * REM's email follow-up sequences (16 Dec 2026): every hour at :30 the job
 * sends each lead the one follow-up that is due. See services/lead-sequence-mail.ts.
 */
// BullMQ rejects queue names containing ":" — hyphens only (see queue.ts).
export const LEAD_SEQUENCE_QUEUE = "lead-email-sequences";

const REPEAT_JOB_ID = "lead-email-sequences-hourly";

let queue: Queue | undefined;
export function getLeadSequenceQueue(): Queue {
  if (!queue) {
    queue = new Queue(LEAD_SEQUENCE_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        // No retry: each step is claimed before it is sent, and the next hour picks up the rest.
        attempts: 1,
        removeOnComplete: 24,
        removeOnFail: 50,
      },
    });
  }
  return queue;
}

export async function scheduleLeadSequences(): Promise<void> {
  await getLeadSequenceQueue().add("hourly", {}, { jobId: REPEAT_JOB_ID, repeat: { pattern: "30 * * * *" } });
}
