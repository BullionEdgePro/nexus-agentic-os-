import { Hono, type Context } from "hono";
import { noteProposalView, proposalPhoto, proposalView, recordProposalInterest } from "@nexus/db";
import { notifyPocketInterest } from "../services/push-dispatcher.js";

/**
 * A proposal's private page (16 Dec 2026) — no sign-in: the link's token is the
 * only key. Mounted at /proposals, outside the business scope, like pocket
 * links. Same privacy headers, and one answer for every reason a link does not
 * work.
 * Spec: docs/superpowers/specs/2026-12-16-proposals-design.md "API"
 */
export const proposalsPublicRoute = new Hono();

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHOTO_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jpg$/i;

function keepPrivate(c: Context): void {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Robots-Tag", "noindex, nofollow");
}
const unavailable = (c: Context) => {
  keepPrivate(c);
  return c.json({ error: "unavailable" }, 404);
};

proposalsPublicRoute.get("/:token", async (c) => {
  const token = c.req.param("token");
  if (!TOKEN.test(token)) return unavailable(c);
  const found = await proposalView(token);
  if (!found) return unavailable(c);
  // Reading is not viewing (link previews); the page's beacon counts a view.
  keepPrivate(c);
  return c.json(found.view);
});

proposalsPublicRoute.post("/:token/view", async (c) => {
  const token = c.req.param("token");
  if (!TOKEN.test(token)) return unavailable(c);
  const found = await proposalView(token);
  if (!found) return unavailable(c);
  await noteProposalView(found.organizationId, found.proposalId);
  keepPrivate(c);
  return c.json({ ok: true });
});

proposalsPublicRoute.get("/:token/photos/:unitId/:file", async (c) => {
  const token = c.req.param("token");
  const unitId = c.req.param("unitId");
  const file = PHOTO_FILE.exec(c.req.param("file"));
  if (!TOKEN.test(token) || !UUID.test(unitId) || !file) return unavailable(c);
  const bytes = await proposalPhoto(token, unitId.toLowerCase(), file[1].toLowerCase());
  if (!bytes) return unavailable(c);
  return c.body(bytes, 200, {
    "content-type": "image/jpeg",
    "cache-control": "private, no-store",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow",
  });
});

proposalsPublicRoute.post("/:token/interest/:unitId", async (c) => {
  const token = c.req.param("token");
  const unitId = c.req.param("unitId");
  if (!TOKEN.test(token) || !UUID.test(unitId)) return unavailable(c);
  const interest = await recordProposalInterest(token, unitId.toLowerCase());
  if (!interest) return unavailable(c);
  if (interest.first && interest.notify) {
    const who = interest.recipientFirstName ?? "A client";
    void notifyPocketInterest(interest.notify, `${who} is interested in ${interest.title} (proposal)`).catch((err) =>
      console.error("[proposal] could not alert the agent:", err instanceof Error ? err.message : err)
    );
  }
  keepPrivate(c);
  return c.json({ ok: true, agentFirstName: interest.agentFirstName });
});
