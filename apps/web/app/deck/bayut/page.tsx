"use client";

import { useCallback, useEffect, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, type Board, type BusinessSlug, type LiveListing } from "@nexus/shared";
import { useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { purposeFromSearch } from "@/lib/menu-links";
import { otherTabFromSearch, tabAddress, type PropertiesTab } from "@/lib/workflow/bayut-listings";
import {
  checkBayutNow,
  getBayutStatus,
  getLiveListings,
  getWorkflowBoard,
  readableError,
  setBayutImportOn,
  takeOffBayut,
  unitPhotoUrl,
  type BayutStatusData,
} from "@/lib/api";
import { BayutListingsView } from "./view";
import { PageLoading } from "@/app/kit/load-states";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";
import "./properties.css";

/**
 * My properties (26 Dec 2026), an admin's "Properties". It was Bayut / dubizzle
 * (5 Dec 2026); the owner: "keep all listings in one like (my properties) after
 * opening that tab it stays like add property, all live properties, sale
 * property, rent properties. Same individual agent should only see their own
 * property and all agents listings can be in admin or main crm."
 *
 * One tab row: Add property, All live, Sale, Rent, Not live, kept in the
 * address (?purpose=sale|rent, ?tab=off|add), so the menu's links and a reload
 * land right. The server gives an agent only their own listings, a team leader
 * their team's live ones too, an admin every one. "Take off Bayut" stays on the
 * listings brought in; the connection, the switch that brings them in and
 * "Check Bayut now" wait folded at the bottom, and a problem with it shows on top.
 * Specs: docs/superpowers/specs/2026-12-26-one-leads-screen-design.md §3,
 * docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md §2b
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export default function BayutPage() {
  const { isOperator, known, businessAdmin, mySlug } = useVisibleBusinesses();
  const [slug, setSlug] = useState<BusinessSlug | null>(null);
  const [settings, setSettings] = useState<BayutStatusData | null>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [live, setLive] = useState<LiveListing[] | null>(null);
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");
  const [connectionMessage, setConnectionMessage] = useState("");

  // The tab in the address: the menu's links (17 Dec 2026), Back, a reload.
  const [tab, setTab] = useState<PropertiesTab>("live");
  useEffect(() => {
    const read = () => setTab(otherTabFromSearch(window.location.search) ?? purposeFromSearch(window.location.search) ?? "live");
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const pickTab = (next: PropertiesTab) => {
    setTab(next);
    setMessage("");
    window.history.replaceState(null, "", tabAddress(window.location, next));
    // The menu highlights the door for this tab.
    window.dispatchEvent(new Event("nexus:address"));
  };
  // The owner opens the business asked for, else the first with a board; staff
  // always their own, as on the board and leads pages (audit 19 Dec 2026, C11:
  // a Juris staff member was sent to SFS and got "no access").
  useEffect(() => {
    if (!known) return;
    const asked = new URLSearchParams(window.location.search).get("business");
    setSlug((isOperator ? (asked ?? BUSINESSES_WITH_WORKFLOW[0] ?? null) : mySlug) as BusinessSlug | null);
  }, [known, isOperator, mySlug]);
  const noBayutHere = slug !== null && !(BUSINESSES_WITH_WORKFLOW as readonly string[]).includes(slug);

  const load = useCallback(async () => {
    if (!slug || noBayutHere) return;
    try {
      const [s, b, l] = await Promise.all([getBayutStatus(slug), getWorkflowBoard(slug), getLiveListings(slug)]);
      setSettings(s);
      setBoard(b);
      setLive(l.listings);
      setProblem("");
    } catch (err) {
      setProblem(readableError(err));
    }
  }, [slug, noBayutHere]);

  useEffect(() => {
    if (known) void load();
  }, [known, load]);

  // A sync run takes a moment: read again now, then twice more while Bayut is read.
  const [timers] = useState<number[]>([]);
  useEffect(() => () => timers.forEach((t) => window.clearTimeout(t)), [timers]);
  function readAgainSoon() {
    void load();
    for (const ms of [20_000, 60_000]) timers.push(window.setTimeout(() => void load(), ms));
  }

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <header className="act-head wf-title">
          <h1>
            My properties
            {slug ? ` · ${nameOf(slug)}` : ""}
          </h1>
        </header>
        {isOperator && BUSINESSES_WITH_WORKFLOW.length > 1 ? (
          <div className="kit-pills wf-pills" role="group" aria-label="Business">
            {BUSINESSES_WITH_WORKFLOW.map((b) => (
              <button key={b} type="button" className="kit-pill quiet" aria-pressed={b === slug} onClick={() => setSlug(b as BusinessSlug)}>
                {nameOf(b)}
              </button>
            ))}
          </div>
        ) : null}
        {problem ? <p className="wf-board-portal-warn">{problem}</p> : null}
        {noBayutHere ? (
          <p className="wf-board-portal-warn">Bayut and dubizzle are not set up for {nameOf(slug ?? "")}.</p>
        ) : !settings || !board || !slug ? (
          problem ? null : <PageLoading />
        ) : (
          <BayutListingsView
            slug={slug}
            tab={tab}
            onTab={pickTab}
            settings={settings}
            board={board}
            timezone="Asia/Dubai"
            message={message}
            connectionMessage={connectionMessage}
            canSwitch={isOperator}
            seesAll={isOperator || businessAdmin}
            live={live}
            photoSrc={(unitId, photoId) => unitPhotoUrl(slug, unitId, photoId)}
            cardHref={(unitId) => `/deck/workflow?business=${encodeURIComponent(slug)}&card=${encodeURIComponent(unitId)}`}
            onImport={async (on) => {
              setConnectionMessage("");
              try {
                const s = await setBayutImportOn(slug, on);
                setSettings({ bayut: s.bayut, bayutImport: s.bayutImport });
                if (on) readAgainSoon();
                setConnectionMessage(on ? "On. Nexus is reading your Bayut listings now. They appear here within a minute or two; this list updates by itself." : "Off. Cards already brought in stay on the board.");
              } catch (err) {
                setConnectionMessage(readableError(err));
              }
            }}
            onCheckNow={async () => {
              setConnectionMessage("");
              try {
                await checkBayutNow(slug);
                setConnectionMessage("Asked. Bayut is read within a minute; this list updates by itself.");
                readAgainSoon();
              } catch (err) {
                setConnectionMessage(readableError(err));
              }
            }}
            onRefresh={() => void load()}
            onTakeOff={async (unitId) => {
              setMessage("");
              try {
                await takeOffBayut(slug, unitId);
                setMessage("Taken off Bayut. It is under Not live now.");
                await load();
                return true;
              } catch (err) {
                setMessage(readableError(err));
                return false;
              }
            }}
          />
        )}
      </div>
    </div>
  );
}
