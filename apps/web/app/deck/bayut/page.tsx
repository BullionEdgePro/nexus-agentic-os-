"use client";

import { useCallback, useEffect, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, type Board, type BusinessSlug, type LiveListing } from "@nexus/shared";
import { useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { purposeFromSearch } from "@/lib/menu-links";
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
import { BAYUT_PROFOLIO_LISTINGS_URL, BAYUT_PROFOLIO_URL, BayutListingsView } from "./view";
import { PageLoading } from "@/app/kit/load-states";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";

/**
 * Bayut / dubizzle (5 Dec 2026; renamed 8 Dec 2026, when every listing live on
 * Bayut or dubizzle became visible to everyone at the business — the owner: "all
 * staff can seen it all live lising in both website"): the business's Bayut connection, the switch
 * that brings its Bayut listings onto the board, "Check Bayut now", every Bayut
 * listing on the board with where it is, and "Take off Bayut" for the ones
 * brought in — Profolio now sends staff to their CRM to delete a listing.
 * Staff use it too, for the listings they list (made in Nexus, or Bayut names
 * them as the agent); the switch stays an admin's.
 * Spec: docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md §2b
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

  // The side menu's Sale listings and Rental listings (17 Dec 2026).
  const [purpose, setPurpose] = useState<"sale" | "rent" | null>(null);
  useEffect(() => {
    setPurpose(purposeFromSearch(window.location.search));
  }, []);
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
          <h1>Bayut / dubizzle{slug ? ` · ${nameOf(slug)}` : ""}</h1>
        </header>
        <div className="kit-pills wf-bayut-links">
          <a className="kit-pill quiet" href={BAYUT_PROFOLIO_URL} target="_blank" rel="noreferrer noopener">
            Open Profolio ↗
          </a>
          <a className="kit-pill quiet" href={BAYUT_PROFOLIO_LISTINGS_URL} target="_blank" rel="noreferrer noopener">
            Profolio listings ↗
          </a>
        </div>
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
            purpose={purpose}
            settings={settings}
            board={board}
            timezone="Asia/Dubai"
            message={message}
            canSwitch={isOperator}
            seesAll={isOperator || businessAdmin}
            live={live}
            photoSrc={(unitId, photoId) => unitPhotoUrl(slug, unitId, photoId)}
            cardHref={(unitId) => `/deck/workflow?business=${encodeURIComponent(slug)}&card=${encodeURIComponent(unitId)}`}
            onImport={async (on) => {
              setMessage("");
              try {
                const s = await setBayutImportOn(slug, on);
                setSettings({ bayut: s.bayut, bayutImport: s.bayutImport });
                if (on) readAgainSoon();
                setMessage(on ? "On. Nexus is reading your Bayut listings now — they appear here within a minute or two; this list updates by itself." : "Off. Cards already brought in stay on the board.");
              } catch (err) {
                setMessage(readableError(err));
              }
            }}
            onCheckNow={async () => {
              setMessage("");
              try {
                await checkBayutNow(slug);
                setMessage("Asked. Bayut is read within a minute; this list updates by itself.");
                readAgainSoon();
              } catch (err) {
                setMessage(readableError(err));
              }
            }}
            onRefresh={() => void load()}
            onTakeOff={async (unitId) => {
              setMessage("");
              try {
                await takeOffBayut(slug, unitId);
                setMessage("Taken off Bayut.");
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
