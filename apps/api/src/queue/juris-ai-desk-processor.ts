import type { Job } from "bullmq";
import { aiDeskBusinesses, filesToManage, withJobHeartbeat } from "@nexus/db";
import { manageFile } from "../services/ai-desk-runner.js";
import { sendMorningBrief } from "../services/ai-desk-brief.js";
import { fileInboundDocument } from "../services/ai-desk-documents.js";
import { logger } from "../lib/logger.js";
import { queueFileRun, type DocumentJob, type FileRunJob } from "./juris-ai-desk-queue.js";

/**
 * The AI desk manager's worker (23 Dec 2026), the JurisPrime family only.
 *
 * - "sweep", every 15 minutes: for each family business with the manager on
 *   (watch or act), the files it may look at now each get a run queued. The
 *   sweep runs nothing itself, so a run from the sweep and one from an event
 *   share the file's job id and become one.
 * - "file": one run on one file (manageFile, which never throws and checks the
 *   switch again: off by now, it does nothing).
 * - "document": a client's WhatsApp photo or PDF filed, then the file's run
 *   queued, whether or not the filing worked: the message is news either way.
 *   A filing that threw fails the job (once; no retry, so nothing is filed
 *   twice).
 * - "brief", at 08:00 Dubai: each business with the manager on is emailed
 *   yesterday's figures.
 */

export type DeskJobDeps = {
  manageFile: (organizationId: string, fileId: string) => Promise<unknown>;
  fileInboundDocument: (input: { organizationId: string; conversationId: string; messageId: string; contactId: string }) => Promise<unknown>;
  queueFileRun: (organizationId: string, fileId: string) => Promise<void>;
  businesses: () => Promise<string[]>;
  filesToManage: (organizationId: string, now: Date) => Promise<string[]>;
  sendMorningBrief: (organizationId: string, now: Date) => Promise<{ error: string | null }>;
  now: () => Date;
};

const defaults: DeskJobDeps = {
  manageFile: (organizationId, fileId) => manageFile(organizationId, fileId),
  fileInboundDocument: (input) => fileInboundDocument(input),
  queueFileRun: (organizationId, fileId) => queueFileRun(organizationId, fileId),
  businesses: () => aiDeskBusinesses(),
  filesToManage: (organizationId, now) => filesToManage(organizationId, now),
  sendMorningBrief: (organizationId, now) => sendMorningBrief(organizationId, now),
  now: () => new Date(),
};

type DeskJob = Pick<Job, "name" | "data">;

/** The worker's processor. BullMQ passes (job, token): the token is never taken for deps. */
export async function processJurisAiDeskJob(job: Job): Promise<void> {
  await runJurisAiDeskJob(job);
}

/** One job, with what it calls injectable (tests). */
export async function runJurisAiDeskJob(job: DeskJob, deps: Partial<DeskJobDeps> = {}): Promise<void> {
  const d: DeskJobDeps = { ...defaults, ...deps };
  if (job.name === "sweep") {
    await withJobHeartbeat("juris-ai-desk", () => sweep(d));
    return;
  }
  if (job.name === "brief") {
    await withJobHeartbeat("juris-ai-desk-brief", () => briefs(d));
    return;
  }
  if (job.name === "file") {
    const { organizationId, fileId } = job.data as FileRunJob;
    await d.manageFile(organizationId, fileId);
    return;
  }
  if (job.name === "document") {
    const data = job.data as DocumentJob;
    let failure: unknown = null;
    try {
      await d.fileInboundDocument({
        organizationId: data.organizationId,
        conversationId: data.conversationId,
        messageId: data.messageId,
        contactId: data.contactId,
      });
    } catch (err) {
      failure = err;
      logger.error({ err, fileId: data.fileId, messageId: data.messageId }, "AI desk manager: a client's document could not be filed");
    }
    await d.queueFileRun(data.fileOrganizationId, data.fileId);
    if (failure) throw failure;
    return;
  }
  logger.warn({ name: job.name }, "AI desk manager: an unknown job was ignored");
}

/** Every business is tried; the job then throws so its heartbeat records what did not go. */
async function briefs(d: DeskJobDeps): Promise<void> {
  const now = d.now();
  const failures: string[] = [];
  for (const organizationId of await d.businesses()) {
    const { error } = await d.sendMorningBrief(organizationId, now);
    if (error) failures.push(`${organizationId}: ${error}`);
  }
  if (failures.length > 0) {
    throw new Error(`AI desk morning brief: ${failures.length} business${failures.length === 1 ? "" : "es"} failed. ${failures[0]}`);
  }
}

/** One business that fails does not stop the others; the sweep throws at the end so its heartbeat records it. */
async function sweep(d: DeskJobDeps): Promise<{ queued: number }> {
  const now = d.now();
  let queued = 0;
  const failures: string[] = [];
  for (const organizationId of await d.businesses()) {
    try {
      for (const fileId of await d.filesToManage(organizationId, now)) {
        await d.queueFileRun(organizationId, fileId);
        queued += 1;
      }
    } catch (err) {
      failures.push(`${organizationId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`AI desk sweep: ${failures.length} business${failures.length === 1 ? "" : "es"} failed (${queued} runs queued). ${failures[0]}`);
  }
  return { queued };
}
