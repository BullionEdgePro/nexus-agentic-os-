"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties } from "react";
import { staffActGroup, type StaffAccount, type StaffAct, type StaffPulse, type StaffPulsePerson } from "@nexus/shared";
import { LoadFailed, PageLoading } from "@/app/kit/load-states";
import { getStaffActs, readableError } from "@/lib/api";
import { initialsOf } from "../../kit/avatar";
import { SlidePanel } from "../../kit/slide-panel";
import { worldStyle } from "../ai-team/worlds";
import { Account } from "./accounts-board";
import { ActsList } from "./acts-list";
import { Mark } from "./icons";
import { ago, count, did, many, pieceName, RANGE, standing } from "./words";

/** One person up close: what they did, who waits for them, their accounts, and their latest work. */
export function PersonPanel({ person, pulse, accounts, onClose }: { person: StaffPulsePerson | null; pulse: StaffPulse | null; accounts: StaffAccount[] | null; onClose: () => void }) {
  return (
    <SlidePanel open={person !== null} title={person?.fullName ?? ""} onClose={onClose}>
      {person && pulse ? <PersonDetail key={person.employeeId} person={person} pulse={pulse} accounts={accounts} /> : null}
    </SlidePanel>
  );
}

function PersonDetail({ person, pulse, accounts }: { person: StaffPulsePerson; pulse: StaffPulse; accounts: StaffAccount[] | null }) {
  const [acts, setActs] = useState<StaffAct[] | null>(null);
  const [error, setError] = useState("");
  const load = () => {
    setError("");
    getStaffActs({ business: person.businessSlug, person: person.employeeId })
      .then((page) => setActs(page.acts))
      .catch((err) => setError(readableError(err)));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, []);
  return (
    <div className="ait-panel stf-panel" style={worldStyle(person.businessSlug)}>
      <header>
        <span className="stf-face huge">{initialsOf(person.fullName)}</span>
        <div>
          <h2>{person.fullName}</h2>
          <p>{[person.jobTitle, person.businessName].filter(Boolean).join(", ")}</p>
        </div>
      </header>
      <PersonFacts person={person} pulse={pulse} />
      {accounts ? (
        <section className="stf-accounts">
          <h3>Accounts</h3>
          {accounts.length ? (
            <ul>
              {accounts.map((a) => (
                <Account key={a.id} a={a} at={pulse.at} />
              ))}
            </ul>
          ) : (
            <p>Nothing connected. Nexus cannot see this person’s chats until they connect their WhatsApp.</p>
          )}
        </section>
      ) : null}
      <section>
        <h3>Latest work</h3>
        {error ? <LoadFailed reason={error} onRetry={load} /> : null}
        {acts === null ? error ? null : <PageLoading rows={2} /> : null}
        {acts?.length === 0 ? <p>Nothing in Nexus yet.</p> : null}
        {acts?.length ? <ActsList acts={acts.slice(0, 20)} at={pulse.at} named={false} /> : null}
      </section>
      <Link className="ait-go" href={`/deck/activity?business=${person.businessSlug}&staff=${person.employeeId}`}>
        Read their chats
      </Link>
    </div>
  );
}

export function PersonFacts({ person, pulse }: { person: StaffPulsePerson; pulse: StaffPulse }) {
  const most = Math.max(1, ...person.counts.map((c) => c.n));
  return (
    <section>
      <h3>
        {count(did(person.counts))} {did(person.counts) === 1 ? "piece" : "pieces"} of work {RANGE[pulse.range].said}
      </h3>
      <p>{standing(person, pulse.at)}.</p>
      {person.counts.length ? (
        <ul className="ait-list">
          {person.counts.map((c) => (
            <li key={`${c.kind}${c.channel}`} className={`g-${staffActGroup(c.kind, c.channel)}`}>
              <span>{pieceName(c)}</span>
              <b>{count(c.n)}</b>
              <i>
                <i style={{ width: `${(c.n / most) * 100}%` } as CSSProperties} />
              </i>
            </li>
          ))}
        </ul>
      ) : null}
      {person.waiting ? (
        <p className="stf-state">
          <Mark mark="warn" /> {many(person.waiting, "customer")} waiting for a reply{person.oldestWaitingAt ? `, the oldest from ${ago(person.oldestWaitingAt, pulse.at)}` : ""}.
        </p>
      ) : null}
    </section>
  );
}
