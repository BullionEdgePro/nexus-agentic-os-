import { isStuck, LANES, missingDocuments, quoteStatus, type DeskFile } from "@nexus/shared";
import type { CardHandlers } from "../../kit/board";
import { aed, initials } from "../workflow/board/board-card";

/**
 * One client file on the desk (1 Dec 2026): who the client is and what they
 * came for, whose file it is and how long it has sat, the quote and whether it
 * was paid, and in amber what needs someone — a file stuck on its step, papers
 * still to come, nobody on it, a consultation booked before the conflict check.
 * It wears the kit's card and takes the kit's drag handlers, as the SFS board's
 * cards do.
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */

const DAY_MS = 86_400_000;

/** JurisPrime works in Dubai: a booking's day is Dubai's. */
export const DESK_TIMEZONE = "Asia/Dubai";

/** Whole days since an instant: "5 d". */
export const daysSince = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / DAY_MS));

/** "5 Dec" — a date-only value ("2026-12-05") is read as that calendar day, an instant in Dubai. */
export function dayMonth(value: string): string {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const at = dateOnly ? new Date(`${value}T00:00:00Z`) : new Date(value);
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: dateOnly ? "UTC" : DESK_TIMEZONE });
}

export const clientName = (file: DeskFile) => file.contact.name ?? "Unknown";

/** Today's date in Dubai, as "2026-12-01", built from its parts so no locale's date order can change it. */
export function dubaiToday(now: number): string {
  const parts = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: DESK_TIMEZONE }).formatToParts(new Date(now));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** An open file whose due date is before Dubai's today (final review, 1 Dec 2026). */
export const isOverdue = (file: DeskFile, now: number) => !file.closedAt && file.dueOn !== null && file.dueOn < dubaiToday(now);

export type Badge = { text: string; tone: "amber" | "green" | "plain" };

/** A lawyer's file (legal, litigation) booked before the conflict check was passed (before L4, C4). */
export function bookedTooEarly(file: DeskFile): boolean {
  const lawyer = LANES[file.lane].lawyer;
  if (!lawyer || !file.nextBookingAt) return false;
  const steps = LANES[file.lane].steps.map((s) => s.id);
  return steps.indexOf(file.step) < steps.indexOf(lawyer.conflictFrom);
}

/** What a card says beyond its name, in the order it is read. */
export function fileBadges(file: DeskFile, now: number): Badge[] {
  const badges: Badge[] = [];
  const quote = quoteStatus(file, new Date(now));
  if (quote === "paid") badges.push({ text: "Paid", tone: "green" });
  else if (quote === "expired") badges.push({ text: "Quote expired", tone: "amber" });
  else if (quote === "sent") badges.push({ text: `${aed(file.quoteAed!)} quoted · ${daysSince(file.quoteSentAt!, now)} d`, tone: "plain" });
  if (isStuck(file, new Date(now))) badges.push({ text: "Stuck", tone: "amber" });
  if (isOverdue(file, now)) badges.push({ text: "Overdue", tone: "amber" });
  const missing = missingDocuments(file.documentsRequired, file.documentsIn).length;
  if (missing > 0) badges.push({ text: `${missing} ${missing === 1 ? "document" : "documents"} missing`, tone: "amber" });
  if (!file.assignee) badges.push({ text: "Unassigned", tone: "amber" });
  if (bookedTooEarly(file)) badges.push({ text: "Booked before conflict check", tone: "amber" });
  else if (file.nextBookingAt) badges.push({ text: `Booked ${dayMonth(file.nextBookingAt)}`, tone: "plain" });
  return badges;
}

export function FileCard({
  file,
  now,
  onOpen,
  handlers,
  dragging = false,
}: {
  file: DeskFile;
  now: number;
  onOpen: (el: HTMLElement) => void;
  handlers?: CardHandlers;
  dragging?: boolean;
}) {
  const name = clientName(file);
  const days = `${daysSince(file.inStepSince, now)} d`;
  // An overdue file wears an amber Overdue badge in place of its date.
  const due = file.dueOn && !isOverdue(file, now) ? `Due ${dayMonth(file.dueOn)}` : null;
  const badges = fileBadges(file, now);
  const label = [
    `${name}.`,
    file.service ? `${file.service.name}.` : "",
    file.assignee ? `${file.assignee.name}.` : "",
    `${days} on this step.`,
    due ? `${due}.` : "",
    ...badges.map((b) => `${b.text}.`),
    "Open the file.",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type="button"
      className={`kit-card tone-paper kit-board-card wf-board-card desk-card${handlers ? " can-drag" : ""}${dragging ? " kit-placeholder" : ""}`}
      aria-label={label}
      data-card={file.id}
      onClick={(event) => onOpen(event.currentTarget)}
      {...handlers}
    >
      <span className="kit-card-title" dir="auto">
        {name}
      </span>
      {file.service ? (
        <span className="kit-card-sub" dir="auto">
          {file.service.name}
        </span>
      ) : null}
      <span className="kit-card-sub desk-card-meta">
        {file.assignee ? <span className="desk-initials" title={file.assignee.name}>{initials(file.assignee.name)}</span> : null}
        <span>{days}</span>
        {due ? <span>{due}</span> : null}
      </span>
      {badges.length > 0 ? (
        <span className="desk-badges">
          {badges.map((b) => (
            <span key={b.text} className={`desk-badge desk-${b.tone}`}>
              {b.text}
            </span>
          ))}
        </span>
      ) : null}
    </button>
  );
}
