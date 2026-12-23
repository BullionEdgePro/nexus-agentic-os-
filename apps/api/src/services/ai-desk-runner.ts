import {
  aiFileNow,
  aiNoAnswerStreak,
  aiNoticeSent,
  buildFileFacts,
  closeFile,
  createTask,
  getAiDeskMode,
  moveFile,
  recordAiAction,
  setConflictDecision,
  updateFile,
  withFileLock,
  withTenant,
  type AiActionRow,
  type FileFields,
} from "@nexus/db";
import { conflictJudgement, decideNextAction } from "@nexus/agents";
import {
  LANES,
  SEND_LATER,
  checkDecision,
  isLawyerLane,
  namedParty,
  strictConflict,
  type AiAction,
  type AiDecision,
  type AiFileFacts,
  type LaneId,
} from "@nexus/shared";
import { defaultSendDeps, NOT_SENT, sendAsAi, type AiSendDeps } from "../lib/ai-send.js";
import { logger } from "../lib/logger.js";

/**
 * The AI desk manager's runner (23 Dec 2026): one file, one decision, end to
 * end. Take the file's lock, read its facts, ask the model, check the answer in
 * code, then act or hand the file to a person, and log what happened.
 *
 * The JurisPrime family only: getAiDeskMode is "off" for any other business,
 * and every write below refuses one outside the family.
 *
 * - off: nothing. watch: the model and the checks run, and a "watched" row says
 *   what it would do; nothing changes and nothing is sent. act: it acts.
 * - Unsure, a refused check or a held message: a hand-off (one "AI needs a
 *   person" row, and a task when the file has an assignee).
 * - No answer from the model (an outage, a 429, a timeout): a failed row that
 *   looks again in an hour; the third in a row on a file is a hand-off.
 * - A refused write or a failed run looks again in an hour too, so a file that
 *   keeps failing does not cost a model call every 15 minutes.
 * - One row per decision acted on, written after the action lands. A thrown
 *   error is logged and recorded as failed, never thrown on.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */

const AI = { ai: true } as const;

export type RunResult = {
  result: "done" | "refused" | "handed" | "failed" | "watched" | "skipped";
  action?: AiAction;
};

export type RunnerDeps = {
  decide: typeof decideNextAction;
  conflictJudge: typeof conflictJudgement;
  judge: AiSendDeps["judge"];
  send: AiSendDeps["send"];
  now: () => Date;
};

export const defaultDeps: RunnerDeps = {
  decide: decideNextAction,
  conflictJudge: conflictJudgement,
  judge: defaultSendDeps.judge,
  send: defaultSendDeps.send,
  now: () => new Date(),
};

/** What the runner refuses with when a person or an undo got to the file between the facts and the act. */
export const STOOD_DOWN = "stood down";
/** No answer from the model: tried again later, and a person asked after the third time in a row. */
const NO_REACH = "The AI could not be reached; it will try again.";
const NO_REACH_HANDOFF = "The AI could not be reached three times in a row; a person should look at this file.";
const NO_ANSWER_LIMIT = 3;
const NOT_NAMED = "The other party is not named.";
const NO_STAFF = "No staff to assign yet";
const NO_MATCHES = "No matches in the family's files";
const NO_LEGAL_FEE = "A message on a lawyer's file may not name an amount; a lawyer sets legal fees.";
const ONLY_CHECK_CLOSES = "Only the conflict check closes a file as a conflict.";
const NO_OTHER_PARTY = "The other party is not recorded yet, so the conflict check cannot run.";
const FILE_CLOSED = "This file is closed.";
const NOT_HERE = "The file is not this business's.";

const HOUR_MS = 3_600_000;
const DUBAI_MS = 4 * HOUR_MS;
const WAIT_DEFAULT_MS = 4 * HOUR_MS;
const WAIT_MAX_MS = 7 * 24 * HOUR_MS;
const LATER_MS = 6 * HOUR_MS;
const RECENT_MS = 10 * 60_000;
const BACK_OFF_MS = HOUR_MS;

const backOff = (now: Date) => new Date(now.getTime() + BACK_OFF_MS).toISOString();

