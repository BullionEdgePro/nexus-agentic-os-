"use client";

import { useEffect, useState } from "react";
import { PROPOSAL_MAX_UNITS, type BusinessSlug, type DealProposal, type ProposalCurrency, type ProposalLanguage } from "@nexus/shared";
import { getDealProposals, sendProposal, stopProposal, readableError } from "@/lib/api";

/**
 * Send proposal (16 Dec 2026): in a deal's window, the units offered to it go
 * to the client in one private link — AED or USD, English or Arabic, prices
 * shown or not. The sender gets the link, a Send on WhatsApp button and which
 * units were left out and why; below, every link sent, when it was opened and
 * which units the client marked.
 * Spec: docs/superpowers/specs/2026-12-16-proposals-design.md "Screen"
 */

type Sent = { url: string; whatsappUrl: string | null; leftOut: { unitId: string; title: string; reason: string }[] };

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" });
const times = (n: number) => (n === 1 ? "once" : `${n} times`);

export function SendProposal(props: {
  slug: BusinessSlug;
  dealId: string;
  offeredCount: number;
  canSend: boolean;
  /** For tests and a first paint; otherwise loaded when the window opens. */
  initial?: DealProposal[];
}) {
  const [list, setList] = useState<DealProposal[] | null>(props.initial ?? null);
  const [currency, setCurrency] = useState<ProposalCurrency>("AED");
  const [language, setLanguage] = useState<ProposalLanguage>("en");
  const [showPrice, setShowPrice] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (props.initial) return;
    let live = true;
    getDealProposals(props.slug, props.dealId)
      .then((r) => live && setList(r.proposals))
      .catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, [props.slug, props.dealId, props.initial]);

  const send = () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    sendProposal(props.slug, props.dealId, { currency, language, showPrice })
      .then((r) => {
        setSent({ url: r.url, whatsappUrl: r.whatsappUrl, leftOut: r.leftOut });
        setList((l) => [r.proposal, ...(l ?? [])]);
      })
      .catch((e: unknown) => setError(readableError(e)))
      .finally(() => setBusy(false));
  };

  // A second tap waits for the first (REM polish, 17 Dec 2026).
  const [stopping, setStopping] = useState<string | null>(null);
  const stop = (id: string) => {
    if (stopping) return;
    setStopping(id);
    stopProposal(props.slug, props.dealId, id)
      .then(() => setList((l) => (l ?? []).map((p) => (p.id === id ? { ...p, active: false, revokedAt: new Date().toISOString() } : p))))
      .catch(() => setError("Could not stop that link. Try again."))
      .finally(() => setStopping(null));
  };

  return (
    <section className="wf-window-part wf-proposals" aria-label="Send proposal">
      <h3>Send proposal</h3>
      {props.offeredCount === 0 ? (
        <p className="wf-board-hint">Offer a unit first — from Matches or the list above — then send them all in one link.</p>
      ) : props.canSend ? (
        <div className="wf-proposal-form">
          <div className="kit-pills" role="group" aria-label="Currency">
            {(["AED", "USD"] as const).map((c) => (
              <button key={c} type="button" className="kit-pill quiet" aria-pressed={currency === c} onClick={() => setCurrency(c)}>
                {c}
              </button>
            ))}
          </div>
          <div className="kit-pills" role="group" aria-label="Page language">
            {(
              [
                ["en", "English"],
                ["ar", "Arabic"],
              ] as const
            ).map(([l, name]) => (
              <button key={l} type="button" className="kit-pill quiet" aria-pressed={language === l} onClick={() => setLanguage(l)}>
                {name}
              </button>
            ))}
          </div>
          <label className="wf-proposal-check">
            <input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} /> Show prices
          </label>
          <button type="button" className="kit-pill" disabled={busy} onClick={send}>
            {busy
              ? "Making the link…"
              : props.offeredCount > PROPOSAL_MAX_UNITS
                ? `Send ${PROPOSAL_MAX_UNITS} of ${props.offeredCount} units`
                : `Send ${props.offeredCount === 1 ? "1 unit" : `${props.offeredCount} units`}`}
          </button>
          {props.offeredCount > PROPOSAL_MAX_UNITS ? (
            <p className="wf-board-hint">A proposal holds up to {PROPOSAL_MAX_UNITS} units: the first {PROPOSAL_MAX_UNITS} you offered go. Send another link for the rest.</p>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="wf-board-hint wf-proposal-error" role="alert">
          {error}
        </p>
      ) : null}
      {sent ? (
        <div className="wf-proposal-sent" role="status">
          <input className="wf-proposal-url" readOnly value={sent.url} aria-label="Proposal link" onFocus={(e) => e.currentTarget.select()} />
          <div className="kit-pills">
            <button
              type="button"
              className="kit-pill quiet"
              onClick={() => navigator.clipboard?.writeText(sent.url).then(() => setCopied(true), () => undefined)}
            >
              {copied ? "Copied" : "Copy link"}
            </button>
            {sent.whatsappUrl ? (
              <a className="kit-pill" href={sent.whatsappUrl} target="_blank" rel="noopener noreferrer">
                Send on WhatsApp
              </a>
            ) : null}
          </div>
          {sent.leftOut.length > 0 ? (
            <ul className="wf-proposal-left">
              {sent.leftOut.map((l) => (
                <li key={l.unitId}>
                  Left out {l.title}: needs {l.reason}.
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {list && list.length > 0 ? (
        <ul className="wf-proposal-list">
          {list.map((p) => (
            <li key={p.id} className={p.active ? "" : "off"}>
              <span className="wf-proposal-what">
                {p.unitIds.length === 1 ? "1 unit" : `${p.unitIds.length} units`} · {p.currency}
                {p.language === "ar" ? " · Arabic" : ""} · sent {when(p.createdAt)}
                {p.sharedBy ? ` by ${p.sharedBy}` : ""}
              </span>
              <span className="wf-proposal-seen">
                {p.viewCount > 0 ? `Opened ${times(p.viewCount)}, last ${when(p.lastViewedAt!)}` : "Not opened yet"}
                {p.interestedUnitIds.length > 0 ? ` · Interested in ${p.interestedUnitIds.length}` : ""}
                {p.active ? "" : " · stopped"}
              </span>
              {p.active && props.canSend ? (
                <button type="button" className="kit-pill quiet" disabled={stopping !== null} onClick={() => stop(p.id)}>
                  {stopping === p.id ? "Stopping…" : "Stop link"}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
