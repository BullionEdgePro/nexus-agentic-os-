import { Hono, type Context } from "hono";
import {
  adSpend,
  audienceRows,
  findOrganizationBySlug,
  googleConversionRows,
  metaConversionRows,
  removeAdSpend,
  setAdSpend,
  whereClientsComeFrom,
  type AudienceList,
} from "@nexus/db";
import { growthPeriod, inJurisPrimeFamily, isSpendMonth, isSpendPlatform } from "@nexus/shared";
import type { SessionScope } from "../lib/session.js";
import { logger } from "../lib/logger.js";
import { adFileName, audienceCsv, googleConversionsCsv, isAdFile, isAudiencePlatform, metaConversionsCsv, type AdFile, type AudiencePlatform } from "../lib/ad-files.js";

/**
 * Where clients come from (22 Dec 2026), JurisPrime only: the dashboard card's
 * figures, the admin's monthly ad spend, and the ad files (offline conversions
 * and audience lists) as CSV downloads.
 *
 * MOUNTED UNDER /api/organizations/:slug, behind the tenant guard. Every route
 * is the owner's (an operator): spend is money and the files leave the
 * product. Any business outside the JurisPrime family — SFS, Zipicka, ABR with
 * a desk of its own — is a 404, and nothing is read for it.
 *
 * Each ad file downloaded is logged, as the customer export is.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §3
 */
export const jurisGrowthRoute = new Hono();

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };

/** The JurisPrime business, and the admin asking — or the answer to send. */
async function jurisAdmin(c: Context) {
  const organization = await findOrganizationBySlug(c.req.param("slug") ?? "");
  if (!organization || !inJurisPrimeFamily(organization.slug)) return { answer: c.json({ error: "Not found" }, 404) };
  const scope = scopeOf(c);
  if (scope.role !== "operator") return { answer: c.json({ error: "Only an admin can do this." }, 403) };
  return { organization, scope };
}

const BAD = {
  month: "Pick a month (YYYY-MM).",
  platform: "Pick a platform: Google, Meta, TikTok or LinkedIn.",
  amount: "Enter an amount in AED from 0 to 10,000,000.",
};

/** Dirhams: a number, or digits with up to two decimals; 0 to 10,000,000. */
function aedOf(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+(\.\d{1,2})?$/.test(v.trim()) ? Number(v.trim()) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? Math.round(n * 100) / 100 : null;
}

jurisGrowthRoute.get("/:slug/desk/growth", async (c) => {
  const w = await jurisAdmin(c);
  if (!w.organization) return w.answer;
  return c.json({ growth: await whereClientsComeFrom(w.organization.id, growthPeriod(c.req.query("period"))) });
});

jurisGrowthRoute.get("/:slug/desk/ad-spend", async (c) => {
  const w = await jurisAdmin(c);
  if (!w.organization) return w.answer;
  return c.json({ spend: await adSpend(w.organization.id) });
});

jurisGrowthRoute.put("/:slug/desk/ad-spend", async (c) => {
  const w = await jurisAdmin(c);
  if (!w.organization) return w.answer;
  const raw = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (!isSpendMonth(raw.month)) return c.json({ error: BAD.month }, 400);
  if (!isSpendPlatform(raw.platform)) return c.json({ error: BAD.platform }, 400);
  const amount = aedOf(raw.amountAed);
  if (amount === null) return c.json({ error: BAD.amount }, 400);
  const actor = w.scope.adminId ? { adminId: w.scope.adminId } : null;
  return c.json({ entry: await setAdSpend(w.organization.id, actor, raw.month, raw.platform, amount) });
});

jurisGrowthRoute.delete("/:slug/desk/ad-spend/:month/:platform", async (c) => {
  const w = await jurisAdmin(c);
  if (!w.organization) return w.answer;
  const removed = await removeAdSpend(w.organization.id, c.req.param("month"), c.req.param("platform"));
  return removed ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});

const AUDIENCE: Partial<Record<AdFile, AudienceList>> = {
  "audience-r3": "r3",
  "audience-r4": "r4",
  "audience-r6": "r6",
  "audience-r7": "r7",
  "audience-exclusion": "exclusion",
};

jurisGrowthRoute.get("/:slug/desk/ad-files/:file", async (c) => {
  const w = await jurisAdmin(c);
  if (!w.organization) return w.answer;
  const file = c.req.param("file");
  if (!isAdFile(file)) return c.json({ error: "Not found" }, 404);
  const now = new Date();
  const period = growthPeriod(c.req.query("period") ?? "90d");
  let csv: string;
  let rows: number;
  let platform: AudiencePlatform | undefined;
  if (file === "google-conversions") {
    const found = await googleConversionRows(w.organization.id, period, now);
    [csv, rows] = [googleConversionsCsv(found, now), found.length];
  } else if (file === "meta-conversions") {
    const found = await metaConversionRows(w.organization.id, period, now);
    [csv, rows] = [metaConversionsCsv(found, now), found.length];
  } else {
    // An audience list is shaped for one platform: Google and Meta hash a phone differently.
    const wanted = c.req.query("for");
    if (!isAudiencePlatform(wanted)) return c.json({ error: "Say which platform the list is for: Google or Meta." }, 400);
    platform = wanted;
    const found = await audienceRows(w.organization.id, AUDIENCE[file]!, now);
    [csv, rows] = [audienceCsv(found, platform), found.length];
  }
  logger.info(
    { organizationId: w.organization.id, business: w.organization.slug, file, ...(platform ? { platform } : {}), rows, by: w.scope.adminId ?? w.scope.sub },
    "A JurisPrime ad file was exported"
  );
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${adFileName(file, now, platform)}"`,
      "cache-control": "no-store",
    },
  });
});
