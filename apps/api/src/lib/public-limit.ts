import { getRedisConnection } from "../queue/queue.js";
import { logger } from "./logger.js";

/**
 * A public door counts each sender (QA 16 Dec 2026): lead forms and e-sign take
 * posts with no sign-in, so one address gets a share of its own per window. The
 * count lives in Redis; when Redis cannot be reached nobody is refused (a real
 * customer must not lose their lead to an outage). The address is the one
 * `clientKey` gives (Caddy writes X-Forwarded-For; the web signs its own).
 */
type Counter = { incr(key: string): Promise<number>; expire(key: string, seconds: number): Promise<unknown> };

export type PublicLimit = { bucket: string; max: number; windowSeconds: number; redis?: Counter };

export async function overPublicLimit(source: string, limit: PublicLimit): Promise<boolean> {
  const key = `public-limit:${limit.bucket}:${source}`;
  try {
    const redis: Counter = limit.redis ?? (getRedisConnection() as unknown as Counter);
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, limit.windowSeconds);
    return n > limit.max;
  } catch (err) {
    logger.warn({ bucket: limit.bucket, err: err instanceof Error ? err.message : String(err) }, "Could not count a public post — let through");
    return false;
  }
}

/** Lead forms: 20 leads an hour from one address, across every form. */
export const LEADS_PER_SENDER = { bucket: "lead", max: 20, windowSeconds: 60 * 60 };
/** E-sign: 30 tries in ten minutes from one address. */
export const SIGNS_PER_SENDER = { bucket: "sign", max: 30, windowSeconds: 10 * 60 };
