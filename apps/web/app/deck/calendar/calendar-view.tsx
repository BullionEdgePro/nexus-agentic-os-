"use client";

import { readableError } from "@/lib/api";
import { useEffect, useRef, useState } from "react";
import { serialQueue } from "@/lib/serial-queue";
import {
  LABELS,
  LABEL_WORDS,
  PRIORITY_WORDS,
  TASK_PRIORITIES,
  dayOf,
  placeEntries,
  type CalendarEntry,
  type CalendarView,
  type ChecklistItem,
  type Label,
  type TaskPlan,
} from "@nexus/shared";

/**
 * The Calendar page's parts (16 Dec 2026): the day / week / month grid and one
 * entry's window. Spec: docs/superpowers/specs/2026-12-16-calendar-and-tasks-design.md
 */

export type TeamPick = { id: string; fullName: string };
const MONTH_CELL_MAX = 3;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function timeOf(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}
const dayHead = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[(d.getUTCDay() + 6) % 7]} ${d.getUTCDate()}`;
};

/** A wall-clock date and time in the business's zone, as an instant. */
/** The Move form's day and times, checked before anything is sent (QA W5). */
export function moveFrom(date: string, from: string, to: string, timeZone: string): { move: { startsAt: string; endsAt: string } } | { error: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) {
    return { error: "Pick the day, the start and the end." };
  }
  if (to <= from) return { error: "The end has to be after the start." };
  return { move: { startsAt: zonedToIso(date, from, timeZone), endsAt: zonedToIso(date, to, timeZone) } };
}

export function zonedToIso(date: string, time: string, timeZone: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const shown = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(guess))
    .reduce<Record<string, string>>((a, p) => ({ ...a, [p.type]: p.value }), {});
  const asIfUtc = Date.UTC(Number(shown.year), Number(shown.month) - 1, Number(shown.day), Number(shown.hour), Number(shown.minute));
  return new Date(guess - (asIfUtc - guess)).toISOString();
}

const isDone = (e: CalendarEntry) => e.status === "done" || e.status === "completed";
const isOff = (e: CalendarEntry) => e.status === "cancelled" || e.status === "no_show";

function Chip({ entry, timezone, onOpen }: { entry: CalendarEntry; timezone: string; onOpen: (e: CalendarEntry) => void }) {
  const state = isDone(entry) ? " cal-done" : isOff(entry) ? " cal-off" : "";
  return (
    <button type="button" className={`cal-entry cal-l-${entry.label ?? "none"}${state}`} onClick={() => onOpen(entry)}>
      <span className="cal-time">{timeOf(entry.start, timezone)}</span>
      <span className="cal-title" dir="auto">
        {entry.title}
      </span>
      {entry.priority === "high" || entry.priority === "urgent" ? <span className={`cal-badge cal-p-${entry.priority}`}>{PRIORITY_WORDS[entry.priority]}</span> : null}
      {entry.progress !== null ? <span className="cal-badge">{entry.progress}%</span> : null}
      {entry.rescheduledCount > 0 ? <span className="cal-badge">Moved</span> : null}
      {entry.status === "no_show" ? <span className="cal-badge">No show</span> : null}
    </button>
  );
}

export function CalendarGrid(props: {
  view: CalendarView;
  days: string[];
  timezone: string;
  today: string;
  entries: CalendarEntry[];
  onOpen: (e: CalendarEntry) => void;
  onDay?: (day: string) => void;
  /** YYYY-MM: the month a month view is showing; other days are dimmed. */
  month?: string;
}) {
  const placed = placeEntries(props.entries, props.days, props.timezone);
  if (props.view === "month") {
    return (
      <div className="cal-month" role="grid">
        {WEEKDAYS.map((w) => (
          <div key={w} className="cal-weekday" role="columnheader">
            {w}
          </div>
        ))}
        {props.days.map((day) => {
          const list = placed[day] ?? [];
          const cls = `cal-cell${day === props.today ? " cal-today" : ""}${props.month && !day.startsWith(props.month) ? " cal-out" : ""}`;
          return (
            <div key={day} className={cls} role="gridcell">
              <button type="button" className="cal-daynum" onClick={() => props.onDay?.(day)}>
                {Number(day.slice(8))}
              </button>
              {list.slice(0, MONTH_CELL_MAX).map((e) => (
                <Chip key={e.kind + e.id} entry={e} timezone={props.timezone} onOpen={props.onOpen} />
              ))}
              {list.length > MONTH_CELL_MAX ? (
                <button type="button" className="cal-more" onClick={() => props.onDay?.(day)}>
                  +{list.length - MONTH_CELL_MAX} more
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className={props.view === "week" ? "cal-week" : "cal-dayview"}>
      {props.days.map((day) => (
        <section key={day} className={`cal-col${day === props.today ? " cal-today" : ""}`}>
          <h3>
            <button type="button" className="cal-daynum" onClick={() => props.onDay?.(day)}>
              {dayHead(day)}
            </button>
          </h3>
          {(placed[day] ?? []).length === 0 ? <p className="cal-empty">Nothing planned</p> : null}
          {(placed[day] ?? []).map((e) => (
            <Chip key={e.kind + e.id} entry={e} timezone={props.timezone} onOpen={props.onOpen} />
          ))}
        </section>
      ))}
    </div>
  );
}

function Swatches({ value, onPick }: { value: Label | null; onPick: (l: Label | null) => void }) {
  return (
    <div className="kit-pills" role="group" aria-label="Colour">
      {LABELS.map((l) => (
        <button key={l} type="button" className={`kit-pill quiet cal-swatch cal-l-${l}`} aria-pressed={value === l} onClick={() => onPick(l)}>
          {LABEL_WORDS[l]}
        </button>
      ))}
      <button type="button" className="kit-pill quiet" aria-pressed={value === null} onClick={() => onPick(null)}>
        None
      </button>
    </div>
  );
}

export function EntryPanel(props: {
  entry: CalendarEntry;
  timezone: string;
  team: TeamPick[];
  onPlan: (plan: TaskPlan) => Promise<unknown>;
  onMove: (move: { startsAt: string; endsAt: string }) => Promise<unknown>;
  onLabel: (label: Label | null) => Promise<unknown>;
  onStatus: (status: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const e = props.entry;
  const [problem, setProblem] = useState<string | null>(null);
  const [newItem, setNewItem] = useState("");
  const [moveDate, setMoveDate] = useState(dayOf(e.start, props.timezone));
  const [moveStart, setMoveStart] = useState(timeOf(e.start, props.timezone));
  const [moveTo, setMoveTo] = useState(e.end ? timeOf(e.end, props.timezone) : "");
  const run = (p: Promise<unknown>) => {
    setProblem(null);
    p.catch((err: unknown) => setProblem(readableError(err)));
  };
  // REM polish (17 Dec 2026): status buttons wait for the first tap, and checklist
  // ticks build on the newest list and save one at a time, so a quick tick is never lost.
  const [statusBusy, setStatusBusy] = useState(false);
  const setStatus = (status: string) => {
    if (statusBusy) return;
    setStatusBusy(true);
    run(props.onStatus(status).finally(() => setStatusBusy(false)));
  };
  const queue = useRef(serialQueue()).current;
  const [items, setItems] = useState<ChecklistItem[]>(e.checklist);
  const latest = useRef(items);
  latest.current = items;
  // While the panel is open its own list is the truth; another entry starts from the saved one.
  useEffect(() => {
    setItems(e.checklist);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [e.kind, e.id]);
  const saveList = (next: ChecklistItem[]) => {
    latest.current = next;
    setItems(next);
    return queue(() => props.onPlan({ checklist: next }));
  };
  const checklist: ChecklistItem[] = items;
  const open = e.kind === "task" ? e.status === "open" : e.status === "confirmed";

  return (
    <aside className="cal-panel" aria-label={e.title}>
      <div className="cal-panel-head">
        <h2 dir="auto">{e.title}</h2>
        <button type="button" className="kit-pill quiet" onClick={props.onClose}>
          Close
        </button>
      </div>
      <p className="wf-board-hint">
        {dayOf(e.start, props.timezone)} · {timeOf(e.start, props.timezone)}
        {e.end ? ` – ${timeOf(e.end, props.timezone)}` : ""}
        {e.contactName ? ` · ${e.contactName}` : ""}
        {e.people.length ? ` · ${e.people.join(", ")}` : ""}
        {e.rescheduledCount === 1 ? " · Moved once" : e.rescheduledCount > 1 ? ` · Moved ${e.rescheduledCount} times` : ""}
      </p>

      {e.kind === "task" ? (
        <>
          <div className="wf-window-part">
            <h3>Priority</h3>
            <div className="kit-pills" role="group" aria-label="Priority">
              {TASK_PRIORITIES.map((p) => (
                <button key={p} type="button" className="kit-pill quiet" aria-pressed={e.priority === p} onClick={() => run(props.onPlan({ priority: p }))}>
                  {PRIORITY_WORDS[p]}
                </button>
              ))}
            </div>
          </div>
          <div className="wf-window-part">
            <h3>Colour</h3>
            <Swatches value={e.label} onPick={(l) => run(props.onPlan({ label: l }))} />
          </div>
          <div className="wf-window-part">
            <h3>Checklist</h3>
            {checklist.length ? (
              <p className="wf-board-hint">
                {checklist.filter((c) => c.done).length} of {checklist.length} done
              </p>
            ) : null}
            <ul className="cal-checklist">
              {checklist.map((c, i) => (
                <li key={i}>
                  <label>
                    <input
                      type="checkbox"
                      checked={c.done}
                      onChange={() => run(saveList(latest.current.map((x, j) => (j === i ? { ...x, done: !x.done } : x))))}
                    />{" "}
                    <span dir="auto">{c.text}</span>
                  </label>
                  <button type="button" className="cal-remove" aria-label={`Remove ${c.text}`} onClick={() => run(saveList(latest.current.filter((_, j) => j !== i)))}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <form
              className="cal-add"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!newItem.trim()) return;
                run(saveList([...latest.current, { text: newItem.trim(), done: false }]).then(() => setNewItem("")));
              }}
            >
              <input value={newItem} maxLength={140} placeholder="Add an item" onChange={(ev) => setNewItem(ev.target.value)} />
              <button type="submit" className="kit-pill quiet">
                Add
              </button>
            </form>
          </div>
          <div className="wf-window-part">
            <h3>Helping</h3>
            <div className="cal-helpers">
              {props.team
                .filter((t) => t.id !== e.ownerId)
                .map((t) => (
                  <label key={t.id}>
                    <input
                      type="checkbox"
                      checked={e.helperIds.includes(t.id)}
                      onChange={(ev) =>
                        run(props.onPlan({ helperIds: ev.target.checked ? [...e.helperIds, t.id] : e.helperIds.filter((h) => h !== t.id) }))
                      }
                    />{" "}
                    {t.fullName}
                  </label>
                ))}
            </div>
          </div>
          <div className="kit-pills">
            {open ? (
              <>
                <button type="button" className="kit-pill" disabled={statusBusy} onClick={() => setStatus("done")}>
                  Mark done
                </button>
                <button type="button" className="kit-pill quiet" disabled={statusBusy} onClick={() => setStatus("cancelled")}>
                  Cancel task
                </button>
              </>
            ) : (
              <button type="button" className="kit-pill quiet" disabled={statusBusy} onClick={() => setStatus("open")}>
                Open again
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="wf-window-part">
            <h3>Colour</h3>
            <Swatches value={e.label} onPick={(l) => run(props.onLabel(l))} />
          </div>
          {open ? (
            <div className="wf-window-part">
              <h3>Move to</h3>
              <div className="cal-move">
                <input type="date" value={moveDate} onChange={(ev) => setMoveDate(ev.target.value)} aria-label="Day" />
                <input type="time" value={moveStart} onChange={(ev) => setMoveStart(ev.target.value)} aria-label="From" />
                <input type="time" value={moveTo} onChange={(ev) => setMoveTo(ev.target.value)} aria-label="To" />
                <button
                  type="button"
                  className="kit-pill quiet"
                  onClick={() => {
                    const asked = moveFrom(moveDate, moveStart, moveTo, props.timezone);
                    if ("error" in asked) setProblem(asked.error);
                    else run(props.onMove(asked.move));
                  }}
                >
                  Move
                </button>
              </div>
              <p className="wf-board-hint">The customer is not messaged automatically — tell them the new time.</p>
            </div>
          ) : null}
          {open ? (
            <div className="kit-pills">
              <button type="button" className="kit-pill" disabled={statusBusy} onClick={() => setStatus("completed")}>
                Mark done
              </button>
              <button type="button" className="kit-pill quiet" disabled={statusBusy} onClick={() => setStatus("no_show")}>
                No show
              </button>
              <button type="button" className="kit-pill quiet" disabled={statusBusy} onClick={() => setStatus("cancelled")}>
                Cancel appointment
              </button>
            </div>
          ) : null}
        </>
      )}
      {problem ? (
        <p className="wf-board-hint cal-problem" role="alert">
          {problem}
        </p>
      ) : null}
    </aside>
  );
}
