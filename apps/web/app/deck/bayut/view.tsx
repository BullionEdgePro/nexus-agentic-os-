"use client";

import { useState } from "react";
import { BAYUT_ACCOUNT_OFF, BAYUT_ACCOUNT_OFF_WARNING, type Board, type BusinessSlug, type LiveListing } from "@nexus/shared";
import type { BayutStatusData } from "@/lib/api";
import { bayutCounts, bayutRows, notLiveRows, type PropertiesTab } from "@/lib/workflow/bayut-listings";
import { LiveListingsSection } from "./live-listings";
import { NotLiveSection } from "./not-live";
import { AddProperty } from "./add-property";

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

/** The connection, in one line. Staff are not shown the token's ending, nor told to paste one. */
export function connectionLine(s: BayutStatusData, timezone: string, admin = true): string {
  const b = s.bayut;
  if (!b.saved) {
    return admin ? "Bayut is not connected. Paste the API token in Portal settings on the Workflow board." : "Bayut is not connected yet. Ask an admin to connect Bayut.";
  }
  if (b.checkError?.startsWith(BAYUT_ACCOUNT_OFF)) return BAYUT_ACCOUNT_OFF_WARNING;
  if (b.checkError) return `Bayut token saved, but the last check did not pass: ${b.checkError}`;
  const ending = admin ? `, token ending ${b.tokenEnding ?? "····"}` : "";
  // The last time Bayut answered (6 Dec 2026): the token check, or a later good read of the listings.
  const readAt = s.bayutImport?.ranAt ?? null;
  const last = [b.checkedAt, readAt].filter((t): t is string => !!t).sort((x, y) => Date.parse(y) - Date.parse(x))[0];
  return `Connected to ${b.agencyName ?? "Bayut"}${ending}${last ? `, checked ${when(last, timezone)}` : ""}`;
}

const NO_AGENT = "none";
const ANY_AGENT = "";
const agentKey = (name: string | null) => (name === null ? NO_AGENT : `agent:${name}`);