/** The next time it is `hour`:00 in Dubai (UTC+4 all year), strictly after now. */
function nextDubaiHour(now: Date, hour: number): Date {
  const dubai = new Date(now.getTime() + DUBAI_MS);
  const at = Date.UTC(dubai.getUTCFullYear(), dubai.getUTCMonth(), dubai.getUTCDate(), hour) - DUBAI_MS;
  return new Date(at > now.getTime() ? at : at + 24 * HOUR_MS);
}

/**
 * When to look again at a send that time will allow: quiet hours end at 09:00,
 * the day's chase at midnight, a message just out in ten minutes, the rest in six hours.
 */
function laterUntil(why: string, now: Date): string {
  if (why === SEND_LATER.quiet) return nextDubaiHour(now, 9).toISOString();
  if (why === SEND_LATER.day) return nextDubaiHour(now, 0).toISOString();
  if (why === SEND_LATER.recent) return new Date(now.getTime() + RECENT_MS).toISOString();
  return new Date(now.getTime() + LATER_MS).toISOString();
}

/** The model's look-again time when it is a real time ahead, within a week; otherwise four hours on. */
function waitUntil(given: string | undefined, now: Date): string {
  const at = given ? Date.parse(given) : Number.NaN;
  const ok = Number.isFinite(at) && at > now.getTime() && at - now.getTime() <= WAIT_MAX_MS;
  return new Date(ok ? at : now.getTime() + WAIT_DEFAULT_MS).toISOString();
}

/** An amount in dirhams: "AED 1,500", "1500 aed", "Dhs. 900", "750 dirhams". */
const AMOUNT = /\b(?:aed|dhs?|dirhams?)\.?\s*\d|\d\s*(?:aed|dhs?|dirhams?)\b/i;

type Run = {
  org: string;
  facts: AiFileFacts;
  now: Date;
  deps: RunnerDeps;
  watch: boolean;
  /** The decision in hand, for the failed row if something throws. */
  tried: AiDecision | null;
  /** The file as read just before acting. */
  fileNow: Awaited<ReturnType<typeof aiFileNow>>;
};

type Row = {
  action: AiAction;
  input: Record<string, unknown>;
  reason: string;
  confidence: AiActionRow["confidence"];
  result: AiActionRow["result"];
  refusedWhy?: string | null;
  model?: string | null;
};

const firmName = (slug: string) => (slug === "juris-prime-legal" ? "Juris Prime Legal" : "Juris Prime");

/** The words a client gets with the AI's own close. Never a name, never why. */
export function noticeText(kind: "conflict" | "abr", slug: string): string {
  const firm = firmName(slug);
  return kind === "conflict"
    ? `Thank you for contacting ${firm}. After our standard checks, we are unable to act for you on this matter. We are sorry we cannot help on this occasion. — ${firm}`
    : `Thank you for your patience. Your matter needs to go before the courts, so a partner litigation firm will contact you shortly to take it forward. — ${firm}`;
}

function quoteText(f: AiFileFacts): string {
  const firm = firmName(f.businessSlug);
  return `Hello, the fee for ${f.service!.name} is AED ${f.service!.feeAed!.toLocaleString("en-US")}. Reply here whenever you would like to go ahead. — ${firm}`;
}

/** The step before the lane's conflict gate: where the check is run. Null on a lane with none. */
function conflictStep(lane: LaneId): string | null {
  const lawyer = LANES[lane].lawyer;
  if (!lawyer) return null;
  const steps = LANES[lane].steps;
  const at = steps.findIndex((s) => s.id === lawyer.conflictFrom);
  return at > 0 ? steps[at - 1].id : null;
}

const after = (at: string | null, now: Date) => at !== null && Date.parse(at) > now.getTime();

/** The file is not the AI's to look at now. Asked before the model, so a stood-down file costs nothing. */
function standsDown(f: AiFileFacts, now: Date): boolean {
  return f.closed || after(f.aiPausedUntil, now) || after(f.aiHoldUntil, now) || f.handover || f.openHandOff;
}

const history = (f: AiFileFacts) => f.recentMessages.map((m) => `${m.from === "client" ? "user" : "assistant"}: ${m.text}`).join("\n");

