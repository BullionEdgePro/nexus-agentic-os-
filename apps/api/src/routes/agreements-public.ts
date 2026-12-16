import { Hono, type Context } from "hono";
import { parseSignature } from "@nexus/shared";
import { agreementByViewToken, agreementForSigner, markSignerOpened, signAgreement, signatureImage } from "@nexus/db";
import { notifyAgreementSigned } from "../services/push-dispatcher.js";
import { logger } from "../lib/logger.js";
import { bodyLimit } from "hono/body-limit";
import { clientKey } from "../lib/login-throttle.js";
import { SIGNS_PER_SENDER, overPublicLimit } from "../lib/public-limit.js";

/**
 * Signing an agreement (16 Dec 2026) — no sign-in: each signer's link token is
 * the only key, and the agreement's own view token opens the signed copy.
 * Mounted at /agreements, outside the business scope, like proposals. One
 * answer for every reason a link does not work.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */
export const agreementsPublicRoute = new Hono();

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function keepPrivate(c: Context): void {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Robots-Tag", "noindex, nofollow");
}
const unavailable = (c: Context) => {
  keepPrivate(c);
  return c.json({ error: "unavailable" }, 404);
};

agreementsPublicRoute.get("/sign/:token", async (c) => {
  const token = c.req.param("token");
  if (!TOKEN.test(token)) return unavailable(c);
  const found = await agreementForSigner(token);
  if (!found) return unavailable(c);
  keepPrivate(c);
  return c.json(found.view);
});

// A signature picture is at most 300 KB (about 400 KB as text): nothing bigger is read (QA m13).
const SIGN_BODY_MAX = 600 * 1024;

agreementsPublicRoute.post(
  "/sign/:token",
  bodyLimit({ maxSize: SIGN_BODY_MAX, onError: (c) => c.json({ error: "That signature is too large. Clear it and sign again." }, 413) }),
  async (c) => {
  const token = c.req.param("token");
  if (!TOKEN.test(token)) return unavailable(c);
  const sender = clientKey(c.req.raw.headers);
  if (await overPublicLimit(sender, SIGNS_PER_SENDER)) return c.json({ error: "Too many tries just now. Wait a few minutes and sign again." }, 429);
  const parsed = parseSignature(await c.req.json().catch(() => null));
  keepPrivate(c);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const done = await signAgreement(token, parsed, { ip: sender === "internal" ? null : sender, userAgent: c.req.header("user-agent") ?? null });
  if (!done) return unavailable(c);
  if (done === "signed") return c.json({ ok: true, alreadySigned: true });
  if (done.complete && done.notifyEmployeeId) {
    notifyAgreementSigned(done.notifyEmployeeId, `Signed by everyone: ${done.title}`).catch((err) =>
      logger.warn({ err }, "Agreement signed alert failed")
    );
  }
  return c.json({ ok: true, complete: done.complete });
});

// The page in the signer's browser says it is open (a link preview never runs it). QA m11 / S8.
agreementsPublicRoute.post("/sign/:token/opened", async (c) => {
  const token = c.req.param("token");
  if (!TOKEN.test(token)) return unavailable(c);
  keepPrivate(c);
  return (await markSignerOpened(token)) ? c.body(null, 204) : unavailable(c);
});

agreementsPublicRoute.get("/copy/:token", async (c) => {
  const token = c.req.param("token");
  if (!TOKEN.test(token)) return unavailable(c);
  const view = await agreementByViewToken(token);
  if (!view) return unavailable(c);
  keepPrivate(c);
  return c.json(view);
});

agreementsPublicRoute.get("/:token/signatures/:signerId", async (c) => {
  const token = c.req.param("token");
  const signerId = c.req.param("signerId");
  if (!TOKEN.test(token) || !UUID.test(signerId)) return unavailable(c);
  const png = await signatureImage(token, signerId.toLowerCase());
  if (!png) return unavailable(c);
  return c.body(png, 200, {
    "content-type": "image/png",
    "cache-control": "private, no-store",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow",
    "x-content-type-options": "nosniff",
  });
});
