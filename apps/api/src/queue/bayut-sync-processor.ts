import type { Job } from "bullmq";
import { withJobHeartbeat } from "@nexus/db";
import { bayutClient } from "../lib/bayut.js";
import { runBayutCycle, runBayutUnit } from "../services/bayut-sync.js";
import { runBayutEnquiries } from "../services/bayut-enquiries.js";
import { runBayutHistory } from "../services/bayut-history.js";
import { runMatchAlerts } from "../services/match-alerts.js";
import { logger } from "../lib/logger.js";

/**
 * The Bayut sync's two jobs (23 Nov 2026): the ten-minute cycle, which beats
 * its heartbeat (`bayut-sync`, stale after 45 minutes) so a dead sync is
 * noticed, and one unit's run half a minute after it changed. The counts are
 * logged: a cycle that ran and sent nothing looks healthy unless it says so.
 *
 * Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §10
 */
export async function processBayutSyncJob(job: Job<{ organizationId?: string; unitId?: string }>): Promise<void> {
  const opts = { client: bayutClient };
  if (job.name === "unit" && job.data.organizationId && job.data.unitId) {
    await runBayutUnit(job.data.organizationId, job.data.unitId, opts);
    return;
  }
  await withJobHeartbeat("bayut-sync", async () => {
    const result = await runBayutCycle(opts);
    if (result.steps > 0 || result.failed > 0) logger.info(result, "Bayut sync cycle");
    // Then the enquiries on the listings (16 Dec 2026): never before, and never in the way of, the sync.
    try {
      const enquiries = await runBayutEnquiries(opts);
      if (enquiries.leads > 0) logger.info(enquiries, "Bayut enquiries became leads");
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, "Could not read Bayut enquiries — tried again next cycle");
    }
    // Then the past enquiries, a few calls a turn until they are all in (17 Dec 2026).
    try {
      const past = await runBayutHistory(opts);
      if (past.imported > 0) logger.info(past, "Past Bayut leads brought in");
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, "Could not read past Bayut leads — tried again next cycle");
    }
    // And the listings that just went live or got cheaper, told to the agents whose buyers they fit.
    try {
      const told = await runMatchAlerts();
      if (told > 0) logger.info({ told }, "Match alerts sent");
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, "Could not send match alerts — tried again next cycle");
    }
  });
}
