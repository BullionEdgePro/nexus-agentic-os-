"use client";

import { useCallback, useEffect, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, type Board, type BusinessSlug } from "@nexus/shared";
import { useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import {
  checkBayutNow,
  getPortalSettings,
  getWorkflowBoard,
  readableError,
  setBayutImportOn,
  takeOffBayut,
  unitPhotoUrl,
  type PortalSettingsData,
} from "@/lib/api";
import { BAYUT_PROFOLIO_LISTINGS_URL, BAYUT_PROFOLIO_URL, BayutListingsView } from "./view";
import { PageLoading } from "@/app/kit/load-states";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";

/**
 * Bayut (5 Dec 2026), admins only: the business's Bayut connection, the switch
 * that brings its Bayut listings onto the board, "Check Bayut now", every Bayut
 * listing on the board with where it is, and "Take off Bayut" for the ones
 * brought in — Profolio now sends staff to their CRM to delete a listing.
 * Spec: docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md §2b
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export default function BayutPage() {
  const { isOperator, known } = useVisibleBusinesses();
  const [slug, setSlug] = useState<BusinessSlug | null>(null);
  const [settings, setSettings] = useState<PortalSettingsData | null>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("business");
    setSlug((asked ?? BUSINESSES_WITH_WORKFLOW[0] ?? null) as BusinessSlug | null);
  }, []);

  const load = useCallback(async () => {
    if (!slug) return;
    try {
      const [s, b] = await Promise.all([getPortalSettings(slug), getWorkflowBoard(slug)]);
      setSettings(s);
      setBoard(b);
      setProblem("");
    } catch (err) {
      setProblem(readableError(err));
    }
  }, [slug]);

  useEffect(() => {
    if (known && isOperator) void load();
  }, [known, isOperator, load]);

  // A sync run takes a moment: read again now, then twice more while Bayut is read.
  const [timers] = useState<number[]>([]);
  useEffect(() => () => timers.forEach((t) => window.clearTimeout(t)), [timers]);
  function readAgainSoon() {
    void load();
    for (const ms of [20_000, 60_000]) timers.push(window.setTimeout(() => void load(), ms));
  }

  if (known && !isOperator) {
    return (
      <div className={`deck-root ${fontVariables}`}>
        <div className="act-root wf-page">
          <p className="wf-board-empty">Only an admin opens the Bayut page. Your Bayut listings are on the Workflow board.</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <header className="act-head wf-title">
          <h1>Bayut{slug ? ` · ${nameOf(slug)}` : ""}</h1>
        </header>
        <div className="kit-pills wf-bayut-links">
          <a className="kit-pill quiet" href={BAYUT_PROFOLIO_URL} target="_blank" rel="noreferrer noopener">
            Open Profolio ↗
          </a>
          <a className="kit-pill quiet" href={BAYUT_PROFOLIO_LISTINGS_URL} target="_blank" rel="noreferrer noopener">
            Profolio listings ↗
          </a>
        </div>
        {BUSINESSES_WITH_WORKFLOW.length > 1 ? (
          <div className="kit-pills wf-pills" role="group" aria-label="Business">
            {BUSINESSES_WITH_WORKFLOW.map((b) => (
              <button key={b} type="button" className="kit-pill quiet" aria-pressed={b === slug} onClick={() => setSlug(b as BusinessSlug)}>
                {nameOf(b)}
              </button>
            ))}
          </div>
        ) : null}
        {problem ? <p className="wf-board-portal-warn">{problem}</p> : null}
        {!settings || !board || !slug ? (
          problem ? null : <PageLoading />
        ) : (
          <BayutListingsView
            settings={settings}
            board={board}
            timezone="Asia/Dubai"
            message={message}
            photoSrc={(unitId, photoId) => unitPhotoUrl(slug, unitId, photoId)}
            cardHref={(unitId) => `/deck/workflow?business=${encodeURIComponent(slug)}&card=${encodeURIComponent(unitId)}`}
            onImport={async (on) => {
              setMessage("");
              try {
                setSettings(await setBayutImportOn(slug, on));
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
