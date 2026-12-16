/**
 * REM's email follow-up sequences (16 Dec 2026, migration 129): an admin
 * writes one to five steps — a delay in days after the lead came in, a subject
 * and a message — and each new lead with an email gets them in turn from their
 * agent's mailbox (else the business mailbox), until the lead is finished or
 * unsubscribes. One step per lead per hourly run, in order.
 */
import type { LeadStatusKey } from "./lead-status.js";

/** Leads that are over: no more follow-ups go to them. */
export const LEAD_FINISHED: ReadonlySet<LeadStatusKey> = new Set<LeadStatusKey>(["sale_closed", "not_interested", "booked_elsewhere"]);

export type SequenceSource = "all" | "bayut" | "form";
export const SEQUENCE_SOURCES: readonly SequenceSource[] = ["all", "bayut", "form"];
export type SequenceStep = { delayDays: number; subject: string; body: string };
/** stopWhenContacted (on unless switched off): a lead an agent has contacted, or moved on, gets no more automatic emails. */
export type LeadSequenceFields = { name: string; source: SequenceSource; active: boolean; stopWhenContacted: boolean; steps: SequenceStep[] };
export const MAX_SEQUENCE_STEPS = 5;
export const MAX_DELAY_DAYS = 60;

/** An admin's sequence, checked: a name, a source, on/off and 1–5 steps whose days never go backwards. */
export function parseSequence(raw: unknown): { ok: true; value: LeadSequenceFields } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Send the sequence." };
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!name || name.length > 80) return { ok: false, error: "Give it a name (up to 80 characters)." };
  if (typeof r.source !== "string" || !SEQUENCE_SOURCES.includes(r.source as SequenceSource)) {
    return { ok: false, error: "Choose which leads it is for: all, Bayut / dubizzle, or forms." };
  }
  if (!Array.isArray(r.steps) || r.steps.length === 0 || r.steps.length > MAX_SEQUENCE_STEPS) {
    return { ok: false, error: `A sequence has 1 to ${MAX_SEQUENCE_STEPS} emails.` };
  }
  const steps: SequenceStep[] = [];
  for (const [i, s] of r.steps.entries()) {
    const step = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
    const delayDays = typeof step.delayDays === "number" ? step.delayDays : Number(step.delayDays);
    const subject = typeof step.subject === "string" ? step.subject.trim() : "";
    const body = typeof step.body === "string" ? step.body.trim() : "";
    if (!Number.isInteger(delayDays) || delayDays < 0 || delayDays > MAX_DELAY_DAYS) {
      return { ok: false, error: `Email ${i + 1}: the day is a whole number from 0 to ${MAX_DELAY_DAYS}.` };
    }
    if (i > 0 && delayDays < steps[i - 1].delayDays) return { ok: false, error: `Email ${i + 1} cannot go before email ${i}.` };
    if (!subject || subject.length > 150) return { ok: false, error: `Email ${i + 1} needs a subject (up to 150 characters).` };
    if (!body || body.length > 4000) return { ok: false, error: `Email ${i + 1} needs a message (up to 4,000 characters).` };
    steps.push({ delayDays, subject, body });
  }
  return { ok: true, value: { name, source: r.source as SequenceSource, active: r.active === true, stopWhenContacted: r.stopWhenContacted !== false, steps } };
}

/** The first step not yet sent, if its day has come; null when nothing is due. One at a time, in order. */
export function nextSequenceStep(steps: readonly SequenceStep[], sent: readonly number[], leadCreatedAt: Date, now: Date): number | null {
  const i = steps.findIndex((_, k) => !sent.includes(k));
  if (i < 0) return null;
  return now.getTime() >= leadCreatedAt.getTime() + steps[i].delayDays * 86_400_000 ? i : null;
}

/** How late a step may go out: a step more than this past its day is skipped, so a mailbox connected weeks later never floods old leads. */
export const SEQUENCE_MAX_LATE_DAYS = 3;
export function stepTooLate(step: SequenceStep, leadCreatedAt: Date, now: Date): boolean {
  return now.getTime() > leadCreatedAt.getTime() + (step.delayDays + SEQUENCE_MAX_LATE_DAYS) * 86_400_000;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One step as an email: {name}, {listing} and {agent} filled in, and an unsubscribe link at the foot. */
export function renderSequenceEmail(
  step: SequenceStep,
  ctx: { name: string | null; listing: string | null; agent: string | null; business: string; unsubscribeUrl: string }
): { subject: string; text: string; html: string; headers: Record<string, string> } {
  const fill = (s: string) =>
    s
      .replace(/\{name\}/g, ctx.name?.trim() || "there")
      .replace(/\{listing\}/g, ctx.listing?.trim() || "your enquiry")
      .replace(/\{agent\}/g, ctx.agent?.trim() || ctx.business);
  const subject = fill(step.subject).replace(/[\r\n]+/g, " ");
  const body = fill(step.body);
  const text = `${body}\n\n--\n${ctx.business}\nUnsubscribe: ${ctx.unsubscribeUrl}`;
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#F4F7FB;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0F172A;font-size:15px;line-height:1.55">
<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #E5E7EB;border-radius:14px;padding:24px">${paragraphs}
<p style="margin:18px 0 0;color:#475569;font-size:13px">${esc(ctx.business)}</p></div>
<p style="max-width:560px;margin:14px auto 0;color:#64748B;font-size:12px;text-align:center">Not for you? <a href="${esc(ctx.unsubscribeUrl)}" style="color:#0A66C2">Unsubscribe</a></p>
</body></html>`;
  return {
    subject,
    text,
    html,
    headers: { "List-Unsubscribe": `<${ctx.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}