/** What the business says about itself and this file, for the reply judge. */
function grounding(f: AiFileFacts): string {
  const lane = LANES[f.lane];
  const lines = [`${firmName(f.businessSlug)}, ${lane.name}. The steps of this service:`, ...lane.steps.map((s) => `${s.name}: ${s.plain}`)];
  if (f.service) {
    const fee = !isLawyerLane(f.lane) && f.service.feeKind === "fixed" && f.service.feeAed != null;
    lines.push(`The service: ${f.service.name}${fee ? `, a fixed fee of AED ${f.service.feeAed!.toLocaleString("en-US")}` : ""}.`);
  }
  return lines.join("\n");
}

async function finish(run: Run, row: Row): Promise<RunResult> {
  // Watch mode looks again later too, so the cron does not ask the model about the file every 15 minutes.
  if (row.result === "watched" && row.input.lookAgainAfter === undefined) {
    const decision = row.input.decision as AiDecision | undefined;
    const again =
      row.action === "wait" ? waitUntil(decision?.lookAgainAfter, run.now) : new Date(run.now.getTime() + WAIT_DEFAULT_MS).toISOString();
    row = { ...row, input: { ...row.input, lookAgainAfter: again } };
  }
  // A refused write or a failed run backs off an hour before the sweep asks again.
  if ((row.result === "refused" || row.result === "failed") && row.input.lookAgainAfter === undefined) {
    row = { ...row, input: { ...row.input, lookAgainAfter: backOff(run.now) } };
  }
  const id = await recordAiAction(run.org, { fileId: run.facts.fileId, ...row, model: row.model ?? null });
  if (!id) {
    logger.warn({ organizationId: run.org, fileId: run.facts.fileId, action: row.action }, "AI desk manager: the action could not be logged");
    return { result: "failed", action: row.action };
  }
  return { result: row.result, action: row.action };
}

/** A task for the file's own staff member, when it has one; the hand-off row is the hand-off either way. */
async function taskFor(run: Run, reason: string): Promise<void> {
  const employeeId = run.facts.assignedEmployeeId;
  if (!employeeId) return;
  try {
    const now = run.fileNow ?? (await aiFileNow(run.org, run.facts.fileId));
    await withTenant(run.org, () =>
      createTask({
        organizationId: run.org,
        contactId: now?.contactId ?? null,
        employeeId,
        title: `The AI needs you on ${run.facts.contactName ?? "a client"}'s file`.slice(0, 200),
        notes: reason.slice(0, 4000),
      })
    );
  } catch (err) {
    logger.warn({ organizationId: run.org, fileId: run.facts.fileId, err }, "AI desk manager: the hand-off task could not be made");
  }
}

/** To a person. `why` is the runner's own reason (a refusal, a held message); without it, the model chose this. */
async function handOff(run: Run, h: { why?: string; decision?: AiDecision; model?: string | null }): Promise<RunResult> {
  const { why, decision } = h;
  const reason = why ? (decision ? `${why} The AI's reason: ${decision.reason}` : why) : decision!.reason;
  const row: Omit<Row, "result"> = {
    action: "hand_to_person",
    input: decision ? { decision } : {},
    reason,
    confidence: decision?.confidence ?? "low",
    refusedWhy: why ?? null,
    model: h.model ?? null,
  };
  if (run.watch) return finish(run, { ...row, result: "watched" });
  await taskFor(run, reason);
  return finish(run, { ...row, result: "handed" });
}

/**
 * The last look before acting: has a person, an undo or a hand-off got to the
 * file since the facts were read? Or has the client said STOP, or the switch
 * been turned, while the model was deciding?
 */
async function stoodDownNow(run: Run): Promise<boolean> {
  run.fileNow = await aiFileNow(run.org, run.facts.fileId);
  const f = run.fileNow;
  return (
    !f ||
    f.mode !== (run.watch ? "watch" : "act") ||
    (f.optedOut && !run.facts.optedOut) ||
    f.closed ||
    after(f.aiPausedUntil, run.now) ||
    after(f.aiHoldUntil, run.now) ||
    f.openHandOff ||
    // A person took the chat while the model was deciding.
    f.chatHandoff ||
    after(f.contactPausedUntil, run.now)
  );
}

const refusedAt = (run: Run, d: AiDecision, model: string | null, why: string) =>
  finish(run, { action: d.action, input: { decision: d }, reason: d.reason, confidence: d.confidence, result: "refused", refusedWhy: why, model });

