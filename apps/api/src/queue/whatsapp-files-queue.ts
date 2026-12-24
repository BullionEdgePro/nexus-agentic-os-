import { Queue } from "bullmq";
import { getRedisConnection } from "./queue.js";

// BullMQ rejects queue names containing ":" — hyphens only (see queue.ts).
export const WHATSAPP_FILES_QUEUE = "whatsapp-files";

/** Stable id so re-scheduling on every boot replaces rather than duplicates. */
const SWEEP_JOB_ID = "whatsapp-files-sweep";

let queue: Queue | undefined;
export function getWhatsAppFilesQueue(): Queue {
  queue ??= new Queue(WHATSAPP_FILES_QUEUE, {
    connection: getRedisConnection(),
    // No retry: the next sweep is five minutes away.
    defaultJobOptions: { attempts: 1, removeOnComplete: 20, removeOnFail: 50 },
  });
  return queue;
}

/** Every five minutes: WhatsApp keeps a file for about a week, so the margin is wide. */
export async function scheduleWhatsAppFiles(): Promise<void> {
  await getWhatsAppFilesQueue().add("sweep", {}, { jobId: SWEEP_JOB_ID, repeat: { every: 5 * 60_000 } });
}
