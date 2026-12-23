import { findOrganizationById, markClientTold, tellClientTarget, withTenant } from "@nexus/db";
import { evaluateOutgoingMessage, shouldEscalateReply, type EvaluateOutgoingMessageInput } from "@nexus/governance";
import type { AiDecision, GovernanceEvaluation } from "@nexus/shared";
import { tellClient, type TellInput, type TellResult } from "./tell-client.js";
import { logger } from "./logger.js";

/**
 * The AI desk manager's one way to message a client (23 Dec 2026), the
 * JurisPrime family only. The reply judge reads every message first, as it
 * reads the inbox agent's; a flagged one is not sent and goes to a person.
 * Then it goes out through "Tell the client"'s own door, recorded as the AI.
 *
 * This reverses blueprint rule P1 ("nothing is sent without a person pressing
 * it"): the owner's "AI does everything" choice, spec §5.6.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */

/** Stands for any send error, which may quote the API it came from. */
export const NOT_SENT = "The message could not be sent.";

export const AI_SENDER = { id: null, name: "AI", employeeId: null } as const;

export type AiSendDeps = {
  judge: (input: EvaluateOutgoingMessageInput) => Promise<GovernanceEvaluation>;
  send: (input: TellInput) => Promise<TellResult | null>;
};

export const defaultSendDeps: AiSendDeps = { judge: evaluateOutgoingMessage, send: tellClient };

export type AiSendOptions = {
  kind?: AiDecision["messageKind"];
  /** The notice that goes with the AI's own close: sent after the file has closed. */
  notice?: boolean;
  /** The chat so far, for the judge. */
  history?: string;
  /** What the business says about itself and this file (step sentences, the fixed fee), so the judge does not read it as invented. */
  grounding?: string;
};

export async function sendAsAi(
  organizationId: string,
  fileId: string,
  text: string,
  opts: AiSendOptions = {},
  deps: AiSendDeps = defaultSendDeps
): Promise<{ sent: true } | { held: string }> {
  const org = await findOrganizationById(organizationId);
  if (!org) return { held: "This business was not found." };

  let flagged: boolean;
  try {
    const evaluation = await deps.judge({
      draftReply: text,
      conversationHistory: opts.history ?? "",
      ragContext: opts.grounding || undefined,
      businessName: org.name,
      businessFacts: opts.grounding || undefined,
    });
    flagged = shouldEscalateReply(evaluation, org.slug);
    if (flagged) logger.warn({ organizationId, fileId, notes: evaluation.notes }, "AI desk manager: the reply judge held a message");
  } catch (err) {
    logger.warn({ organizationId, fileId, err }, "AI desk manager: the reply judge could not read a message");
    return { held: "The reply judge could not check this message." };
  }
  if (flagged) return { held: "The reply judge held this message." };

  // As the inbox route sends it: inside the business's own scope.
  const result = await withTenant(organizationId, () =>
    deps.send({
      organizationId,
      fileId,
      text,
      sender: { ...AI_SENDER },
      senderType: "ai_agent",
      markTold: false,
      allowClosed: opts.notice === true,
    })
  );
  if (!result) return { held: "This file is not this business's." };
  if ("error" in result) {
    // A 502 carries WhatsApp's own error words: logged, never stored for a screen.
    if (result.status !== 502) return { held: result.error };
    logger.warn({ organizationId, fileId, error: result.error }, "AI desk manager: WhatsApp did not take a message");
    return { held: NOT_SENT };
  }

  if (opts.kind === "step_update") {
    const target = await tellClientTarget(organizationId, fileId);
    if (target) await markClientTold(organizationId, fileId, target.step);
  }
  return { sent: true };
}
