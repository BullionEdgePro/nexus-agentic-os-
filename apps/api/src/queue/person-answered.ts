import { getRedisConnection } from "./queue.js";
import { logger } from "../lib/logger.js";

/**
 * A person just answered a customer from the phone a business's AI number is on
 * (28 Dec 2026). The reply being composed at that moment cannot see it in the
 * database: it holds the customer's row until it is done. So a note is left
 * here first, and looked for right before the AI's answer goes.
 */
const KEPT_MS = 5 * 60_000;
const keyFor = (line: string, contact: string) => `nexus:person-answered:${line}:${contact}`;

export async function notePersonAnswered(line: string, contact: string): Promise<void> {
  await getRedisConnection()
    .set(keyFor(line, contact), String(Date.now()), "PX", KEPT_MS)
    .catch((err) => logger.warn({ err, line }, "Could not note that a person answered from the phone"));
}

export async function personAnsweredSince(line: string, contact: string, since: number): Promise<boolean> {
  const at = await getRedisConnection()
    .get(keyFor(line, contact))
    .catch(() => null);
  return Number(at ?? 0) >= since;
}
