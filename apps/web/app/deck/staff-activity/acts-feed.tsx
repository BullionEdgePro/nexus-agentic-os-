"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { STAFF_ACT_GROUPS, type StaffAct, type StaffActGroup, type StaffPulsePerson } from "@nexus/shared";
import { LoadFailed, PageLoading } from "@/app/kit/load-states";
import { getStaffActs, readableError } from "@/lib/api";
import { ActsList } from "./acts-list";
import { dayKey, endOfDay, GROUP, joinActs } from "./words";

/**
 * Everything everybody did, newest first, to the very beginning. `tick` changes
 * once a minute while somebody looks: the newest lines are added on top then,
 * unless an older day was picked.
 */
export function ActsFeed({ business, people, tick, at }: { business: string; people: StaffPulsePerson[]; tick: number; at: string }) {
  const [group, setGroup] = useState<StaffActGroup | null>(null);
  const [person, setPerson] = useState("");
  const [day, setDay] = useState("");
  const [acts, setActs] = useState<StaffAct[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** What was last asked for: an answer to any other question is late, and dropped. */
  const asked = useRef("");
  const question = JSON.stringify({ business, group, person, day });

  const first = useCallback(async () => {
    asked.current = question;
    try {
      const page = await getStaffActs({ business, group, person, before: day ? endOfDay(day) : null });
      if (asked.current !== question) return;
      setActs((had) => {
        const all = joinActs(page.acts, had);
        // Older pages already open stay open; their end is still the end.
        if (all.length === page.acts.length) setNext(page.next);
        return all;
      });
      setError("");
    } catch (err) {
      if (asked.current === question) setError(readableError(err));
    }
  }, [question, business, group, person, day]);

  useEffect(() => {
    setActs(null);
    setNext(null);
    setError("");
    void first();
  }, [first]);
  useEffect(() => {
    if (tick > 0 && !day) void first();
    // Only the minute asks again; a new question has just been asked above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  async function older() {
    if (!next) return;
    setBusy(true);
    try {
      const page = await getStaffActs({ business, group, person, before: next });
      if (asked.current !== question) return;
      setActs((had) => [...(had ?? []), ...page.acts]);
      setNext(page.next);
      setError("");
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="stf-feed" aria-labelledby="stf-feed-title">
      <h2 id="stf-feed-title">Everything they did</h2>
      <div className="stf-filters">
        <div className="stf-range" role="group" aria-label="Which work">
          <button type="button" aria-pressed={group === null} onClick={() => setGroup(null)}>
            All
          </button>
          {STAFF_ACT_GROUPS.map((g) => (
            <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)}>
              {GROUP[g]}
            </button>
          ))}
        </div>
        <label>
          <span>Who</span>
          <select value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Everybody</option>
            {[...people].sort((a, b) => a.fullName.localeCompare(b.fullName)).map((p) => (
              <option key={p.employeeId} value={p.employeeId}>
                {p.fullName}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Go to a day</span>
          <input type="date" value={day} max={dayKey(at)} onChange={(e) => setDay(e.target.value)} />
        </label>
      </div>
      {error ? <LoadFailed reason={error} onRetry={() => void first()} /> : null}
      {acts === null ? error ? null : <PageLoading rows={4} /> : null}
      {acts?.length === 0 ? <p className="ait-dim">{day || group || person ? "Nothing here. Try another day, person or kind of work." : "Nothing yet. The first thing anybody does in Nexus shows here."}</p> : null}
      {acts?.length ? <ActsList acts={acts} at={at} /> : null}
      {acts?.length ? (
        next ? (
          <button type="button" className="stf-more" disabled={busy} onClick={() => void older()}>
            {busy ? "Loading" : "Show older"}
          </button>
        ) : (
          <p className="ait-dim stf-end">That is the beginning: nothing older is in Nexus.</p>
        )
      ) : null}
    </section>
  );
}
