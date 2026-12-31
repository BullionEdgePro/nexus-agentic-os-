import { BAYUT_ACCOUNT_OFF, saysBayutAccountOff } from "@nexus/shared";
import type { BayutAnswer } from "./bayut.js";

/**
 * The Bayut token check's words (24 Nov 2026), shared by Portal settings' Save
 * and check / Check again and by the sync, which checks a token again by itself
 * when the last check could not reach Bayut (final review I6). A check is good
 * only when Bayut names the agency the token belongs to: the first without a
 * parent, else the first. Its words are the ones the board reads: "Could not
 * reach Bayut: …" is check-failed, anything else a refused token. The token is
 * blanked out of Bayut's words, even if Bayut echoes it.
 *
 * Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §4, §10, §12, §14
 */

export type BayutCheck = { checkError: string | null; agencyId: number | null; agencyName: string | null };

export const BAYUT_NO_AGENCY = "Bayut answered without an agency";

/** Where the Bayut users a good check read are kept, for the agent links. */
export const bayutUsersKey = (organizationId: string) => `bayut-users:${organizationId}`;

const blanked = (message: string, token: string) => (token ? message.split(token).join("•••") : message);

/**
 * What an admin's check records while Bayut has the account off (31 Dec 2026):
 * the token passing, or any answer but a refused token, does not say the account
 * is back. Only the sync clears it, once it can read the listings, so that it
 * reads what Bayut holds before it sends or takes off anything.
 */
export function stillAccountOff(before: string | null, answer: BayutAnswer<unknown>, check: BayutCheck): BayutCheck {
  if (!before?.startsWith(BAYUT_ACCOUNT_OFF) || refusesTheToken(answer)) return check;
  return { ...check, checkError: before };
}

/** The token itself is refused: the one answer that is not about the account being off. */
export const refusesTheToken = (answer: BayutAnswer<unknown>): boolean =>
  !answer.ok && answer.kind === "token-refused" && !saysBayutAccountOff(answer.message);

/** What Bayut's answer to `GET /agencies` says of the token. */
export function bayutCheckOf(answer: BayutAnswer<{ id: number; parentId: number | null; name: string }[]>, token: string): BayutCheck {
  if (!answer.ok) {
    const message = blanked(answer.message, token);
    if (saysBayutAccountOff(message)) return { checkError: `${BAYUT_ACCOUNT_OFF}: ${message}`, agencyId: null, agencyName: null };
    const checkError =
      answer.kind === "token-refused" || answer.kind === "refused" ? `Bayut refused the token: ${message}` : `Could not reach Bayut: ${message}`;
    return { checkError, agencyId: null, agencyName: null };
  }
  const agency = answer.data.find((a) => a.parentId === null) ?? answer.data[0];
  if (!agency) return { checkError: BAYUT_NO_AGENCY, agencyId: null, agencyName: null };
  return { checkError: null, agencyId: agency.id, agencyName: agency.name || null };
}
