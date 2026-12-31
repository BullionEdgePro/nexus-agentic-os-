import { BAYUT_PORTALS, type BayutPortal } from "./bayut-listing.js";

/**
 * Bayut and dubizzle sync (23 Nov 2026): what to do next for one unit.
 *
 * Pure. `should.portals` is the portals wanted AND ready, decided when the job
 * runs, never stored. What Bayut holds is described by its property reference,
 * a fingerprint of the listing as last sent, and each portal's last answer. A
 * publish costs credits, so it is asked once and then waited for, a refusal
 * waits for the listing to change, and no portal is published twice in 24 hours.
 * Rule 9 (a portal Bayut took down is switched off) belongs to the job, not here.
 *
 * Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §9
 */

export type BayutState = "draft" | "pending" | "live" | "unpublished" | "refused" | "failed";

export type BayutRemote = {
  ref: string | null;
  fingerprint: string | null;
  portals: Record<BayutPortal, { state: BayutState | null; publishedAt: string | null }>;
};

export type BayutStep =
  | { kind: "create" }
  | { kind: "update" }
  /**
   * `add`: the listing is live or waiting on the other portal, so this one goes on with its own
   * call — Bayut takes the portals list only when a listing is published (7 Dec 2026).
   */
  | { kind: "publish"; portals: BayutPortal[]; add?: true }
  | { kind: "remove"; portals: BayutPortal[] };

/**
 * Where a business stands with Bayut, for the board. "check-failed": Bayut could not be reached,
 * not a refusal. "account-off": Bayut itself switched the company's account off (31 Dec 2026).
 */
export type BayutConnection = "none" | "token-refused" | "check-failed" | "account-off" | "connected";

/** How the settings' check error starts when Bayut switched the account off; Bayut's words follow. */
export const BAYUT_ACCOUNT_OFF = "Bayut has switched off the account";

/** Shown to everyone, on the board and on My properties, while Bayut keeps the company's account off (31 Dec 2026). */
export const BAYUT_ACCOUNT_OFF_WARNING =
  "Bayut has switched off the company's account, so nothing is showing on Bayut or dubizzle, and changes made here cannot reach them. An admin needs to contact Bayut. Nexus tries again every 2 minutes, and the listings come back by themselves.";

/**
 * Bayut's answer to every call while an account is off (SFS, 30 Dec 2026: "Your account is
 * downgraded or no longer exists."). It is about the account, not the listing or the token.
 */
export const saysBayutAccountOff = (message: string): boolean => /\baccount is downgraded\b/i.test(message);

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A publish was asked and Bayut has not made it live: `pending`, or a `draft`
 * with a publish behind it (Bayut showed a listing it had, or was asked to
 * publish, as a draft). Waited for, never asked again (rule 7) — the rule and
 * the card both ask this, so the card never promises a publish the rule does
 * not make (final review, 24 Nov 2026).
 */
export function bayutPublishAwaited(portal: { state: string | null; publishedAt: string | null }): boolean {
  return portal.state === "pending" || (portal.state === "draft" && portal.publishedAt !== null);
}

/**
 * What a refused publish means (SFS's live account, 7 Dec 2026). On an
 * Exposure-based plan Bayut's publish carries dubizzle with it: asking for both
 * is refused "unavailable to agencies on an Exposure-based plan", so Bayut alone
 * is asked again; adding a portal that is already on is refused "already
 * exists", which means it is on. Null: a real refusal, kept with Bayut's words.
 */
export function bayutPublishRefusal(
  step: { portals: BayutPortal[]; add?: true },
  message: string
): "attached" | { retry: BayutPortal[] } | null {
  if (step.add && /already exists/i.test(message)) return "attached";
  if (!step.add && step.portals.length > 1 && step.portals.includes("bayut") && /exposure-based plan/i.test(message)) {
    return { retry: ["bayut"] };
  }
  return null;
}

export function bayutNextSteps(
  should: { portals: BayutPortal[]; fingerprint: string | null },
  remote: BayutRemote,
  now: Date,
): BayutStep[] {
  const steps: BayutStep[] = [];
  const wanted = BAYUT_PORTALS.filter((p) => should.portals.includes(p));

  // 1. Anything Bayut may still advertise (or is checking) that is no longer wanted comes off.
  if (remote.ref) {
    const remove = BAYUT_PORTALS.filter((p) => {
      const state = remote.portals[p].state;
      return !wanted.includes(p) && state !== null && state !== "unpublished";
    });
    if (remove.length) steps.push({ kind: "remove", portals: remove });
  }

  // 2. Nothing should be live: only step 1.
  if (wanted.length === 0) return steps;

  const changed = should.fingerprint !== remote.fingerprint;
  const sendable = (p: BayutPortal): boolean => {
    const { state, publishedAt } = remote.portals[p];
    // 8. Credit guard: never published twice within 24 hours.
    if (publishedAt && now.getTime() - Date.parse(publishedAt) < DAY_MS) return false;
    // 7. Pending, and a draft that has a publish behind it, are waited for.
    if (bayutPublishAwaited(remote.portals[p])) return false;
    // A draft never published is ready.
    if (state === null || state === "unpublished" || state === "failed" || state === "draft") return true;
    // 3. A refusal waits for the listing to change.
    if (state === "refused") return changed;
    return false; // live
  };
  const toPublish = wanted.filter(sendable);

  if (!remote.ref) {
    // 4. Never sent: create, then publish where wanted.
    steps.push({ kind: "create" });
    if (toPublish.length) steps.push({ kind: "publish", portals: toPublish });
    return steps;
  }

  // 5 / 6. Sent before: update when the listing changed, then publish what is not live or waiting.
  if (changed) steps.push({ kind: "update" });
  if (!toPublish.length) return steps;
  // The other portal is live or waiting on Bayut: this one is added with its own call (Bayut
  // answers "The selected product already exists" to the list then — GOLF GRAND, 7 Dec 2026).
  const onTheOther = BAYUT_PORTALS.some(
    (p) => !toPublish.includes(p) && (remote.portals[p].state === "live" || bayutPublishAwaited(remote.portals[p]))
  );
  if (onTheOther) for (const p of toPublish) steps.push({ kind: "publish", portals: [p], add: true });
  else steps.push({ kind: "publish", portals: toPublish });
  return steps;
}
