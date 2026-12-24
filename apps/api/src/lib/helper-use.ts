import { recordHelperUse, recordHelpInChat } from "@nexus/db";
import type { AiHelper } from "@nexus/shared";
import { logger } from "./logger.js";

/**
 * Counts one use of a staff helper, for the AI team page (24 Dec 2026): called
 * where the helper answered, never where it could not. The business, which
 * helper and when; not who asked, and not what.
 *
 * Awaited, because the request's own connection writes it, and never thrown: a
 * count is not worth somebody's answer.
 */
export async function countHelperUse(organizationId: string | null | undefined, helper: AiHelper): Promise<void> {
  if (organizationId) await quietly(recordHelperUse(organizationId, helper));
}

/** The same for the reply helper, which is asked inside a chat. */
export async function countHelpInChat(conversationId: string): Promise<void> {
  await quietly(recordHelpInChat(conversationId));
}

const quietly = (saved: Promise<void>) => saved.catch((err) => logger.warn({ err }, "A helper's use was not counted"));
