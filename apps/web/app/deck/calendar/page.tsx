"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, CALENDAR_VIEWS, moveAnchor, type BusinessSlug, type CalendarEntry, type CalendarView } from "@nexus/shared";
import { BusinessTabs, useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import {
  getCalendar,
  getTeam,
  moveAppointment,
  readableError,
  setAppointmentLabel,
  setTaskPlan,
  updateBooking,
  updateTask,
  type CalendarData,
} from "@/lib/api";
import { PageLoading } from "@/app/kit/load-states";
import { CalendarGrid, EntryPanel, type TeamPick } from "./calendar-view";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";
import "./calendar.css";

/**
 * Calendar (16 Dec 2026): tasks and appointments by day, week or month, in
 * colour. Staff see theirs and the tasks they help on; an admin sees everyone's.
 * Spec: docs/superpowers/specs/2026-12-16-calendar-and-tasks-design.md
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;
const VIEW_WORDS: Record<CalendarView, string> = { day: "Day", week: "Week", month: "Month" };
const heading = (data: CalendarData) => {
  const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
  if (data.view === "month") return fmt(data.date, { month: "long", year: "numeric" });
  if (data.view === "day") return fmt(data.date, { weekday: "long", day: "numeric", month: "long" });
  return `${fmt(data.days[0], { day: "numeric", month: "short" })} – ${fmt(data.days[6], { day: "numeric", month: "short", year: "numeric" })}`;
};

export default function CalendarPage() {
  const { isOperator, known, mySlug } = useVisibleBusinesses();
  // An admin's pick (from the address or the tabs); staff always their own business (QA W2).
  const [picked, setPicked] = useState<BusinessSlug | null>(null);
  const slug = (!known ? null : isOperator ? (picked ?? (BUSINESSES_WITH_WORKFLOW[0] as BusinessSlug | undefined) ?? null) : (mySlug as BusinessSlug | null)) as BusinessSlug | null;
  const setSlug = setPicked;
  const [view, setView] = useState<CalendarView>("week");
  const [date, setDate] = useState<string | null>(null);
  const [data, setData] = useState<CalendarData | null>(null);
  const [team, setTeam] = useState<TeamPick[]>([]);
  const [open, setOpen] = useState<CalendarEntry | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("business");
    if (asked) setSlug(asked as BusinessSlug);
  }, []);

  // A switch of business forgets the old grid, and an answer for a view no longer
  // asked for is dropped, so an entry is never acted on under the wrong business (audit 19 Dec 2026).
  useEffect(() => {
    setData(null);
    setOpen(null);
  }, [slug]);
  const asked = useRef("");
  const load = useCallback(async () => {
    if (!slug) return;
    const key = `${slug}|${view}|${date ?? ""}`;
    asked.current = key;
    try {
      const d = await getCalendar(slug, view, date);
      if (asked.current !== key) return;
      setData(d);
      setOpen((o) => (o ? d.entries.find((e) => e.kind === o.kind && e.id === o.id) ?? null : null));
      setProblem("");
    } catch (err) {
      if (asked.current !== key) return;
      setProblem(readableError(err));
    }
  }, [slug, view, date]);

  useEffect(() => {
    if (known) void load();
  }, [known, load]);

  useEffect(() => {
    if (!slug) return;
    // Staff may not list the team; then helpers simply cannot be picked here.
    getTeam(slug).then(
      (t) => setTeam(t.employees.filter((e) => e.isActive).map((e) => ({ id: e.id, fullName: e.fullName }))),
      () => setTeam([])
    );
  }, [slug]);

  const after = (p: Promise<unknown>) => p.then(() => load());

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <header className="act-head wf-title">
          <h1>Calendar{slug ? ` · ${nameOf(slug)}` : ""}</h1>
        </header>
        {isOperator && slug ? <BusinessTabs value={slug} includeAll={false} onChange={(b) => b && setSlug(b)} /> : null}
        <div className="cal-bar">
          <div className="kit-pills" role="group" aria-label="View">
            {CALENDAR_VIEWS.map((v) => (
              <button key={v} type="button" className="kit-pill quiet" aria-pressed={v === view} onClick={() => setView(v)}>
                {VIEW_WORDS[v]}
              </button>
            ))}
          </div>
          <div className="kit-pills">
            <button type="button" className="kit-pill quiet" disabled={!data} onClick={() => data && setDate(moveAnchor(view, data.date, -1))}>
              Back
            </button>
            <button type="button" className="kit-pill quiet" onClick={() => setDate(null)}>
              Today
            </button>
            <button type="button" className="kit-pill quiet" disabled={!data} onClick={() => data && setDate(moveAnchor(view, data.date, 1))}>
              Next
            </button>
          </div>
          {data ? <h2 className="cal-range">{heading(data)}</h2> : null}
        </div>
        {problem ? <p className="wf-board-portal-warn">{problem}</p> : null}
        {!slug || !data ? (
          problem ? null : <PageLoading />
        ) : (
          <div className={`cal-layout${open ? " with-panel" : ""}`}>
            <CalendarGrid
              view={data.view}
              days={data.days}
              timezone={data.timezone}
              today={data.today}
              entries={data.entries}
              month={data.view === "month" ? data.date.slice(0, 7) : undefined}
              onOpen={setOpen}
              onDay={(d) => {
                setView("day");
                setDate(d);
              }}
            />
            {open ? (
              <EntryPanel
                key={open.kind + open.id}
                entry={open}
                timezone={data.timezone}
                team={team}
                onClose={() => setOpen(null)}
                onPlan={(plan) => after(setTaskPlan(slug, open.id, plan))}
                onMove={(move) => after(moveAppointment(slug, open.id, move))}
                onLabel={(label) => after(setAppointmentLabel(slug, open.id, label))}
                onStatus={(status) =>
                  after(
                    open.kind === "task"
                      ? updateTask(open.id, { status: status as "open" | "done" | "cancelled" })
                      : updateBooking(open.id, { status: status as "confirmed" | "cancelled" | "completed" | "no_show" })
                  )
                }
              />
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
