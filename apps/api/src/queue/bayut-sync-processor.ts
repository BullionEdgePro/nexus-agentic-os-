import type { Job } from "bullmq";
import { withJobHeartbeat } from "@nexus/db";
import { bayutClient } from "../lib/bayut.js";
import { runBayutCycle, runBayutUnit } from "../services/bayut-sync.js";
import { runBayutEnquiries } from "../services/bayut-enquiries.js";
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
  });
}
