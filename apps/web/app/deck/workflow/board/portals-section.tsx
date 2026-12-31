"use client";

import {
  BAYUT_PORTALS,
  bayutProblems,
  bayutPublishAwaited,
  moveProblem,
  PORTAL_TARGETS,
  portalProblems,
  portalProblemSentence,
  type BayutPortal,
  type Board,
  type BoardUnit,
  type PortalTarget,
} from "@nexus/shared";
import { bayutPermitAdvice, bayutRefusalLine } from "@/lib/workflow/bayut-refusal";

/**
 * A unit's Portals section (7 Nov 2026): one switch per portal, what each is
 * doing in words, and — when the unit is not ready — what it still needs. It
 * asks the same rule the server refuses with, so it never offers a switch the
 * server would refuse; a switch already on can always be turned off.
 * Spec: docs/superpowers/specs/2026-11-07-portal-listings-design.md §4, §5, §8
 *
 * Bayut and dubizzle (23 Nov 2026): their lines say where the unit stands with
 * Bayut's API (the feed's lines are gone), their switches ask Bayut's own rule
 * too, and switching one on asks first, because it spends Bayut credits.
 * Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §8, §11
 */

export const PORTAL_LABEL: Record<PortalTarget, string> = {
  bayut: "Bayut",
  dubizzle: "dubizzle",
  property_finder: "Property Finder",
};

const isBayutPortal = (portal: PortalTarget): portal is BayutPortal => (BAYUT_PORTALS as readonly PortalTarget[]).includes(portal);

/** What the unit still needs before it can go on the portals (the board knows only whether licences are on file). */
export function readiness(unit: BoardUnit, board: Board): string[] {
  return portalProblems(unit, {
    today: board.today,
    orn: board.ornSet ? "on file" : null,
    agentBrn: unit.agent && board.agentBrns?.[unit.agent.id] ? "on file" : null,
    agentActive: unit.agent ? !(board.agentsGone ?? []).includes(unit.agent.id) : true,
    photoCount: unit.photos.length,
  });
}

/**
 * What Bayut and dubizzle need besides (23 Nov 2026), as the server's rule
 * asks it: the board knows whether a token is saved and whether the card's
 * agent is linked, not to whom — so a linked agent stands in as user 0.
 * Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §8
 */
function bayutReadiness(unit: BoardUnit, board: Board): string[] {
  return bayutProblems(unit, {
    tokenSaved: (board.bayutConnection ?? "none") !== "none",
    locationId: unit.bayutLocation?.id ?? null,
    userId: unit.agent && board.bayutLinked?.[unit.agent.id] ? 0 : null,
  });
}

/** What this unit still needs for one portal: the portals' rule, then Bayut's own for Bayut and dubizzle. */
export function portalReadiness(unit: BoardUnit, board: Board, portal: PortalTarget): string[] {
  const problems = readiness(unit, board);
  return isBayutPortal(portal) ? [...problems, ...bayutReadiness(unit, board)] : problems;
}

/**
 * isPublished for one portal (final review, 25 Nov 2026): wanted there AND
 * ready for it — for Bayut and dubizzle, only once Bayut shows it live. My
 * board's "Live on Bayut" asks it for Bayut; isPublished asks it of each.
 * Spec: docs/superpowers/specs/2026-11-25-compact-sfs-board-design.md §4
 */
export function isPublishedOn(unit: BoardUnit, board: Board, portal: PortalTarget): boolean {
  const row = unit.portals[portal];
  if (!row?.wanted || portalReadiness(unit, board, portal).length > 0) return false;
  return !isBayutPortal(portal) || row.state === "live";
}

/**
 * Wanted on a portal AND ready for it: what Portals + social counts as live
 * (spec §5) — for Bayut and dubizzle, by Bayut's rule too (23 Nov 2026), and
 * only once Bayut shows the listing live (final review, 24 Nov 2026): sent,
 * pending, refused or failed is not live, and staff must not be told it is.
 * Property Finder keeps its meaning. The card and the S10 checklist are the
 * only callers; the feed, pocket listings and Property Finder never ask this.
 * A pocket unit is never on a portal: it counts once ready and shared privately
 * by a link that still works (pocket listings, 7 Nov 2026).
 * Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §11
 */
