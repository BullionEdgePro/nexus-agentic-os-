import { bayutBusinesses, takeMatchAlerts } from "@nexus/db";
import { logger } from "../lib/logger.js";
import { notifyMatch } from "./push-dispatcher.js";

/**
 * Match alerts after the Bayut cycle (16 Dec 2026, listing plus): for each
 * business on Bayut, the listings that just went live or got cheaper and fit
 * an open deal are pushed to that deal's agent (`takeMatchAlerts` tells each
 * once). One business failing never stops the next. Returns how many were told.
 *
 * Spec: docs/superpowers/specs/2026-12-16-listing-plus-design.md
 */
export async function runMatchAlerts(
  notify: (employeeId: string, text: string) => Promise<void> = notifyMatch
): Promise<number> {
  let told = 0;
  for (const { organizationId, timezone } of await bayutBusinesses()) {
    try {
      for (const alert of await takeMatchAlerts(organizationId, timezone)) {
        await notify(alert.employeeId, alert.text).catch((err: unknown) =>
          logger.warn({ organizationId, err: err instanceof Error ? err.message : String(err) }, "Could not push a match alert")
        );
        told += 1;
      }
    } catch (err) {
      logger.warn({ organizationId, err: err instanceof Error ? err.message : String(err) }, "Could not work out match alerts for this business");
    }
  }
  return told;
}
