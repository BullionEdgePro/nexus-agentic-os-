import { withJobHeartbeat } from "@nexus/db";
import { runLeadReportCycle } from "../services/lead-report-mail.js";

/** Wrapped so this job cannot run without saying that it did (migration 050). */
export function processLeadReportJob(): Promise<void> {
  return withJobHeartbeat("lead-report-email", () => runLeadReportCycle(new Date()));
}