export function isPublished(unit: BoardUnit, board: Board): boolean {
  if (unit.pocket?.on) return readiness(unit, board).length === 0 && unit.pocket.shares.some((s) => s.active);
  return PORTAL_TARGETS.some((portal) => isPublishedOn(unit, board, portal));
}

export const POCKET_STAYS_OFF = "A pocket listing stays off the portals — turn Pocket off to publish it.";

/** "10:42, 7 Nov" in the business's own zone. */
function readAt(iso: string, timezone: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: timezone });
  return `${time}, ${dayOf(iso, timezone)}`;
}

/** "23 Nov" in the business's own zone. */
function dayOf(iso: string, timezone: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: timezone });
}

/** What one portal is doing with this unit, in staff's words. `now` is for Bayut's 24-hour guard. */
export function portalState(unit: BoardUnit, portal: PortalTarget, board: Board, timezone: string, now: number = Date.now()): string {
  if (isBayutPortal(portal)) return bayutState(unit, portal, board, timezone, now);
  const row = unit.portals[portal];
  if (!row.wanted) return row.state === "live" ? "Coming off Property Finder" : "Off";
  const problems = readiness(unit, board);
  if (problems.length > 0) return `Off the portals: ${problems[0]}`;
  return propertyFinderState(row, board, timezone);
}

/**
 * Property Finder, for a unit wanted there and ready (7 Nov 2026): first where
 * the business stands with Property Finder, then Property Finder's own answer.
 * Spec: docs/superpowers/specs/2026-11-07-property-finder-connection-design.md §6
 */
