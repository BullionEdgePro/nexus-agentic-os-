/**
 * A listing live on Bayut or dubizzle, as everyone at the business sees it
 * (8 Dec 2026). The owner: "make the bayut tab bayut/duzbizzle so all staff can
 * seen it all live lising in both website".
 *
 * Only what the portals show anyway: never the owner, the notes or the card's
 * own reference (which names the unit number). `canOpen` says whether the card
 * opens for this viewer: the one who lists it, or an admin.
 */
export type LiveListing = {
  unitId: string;
  canOpen: boolean;
  /** "bayut": brought in from Bayut; "nexus": made in Nexus and sent. */
  source: "bayut" | "nexus";
  title: string | null;
  /** The reference Bayut and dubizzle show (e.g. "SFS-D3197111"). */
  reference: string | null;
  propertyType: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sizeSqft: number | null;
  purpose: "rent" | "sale";
  priceAed: number | null;
  /** Building, sub-community, community: the parts that are set. */
  place: string | null;
  agentName: string | null;
  permitNumber: string | null;
  onBayut: boolean;
  onDubizzle: boolean;
  /** A public image address, or null. */
  cover: string | null;
  updatedAt: string;
};
