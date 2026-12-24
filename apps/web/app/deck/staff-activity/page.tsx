"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BusinessSlug, StaffAccounts, StaffPulse, StaffRange } from "@nexus/shared";
import { LoadFailed, PageLoading } from "@/app/kit/load-states";
import { PageHead } from "@/app/kit/page-head";
import { getStaffAccounts, getStaffPulse, readableError } from "@/lib/api";
import { BusinessTabs, usePageBusinessOrAll } from "@/lib/business-tabs";
import { focusHref, setFocusBusiness } from "@/lib/focus-business";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { AdminOnly } from "../ai-team/admin-only";
import { BusinessLogo } from "../../dashboard/business-brand";
import { freshness } from "../ai-team/words";
import { worldStyle } from "../ai-team/worlds";
import { AccountsBoard } from "./accounts-board";
import { ActsFeed } from "./acts-feed";
import { PersonPanel } from "./person-panel";
import { PulseWall } from "./pulse-wall";
import { accountState, count, did, headline, replies } from "./words";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../../kit/load-states.css";
import "../ai-team/ai-team.css";
import "./staff-activity.css";

/**
 * Staff activity (24 Dec 2026): everything every member of staff did. The
 * owner: "make another tab for this only full admin can see that tab for all
 * activity of staff put it also on the header next to ai team be creative also
 * on that".
 *
 * WHO SEES IT. An admin account; the server refuses everybody else
 * (apps/api/src/routes/activity.ts). Its door is the second tab in the header
 * (app/staff-tab.tsx). "Staff work" in the side menu stays: one person's chats
 * are read there.
 *
 * It stands in the AI team's room (ai-team.css) and is read again once a minute
 * while somebody is looking.
 * Spec: docs/superpowers/specs/2026-12-24-staff-activity-design.md
 */
