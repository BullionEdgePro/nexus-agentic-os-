import { Hono } from "hono";
import { aiTeamCounts, findOrganizationBySlug } from "@nexus/db";
import { buildAiTeam } from "@nexus/shared";
import type { SessionScope } from "../lib/session.js";

/**
 * THE AI TEAM (24 Dec 2026): one business's AI agents and the work each one
 * really did. One business per call, the one in the address, which
 * requireTenantScope has already checked is the caller's; there is no "all
 * businesses" version, because the owner asked for them apart.
 *
 * An admin account only. The owner: "it only show for admin account". A
 * business's own admin (migration 119) is staff, and is refused like the rest.
 * Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md
 */
export const aiTeamRoute = new Hono();

aiTeamRoute.get("/:slug/ai-team", async (c) => {
  const scope = c.get("scope") as SessionScope | undefined;
  if (!scope || scope.role !== "operator") return c.json({ error: "The AI team page is for the admin account only." }, 403);
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  const counts = organization ? await aiTeamCounts(organization.id) : null;
  if (!counts) return c.json({ error: "Organization not found" }, 404);
  c.header("cache-control", "no-store");
  return c.json({ team: buildAiTeam(counts) });
});
