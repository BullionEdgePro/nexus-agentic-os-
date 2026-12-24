import { linesToCheck, withAllTenants } from "@nexus/db";
import { checkLine } from "../lib/whatsapp-client.js";

/**
 * Every staff member's connected WhatsApp number, asked about once an hour
 * (24 Dec 2026). A line does not break loudly: its key runs out, or somebody
 * disconnects it on their phone, and the inbox looks the same. What Meta says is
 * noted on that person's connection, where they and the admin read it.
 */
export async function checkLines(): Promise<number> {
  const lines = await withAllTenants("line checks: every connected staff WhatsApp number", () => linesToCheck());
  for (const line of lines) await checkLine(line);
  return lines.length;
}
