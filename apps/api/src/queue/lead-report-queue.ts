import { Queue } from "bullmq";
import { getRedisConnection } from "./queue.js";

/**
 * REM's scheduled email report (16 Dec 2026): every hour on the hour the job
 * asks which businesses' reports are due (8:00–20:00 their time, once a day,
 * weekly on Mondays) and sends them. Hourly, so a restart at 8:00 still sends
 * that morning, once. See services/lead-report-mail.ts.
 */
// BullMQ rejects queue names containing ":" — hyphens only (see queue.ts).
export const LEAD_REPORT_QUEUE = "lead-report-email";

const REPEAT_JOB_ID = "lead-report-email-hourly";

let queue: Queue | undefined;
export function getLeadReportQueue(): Queue {
  if (!queue) {
    queue = new Queue(LEAD_REPORT_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        // No retry: the next hour is the retry, and a send that half-worked must not repeat.
        attempts: 1,
        removeOnComplete: 24,
        removeOnFail: 50,
      },
    });
  }
  return queue;
}

export async function scheduleLeadReportEmails(): Promise<void> {
  await getLeadReportQueue().add("hourly", {}, { jobId: REPEAT_JOB_ID, repeat: { pattern: "0 * * * *" } });
}
