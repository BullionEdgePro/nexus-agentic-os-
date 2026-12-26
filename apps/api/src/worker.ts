import { Worker } from "bullmq";
import type { InboundWebhookJob, BroadcastSendJob, EmailBroadcastSendJob } from "@nexus/shared";
import { INBOUND_WEBHOOK_QUEUE, getRedisConnection } from "./queue/queue.js";
import { processInboundWebhookJob } from "./queue/processor.js";
import { BROADCAST_SEND_QUEUE } from "./queue/broadcast-queue.js";
import { processBroadcastSendJob } from "./queue/broadcast-processor.js";
import { EMAIL_BROADCAST_QUEUE } from "./queue/email-broadcast-queue.js";
import { processEmailBroadcastJob } from "./queue/email-broadcast-processor.js";
import { KNOWLEDGE_REINDEX_QUEUE, scheduleKnowledgeReindex } from "./queue/reindex-queue.js";
import { processKnowledgeReindexJob } from "./queue/reindex-processor.js";
import { TEMPLATE_SYNC_QUEUE, scheduleTemplateSync } from "./queue/template-sync-queue.js";
import { processTemplateSyncJob } from "./queue/template-sync-processor.js";
import { CALENDAR_SYNC_QUEUE, scheduleCalendarSync } from "./queue/calendar-sync-queue.js";
import { processCalendarSyncJob } from "./queue/calendar-sync-processor.js";
import { EMAIL_SYNC_QUEUE, scheduleEmailSync } from "./queue/email-sync-queue.js";
import { processEmailSyncJob } from "./queue/email-sync-processor.js";
import { QUALITY_ROLLUP_QUEUE, scheduleQualityRollup } from "./queue/quality-queue.js";
import { processQualityRollupJob } from "./queue/quality-processor.js";
import { OPERATORS_QUEUE, scheduleOperators } from "./queue/operators-queue.js";
import { processOperatorsJob } from "./queue/operators-processor.js";
import {
  PROCEDURE_INFERENCE_QUEUE,
  scheduleProcedureInference,
} from "./queue/procedures-queue.js";
import { processProcedureInferenceJob } from "./queue/procedures-processor.js";
import { FORECAST_QUEUE, scheduleForecastCycle } from "./queue/forecast-queue.js";
import { processForecastJob } from "./queue/forecast-processor.js";
import {
  SCHEDULED_MESSAGES_QUEUE,
  scheduleScheduledMessageSweep,
} from "./queue/scheduled-messages-queue.js";
import { processScheduledMessageSweep } from "./queue/scheduled-messages-processor.js";
import { notifyNewLead, startPushDispatcher } from "./services/push-dispatcher.js";
import { sweepLeads } from "./services/lead-sweep.js";
import { HQ_CHECKS_QUEUE, scheduleHqChecks } from "./queue/hq-checks-queue.js";
import { processHqChecksJob } from "./queue/hq-checks-processor.js";
import { LEAD_REPORT_QUEUE, scheduleLeadReportEmails } from "./queue/lead-report-queue.js";
import { processLeadReportJob } from "./queue/lead-report-processor.js";
import { LEAD_SEQUENCE_QUEUE, scheduleLeadSequences } from "./queue/lead-sequence-queue.js";
import { processLeadSequenceJob } from "./queue/lead-sequence-processor.js";
import { DESK_FOLLOWUP_QUEUE, scheduleDeskFollowUps } from "./queue/desk-followup-queue.js";
import { processDeskFollowUpJob } from "./queue/desk-followup-processor.js";
import { JURIS_AI_DESK_QUEUE, scheduleJurisAiDesk, scheduleJurisAiDeskBrief } from "./queue/juris-ai-desk-queue.js";
import { processJurisAiDeskJob } from "./queue/juris-ai-desk-processor.js";
import { PF_SYNC_QUEUE, schedulePfSync } from "./queue/pf-sync-queue.js";
import { processPfSyncJob } from "./queue/pf-sync-processor.js";
import { WHATSAPP_FILES_QUEUE, scheduleWhatsAppFiles } from "./queue/whatsapp-files-queue.js";
import { processWhatsAppFilesJob } from "./queue/whatsapp-files-processor.js";
import { BAYUT_SYNC_QUEUE, scheduleBayutSync } from "./queue/bayut-sync-queue.js";
import { passOnUntouchedLeads } from "@nexus/db";
import { processBayutSyncJob } from "./queue/bayut-sync-processor.js";
import { SOCIAL_INBOUND_QUEUE, getSocialInboundQueue } from "./queue/social-inbound-queue.js";
import { processSocialInboundJob } from "./queue/social-processor.js";
import type { SocialInboundJob } from "@nexus/shared";
import { preflightModels } from "@nexus/agents";
import { logger } from "./lib/logger.js";

