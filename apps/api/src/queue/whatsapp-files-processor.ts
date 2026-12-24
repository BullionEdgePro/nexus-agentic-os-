import { withJobHeartbeat } from "@nexus/db";
import { keepWhatsAppFiles } from "../lib/whatsapp-files.js";
import { logger } from "../lib/logger.js";

/** Keep Nexus's own copy of the files in every WhatsApp chat (24 Dec 2026). */
export async function processWhatsAppFilesJob(): Promise<void> {
  await withJobHeartbeat("whatsapp-files", async () => {
    const result = await keepWhatsAppFiles();
    if (result.full) logger.error(result, "The disk is nearly full: WhatsApp files are NOT being kept");
    else if (result.kept || result.failed) logger.info(result, "WhatsApp files kept");
  });
}
