import {
  findConversationById,
  insertOutboundMessage,
  markClientTold,
  openWindowConversations,
  tellClientTarget,
  withServingTenant,
} from "@nexus/db";
import { sendReplyOnChannel } from "./reply-dispatch.js";
import { publishInboxEvent } from "./pubsub.js";
import { logger } from "./logger.js";

/**
 * "Tell the client" (22 Dec 2026), JurisPrime only: after a desk file moves
 * step, a person sends the step's sentence (edited or not) in the client's
 * latest chat, and the move remembers it was told.
 *
 * THE QUICK MESSAGE'S DOOR. Sent by sendReplyOnChannel and recorded by
 * insertOutboundMessage, as an ordinary reply in the thread, and only inside
 * WhatsApp's 24 hours, asked at send time as the inbox asks. The AI's state is
 * left alone, as a quick message leaves it: telling a client their file moved
 * is not a person taking the chat over. Nothing is sent without a person
 * pressing it (blueprint P1).
 *
 * SHARED NUMBER. The chat may be owned by the number's owner and routed here;
 * the window, the record and the receipt are read in the chat's own business.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §2
 */

export const WINDOW_CLOSED = "The 24-hour window is closed — call them, or they will hear it when they next write.";
const NO_CHAT = "There is no chat with this client yet — call them instead.";
const CLOSED = "This file is closed.";

export type TellSender = { id: string | null; name: string | null; employeeId: string | null };
export type TellInput = {
  organizationId: string;
  fileId: string;
  text: string;
  sender: TellSender;
  /** Who the message is recorded as. A person by default; the AI desk manager sends as "ai_agent" (23 Dec 2026). */
  senderType?: "human_agent" | "ai_agent";
  /** Stamp the file as told about its step. On by default; the AI stamps only its step updates, itself. */
  markTold?: boolean;
  /** The AI's notice that goes with its own close (a conflict, passed to ABR) is sent after the file closes. */
  allowClosed?: boolean;
};
export type TellResult = { sent: true } | { error: string; status: 409 | 422 | 502 };

/** Null when the file is not this business's, or the business is not JurisPrime. */
export async function tellClient(input: TellInput): Promise<TellResult | null> {
  const target = await tellClientTarget(input.organizationId, input.fileId);
  if (!target) return null;
  if (target.closed && !input.allowClosed) return { error: CLOSED, status: 409 };
  if (!target.conversationId) return { error: NO_CHAT, status: 409 };
  const conversation = await findConversationById(target.conversationId);
  if (!conversation) return { error: NO_CHAT, status: 409 };

  const channel = conversation.channel ?? "whatsapp";
  if (channel === "email") return { error: "This client writes by email — reply from their chat.", status: 422 };
  if (channel !== "whatsapp") return { error: `This client writes on ${channel} — reply from their chat.`, status: 422 };

  // WhatsApp's 24 hours, as the inbox asks it: a chat with no line pinned has
  // nothing to ask about, and the dispatcher then refuses in words.
  if (conversation.phoneNumberId) {
    const phoneNumberId = conversation.phoneNumberId;
    const open = await withServingTenant(conversation.organizationId, () =>
      openWindowConversations(conversation.organizationId, phoneNumberId, [conversation.contactId])
    );
    if (open.length === 0) return { error: WINDOW_CLOSED, status: 409 };
  }

  let dispatched: Awaited<ReturnType<typeof sendReplyOnChannel>>;
  try {
    dispatched = await sendReplyOnChannel(
      {
        organizationId: conversation.organizationId,
        channel: "whatsapp",
        phoneNumberId: conversation.phoneNumberId,
        contactWaId: conversation.contactWaId,
        contactExternalId: conversation.contactExternalId,
        conversationId: conversation.id,
      },
      input.text
    );
  } catch (err) {
    logger.error({ fileId: input.fileId, conversationId: conversation.id, err }, "Tell the client: the send failed");
    return { error: err instanceof Error ? err.message : "The message could not be sent.", status: 502 };
  }

  const message = await withServingTenant(conversation.organizationId, () =>
    insertOutboundMessage({
      organizationId: conversation.organizationId,
      conversationId: conversation.id,
      contactId: conversation.contactId,
      senderType: input.senderType ?? "human_agent",
      senderId: input.sender.id ?? undefined,
      employeeId: input.sender.employeeId,
      body: input.text,
      waMessageId: dispatched.waMessageId ?? undefined,
    })
  );
  if (input.markTold !== false) await markClientTold(input.organizationId, input.fileId, target.step);
  await publishInboxEvent({
    type: "message",
    organizationId: conversation.organizationId,
    organizationSlug: conversation.organizationSlug,
    conversationId: conversation.id,
    message: { ...message, senderName: input.sender.name },
  }).catch(() => undefined);
  return { sent: true };
}