const inboundWorker = new Worker<InboundWebhookJob>(INBOUND_WEBHOOK_QUEUE, processInboundWebhookJob, {
  connection: getRedisConnection(),
  concurrency: 10,
});

// The Facebook Page / Instagram inbound worker. Its own worker off its own queue,
// so a spike or a stall on the social channels never touches the WhatsApp reply
// path. Dormant until a Page is connected — see social-processor.ts. Referencing
// getSocialInboundQueue keeps the queue instantiated for health monitoring.
getSocialInboundQueue();
const socialInboundWorker = new Worker<SocialInboundJob>(SOCIAL_INBOUND_QUEUE, processSocialInboundJob, {
  connection: getRedisConnection(),
  concurrency: 5,
});
socialInboundWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Social inbound job failed")
);

// Meta enforces per-tier messaging throughput limits; 20/sec is a
// conservative default for template sends — tune to your business's
// approved messaging tier.
const broadcastWorker = new Worker<BroadcastSendJob>(BROADCAST_SEND_QUEUE, processBroadcastSendJob, {
  connection: getRedisConnection(),
  concurrency: 5,
  limiter: { max: 20, duration: 1000 },
});

// Email campaigns (26 Oct 2026): one at a time, one every three seconds across
// every mailbox — a pace Gmail and Hostinger read as a person sending, not a
// spammer. The daily limit per mailbox is applied when the campaign is queued.
const emailBroadcastWorker = new Worker<EmailBroadcastSendJob>(EMAIL_BROADCAST_QUEUE, processEmailBroadcastJob, {
  connection: getRedisConnection(),
  concurrency: 1,
  limiter: { max: 1, duration: 3000 },
});
emailBroadcastWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Failed to process email campaign job")
);

// Concurrency 1: a refresh cycle is embedding-bound, and running cycles in
// parallel would multiply spend against a rate-limited quota for no gain.
const reindexWorker = new Worker(KNOWLEDGE_REINDEX_QUEUE, processKnowledgeReindexJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});

const templateSyncWorker = new Worker(TEMPLATE_SYNC_QUEUE, processTemplateSyncJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});
templateSyncWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Template sync job failed")
);

const calendarSyncWorker = new Worker(CALENDAR_SYNC_QUEUE, processCalendarSyncJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});
calendarSyncWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Calendar sync job failed")
);

const emailSyncWorker = new Worker(EMAIL_SYNC_QUEUE, processEmailSyncJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});
emailSyncWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Email sync job failed")
);

const qualityWorker = new Worker(QUALITY_ROLLUP_QUEUE, processQualityRollupJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});
qualityWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Quality rollup job failed")
);

// Concurrency 1. Two overlapping sweeps would each compute the full picture and
// reconcile against it, and the slower one would finish second — retracting
// findings the faster one had just opened, or the reverse. The list would
// flicker for reasons no reader could account for.
const operatorsWorker = new Worker(OPERATORS_QUEUE, processOperatorsJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});
operatorsWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Operator sweep failed")
);

// Concurrency 1, like the operator sweep and for a related reason. Two passes
// running at once would each read the same conversations, each call the model,
// and each write the result — paying twice to have the second one overwrite the
// first with the same thing, or with a plausible variant of it.
const proceduresWorker = new Worker(PROCEDURE_INFERENCE_QUEUE, processProcedureInferenceJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});
proceduresWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Procedure inference failed")
);