function propertyFinderState(row: BoardUnit["portals"]["property_finder"], board: Board, timezone: string): string {
  const connection = board.pfConnection ?? "none";
  if (connection === "none") return "Waiting for the Property Finder connection";
  if (connection === "key-refused") return "Property Finder refused the key — an admin can check it in Portal settings";
  if (connection === "check-failed") return "Property Finder could not be reached to check the key — an admin can check it again in Portal settings";
  if (connection === "waiting-format") return "Key saved — waiting for Property Finder's listing format";
  if (row.state === "live") return row.syncedAt ? `Live on Property Finder — updated ${readAt(row.syncedAt, timezone)}` : "Live on Property Finder";
  if (row.state === "refused") return `Property Finder refused it: ${row.message ?? "no reason given"}`;
  if (row.state === "failed") return "Could not reach Property Finder — trying again";
  return "Sending to Property Finder…";
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** The sync's words when Bayut took a portal down and its switch was turned off (spec §9 rule 9). */
const TAKEN_OFF = "Bayut took it off on ";
const BAYUT_ACCOUNT_OFF_LINE =
  "Bayut has switched off the company's account, so this is not showing. It comes back by itself when Bayut turns the account on.";
const BAYUT_ACCOUNT_OFF_WAITING = "Bayut has switched off the company's account. This is sent when Bayut turns the account on.";
const BAYUT_CONNECTION_REMOVED = "Bayut connection removed — listings already on Bayut stay until removed in Profolio";

/**
 * Bayut and dubizzle (23 Nov 2026): the first row of the table that applies.
 * A dubizzle line says dubizzle wherever it names where the listing is (on,
 * off, sent to); it says Bayut where it names Bayut itself — the one
 * connection and token both portals share, Bayut's checks and answers, and
 * reaching Bayut. After Disconnect a listing already on Bayut stays there, so
 * its line says so rather than "Coming off" or "Waiting" (ruling 2). A check
 * that could not reach Bayut is not a refused token: it says so, as Property
 * Finder's does. A draft with a publish behind it reads exactly as pending
 * (final review, 24 Nov 2026): the rule waits for it, never asks again, so the
 * card never says Nexus tries again (`bayutPublishAwaited`, shared with the rule).
 * Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §4, §8, §9, §11
 */
function bayutState(unit: BoardUnit, portal: BayutPortal, board: Board, timezone: string, now: number): string {
  const row = unit.portals[portal];
  const where = PORTAL_LABEL[portal];
  const connection = board.bayutConnection ?? "none";
  const awaited = bayutPublishAwaited(row);
  const onBayut = row.state === "live" || awaited;
  const bayutTookIt = !row.wanted && row.state === "unpublished" && !!row.message?.startsWith(TAKEN_OFF);
  // The whole account is off (31 Dec 2026): ticking again would do nothing. One that would not
  // come back (off-market, not ready) is plainly off; a refused one keeps Bayut's reason.
  if (connection === "account-off" && (row.wanted || bayutTookIt)) {
    const ready = !unit.pocket?.on && portalReadiness(unit, board, portal).length === 0;
    if (bayutTookIt) return ready ? BAYUT_ACCOUNT_OFF_LINE : "Off";
    if (ready && row.state !== "refused") return onBayut ? BAYUT_ACCOUNT_OFF_LINE : BAYUT_ACCOUNT_OFF_WAITING;
  }
  if (bayutTookIt) {
    return `Off — ${row.message}. Tick to publish again (uses credits).`;
  }
  if (!row.wanted && !onBayut && row.state !== "draft") return "Off";
  if (connection === "none" && onBayut) return BAYUT_CONNECTION_REMOVED;
  if (!row.wanted) return `Coming off ${where}`;
  const problems = portalReadiness(unit, board, portal);
  if (problems.length > 0) return `Off the portals: ${problems[0]}`;
  if (connection === "none") return "Waiting for the Bayut connection";
  if (connection === "token-refused") return "Bayut refused the token — an admin can check it in Portal settings";
  if (connection === "check-failed") return "Bayut could not be reached to check the token — an admin can check it again in Portal settings";
  // Bayut's permit check (10 Dec 2026): what differs from the DLD permit, and what to change.
  const permit = bayutPermitAdvice(row.permitComment);
  if (row.state === "refused") return `Bayut refused it: ${bayutRefusalLine(row.message)}${permit ? ` Permit check: ${permit}` : ""}`;
  if (awaited) {
    // A change Bayut refused while the listing waits (11 Dec 2026): said, not hidden behind "waiting".
    if (row.message) return `Waiting for Bayut, but Bayut refused the last change: ${bayutRefusalLine(row.message)}`;
    if (row.permitComment) return `Waiting for Bayut's permit check — ${row.permitComment}${permit ? `. ${permit}` : ""}`;
    return `Sent to ${where}${row.publishedAt ? ` ${dayOf(row.publishedAt, timezone)}` : ""} — waiting for Bayut to publish it`;
  }
  if (row.state === "live") {
    if (row.message) return `Live on ${where}, but Bayut refused the last change: ${bayutRefusalLine(row.message)}`;
    if (permit) return `Live on ${where}, but the permit check found: ${permit}`;
    return `Live on ${where}${row.syncedAt ? ` — checked ${readAt(row.syncedAt, timezone)}` : ""}. Edit it here, not in Profolio.`;
  }
  if (row.state === "failed") return "Could not reach Bayut — trying again";
  const asked = row.publishedAt ? Date.parse(row.publishedAt) : Number.NaN;
  if (now - asked < DAY_MS) return `Published less than a day ago — Nexus tries again ${readAt(new Date(asked + DAY_MS).toISOString(), timezone)}`;
  return `Sending to ${where}…`;
}

/**
 * What a switch asks before it goes on: Bayut and dubizzle spend SFS's Bayut
 * credits, and a unit already listed through Profolio would be listed twice.
 * Null for a portal that asks nothing.
 * Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §11
 */
export function switchOnConfirm(portal: PortalTarget): string | null {
  if (!isBayutPortal(portal)) return null;
  // Bayut and dubizzle go on together since 7 Dec 2026 (the server switches both on).
  return "This lists the unit on Bayut and dubizzle together, using Bayut credits from SFS's account. If it is already on Bayut or dubizzle through Profolio, remove it there first.";
}

const WARN = /^(Off the portals|Property Finder refused|Bayut refused|Bayut could not)|, but Bayut refused/;

/** The step the portals need first (7 Dec 2026): a card may be advertised from Listing & ads. */
export const LISTING_STEP = "S9";

/**
 * Whether the Portals box offers "Move to Listing & ads" (7 Dec 2026): the card
 * is not on Listing & ads or Portals + social yet, and the move itself would be
 * allowed (its permit is in order). Staff could not tell how to get a ready
 * card there, so its Bayut switch stayed greyed out.
 */
export function offersListingMove(unit: BoardUnit, today: string): boolean {
  if (unit.step === "S9" || unit.step === "S10") return false;
  return moveProblem(unit, LISTING_STEP, today) === null;
}

const ON_LISTING_STEP = "the card on Listing & ads or Portals + social";

/**
 * Whether the Portals box offers "List on Bayut & dubizzle" (owner, 7 Dec 2026:
 * "make it automatically list on Bayut and dubizzle when my staff list through
 * Nexus"): Bayut is connected, the card is not from Bayut or kept off the
 * portals, it is not on both yet, and all it lacks for them is Listing & ads —
 * a move that is allowed. One tap moves it there and switches both on.
 */
export function offersBayutListing(unit: BoardUnit, board: Board): boolean {
  if ((board.bayutConnection ?? "none") === "none") return false;
  if (unit.bayutImport != null || unit.pocket?.on === true) return false;
  if (unit.portals.bayut.wanted && unit.portals.dubizzle.wanted) return false;
  if (portalReadiness(unit, board, "bayut").some((need) => need !== ON_LISTING_STEP)) return false;
  return unit.step === "S9" || unit.step === "S10" || offersListingMove(unit, board.today);
}

export function PortalsSection({
  unit,
  board,
  canEdit,
  timezone,
  now,
  onSwitch,
  onMoveToListing,
  onListOnBayut,
}: {
  unit: BoardUnit;
  board: Board;
  canEdit: boolean;
  timezone: string;
  /** The board's clock, for Bayut's 24-hour guard. */
  now?: number;
  onSwitch: (portal: PortalTarget, wanted: boolean) => void;
  /** Moves the card to Listing & ads; no button without it. */
  onMoveToListing?: () => void;
  /** Moves the card to Listing & ads if needed and switches Bayut and dubizzle on; no button without it. */
  onListOnBayut?: () => void;
}) {
  const problems = readiness(unit, board);
  const bayutNeeds = bayutReadiness(unit, board);
  const pocket = unit.pocket?.on === true;
  // A pocket unit's switches are locked off; the Pocket section says what it needs.
  const sentence = pocket ? POCKET_STAYS_OFF : portalProblemSentence(problems);
  // A card brought in from Bayut is on Bayut already (5 Dec 2026): only Property Finder is offered here.
  const broughtIn = unit.bayutImport != null;
  const bayutSentence = pocket || broughtIn ? null : portalProblemSentence(bayutNeeds, "Before it can go on Bayut and dubizzle");
  const targets = broughtIn ? PORTAL_TARGETS.filter((p) => p === "property_finder") : PORTAL_TARGETS;
  return (
    <section className="wf-window-part">
      <h3>Portals</h3>
      {broughtIn ? <p className="wf-board-empty">Bayut and dubizzle: this listing came from Bayut — see From Bayut above.</p> : null}
      <ul className="wf-board-portals">
        {targets.map((portal) => {
          const wanted = unit.portals[portal].wanted;
          const state = portalState(unit, portal, board, timezone, now);
          return (
            <li key={portal} className="wf-board-portal">
              <label className="wf-board-flag">
                <input
                  type="checkbox"
                  role="switch"
                  checked={wanted}
                  disabled={!canEdit || (!wanted && (pocket || portalReadiness(unit, board, portal).length > 0))}
                  onChange={(e) => {
                    const on = e.target.checked;
                    const ask = on ? switchOnConfirm(portal) : null;
                    if (ask && !window.confirm(ask)) return;
                    onSwitch(portal, on);
                  }}
                />{" "}
                {PORTAL_LABEL[portal]}
              </label>
              <span className={`wf-board-portal-state${WARN.test(state) ? " wf-board-portal-warn" : ""}`}>{state}</span>
            </li>
          );
        })}
      </ul>
      {sentence ? <p className="wf-board-portal-needs">{sentence}</p> : null}
      {bayutSentence ? <p className="wf-board-portal-needs">{bayutSentence}</p> : null}
      {onListOnBayut && canEdit && offersBayutListing(unit, board) ? (
        <button
          type="button"
          className="kit-pill"
          onClick={() => {
            const ask = switchOnConfirm("bayut");
            if (ask && !window.confirm(ask)) return;
            onListOnBayut();
          }}
        >
          List on Bayut &amp; dubizzle
        </button>
      ) : onMoveToListing && canEdit && !pocket && offersListingMove(unit, board.today) ? (
        <button type="button" className="kit-pill" onClick={onMoveToListing}>
          Move to Listing &amp; ads
        </button>
      ) : null}
    </section>
  );
}
