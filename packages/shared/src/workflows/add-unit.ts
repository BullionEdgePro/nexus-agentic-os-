/**
 * The rules behind the two-step "Add unit" form and the Clients tab
 * (SFS staff CRM piece 3, 7 Dec 2026). The form and the server use the same
 * functions, so "What's still missing" never disagrees with what Save does.
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §3
 */
import type { BoardUnit } from "./board.js";
import { portalProblems, type ListingContext } from "../portals/listing.js";
import { bayutProblems, type BayutContext } from "../portals/bayut-listing.js";

/**
 * An owner's mobile as WhatsApp keys it: digits with the country code. A UAE
 * number typed the local way ("050 123 4567", "50 123 4567") gains 971; "+" and
 * a leading "00" are dropped. Null when it cannot be a mobile.
 */
export function ownerWaId(raw: string): string | null {
  let digits = (raw ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (/^05\d{8}$/.test(digits)) digits = `971${digits.slice(1)}`;
  else if (/^5\d{8}$/.test(digits)) digits = `971${digits}`;
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

/** What "What's still missing" reads from the form (or a saved draft). */
export type ListingFacts = Pick<
  BoardUnit,
  | "purpose"
  | "priceAed"
  | "propertyType"
  | "bedrooms"
  | "bathrooms"
  | "sizeSqft"
  | "title"
  | "description"
  | "community"
  | "formASignedOn"
  | "permitNumber"
  | "permitExpiresOn"
  | "agent"
>;

/**
 * What the unit still needs before Bayut, judged as if the card were already on
 * Listing & ads: a draft waits on Classify unit, and "Save and list" takes it
 * straight to Listing & ads, so that step itself is never "missing".
 */
export function listingMissing(facts: ListingFacts, ctx: ListingContext, bayut: BayutContext): string[] {
  const asListed = { ...facts, step: "S9" } as BoardUnit;
  return [...portalProblems(asListed, ctx), ...bayutProblems(asListed, bayut)];
}

/** Tags offered first on Customers and Clients; any other text is allowed too. Urgent and To do feed Needs attention. */
export const QUICK_TAGS = ["Urgent", "To do", "Call back", "Viewing booked", "Hot", "Not interested"] as const;

export type UnitChip = "Draft" | "Sending to Bayut" | "Live on Bayut" | "Refused" | "Let" | "Sold" | "Withdrawn";

/** A unit's status on the Clients tab: closed first, then Bayut's last answer. */
export function unitStatusChip(u: { closedReason: string | null; bayutWanted: boolean; bayutState: string | null }): UnitChip {
  if (u.closedReason === "let") return "Let";
  if (u.closedReason === "sold") return "Sold";
  if (u.closedReason) return "Withdrawn";
  if (u.bayutState === "live") return "Live on Bayut";
  if (u.bayutState === "refused") return "Refused";
  if (u.bayutWanted) return "Sending to Bayut";
  return "Draft";
}

const key = (tag: string) => tag.trim().toLowerCase();

/**
 * A person's tags live on their chats in this business (spec §3d). Setting a
 * person's tags to `wanted`: a tag no longer wanted leaves every chat; a wanted
 * tag no chat carries yet goes on the latest chat. Each chat's new list is
 * returned, in the order given; tags already present keep their spelling.
 */
export function personTagsAfter(
  chats: { id: string; tags: string[] }[],
  latestId: string,
  wanted: string[]
): { id: string; tags: string[] }[] {
  const wantedKeys = new Set(wanted.map(key));
  const kept = chats.map((c) => ({ id: c.id, tags: c.tags.filter((t) => wantedKeys.has(key(t))) }));
  const present = new Set(kept.flatMap((c) => c.tags.map(key)));
  const added: string[] = [];
  for (const tag of wanted) {
    const t = tag.trim();
    if (t && !present.has(key(t))) {
      added.push(t);
      present.add(key(t));
    }
  }
  return kept.map((c) => (c.id === latestId ? { id: c.id, tags: [...c.tags, ...added] } : c));
}
