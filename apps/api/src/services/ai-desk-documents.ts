import {
  addAiDocument,
  createTask,
  getAiDeskMode,
  getInboundMediaRef,
  inboundDocumentFile,
  recordDocumentFacts,
  recordPaymentCheck,
  withServingTenant,
  withTenant,
} from "@nexus/db";
import { labelDocument } from "@nexus/agents";
import { DOCUMENT_MAX_BYTES, sniffDocument } from "@nexus/shared";
import { downloadWhatsAppMedia } from "../lib/whatsapp-client.js";
import { logger } from "../lib/logger.js";

/**
 * Documents from WhatsApp (23 Dec 2026, spec §5.4), the JurisPrime family only:
 * a photo or PDF from a client with an open file is fetched from Meta (which
 * keeps it about 30 days), labelled, and kept on that file. In act mode a sure
 * label ticks the document; a payment receipt goes to a person, because staff
 * alone record a payment.
 */

const TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

export type DocumentDeps = { download: typeof downloadWhatsAppMedia; label: typeof labelDocument };

export async function fileInboundDocument(
  input: { organizationId: string; conversationId: string; messageId: string; contactId: string },
  deps: Partial<DocumentDeps> = {}
): Promise<{ stored: boolean; fileId?: string; label?: string | null }> {
  const skip = { stored: false };
  const found = await inboundDocumentFile(input);
  if (!found || found.messageType === "sticker") return skip;
  const { fileId, organizationId: org } = found;
  const mode = await getAiDeskMode(org);
  if (mode === "off") return skip;

  // The chat may be the sister business's (one shared number), so it is read as its owner.
  const ref = await withServingTenant(found.conversationOrganizationId, () => getInboundMediaRef(input.conversationId, input.messageId));
  if (!ref) return skip;
  const declared = ref.mimeType?.split(";")[0].trim().toLowerCase();
  if (declared && !TYPES.includes(declared)) return skip;

  const media = await (deps.download ?? downloadWhatsAppMedia)(ref.phoneNumberId, ref.mediaId);
  if (!media || media.bytes.byteLength === 0 || media.bytes.byteLength > DOCUMENT_MAX_BYTES) return skip;
  const bytes = new Uint8Array(media.bytes);
  const mime = sniffDocument(bytes);
  if (!mime) return skip;

  // No answer is not a reason to lose the file: it is kept unlabelled.
  const answer = await (deps.label ?? labelDocument)({ bytes, mime, labels: found.documents }).catch((err) => {
    logger.warn({ err, fileId }, "AI desk manager: a document could not be labelled");
    return null;
  });
  const label = answer?.label ?? null;
  const documentId = await addAiDocument(org, {
    contactId: input.contactId,
    clientFileId: fileId,
    kind: "other",
    fileName: ref.filename ?? "whatsapp-document",
    mime,
    bytes,
    label,
  });
  if (!documentId) {
    logger.warn({ organizationId: org, fileId }, "AI desk manager: a client's document could not be kept on the file");
    return skip;
  }
  const stored = { stored: true, fileId, label };
  if (!answer || !label) return stored;

  // The label carries the service's own casing when the service lists the name.
  if (label.trim().toLowerCase() === "payment receipt") {
    const handed = await recordPaymentCheck(org, fileId, { documentId, confidence: answer.confidence, watch: mode === "watch" });
    if (handed?.assignedEmployeeId) {
      try {
        await withTenant(org, () =>
          createTask({
            organizationId: org,
            contactId: input.contactId,
            employeeId: handed.assignedEmployeeId!,
            title: "Check payment: the client sent a receipt",
            notes: handed.reason,
          })
        );
      } catch (err) {
        logger.warn({ organizationId: org, fileId, err }, "AI desk manager: the payment check task could not be made");
      }
    }
  } else if (answer.confidence === "high") {
    await recordDocumentFacts(org, fileId, { label, signedOn: answer.signedOn, watch: mode === "watch" });
  }
  return stored;
}
