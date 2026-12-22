import { runDeskFollowUps, withJobHeartbeat } from "@nexus/db";

/** Wrapped so this job cannot run without saying that it did (migration 050). JurisPrime only. */
export async function processDeskFollowUpJob(): Promise<void> {
  await withJobHeartbeat("desk-followups", () => runDeskFollowUps(new Date()));
}
