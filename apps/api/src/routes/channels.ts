import { Hono } from "hono";
import {
  findOrganizationBySlug,
  listBusinessAiLines,
  listBusinessMailboxes,
  removeBusinessAiLine,
  removeConnection,
  saveConnection,
  setBusinessAiLinePaused,
  whatsAppStanding,
  withAllTenants,
  withTenant,
} from "@nexus/db";
import { channelStatuses } from "../lib/channels.js";
import { verifyImapLogin } from "../lib/imap-email.js";
import { logger } from "../lib/logger.js";
import { whatsappCoexistenceConfigured, whatsappEmbeddedConfig } from "../lib/whatsapp-onboarding.js";
import { connectBusinessAiLine } from "../services/whatsapp-connect.js";

/**
 * The Channels screen's data: where every messaging channel stands.
 *
 * Operator-only, mounted under /api/channels. It reads configuration, not tenant
 * data — the answer is the same for every business — so there is nothing to
 * scope, but it is still an owner's view: which channels the platform has
 * connected is a setup decision, not a sales executive's concern.
 */
export const channelsRoute = new Hono();

// ?business= (20 Dec 2026): the admin is on one business, so WhatsApp's row
// counts that business's staff, not the whole platform's. None: the platform.
channelsRoute.get("/", async (c) => {
  const asked = c.req.query("business")?.trim();
  const business = asked && /^[a-z0-9-]+$/.test(asked) ? asked : undefined;
  return c.json({ channels: channelStatuses(await whatsAppStanding(business)) });
});

// ============================================================
// Business mailboxes — a mailbox for a whole business
// ============================================================

/**
 * The owner connects a mailbox FOR A BUSINESS (infojurisprimeuae@gmail.com for
 * Juris Prime, say), not for a staff member. Every email a person sends it
 * becomes a conversation in that business's inbox, Unassigned until someone
 * takes it; replies leave from the same mailbox.
 *
 * Address + password (for Gmail, a Google app password — it doesn't expire
 * weekly the way the Google sign-in does in testing mode). The password is
 * proven against the mail server before anything is stored, and sealed at rest
 * like every other credential; it is never returned or logged.
 */
channelsRoute.get("/mailboxes", async (c) => {
  const rows = await withAllTenants("owner's Channels screen lists every business mailbox", () =>
    listBusinessMailboxes()
  );
  return c.json({ mailboxes: rows });
});

channelsRoute.post("/mailboxes", async (c) => {
  const body = await c.req.json<{ business?: string; email?: string; password?: string }>().catch(() => null);
  const email = body?.email?.trim().toLowerCase();
  const password = body?.password?.replace(/\s+/g, "");
  if (!body?.business || !email || !password) {
    return c.json({ error: "Choose a business, and enter the email address and its app password." }, 400);
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return c.json({ error: "That does not look like an email address." }, 400);
  }
  const org = await findOrganizationBySlug(body.business);
  if (!org) return c.json({ error: "That business does not exist." }, 404);

  try {
    await verifyImapLogin(email, password);
  } catch (err) {
    logger.warn({ err, business: org.slug }, "Business mailbox sign-in failed");
    const gmail = /@(gmail|googlemail)\.com$/.test(email);
    return c.json(
      {
        error: gmail
          ? "Gmail refused that password. Use a Google app password (16 letters), not your normal password — and make sure 2-Step Verification is on for this account."
          : "That mailbox did not sign in. Check the password; some hosts need a dedicated app password.",
      },
      401
    );
  }

  await withTenant(org.id, () =>
    saveConnection({
      organizationId: org.id,
      employeeId: null,
      provider: "imap",
      externalId: email,
      displayName: email,
      avatarUrl: null,
      accessToken: password,
      refreshToken: null,
      expiresAt: null,
      scopes: [],
    })
  );
  logger.info({ business: org.slug, email }, "Business mailbox connected");
  return c.json({ ok: true, business: org.slug, email });
});

channelsRoute.delete("/mailboxes/:business", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("business"));
  if (!org) return c.json({ error: "That business does not exist." }, 404);
  const removed = await withTenant(org.id, () => removeConnection(org.id, null, "imap"));
  return c.json({ ok: removed });
});

// ============================================================
// AI numbers: the WhatsApp number a business's AI answers on (28 Dec 2026)
// ============================================================

channelsRoute.get("/ai-numbers", async (c) => c.json({ signup: whatsappEmbeddedConfig(), numbers: await listBusinessAiLines() }));

channelsRoute.post("/ai-numbers", async (c) => {
  const body = await c.req.json<{ business?: string; code?: string; wabaId?: string; phoneNumberId?: string }>().catch(() => null);
  const code = body?.code?.trim();
  if (!body?.business || !code) return c.json({ error: "That WhatsApp sign-in did not complete. Please try again." }, 400);
  if (!whatsappCoexistenceConfigured()) return c.json({ error: "WhatsApp connecting is not enabled on this server yet." }, 503);
  const org = await findOrganizationBySlug(body.business);
  if (!org) return c.json({ error: "That business does not exist." }, 404);
  const result = await connectBusinessAiLine(org, { code, wabaId: body.wabaId?.trim(), phoneNumberId: body.phoneNumberId?.trim() });
  return "error" in result ? c.json(result, 502) : c.json(result);
});

channelsRoute.patch("/ai-numbers/:business", async (c) => {
  const body = await c.req.json<{ paused?: unknown }>().catch(() => null);
  if (typeof body?.paused !== "boolean") return c.json({ error: "Say whether the AI is paused." }, 400);
  const org = await findOrganizationBySlug(c.req.param("business"));
  if (!org || !(await setBusinessAiLinePaused(org.id, body.paused))) return c.json({ error: "That business has no AI number." }, 404);
  logger.info({ business: org.slug, paused: body.paused }, "A business's AI number was paused or resumed");
  return c.json({ ok: true });
});

channelsRoute.delete("/ai-numbers/:business", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("business"));
  if (!org) return c.json({ error: "That business does not exist." }, 404);
  await removeBusinessAiLine(org.id);
  logger.info({ business: org.slug }, "A business's AI number was disconnected");
  return c.json({ ok: true });
});