export function BayutListingsView({
  slug,
  settings,
  board,
  timezone,
  message,
  connectionMessage = "",
  photoSrc,
  cardHref,
  canSwitch = true,
  seesAll = canSwitch,
  live,
  tab = "live",
  onTab,
  onImport,
  onCheckNow,
  onRefresh,
  onTakeOff,
}: {
  slug: BusinessSlug;
  settings: BayutStatusData;
  board: Board;
  /** An admin's: the switch. Staff see it, and their own listings only (5 Dec 2026). */
  canSwitch?: boolean;
  /** Every listing of the business, not only the viewer's: an admin's, and their business's admin's (8 Dec 2026). */
  seesAll?: boolean;
  /** The listings live on Bayut or dubizzle this viewer may see (26 Dec 2026: an agent their own); null while it loads. */
  live: LiveListing[] | null;
  /** The tab open, kept in the address by the page (26 Dec 2026). */
  tab?: PropertiesTab;
  onTab: (tab: PropertiesTab) => void;
  timezone: string;
  /** What a listing's own action answered. */
  message: string;
  /** What the switch or Check Bayut now answered, shown beside them. */
  connectionMessage?: string;
  photoSrc: (unitId: string, photoId: string) => string;
  cardHref: (unitId: string) => string;
  onImport: (on: boolean) => void;
  onCheckNow: () => void;
  onRefresh: () => void;
  /** Resolves true once Bayut took it off. */
  onTakeOff: (unitId: string) => Promise<boolean>;
}) {
  const [agent, setAgent] = useState(ANY_AGENT);
  // Kept once opened, so a half-filled form is still there after a look at another tab.
  const [addOpened, setAddOpened] = useState(tab === "add");
  if (tab === "add" && !addOpened) setAddOpened(true);
  const [saved, setSaved] = useState<{ text: string; unitId: string } | null>(null);

  const rows = bayutRows(board, photoSrc);
  const byUnit = new Map(rows.map((r) => [r.unit.id, r]));
  const counts = bayutCounts(rows);
  const notLive = live ? notLiveRows(board, live, photoSrc) : [];
  const connected = settings.bayut.saved && !settings.bayut.checkError;
  const imp = settings.bayutImport;

  // An admin sees whose each one is; a team leader too, whose list holds their team's.
  const showAgents = seesAll || (live ?? []).some((l) => !l.canOpen);
  const inTab =
    tab === "off" ? notLive.map((r) => r.unit.agent?.name ?? null) : (live ?? []).filter((l) => tab === "live" || l.purpose === tab).map((l) => l.agentName);
  const everyAgent = [...new Set([...(live ?? []).map((l) => l.agentName), ...notLive.map((r) => r.unit.agent?.name ?? null)])].sort((a, b) =>
    a === null ? 1 : b === null ? -1 : a.localeCompare(b)
  );
  const picked = (name: string | null) => !showAgents || agent === ANY_AGENT || agent === agentKey(name);
  const liveOf = live?.filter((l) => picked(l.agentName)) ?? null;

  const TABS: [PropertiesTab, string, number | null][] = [
    ["add", "Add property", null],
    ["live", "All live", live?.length ?? null],
    ["sale", "Sale", live?.filter((l) => l.purpose === "sale").length ?? null],
    ["rent", "Rent", live?.filter((l) => l.purpose === "rent").length ?? null],
    ["off", "Not live", live ? notLive.length : null],
  ];
  const emptyLive =
    showAgents && agent !== ANY_AGENT
      ? "This agent has none here."
      : `${
          seesAll
            ? `Nothing is live${tab === "sale" ? " for sale" : tab === "rent" ? " for rent" : ""} on Bayut or dubizzle right now.`
            : `None of your listings is live${tab === "sale" ? " for sale" : tab === "rent" ? " for rent" : ""} right now. A listing is yours when you made it in Nexus or Bayut names you as its agent.`
        }${!imp.on && canSwitch && settings.bayut.saved ? " Turn on “Bring our Bayut listings onto the board” under Bayut connection to see the ones already on Bayut." : ""}`;

  return (
    <>
      {connected ? null : <p className="wf-board-portal-warn mp-warn">{connectionLine(settings, timezone, canSwitch)}</p>}
      <nav className="rem-tabs mp-tabs" role="tablist" aria-label="My properties">
        {TABS.map(([key, label, n]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={`${tab === key ? "on" : ""}${key === "add" ? " mp-tab-add" : ""}`} onClick={() => (setSaved(null), onTab(key))}>
            {key === "add" ? <span aria-hidden="true">+ </span> : null}
            {label}
            {n === null ? null : <span className="mp-n"> {n}</span>}
          </button>
        ))}
      </nav>

      {saved ? (
        <p className="wf-board-status mp-status" role="status">
          {saved.text}{" "}
          <a href={cardHref(saved.unitId)}>Open the card</a>
        </p>
      ) : message ? (
        <p className="wf-board-status mp-status" role="status">
          {message}
        </p>
      ) : null}

      {addOpened ? (
        <div hidden={tab !== "add"}>
          <AddProperty
            slug={slug}
            isOwner={canSwitch}
            onDone={(text, unitId) => {
              setSaved({ text, unitId });
              setAddOpened(false);
              onRefresh();
              // A draft, or on its way to Bayut: either way it is under Not live until Bayut shows it.
              onTab("off");
            }}
            onDismiss={() => {
              setAddOpened(false);
              onTab("live");
            }}
          />
        </div>
      ) : null}

      {tab !== "add" && showAgents && everyAgent.length > 0 ? (
        <label className="mp-agent-pick">
          <span>Agent</span>
          <select value={agent} onChange={(e) => setAgent(e.target.value)}>
            <option value={ANY_AGENT}>All agents ({inTab.length})</option>
            {everyAgent.map((name) => (
              <option key={agentKey(name)} value={agentKey(name)}>
                {name ?? "No agent"} ({inTab.filter((n) => n === name).length})
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {tab === "add" ? null : tab === "off" ? (
        <NotLiveSection
          rows={notLive.filter((r) => picked(r.unit.agent?.name ?? null))}
          showAgents={showAgents}
          empty={showAgents && agent !== ANY_AGENT ? "This agent has none here." : "Everything is live. Drafts and listings Bayut refused show here."}
          cardHref={cardHref}
          onTakeOff={onTakeOff}
        />
      ) : (
        <LiveListingsSection
          listings={liveOf}
          cardHref={cardHref}
          purpose={tab === "live" ? null : tab}
          rows={byUnit}
          showAgents={showAgents}
          empty={emptyLive}
          onTakeOff={onTakeOff}
        />
      )}

      <details className="wf-window-part wf-bayut-top mp-bayut">
        <summary>
          Bayut connection <span>{connected ? "Connected" : "Needs attention"}</span>
        </summary>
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
          </>
        ) : null}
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
        <div className="kit-pills">
          {settings.bayut.saved ? (
            <>
              <button type="button" className="kit-pill" disabled={!connected} onClick={onCheckNow}>
                Check Bayut now
              </button>
              <button type="button" className="kit-pill quiet" onClick={onRefresh}>
                Refresh
              </button>
            </>
          ) : null}
          <a className="kit-pill quiet" href={BAYUT_PROFOLIO_URL} target="_blank" rel="noreferrer noopener">
            Open Profolio ↗
          </a>
          <a className="kit-pill quiet" href={BAYUT_PROFOLIO_LISTINGS_URL} target="_blank" rel="noreferrer noopener">
            Profolio listings ↗
          </a>
        </div>
        {connectionMessage ? (
          <p className="wf-board-status" role="status">
            {connectionMessage}
          </p>
        ) : null}
      </details>
    </>
  );
}