// Concurrency 1. Two passes at once would both write the same (business, metric,
// target day, horizon) row, and the upsert refuses to touch a row that has
// already been scored — so the loser of the race silently does nothing while
// reporting success.
const forecastWorker = new Worker(FORECAST_QUEUE, processForecastJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});
forecastWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Forecast cycle failed")
);

// Concurrency 1. The claim is race-safe on its own (for update skip locked), but
// one sweep is plenty for a per-minute query, and a single runner keeps the send
// order the soonest-first the claim asks for.
const scheduledMessagesWorker = new Worker(SCHEDULED_MESSAGES_QUEUE, processScheduledMessageSweep, {
  connection: getRedisConnection(),
  concurrency: 1,
});
scheduledMessagesWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Scheduled message sweep failed")
);

reindexWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Knowledge re-index job failed")
);

inboundWorker.on("completed", (job) => logger.debug({ jobId: job.id }, "Processed inbound webhook job"));
inboundWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Failed to process inbound webhook job")
);

broadcastWorker.on("completed", (job) => logger.debug({ jobId: job.id }, "Processed broadcast send job"));
broadcastWorker.on("failed", (job, err) =>
  logger.error({ jobId: job?.id, err }, "Failed to process broadcast send job")
);

logger.info("Nexus background workers started (inbound webhook + broadcast send + knowledge re-index)");

// Phones hear about their own chats. Listens only; off (and says so) without VAPID keys.
startPushDispatcher();

// Lead routing (16 Dec 2026): every five minutes a rotation lead nobody marked
// contacted within its form's time goes to the next agent, who is alerted.
const leadPassOn = setInterval(() => {
  passOnUntouchedLeads()
    .then((passed) =>
      Promise.all(passed.map((p) => notifyNewLead(p.to, `Lead passed to you from ${p.source}: ${p.name} (not contacted in time)`).catch(() => undefined)))
    )
    .catch((err) => logger.warn({ err }, "Lead pass-on failed"));
}, 5 * 60 * 1000);
leadPassOn.unref();

// One Leads screen (26 Dec 2026): people who chat with a real-estate business
// become leads, and an agent hears when a follow-up they set is due.
let leadSweepOn = false;
const leadSweep = setInterval(() => {
  if (leadSweepOn) return;
  leadSweepOn = true;
  sweepLeads()
    .catch((err) => logger.warn({ err }, "Lead sweep failed"))
    .finally(() => { leadSweepOn = false; });
}, 60 * 1000);
leadSweep.unref();

// Business HQ: every business's website checked at 06:00 Dubai time, plus
// "Check now". One at a time: the checks call PageSpeed and RDAP, which rate-limit.
const hqChecksWorker = new Worker(HQ_CHECKS_QUEUE, processHqChecksJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});
hqChecksWorker.on("failed", (job, err) => logger.error({ jobId: job?.id, err }, "Business HQ checks job failed"));

// REM's scheduled email report (16 Dec 2026): hourly, one at a time, so a business never gets it twice.
const leadReportWorker = new Worker(LEAD_REPORT_QUEUE, processLeadReportJob, { connection: getRedisConnection(), concurrency: 1 });
leadReportWorker.on("failed", (job, err) => logger.error({ jobId: job?.id, err }, "Lead report email job failed"));
const leadSequenceWorker = new Worker(LEAD_SEQUENCE_QUEUE, processLeadSequenceJob, { connection: getRedisConnection(), concurrency: 1 });
leadSequenceWorker.on("failed", (job, err) => logger.error({ jobId: job?.id, err }, "Lead follow-up email job failed"));
// Juris Prime desk follow-ups (22 Dec 2026): hourly, one at a time; tasks for staff, never a message.
const deskFollowUpWorker = new Worker(DESK_FOLLOWUP_QUEUE, processDeskFollowUpJob, { connection: getRedisConnection(), concurrency: 1 });
deskFollowUpWorker.on("failed", (job, err) => logger.error({ jobId: job?.id, err }, "Desk follow-up job failed"));
// Juris Prime AI desk manager (23 Dec 2026): the 15-minute sweep, each file's run and each client document.
// Two at once: the per-file locks have a pool of five connections, and a file's own job id keeps one run per file.
const jurisAiDeskWorker = new Worker(JURIS_AI_DESK_QUEUE, processJurisAiDeskJob, { connection: getRedisConnection(), concurrency: 2 });
jurisAiDeskWorker.on("failed", (job, err) => logger.error({ jobId: job?.id, err }, "AI desk manager job failed"));

