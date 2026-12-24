"use client";

import Link from "next/link";
import { staffActGroup, type StaffAct } from "@nexus/shared";
import { iconOf, StaffIcon } from "./icons";
import { dayKey, dayName, doer, gather, rowSaid, type ActRow } from "./words";

const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Dubai" });

/** Where a line leads: the chat it was said in, or the listing it was done to. */
export function doorOf(a: Pick<StaffAct, "conversationId" | "unitId" | "businessSlug">): { href: string; label: string } | null {
  if (a.conversationId) return { href: `/inbox?business=${a.businessSlug}&conversation=${a.conversationId}`, label: "Open chat" };
  if (a.unitId) return { href: `/deck/workflow?business=${a.businessSlug}&card=${a.unitId}`, label: "Open listing" };
  return null;
}

/** Pieces of work, newest first, under the day each was done. */
export function ActsList({ acts, at, named = true }: { acts: StaffAct[]; at: string; named?: boolean }) {
  const days: Array<{ key: string; rows: ActRow[] }> = [];
  for (const row of gather(acts)) {
    const key = dayKey(row.at);
    if (days.at(-1)?.key === key) days.at(-1)!.rows.push(row);
    else days.push({ key, rows: [row] });
  }
  return (
    <div className="stf-days">
      {days.map((day) => (
        <section key={day.key}>
          <h3>{dayName(day.rows[0]!.at, at)}</h3>
          <ol>
            {day.rows.map((row) => (
              <Act key={row.id} row={row} named={named} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function Act({ row, named }: { row: ActRow; named: boolean }) {
  const { text, quote, steps } = rowSaid(row, named);
  // Several listings on one line have no one door.
  const door = new Set(row.run.map((a) => a.unitId)).size > 1 ? null : doorOf(row);
  return (
    <li className={`stf-act g-${staffActGroup(row.kind, row.channel)}`}>
      <span className="ait-disc">
        <StaffIcon icon={iconOf(row.kind, row.channel)} size={16} />
      </span>
      <div>
        <p>
          {named ? <strong>{doer(row)}</strong> : null} {text}
        </p>
        {steps ? <p className="stf-steps">{steps}</p> : null}
        {quote ? <p className="stf-quote">{quote}</p> : null}
        {row.old ? <p className="stf-old">From before the number was connected</p> : null}
      </div>
      <p className="stf-when">
        <time dateTime={row.at}>{CLOCK.format(new Date(row.at))}</time>
        {door ? <Link href={door.href}>{door.label}</Link> : null}
      </p>
    </li>
  );
}
