import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { parseLeadInput } from "@nexus/shared";
import { captureLead, leadFormPage } from "@nexus/db";
import { notifyNewLead } from "../services/push-dispatcher.js";
import { aiDeskAfterLead } from "../services/ai-desk-triggers.js";
import { clientKey } from "../lib/login-throttle.js";
import { LEADS_PER_SENDER, overPublicLimit } from "../lib/public-limit.js";

/**
 * A lead form's public door (16 Dec 2026) — no sign-in: the form's token is
 * the key. The hosted form page, a QR code, Zapier, Google Ads' lead form
 * webhook or the business's own website all POST here, as JSON or as an HTML
 * form. Mounted at /lead-forms, open to any origin (no cookie goes with it).
 * Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */
export const leadFormsPublicRoute = new Hono();

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const unavailable = (c: Context) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex, nofollow");
  return c.json({ error: "This form is not taking leads." }, 404);
};

async function readBody(c: Context): Promise<Record<string, unknown>> {
  const type = c.req.header("content-type") ?? "";
  if (type.includes("application/json")) {
    const raw = await c.req.json().catch(() => null);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  }
  const form = await c.req.parseBody().catch(() => ({}));
  return Object.fromEntries(Object.entries(form).filter(([, v]) => typeof v === "string"));
}

leadFormsPublicRoute.get("/:token", async (c) => {
  const token = c.req.param("token");
  if (!TOKEN.test(token)) return unavailable(c);
  // A JurisPrime form also lists its desk services (22 Dec 2026); any other answer is as before.
  const page = await leadFormPage(token);
  if (!page) return unavailable(c);
  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex, nofollow");
  return c.json(page);
});

// A lead is a name, a phone, an email, a message and its ad words: 32 KB is plenty (QA m13).
leadFormsPublicRoute.post("/:token", bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.json({ error: "That message is too long." }, 413) }), async (c) => {
  const token = c.req.param("token");
  if (!TOKEN.test(token)) return unavailable(c);
  const parsed = parseLeadInput(await readBody(c));
  // A bot that filled the hidden field is thanked and nothing is kept.
  if ("spam" in parsed) return c.json({ ok: true });
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  if (await overPublicLimit(clientKey(c.req.raw.headers), LEADS_PER_SENDER)) {
    return c.json({ error: "Too many messages just now. Please try again in an hour, or call us." }, 429);
  }
  const got = await captureLead(token, parsed.lead);
  if (got === null) return unavailable(c);
  // Google's test lead and a lead sent twice are thanked; nothing more is kept (22 Dec 2026).
  if ("test" in got || "already" in got) return c.json({ ok: true });
  if ("refused" in got) return c.json({ error: got.refused }, 400);
  if ("limited" in got) return c.json({ error: "Too many messages just now. Please try again in an hour, or call us." }, 429);
  // A JurisPrime lead that opened a desk file: the AI desk manager looks at it (family, switch on; never throws).
  if (got.fileId) await aiDeskAfterLead(got.organizationId, got.fileId);
  if (got.assignedTo) {
    void notifyNewLead(got.assignedTo.id, `New lead from ${got.source}: ${parsed.lead.name}${got.returningCustomer ? " (returning customer)" : ""}`).catch(
      (err) => console.error("[leads] could not alert the agent:", err instanceof Error ? err.message : err)
    );
  }
  c.header("Cache-Control", "no-store");
  return c.json({ ok: true }, 201);
});