/** A desk write's answer, as a row. */
function outcome(r: object | null): { ok: true } | { refused: string } | { failed: string } {
  if (!r) return { failed: NOT_HERE };
  if ("refused" in r) return { refused: String(r.refused) };
  if ("closed" in r && r.closed === true) return { refused: FILE_CLOSED };
  if ("moved" in r) return { refused: `The file has moved since; it is now on ${String(r.moved)}.` };
  return { ok: true };
}

async function wrote(run: Run, d: AiDecision, model: string | null, r: object | null, input: Record<string, unknown>): Promise<RunResult> {
  const o = outcome(r);
  const base = { action: d.action, reason: d.reason, confidence: d.confidence, model };
  if ("refused" in o) return finish(run, { ...base, input: { decision: d }, result: "refused", refusedWhy: o.refused });
  if ("failed" in o) return finish(run, { ...base, input: { decision: d }, result: "failed", refusedWhy: o.failed });
  return finish(run, { ...base, input, result: "done" });
}

/** Whether the notice that goes with this close may go out now: sent once per file, under the same send rules. */
async function noticeState(
  run: Run,
  kind: "conflict" | "abr",
  message: string
): Promise<"send" | "told" | { held: string; later?: true }> {
  if (await aiNoticeSent(run.org, run.facts.fileId, kind)) return "told";
  const check = checkDecision(run.facts, { action: "message_client", messageKind: kind, message, reason: "notice", confidence: "high" }, run.now);
  return "refused" in check ? { held: check.refused, ...(check.later ? { later: true as const } : {}) } : "send";
}

/** Closes the file; a conflict or passed-to-ABR close tells the client, once, in the runner's own words. */
async function closeWith(run: Run, d: AiDecision, model: string | null): Promise<RunResult> {
  const f = run.facts;
  const closeReason = d.closeReason!;
  const kind = closeReason === "conflict" ? "conflict" : closeReason === "passed_to_abr" ? "abr" : null;
  const message = kind ? noticeText(kind, f.businessSlug) : null;
  const notice = kind ? await noticeState(run, kind, message!) : null;
  // A notice the clock will allow soon (quiet hours, the hourly cap): defer the close, not the notice.
  // A closed window may not reopen, so that one closes and goes to a person.
  if (typeof notice === "object" && notice?.later && notice.held !== SEND_LATER.window) {
    const input = { decision: d, lookAgainAfter: laterUntil(notice.held, run.now) };
    return finish(run, { action: "wait", input, reason: notice.held, confidence: d.confidence, result: "done", model });
  }

  const o = outcome(await closeFile(run.org, AI, f.fileId, { reason: closeReason }));
  const base = { action: "close" as const, reason: d.reason, confidence: d.confidence, model };
  if ("refused" in o) return finish(run, { ...base, input: { closeReason }, result: "refused", refusedWhy: o.refused });
  if ("failed" in o) return finish(run, { ...base, input: { closeReason }, result: "failed", refusedWhy: o.failed });

  let input: Record<string, unknown> = { closeReason };
  let held: string | null = null;
  if (kind && notice === "send") {
    // The file is closed already: a send that throws is a client not told, not a failed run.
    try {
      const sent = await sendAsAi(run.org, f.fileId, message!, { kind, notice: true, history: history(f), grounding: grounding(f) }, run.deps);
      if ("sent" in sent) input = { closeReason, messageKind: kind, message };
      else held = sent.held;
    } catch (err) {
      logger.warn({ organizationId: run.org, fileId: f.fileId, err }, "AI desk manager: the closing notice could not be sent");
      held = NOT_SENT;
    }
  } else if (typeof notice === "object" && notice !== null) {
    held = notice.held;
  }
  if (held) input = { closeReason, heldNotice: { messageKind: kind, message, heldWhy: held } };
  const closed = await finish(run, { ...base, input, result: "done" });

  if (held) await handOff(run, { why: `File closed but the client was not told: ${held}` });
  // Spec §5.9: the owner introduces the client to the partner firm.
  if (kind === "abr") await handOff(run, { why: "Passed to ABR: introduce the client to the partner litigation firm." });
  return closed;
}

