import { withJobHeartbeat } from "@nexus/db";
import { runLeadSequenceCycle } from "../services/lead-sequence-mail.js";

/** Wrapped so this job cannot run without saying that it did (migration 050). */
export async function processLeadSequenceJob(): Promise<void> {
  await withJobHeartbeat("lead-email-sequences", () => runLeadSequenceCycle(new Date()));
}
