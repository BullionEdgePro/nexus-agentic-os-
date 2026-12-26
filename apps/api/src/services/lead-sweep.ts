import { BUSINESSES_WITH_WORKFLOW } from "@nexus/shared";
import { findOrganizationBySlug, followUpsToRemind, leadsFromChats } from "@nexus/db";
import { logger } from "../lib/logger.js";
import { notifyNewLead } from "./push-dispatcher.js";

/**
 * Each minute (26 Dec 2026): people who chat with a real-estate business
 * become leads, and agents hear about follow-ups whose time has come. One
 * business failing never stops the next, nor the reminders.
 */
export async function sweepLeads(): Promise<{ made: number; reminded: number }> {
  let made = 0;
  for (const slug of BUSINESSES_WITH_WORKFLOW) {
    try {
      const org = await findOrganizationBySlug(slug);
      if (org) made += await leadsFromChats(org.id);
    } catch (err) {
      logger.warn({ err, slug }, "Chats could not become leads");
    }
  }
  const due = await followUpsToRemind();
  for (const d of due) await notifyNewLead(d.employeeId, `Follow up now: ${d.name}`).catch(() => undefined);
  return { made, reminded: due.length };
}