/** The lane's conflict check, by code first, then the model for matches code cannot settle. */
async function conflictCheck(run: Run): Promise<RunResult> {
  const f = run.facts;
  const asked = run.tried ?? undefined;
  // A lane with no check, or a check already recorded, before any model is asked.
  const pre = checkDecision(f, { action: "conflict_decision", reason: "conflict check", confidence: "high" }, run.now);
  if ("refused" in pre) return handOff(run, { why: pre.refused, decision: asked });
  if (!f.otherParty) return handOff(run, { why: NO_OTHER_PARTY, decision: asked });
  // A role or a placeholder ("my landlord", "N/A") is never checked: a person names the party.
  if (!namedParty(f.otherParty)) return handOff(run, { why: NOT_NAMED, decision: asked });
  let found: { decision: "clear" | "conflict"; reason: string; confidence: AiDecision["confidence"] } | { why: string };
  const strict = strictConflict(f);
  if (strict) found = { decision: "conflict", reason: strict.why, confidence: "high" };
  else if (!f.conflictMatches?.length && !f.reverseMatches?.length) found = { decision: "clear", reason: NO_MATCHES, confidence: "high" };
  else {
    const j = await run.deps.conflictJudge(f, { now: run.now });
    if (j && j.conflict && (j.confidence === "high" || j.confidence === "medium")) {
      found = { decision: "conflict", reason: j.reason, confidence: j.confidence };
    } else if (j && !j.conflict && j.confidence === "high") {
      found = { decision: "clear", reason: j.reason, confidence: j.confidence };
    } else if (!j) {
      return noAnswer(run, "conflict_decision");
    } else {
      found = {
        why: `The conflict check needs a person: the AI judged ${j.conflict ? "a conflict" : "no conflict"} with ${j.confidence} confidence. ${j.reason}`,
      };
    }
  }
  if ("why" in found) return handOff(run, { why: found.why });

  const d: AiDecision = { action: "conflict_decision", reason: found.reason, confidence: found.confidence };
  run.tried = d;
  const check = checkDecision(f, d, run.now);
  if ("refused" in check) return handOff(run, { why: check.refused, decision: d });
  const input = { before: { conflictDecision: f.conflictDecision, conflictReason: null }, decision: found.decision, reason: found.reason };
  if (run.watch) return finish(run, { action: d.action, input, reason: d.reason, confidence: d.confidence, result: "watched" });
  if (await stoodDownNow(run)) return refusedAt(run, d, null, STOOD_DOWN);

  const r = await setConflictDecision(run.org, AI, f.fileId, { decision: found.decision, reason: found.reason });
  const recorded = await wrote(run, d, null, r, input);
  if (recorded.result !== "done" || found.decision === "clear") return recorded;
  // Without the close the gate would open: the decision stamps the check.
  const close: AiDecision = { action: "close", closeReason: "conflict", reason: found.reason, confidence: found.confidence };
  run.tried = close;
  return closeWith(run, close, null);
}

/**
 * A conflict the AI recorded whose close did not land: finish it, with no model.
 * A person's own decision is theirs, and so is a file a person reopened after
 * the AI closed it: the AI leaves both alone.
 */
async function finishConflict(run: Run): Promise<RunResult> {
  const now = await aiFileNow(run.org, run.facts.fileId);
  if (!now?.conflictByAi || now.aiClosedBefore) return { result: "skipped" };
  const d: AiDecision = { action: "close", closeReason: "conflict", reason: "A conflict was found; the file closes.", confidence: "high" };
  run.tried = d;
  if (run.watch) return finish(run, { action: "close", input: { decision: d }, reason: d.reason, confidence: d.confidence, result: "watched" });
  if (await stoodDownNow(run)) return refusedAt(run, d, null, STOOD_DOWN);
  return closeWith(run, d, null);
}

/** Contact owner first (spec §5.3), then the model's pick if it is staff, then fewest open files, ties to who has worked the lane. */
function pickAssignee(f: AiFileFacts, wanted: string | undefined): string | null {
  if (f.staff.length === 0) return null;
  const isStaff = (id: string | null | undefined) => !!id && f.staff.some((s) => s.id === id);
  if (isStaff(f.contactOwnerEmployeeId)) return f.contactOwnerEmployeeId;
  if (isStaff(wanted)) return wanted!;
  const knows = (lanes: LaneId[]) => (lanes.includes(f.lane) ? 1 : 0);
  return [...f.staff].sort((a, b) => a.openFiles - b.openFiles || knows(b.lanesHandled) - knows(a.lanesHandled))[0].id;
}