// Property Finder (7 Nov 2026): the ten-minute cycle and each unit's own run.
// One at a time, so the cycle and a unit's job never work on the same unit at
// once (two creates would make two listings on Property Finder).
const pfSyncWorker = new Worker(PF_SYNC_QUEUE, processPfSyncJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});
pfSyncWorker.on("failed", (job, err) => logger.error({ jobId: job?.id, err }, "Property Finder sync job failed"));
schedulePfSync()
  .then(() => logger.info("Property Finder sync scheduled (every 10m)"))
  .catch((err) => logger.warn({ err }, "Could not schedule the Property Finder sync"));

// Nexus's own copy of WhatsApp files (24 Dec 2026): WhatsApp deletes them after a week.
const whatsAppFilesWorker = new Worker(WHATSAPP_FILES_QUEUE, processWhatsAppFilesJob, { connection: getRedisConnection(), concurrency: 1 });
whatsAppFilesWorker.on("failed", (job, err) => logger.error({ jobId: job?.id, err }, "Keeping WhatsApp files failed"));
scheduleWhatsAppFiles()
  .then(() => logger.info("WhatsApp file copies scheduled (every 5m)"))
  .catch((err) => logger.warn({ err }, "Could not schedule the WhatsApp file copies"));

// Bayut and dubizzle (23 Nov 2026): the ten-minute cycle and each unit's own
// run. One at a time, so the cycle and a unit's job never work on the same
// unit at once (two creates would make two listings on Bayut), and the call
// budget is spent by one runner.
const bayutSyncWorker = new Worker(BAYUT_SYNC_QUEUE, processBayutSyncJob, {
  connection: getRedisConnection(),
  concurrency: 1,
});
bayutSyncWorker.on("failed", (job, err) => logger.error({ jobId: job?.id, err }, "Bayut sync job failed"));
scheduleBayutSync()
  .then(() => logger.info("Bayut sync scheduled (every 2m)"))
  .catch((err) => logger.warn({ err }, "Could not schedule the Bayut sync"));
scheduleLeadReportEmails()
  .then(() => logger.info("Lead report emails scheduled (hourly)"))
  .catch((err) => logger.warn({ err }, "Could not schedule the lead report emails"));
scheduleLeadSequences()
  .then(() => logger.info("Lead follow-up emails scheduled (hourly at :30)"))
  .catch((err) => logger.warn({ err }, "Could not schedule the lead follow-up emails"));
scheduleDeskFollowUps()
  .then(() => logger.info("Desk follow-ups scheduled (hourly at :15)"))
  .catch((err) => logger.warn({ err }, "Could not schedule the desk follow-ups"));
scheduleJurisAiDesk()
  .then(() => logger.info("AI desk manager sweep scheduled (every 15m)"))
  .catch((err) => logger.warn({ err }, "Could not schedule the AI desk manager sweep"));

scheduleJurisAiDeskBrief()
  .then(() => logger.info("AI desk manager morning brief scheduled (daily 08:00 Asia/Dubai)"))
  .catch((err) => logger.warn({ err }, "Could not schedule the AI desk manager morning brief"));

scheduleHqChecks()
  .then(() => logger.info("Business HQ checks scheduled (daily 06:00 Asia/Dubai)"))
  .catch((err) => logger.warn({ err }, "Could not schedule Business HQ checks"));

// Idempotent — replaces the existing schedule rather than stacking one per
// deploy. Best-effort: a scheduling failure must not stop message processing.
scheduleKnowledgeReindex()
  .then(() => logger.info("Knowledge re-index scheduled (every 6h)"))
  .catch((err) => logger.warn({ err }, "Could not schedule knowledge re-index"));

// Meta never tells us when a template's review finishes, so the only way an
// approval reaches the product is by asking. Without this, a template approved
// minutes after submission still reads as "awaiting review" until somebody
// happens to press the check button.
scheduleTemplateSync()
  .then(() => logger.info("Template sync scheduled (every 30m)"))
  .catch((err) => logger.warn({ err }, "Could not schedule template sync"));