const EVERY = 60_000;
/** Each reading of the accounts asks WhatsApp about every line, so less often. */
const ACCOUNTS_EVERY = 5 * 60_000;
const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export default function StaffActivityPage() {
  const { business, ready, isOperator, setBusiness } = usePageBusinessOrAll();
  const [range, setRange] = useState<StaffRange>("week");
  const [pulse, setPulse] = useState<{ business: string; answer: StaffPulse } | null>(null);
  const [error, setError] = useState("");
  const [board, setBoard] = useState<{ business: string; answer: StaffAccounts } | null>(null);
  const [boardError, setBoardError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [tick, setTick] = useState(0);
  /** What was last asked for: an answer to any other question is late, and dropped. */
  const asked = useRef("");
  const boardAsked = useRef({ business: "", at: 0 });
  const switcher = useRef<HTMLElement | null>(null);

  const shown = isOperator && pulse?.business === business ? pulse.answer : null;
  const accounts = board?.business === business ? board.answer : null;
  const drawn = shown !== null;
  // On a phone the switch runs off the side: bring the open business into view.
  useEffect(() => {
    switcher.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [business, drawn]);

  const load = useCallback(async () => {
    const question = `${business}|${range}`;
    asked.current = question;
    try {
      const answer = await getStaffPulse(business, range);
      if (asked.current !== question) return;
      setPulse({ business, answer });
      setError("");
    } catch (err) {
      if (asked.current !== question) return;
      setError(readableError(err));
    }
    setNow(Date.now());
  }, [business, range]);

  const loadAccounts = useCallback(
    async (again = false) => {
      const last = boardAsked.current;
      if (!again && last.business === business && Date.now() - last.at < ACCOUNTS_EVERY) return;
      const mine = { business, at: Date.now() };
      boardAsked.current = mine;
      try {
        const answer = await getStaffAccounts(business);
        if (boardAsked.current !== mine) return;
        setBoard({ business, answer });
        setBoardError("");
      } catch (err) {
        if (boardAsked.current !== mine) return;
        setBoardError(readableError(err));
      }
    },
    [business]
  );

  useEffect(() => {
    if (!ready || !isOperator) return;
    void load();
    void loadAccounts();
    const look = () => {
      setNow(Date.now());
      if (document.visibilityState !== "visible") return;
      void load();
      void loadAccounts();
      setTick((n) => n + 1);
    };
    const timer = window.setInterval(look, EVERY);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [ready, isOperator, load, loadAccounts]);

  /** The owner's switch: the side menu and the address follow, so a reload opens the same business. */
  function pick(slug: BusinessSlug | "") {
    const url = new URL(window.location.href);
    if (slug) url.searchParams.set("business", slug);
    else url.searchParams.delete("business");
    window.history.replaceState(null, "", url);
    setOpen(null);
    setBusiness(slug);
    setFocusBusiness(slug || null);
  }

  const stamp = shown ? freshness(shown.at, now) : null;
  const person = shown?.people.find((p) => p.employeeId === open) ?? null;

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="ait stf" style={worldStyle(business)}>
        <PageHead
          title={business ? `${nameOf(business)} staff activity` : "Staff activity"}
          about="What every member of staff really did, from the accounts they connected and their work in Nexus. Each person has one line: a beat for every piece of work, taller for more. Press a line to see that person. Only the admin account can open this page."
        >
          {stamp ? (
            <span className="ait-stamp" data-live={stamp.live || undefined}>
              {stamp.text}
            </span>
          ) : null}
        </PageHead>
        {isOperator ? (
          <nav className="ait-switch" aria-label="Staff of" ref={switcher}>
            <BusinessTabs value={business} onChange={pick} logo={(slug) => <BusinessLogo slug={slug} size={24} />} />
          </nav>
        ) : null}
        {isOperator && error ? <LoadFailed reason={error} onRetry={() => void load()} /> : null}
        {shown === null ? (
          ready && !isOperator ? (
            <AdminOnly />
          ) : error ? null : (
            <PageLoading rows={4} />
          )
        ) : shown.people.length === 0 ? (
          <div className="ait-wake">
            <div>
              <h2>{business ? nameOf(business) : "Nexus"} has no staff in Nexus yet</h2>
              <p>Add them on the Team page. Each person gets their own line here the day they start.</p>
            </div>
            <Link href={focusHref("/deck/team", business || null)}>Open Team</Link>
          </div>
        ) : (
          <>
            <Hero pulse={shown} board={accounts} />
            <PulseWall pulse={shown} range={range} logos={!business} onRange={setRange} onOpen={setOpen} />
          </>
        )}
        {shown ? (
          <div className="stf-body">
            <ActsFeed business={business} people={shown.people} tick={tick} at={shown.at} />
            <div>
              {boardError ? <LoadFailed reason={boardError} onRetry={() => void loadAccounts(true)} /> : null}
              {accounts ? <AccountsBoard board={accounts} logos={!business} /> : boardError ? null : <PageLoading rows={3} />}
            </div>
          </div>
        ) : null}
      </div>
      <PersonPanel person={person} pulse={shown} accounts={accounts?.accounts.filter((a) => a.person?.id === open) ?? null} onClose={() => setOpen(null)} />
    </div>
  );
}

function Hero({ pulse, board }: { pulse: StaffPulse; board: StaffAccounts | null }) {
  const sum = (of: (p: StaffPulse["people"][number]) => number) => pulse.people.reduce((n, p) => n + of(p), 0);
  const broken = board?.accounts.filter((a) => accountState(a).mark === "bad").length;
  const totals: Array<[number | undefined, string]> = [
    [sum((p) => replies(p.counts)), "replies to customers"],
    [sum((p) => did(p.counts) - replies(p.counts)), "pieces of work in Nexus"],
    [sum((p) => p.waiting), "customers waiting now"],
    [broken, broken === 1 ? "account to connect again" : "accounts to connect again"],
  ];
  return (
    <div className="ait-hero-head">
      <h2>{headline(pulse)}</h2>
      <ul className="ait-totals">
        {totals.map(([n, label]) => (n === undefined ? null : (
          <li key={label}>
            <strong>{count(n)}</strong>
            <span>{label}</span>
          </li>
        )))}
      </ul>
    </div>
  );
}