async function execute(run: Run, d: AiDecision, model: string | null): Promise<RunResult> {
  const f = run.facts;
  switch (d.action) {
    case "assign":
      return wrote(run, d, model, await updateFile(run.org, AI, f.fileId, { assignedEmployeeId: d.employeeId! }), {
        before: { assignedEmployeeId: f.assignedEmployeeId },
        employeeId: d.employeeId,
      });
    case "move":
      return wrote(run, d, model, await moveFile(run.org, AI, f.fileId, { from: f.step, to: d.to! }), { from: f.step, to: d.to });
    case "close":
      return closeWith(run, d, model);
    case "set_facts": {
      const given = d.facts ?? {};
      const fields: FileFields = {};
      const before: Record<string, unknown> = {};
      if (given.otherParty !== undefined) {
        fields.otherParty = given.otherParty.trim();
        before.otherParty = f.otherParty;
      }
      if (given.documentsIn !== undefined) {
        fields.documentsIn = [...f.documentsIn, ...given.documentsIn.filter((doc) => !f.documentsIn.includes(doc))];
        before.documentsIn = f.documentsIn;
      }
      if (given.engagementSignedOn !== undefined) {
        fields.engagementSignedOn = given.engagementSignedOn.slice(0, 10);
        before.engagementSignedOn = f.engagementSignedOn;
      }
      if (given.dueOn !== undefined) {
        fields.dueOn = given.dueOn.slice(0, 10);
        before.dueOn = run.fileNow?.dueOn ?? null;
      }
      return wrote(run, d, model, await updateFile(run.org, AI, f.fileId, fields), { before, facts: fields });
    }
    case "send_quote": {
      const quoteAed = f.service!.feeAed!;
      const o = outcome(await updateFile(run.org, AI, f.fileId, { quoteAed }));
      if (!("ok" in o)) return wrote(run, d, model, "refused" in o ? { refused: o.refused } : null, {});
      const sent = await sendAsAi(run.org, f.fileId, d.message!, { kind: "quote_followup", history: history(f), grounding: grounding(f) }, run.deps);
      const input: Record<string, unknown> = { before: { quoteAed: f.quoteAed }, quoteAed, messageKind: "quote_followup" };
      if ("held" in sent) Object.assign(input, { sent: false, heldWhy: sent.held });
      const done = await finish(run, { action: d.action, input, reason: d.reason, confidence: d.confidence, result: "done", model });
      if ("held" in sent) await handOff(run, { why: `The quote of AED ${quoteAed} was put on the file but not sent: ${sent.held}`, decision: d, model });
      return done;
    }
    case "message_client": {
      const sent = await sendAsAi(run.org, f.fileId, d.message!, { kind: d.messageKind, history: history(f), grounding: grounding(f) }, run.deps);
      if ("held" in sent) return handOff(run, { why: sent.held, decision: d, model });
      return finish(run, { action: d.action, input: { messageKind: d.messageKind, message: d.message }, reason: d.reason, confidence: d.confidence, result: "done", model });
    }
    case "wait":
      return finish(run, { action: d.action, input: { lookAgainAfter: waitUntil(d.lookAgainAfter, run.now) }, reason: d.reason, confidence: d.confidence, result: "done", model });
    default:
      return handOff(run, { why: "That is not an action the AI has.", decision: d, model });
  }
}

