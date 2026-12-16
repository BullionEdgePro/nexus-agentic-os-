import { claimSequenceStep, finishSequenceStep, sequenceWork } from "@nexus/db";
import { nextSequenceStep, renderSequenceEmail, stepTooLate } from "@nexus/shared";
import { apiBaseUrl } from "../lib/public-urls.js";
import { unsubscribeUrl } from "../routes/unsubscribe.js";
import { resolveCampaignMailbox, sendFromMailbox } from "./campaign-mailbox.js";

/**
 * REM's email follow-up sequences (16 Dec 2026). Every hour: each lead with a
 * step due gets that one step — from its agent's own mailbox, else the
 * business mailbox — claimed first so it can never go twice. A step that
 * cannot go (a refused address, more than 3 days late) is recorded as failed
 * and the lead moves on to the next step at its time; nothing is ever re-sent.
 * With no mailbox to send from, the step waits unclaimed: once one is
 * connected it still goes, if it is not yet too late.
 */
export async function runLeadSequenceCycle(now: Date = new Date()): Promise<{ sent: number; failed: number; waiting: number }> {
  let sent = 0;
  let failed = 0;
  let waiting = 0;
  for (const w of await sequenceWork()) {
    const step = nextSequenceStep(w.steps, w.sentSteps, new Date(w.createdAt), now);
    if (step === null) continue;
    const tooLate = stepTooLate(w.steps[step], new Date(w.createdAt), now);
    const mailbox = tooLate ? null : await resolveCampaignMailbox(w.organizationId, w.agentId).catch(() => null);
    if (!tooLate && (!mailbox || "error" in mailbox)) {
      waiting++;
      continue;
    }
    if (!(await claimSequenceStep(w.organizationId, w.sequenceId, w.leadId, step))) continue;
    try {
      if (tooLate || !mailbox || "error" in mailbox) {
        await finishSequenceStep(w.organizationId, w.sequenceId, w.leadId, step, "Skipped: more than 3 days past its day.");
        failed++;
        continue;
      }
      const mail = renderSequenceEmail(w.steps[step], {
        name: w.leadName,
        listing: w.listing,
        agent: w.agentName,
        business: w.business,
        unsubscribeUrl: unsubscribeUrl(apiBaseUrl(), w.unsubscribeToken),
      });
      await sendFromMailbox(w.organizationId, mailbox, { to: w.email, ...mail });
      await finishSequenceStep(w.organizationId, w.sequenceId, w.leadId, step, null);
      sent++;
    } catch (err) {
      // One lead failing never stops the others; its reason is kept on the step.
      await finishSequenceStep(w.organizationId, w.sequenceId, w.leadId, step, err instanceof Error ? err.message : String(err)).catch(() => undefined);
      failed++;
    }
  }
  return { sent, failed, waiting };
}