// A rota says when somebody is MEANT to be available; a calendar says whether
// they are. Fifteen minutes bounds how stale that answer can be, which matters
// because it decides whether a customer is promised a person at all.
scheduleCalendarSync()
  .then(() => logger.info("Calendar sync scheduled (every 15m)"))
  .catch((err) => logger.warn({ err }, "Could not schedule calendar sync"));

// A customer's email must reach the inbox without anybody remembering to open
// their mailbox. This is the floor under the manual sync the inbox fires on open.
scheduleEmailSync()
  .then(() => logger.info("Email sync scheduled (every 15m)"))
  .catch((err) => logger.warn({ err }, "Could not schedule email sync"));

// Hourly rather than nightly: the day an owner most wants to look at is the one
// happening now, and each run recomputes rather than accumulates, so running it
// often costs correctness nothing.
scheduleQualityRollup()
  .then(() => logger.info("Quality rollup scheduled (hourly)"))
  .catch((err) => logger.warn({ err }, "Could not schedule quality rollup"));

// The first thing this platform does without being asked. Ten minutes is set by
// the operator with the shortest useful reaction time — a customer waiting two
// hours for a reply — and is affordable because no operator calls a model.
scheduleOperators()
  .then(() => logger.info("Operators scheduled (every 10m)"))
  .catch((err) => logger.warn({ err }, "Could not schedule operators"));

// Daily, not hourly: this one calls a model per business and produces something
// a person has to read. See procedures-queue.ts.
scheduleProcedureInference()
  .then(() => logger.info("Procedure inference scheduled (daily)"))
  .catch((err) => logger.warn({ err }, "Could not schedule procedure inference"));

// Daily, and the interval is part of the measurement rather than a saving — a
// claim re-made hourly is graded on hindsight. See forecast-queue.ts.
scheduleForecastCycle()
  .then(() => logger.info("Forecast cycle scheduled (daily)"))
  .catch((err) => logger.warn({ err }, "Could not schedule forecast cycle"));

// Every minute: a person schedules in minutes, so the sweep sends within one.
scheduleScheduledMessageSweep()
  .then(() => logger.info("Scheduled-message sweep scheduled (every 1m)"))
  .catch((err) => logger.warn({ err }, "Could not schedule the scheduled-message sweep"));

// Verify every configured model is actually callable. A model that 404s does
// not crash anything — it just makes every customer receive the generic
// fallback reply while the system looks healthy — so it has to be shouted
// about at boot or nobody finds out. Best-effort: a failure to run the check
// itself must never stop the workers from processing messages.
preflightModels()
  .then((results) => {
    for (const r of results) {
      if (r.ok) {
        logger.info({ model: r.model, tenants: r.tenants }, "Model preflight OK");
      } else {
        logger.error(
          { model: r.model, tenants: r.tenants, err: r.error },
          "MODEL PREFLIGHT FAILED — these tenants will fall back on every message until the model is fixed"
        );
      }
    }
  })
  .catch((err) => logger.warn({ err }, "Model preflight could not run"));

async function shutdown() {
  logger.info("Shutting down workers...");
  await Promise.all([
    inboundWorker.close(),
    broadcastWorker.close(),
    emailBroadcastWorker.close(),
    reindexWorker.close(),
    templateSyncWorker.close(),
    calendarSyncWorker.close(),
    emailSyncWorker.close(),
    qualityWorker.close(),
    // operatorsWorker was missing from this list — noticed while adding the one
    // below it. A worker left out is not closed on SIGTERM, so its in-flight job
    // is killed mid-sweep rather than allowed to finish.
    operatorsWorker.close(),
    proceduresWorker.close(),
    forecastWorker.close(),
    leadReportWorker.close(),
    leadSequenceWorker.close(),
    deskFollowUpWorker.close(),
    jurisAiDeskWorker.close(),
    scheduledMessagesWorker.close(),
    pfSyncWorker.close(),
    whatsAppFilesWorker.close(),
    bayutSyncWorker.close(),
  ]);
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
