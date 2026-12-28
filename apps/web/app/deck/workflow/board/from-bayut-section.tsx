"use client";

import { useState } from "react";
import { bayutEditWords, bayutPermitWords, type BayutImportView, type BoardUnit } from "@nexus/shared";

/**
 * A card brought in from Bayut (5 Dec 2026): where Bayut says it is, its Bayut
 * reference and permit, Bayut's photos, and "Take off Bayut" — Bayut's own soft
 * delete, asked from here since Profolio now sends staff to their CRM to delete.
 * Spec: docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md §1, §2a
 */

const PORTAL_WORD = { bayut: "Bayut", dubizzle: "dubizzle" } as const;
type BayutPortalName = keyof typeof PORTAL_WORD;
const PORTALS: BayutPortalName[] = ["bayut", "dubizzle"];

const day = (iso: string, timezone: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: timezone });

/** The portals Bayut shows it live or in draft on — the ones Take off Bayut asks for. */
export function bayutPortalsOn(box: BayutImportView): BayutPortalName[] {
  return PORTALS.filter((p) => box.portals[p] === "active" || box.portals[p] === "draft");
}

/** One line: where it is now, in the agent's words. */
export function bayutStatusLine(box: BayutImportView, timezone: string): string {
  if (box.takenOffAt && bayutPortalsOn(box).length === 0) return `Taken off Bayut on ${day(box.takenOffAt, timezone)}`;
  if (box.closeTakesOff && !box.gone) {
    return box.takeOffProblem ? `Closed here, but Bayut did not take it off: ${box.takeOffProblem.message}` : "Closed here · coming off Bayut and dubizzle";
  }
  if (box.gone) return `No longer on Bayut · last seen ${day(box.seenAt, timezone)}`;
  const live = PORTALS.filter((p) => box.portals[p] === "active").map((p) => PORTAL_WORD[p]);
  const draft = PORTALS.filter((p) => box.portals[p] === "draft").map((p) => PORTAL_WORD[p]);
  const parts = [live.length ? `Live on ${live.join(" and ")}` : "", draft.length ? `Draft on ${draft.join(" and ")}` : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Not live on Bayut";
}

export function FromBayutSection({
  unit,
  canEdit,
  timezone,
  onTakeOff,
  onPutBack = async () => false,
}: {
  unit: BoardUnit;
  canEdit: boolean;
  timezone: string;
  /** Resolves true once Bayut took it off. */
  onTakeOff: () => Promise<boolean>;
  /** Resolves true once Bayut took the publish (10 Dec 2026). */
  onPutBack?: () => Promise<boolean>;
}) {
  const box = unit.bayutImport;
  const [asking, setAsking] = useState(false);
  const [askingBack, setAskingBack] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!box) return null;
  const on = bayutPortalsOn(box);
  const where = on.map((p) => PORTAL_WORD[p]).join(" and ");
  const facts = [box.bayutReference ? `Bayut ref ${box.bayutReference}` : `Bayut id ${box.bayutId}`, bayutPermitWords(box.permitStatus) ?? ""]
    .filter(Boolean)
    .join(" · ");

  async function takeOff() {
    setBusy(true);
    const done = await onTakeOff();
    setBusy(false);
    if (done) setAsking(false);
  }

  async function putBack() {
    setBusy(true);
    const done = await onPutBack();
    setBusy(false);
    if (done) setAskingBack(false);
  }
  // Off Bayut: taken off from Nexus, deactivated, or gone from Bayut's list (10 Dec 2026).
  const off = on.length === 0 && !["pending"].some((s) => box.portals.bayut === s || box.portals.dubizzle === s);

  return (
    <section className="wf-window-part wf-board-fields wf-from-bayut" aria-label="From Bayut">
      <h3>From Bayut</h3>
      <p className="wf-from-bayut-status">
        <strong>{bayutStatusLine(box, timezone)}</strong>
        <br />
        <span>{facts}</span>
      </p>
      {box.editProblem ? (
        <p className="wf-board-portal-warn">Your last change: {box.editProblem.message}</p>
      ) : box.edits ? (
        <p className="wf-board-hint" role="status">
          Going to Bayut and dubizzle: {bayutEditWords(box.edits.fields)}.
        </p>
      ) : null}
      {box.photos.length > 0 ? (
        <ul className="wf-from-bayut-photos" aria-label="Bayut's photos">
          {box.photos.slice(0, 6).map((src, i) => (
            <li key={src}>
              <a href={src} target="_blank" rel="noreferrer noopener">
                <img src={src} alt={i === 0 ? "Main photo on Bayut" : `Photo ${i + 1} on Bayut`} loading="lazy" referrerPolicy="no-referrer" />
              </a>
            </li>
          ))}
          {box.photos.length > 6 ? <li className="wf-from-bayut-more">+{box.photos.length - 6}</li> : null}
        </ul>
      ) : null}
      <p className="wf-board-empty">
        Brought in from Bayut. Bayut&apos;s details here are refreshed every 2 minutes; your stage, notes and documents stay as you set them. A change you save to the title, description, price, size, beds, baths, furnishing, permit, location or agent goes to Bayut and dubizzle by itself, within a few minutes. The photos stay as they are on Bayut. Closing this card also takes it off Bayut and dubizzle.
      </p>
      {canEdit && on.length > 0 ? (
        asking ? (
          <div className="wf-from-bayut-confirm" role="group" aria-label="Take off Bayut">
            <p>
              Take this listing off {where}? It stops showing there at once. Bayut keeps it as inactive; no credits are used.
            </p>
            <button type="button" className="kit-pill wf-from-bayut-yes" disabled={busy} onClick={() => void takeOff()}>
              {busy ? "Taking it off…" : `Yes, take it off ${where}`}
            </button>{" "}
            <button type="button" className="kit-pill quiet" disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </button>
          </div>
        ) : (
          <button type="button" className="kit-pill" onClick={() => setAsking(true)}>
            Take off Bayut
          </button>
        )
      ) : null}
      {canEdit && off ? (
        askingBack ? (
          <div className="wf-from-bayut-confirm" role="group" aria-label="Put back on Bayut">
            <p>
              Put this listing back on Bayut and dubizzle? It uses Bayut credits, like any listing. Bayut checks it again, permit included, before it shows.
            </p>
            <button type="button" className="kit-pill wf-from-bayut-yes" disabled={busy} onClick={() => void putBack()}>
              {busy ? "Putting it back…" : "Yes, put it back on Bayut"}
            </button>{" "}
            <button type="button" className="kit-pill quiet" disabled={busy} onClick={() => setAskingBack(false)}>
              Not now
            </button>
          </div>
        ) : (
          <button type="button" className="kit-pill" onClick={() => setAskingBack(true)}>
            Put back on Bayut
          </button>
        )
      ) : null}
    </section>
  );
}
