"use client";

import { useRef, useState } from "react";
import { useFindShortcut } from "@/lib/find-shortcut";
import { bayutPermitWords, type Board } from "@nexus/shared";
import type { BayutStatusData } from "@/lib/api";
import type { LiveListing } from "@nexus/shared";
import { LiveListingsSection } from "./live-listings";
import { WHERE_WORD, bayutCounts, bayutRows, bayutWhy, canTakeOff, rowMatches, type BayutRow } from "@/lib/workflow/bayut-listings";

/** Profolio, Bayut's own dashboard (5 Dec 2026): opened in a new tab, never driven by Nexus. */
export const BAYUT_PROFOLIO_URL = "https://www.bayut.com/profolio";
export const BAYUT_PROFOLIO_LISTINGS_URL = "https://www.bayut.com/profolio/listings/manage";

const when = (iso: string, timezone: string) => {
  const d = new Date(iso);
  return `${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: timezone })}, ${d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: timezone,
  })}`;
};
const aed = (n: number | null) => (n === null ? "—" : `AED ${Math.round(n).toLocaleString("en-US")}`);

/** The connection, in one line. Staff are not shown the token's ending, nor told to paste one. */
export function connectionLine(s: BayutStatusData, timezone: string, admin = true): string {
  const b = s.bayut;
  if (!b.saved) {
    return admin ? "Bayut is not connected. Paste the API token in Portal settings on the Workflow board." : "Bayut is not connected yet. Ask an admin to connect Bayut.";
  }
  if (b.checkError) return `Bayut token saved, but the last check did not pass: ${b.checkError}`;
  const ending = admin ? ` — token ending ${b.tokenEnding ?? "····"}` : "";
  // The last time Bayut answered (6 Dec 2026): the token check, or a later good read of the listings.
  const readAt = s.bayutImport?.ranAt ?? null;
  const last = [b.checkedAt, readAt].filter((t): t is string => !!t).sort((x, y) => Date.parse(y) - Date.parse(x))[0];
  return `Connected to ${b.agencyName ?? "Bayut"}${ending}${last ? `, checked ${when(last, timezone)}` : ""}`;
}