/** The model's pick, checked and then acted on. */
async function actOn(run: Run, picked: AiDecision, model: string | null): Promise<RunResult> {
  const f = run.facts;
  // A notice is the runner's to send, with its own close: a chase marked as one still meets the caps.
  let d: AiDecision =
    picked.action === "message_client" && (picked.messageKind === "conflict" || picked.messageKind === "abr")
      ? { ...picked, messageKind: undefined }
      : picked;
  run.tried = d;

  if (d.action === "conflict_decision") return conflictCheck(run);
  if (d.action === "close" && d.closeReason === "conflict") return handOff(run, { why: ONLY_CHECK_CLOSES, decision: d, model });
  if (d.action === "assign") {
    const employeeId = pickAssignee(f, d.employeeId);
    if (!employeeId) return handOff(run, { why: NO_STAFF, decision: d, model });
    d = { ...d, employeeId };
  }
  if (d.action === "send_quote" && f.service?.feeAed != null) d = { ...d, message: quoteText(f), messageKind: "quote_followup" };
  run.tried = d;

  const check = checkDecision(f, d, run.now);
  if ("refused" in check && check.later) {
    // Held only by the clock or a cap: wait, and look again when it may pass.
    const input = { decision: d, lookAgainAfter: laterUntil(check.refused, run.now) };
    return finish(run, { action: "wait", input, reason: check.refused, confidence: d.confidence, result: run.watch ? "watched" : "done", model });
  }
  if ("refused" in check) return handOff(run, { why: check.refused, decision: d, model });
  if (d.action === "message_client" && isLawyerLane(f.lane) && AMOUNT.test(d.message ?? "")) {
    return handOff(run, { why: NO_LEGAL_FEE, decision: d, model });
  }
  if (d.action === "hand_to_person") return handOff(run, { decision: d, model });
  if (run.watch) return finish(run, { action: d.action, input: { decision: d }, reason: d.reason, confidence: d.confidence, result: "watched", model });
  if (await stoodDownNow(run)) return refusedAt(run, d, model, STOOD_DOWN);
  return execute(run, d, model);
}

/**
 * The model gave no answer: a failed row that looks again in an hour, with no
 * hand-off and no task; the third in a row on this file goes to a person.
 */
async function noAnswer(run: Run, action: AiAction): Promise<RunResult> {
  if ((await aiNoAnswerStreak(run.org, run.facts.fileId)) + 1 >= NO_ANSWER_LIMIT) return handOff(run, { why: NO_REACH_HANDOFF });
  return finish(run, { action, input: { noAnswer: true, lookAgainAfter: backOff(run.now) }, reason: NO_REACH, confidence: "low", result: "failed" });
}

async function runFile(run: Run): Promise<RunResult> {
  const f = run.facts;
  if (f.conflictDecision === "conflict") return finishConflict(run);
  if (f.step === conflictStep(f.lane) && f.conflictCheckedAt === null && f.otherParty) return conflictCheck(run);
  const asked = await run.deps.decide(f, { now: run.now });
  if (!asked) return noAnswer(run, "wait");
  return actOn(run, asked.decision, asked.model);
}

/** One run on one file. Never throws. */
export async function manageFile(
  organizationId: string,
  fileId: string,
  now?: Date,
  deps: Partial<RunnerDeps> = {}
): Promise<RunResult> {
  const all: RunnerDeps = { ...defaultDeps, ...deps };
  const at = now ?? all.now();
  const state: { run: Run | null } = { run: null };
  try {
    const mode = await getAiDeskMode(organizationId);
    if (mode === "off") return { result: "skipped" };
    const result = await withFileLock(fileId, async (): Promise<RunResult> => {
      const facts = await buildFileFacts(organizationId, fileId, at);
      if (!facts || standsDown(facts, at)) return { result: "skipped" };
      state.run = { org: organizationId, facts, now: at, deps: all, watch: mode === "watch", tried: null, fileNow: null };
      return runFile(state.run);
    });
    return result === "locked" ? { result: "skipped" } : result;
  } catch (err) {
    logger.error({ organizationId, fileId, err }, "AI desk manager: the run failed");
    const run = state.run;
    const action = run?.tried?.action ?? "wait";
    if (run) {
      try {
        const message = err instanceof Error ? err.message : String(err);
        await recordAiAction(organizationId, {
          fileId,
          action,
          input: { ...(run.tried ? { decision: run.tried } : {}), lookAgainAfter: backOff(run.now) },
          reason: `The run failed: ${message}`.slice(0, 500),
          confidence: run.tried?.confidence ?? "low",
          result: "failed",
        });
      } catch (logErr) {
        logger.error({ organizationId, fileId, err: logErr }, "AI desk manager: the failed run could not be logged");
      }
    }
    return { result: "failed", action };
  }
}