export function BayutListingsView({
  settings,
  board,
  timezone,
  message,
  photoSrc,
  cardHref,
  canSwitch = true,
  seesAll = canSwitch,
  live,
  purpose = null,
  onImport,
  onCheckNow,
  onRefresh,
  onTakeOff,
}: {
  settings: BayutStatusData;
  board: Board;
  /** An admin's: the switch. Staff see it, and their own listings only (5 Dec 2026). */
  canSwitch?: boolean;
  /** Every listing of the business, not only the viewer's: an admin's, and their business's admin's (8 Dec 2026). */
  seesAll?: boolean;
  /** Every listing of the business live on Bayut or dubizzle (8 Dec 2026); null while it loads, undefined to leave it out. */
  live?: LiveListing[] | null;
  /** Sale or rental only, when the side menu asked (17 Dec 2026). */
  purpose?: "sale" | "rent" | null;
  timezone: string;
  message: string;
  photoSrc: (unitId: string, photoId: string) => string;
  cardHref: (unitId: string) => string;
  onImport: (on: boolean) => void;
  onCheckNow: () => void;
  onRefresh: () => void;
  /** Resolves true once Bayut took it off. */
  onTakeOff: (unitId: string) => Promise<boolean>;
}) {
  const [query, setQuery] = useState("");
  const searchBox = useRef<HTMLInputElement>(null);
  useFindShortcut(searchBox);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rows = bayutRows(board, photoSrc);
  const counts = bayutCounts(rows);
  const shown = rows.filter((r) => rowMatches(r, query));
  const connected = settings.bayut.saved && !settings.bayut.checkError;
  const imp = settings.bayutImport;

  async function takeOff(row: BayutRow) {
    setBusy(true);
    const done = await onTakeOff(row.unit.id);
    setBusy(false);
    if (done) setAsking(null);
  }

  return (
    <>
      <section className="wf-window-part wf-bayut-top">
        <p className={connected ? "wf-board-status" : "wf-board-portal-warn"}>{connectionLine(settings, timezone, canSwitch)}</p>
        {settings.bayut.saved ? (
          <>
            <label className="wf-board-flag wf-bayut-switch">
              <input
                type="checkbox"
                checked={imp.on}
                disabled={!connected || !canSwitch}
                onChange={(e) => onImport(e.target.checked)}
              />{" "}
              <strong>Bring our Bayut listings onto the board</strong>
            </label>
            <p className="wf-board-empty">
              {!canSwitch
                ? imp.on
                  ? `${counts.fromBayut} of ${seesAll ? "the listings on the board" : "your listings"} ${counts.fromBayut === 1 ? "is" : "are"} from Bayut${imp.ranAt ? ` · last read ${when(imp.ranAt, timezone)}` : ""}. Checked every 2 minutes. An admin turns this on or off.`
                  : `Off: ${seesAll ? "the business's" : "your"} Bayut listings are not brought onto the board yet. An admin turns this on or off.`
                : imp.on
                  ? `${imp.cards} ${imp.cards === 1 ? "card" : "cards"} brought in from Bayut${imp.ranAt ? ` · last read ${when(imp.ranAt, timezone)}` : " · reading Bayut now"}. Checked every 2 minutes.`
                  : "Off: only units made in Nexus show here. On: every listing on your Bayut account becomes a card on Rent units or Sale units, kept up to date from Bayut."}
            </p>
            <div className="kit-pills">
              <button type="button" className="kit-pill" disabled={!connected} onClick={onCheckNow}>
                Check Bayut now
              </button>
              <button type="button" className="kit-pill quiet" onClick={onRefresh}>
                Refresh
              </button>
            </div>
          </>
        ) : null}
        {message ? (
          <p className="wf-board-status" role="status">
            {message}
          </p>
        ) : null}
      </section>

      <ul className="wf-bayut-counts" aria-label="Bayut listings on the board">
        <li>
          <strong>{counts.liveBayut}</strong> live on Bayut
        </li>
        <li>
          <strong>{counts.liveDubizzle}</strong> live on dubizzle
        </li>
        <li>
          <strong>{counts.draft}</strong> draft
        </li>
        <li>
          <strong>{counts.off}</strong> off
        </li>
        <li>
          <strong>{counts.fromBayut}</strong> from Bayut · <strong>{counts.all - counts.fromBayut}</strong> made in Nexus
        </li>
      </ul>

      {live !== undefined ? <LiveListingsSection listings={live} cardHref={cardHref} purpose={purpose} /> : null}

      <section className="wf-window-part">
        <h2 className="wf-live-title">{seesAll ? "Every Bayut listing on the board" : "Your listings"}</h2>
        <label htmlFor="bayut-search" className="wf-bayut-search-label">
          Search
        </label>
        <input
          id="bayut-search"
          ref={searchBox}
          className="wf-bayut-search"
          type="search"
          placeholder="Reference, building, agent, Bayut ref or permit (Ctrl+F)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {rows.length === 0 ? (
          <p className="wf-board-empty">
            {seesAll
              ? `No Bayut listings on the board yet.${imp.on || !canSwitch ? "" : " Turn on “Bring our Bayut listings onto the board” to see the ones already on Bayut."}`
              : "None of your listings are on Bayut. A listing shows here when you made it in Nexus or Bayut names you as its agent."}
          </p>
        ) : shown.length === 0 ? (
          <p className="wf-board-empty">Nothing matches “{query}”.</p>
        ) : (
          <ul className="wf-bayut-list">
            {shown.map((row) => {
              const u = row.unit;
              const ref = u.bayutImport?.bayutReference ?? u.bayutImport?.bayutId ?? null;
              const why = bayutWhy(row);
              return (
                <li key={u.id} className="wf-bayut-row">
                  {row.cover ? (
                    <img src={row.cover} alt="" loading="lazy" referrerPolicy="no-referrer" className="wf-bayut-cover" />
                  ) : (
                    <span className="wf-bayut-cover wf-bayut-nocover" aria-hidden="true" />
                  )}
                  <div className="wf-bayut-main">
                    <a href={cardHref(u.id)} className="wf-bayut-ref" dir="auto">
                      {u.reference}
                    </a>
                    <span className="wf-bayut-title" dir="auto">
                      {u.title ?? "No title"}
                    </span>
                    <span className="wf-bayut-meta">
                      {aed(u.priceAed)}
                      {u.purpose === "rent" ? " / year" : ""} · {u.agent?.name ?? "No agent"}
                      {ref ? ` · Bayut ref ${ref}` : ""}
                      {u.permitNumber ? ` · Permit ${u.permitNumber}` : " · No permit yet"}
                      {bayutPermitWords(u.bayutImport?.permitStatus) ? ` · ${bayutPermitWords(u.bayutImport?.permitStatus)}` : ""}
                    </span>
                    {why ? (
                      <span className="wf-board-portal-warn wf-bayut-why" dir="auto">
                        {why}
                      </span>
                    ) : null}
                  </div>
                  <div className="wf-bayut-where">
                    <span className={`wf-bayut-chip is-${row.bayut}`}>Bayut: {WHERE_WORD[row.bayut]}</span>
                    <span className={`wf-bayut-chip is-${row.dubizzle}`}>dubizzle: {WHERE_WORD[row.dubizzle]}</span>
                    <span className="wf-bayut-source">{row.source === "bayut" ? "From Bayut" : "Made in Nexus"}</span>
                  </div>
                  <div className="wf-bayut-actions">
                    {canTakeOff(row) ? (
                      asking === u.id ? (
                        <div className="wf-from-bayut-confirm" role="group" aria-label={`Take ${u.reference} off Bayut`}>
                          <p>Take it off Bayut? It stops showing at once. No credits are used.</p>
                          <button type="button" className="kit-pill wf-from-bayut-yes" disabled={busy} onClick={() => void takeOff(row)}>
                            {busy ? "Taking it off…" : "Yes, take it off"}
                          </button>{" "}
                          <button type="button" className="kit-pill quiet" disabled={busy} onClick={() => setAsking(null)}>
                            Keep it
                          </button>
                        </div>
                      ) : (
                        <button type="button" className="kit-pill quiet" onClick={() => setAsking(u.id)}>
                          Take off Bayut
                        </button>
                      )
                    ) : row.source === "nexus" ? (
                      <span className="wf-board-empty">Switch it off on the card</span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
