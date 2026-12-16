/**
 * Proposals (16 Dec 2026): the units offered to a deal, sent to the client in
 * one private link that also prints as a PDF. The shapes both sides share.
 * Spec: docs/superpowers/specs/2026-12-16-proposals-design.md
 */

/** How long a proposal link works. */
export const PROPOSAL_DAYS = 30;
/** At most this many units in one proposal. */
export const PROPOSAL_MAX_UNITS = 20;
/** The dirham is pegged to the US dollar, so a USD figure is exact, not an estimate. */
export const AED_PER_USD = 3.6725;

export const PROPOSAL_CURRENCIES = ["AED", "USD"] as const;
export type ProposalCurrency = (typeof PROPOSAL_CURRENCIES)[number];
export const PROPOSAL_LANGUAGES = ["en", "ar"] as const;
export type ProposalLanguage = (typeof PROPOSAL_LANGUAGES)[number];

/** A proposal as the deal window lists it. */
export type DealProposal = {
  id: string;
  dealId: string;
  unitIds: string[];
  currency: ProposalCurrency;
  language: ProposalLanguage;
  showPrice: boolean;
  sharedBy: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  firstViewedAt: string | null;
  lastViewedAt: string | null;
  viewCount: number;
  interestedUnitIds: string[];
  active: boolean;
};

/** One unit on the client's page: what the portals show, never the owner, notes or the card's reference. */
export type ProposalUnit = {
  unitId: string;
  title: string;
  description: string | null;
  purpose: "rent" | "sale";
  /** Null when the agent chose not to show prices. */
  priceAed: number | null;
  propertyType: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sizeSqft: number | null;
  furnishing: string | null;
  community: string | null;
  subCommunity: string | null;
  amenities: string[];
  availableFrom: string | null;
  /** A public address (from Bayut), or "<unitId>/<photoId>" served through the link. */
  photos: string[];
  permitNumber: string | null;
  agent: { name: string; brn: string | null };
};

export type ProposalView = {
  businessName: string;
  recipientFirstName: string | null;
  currency: ProposalCurrency;
  language: ProposalLanguage;
  orn: string | null;
  /** The buyer's own agent: who they talk to, and who hears of their interest. */
  contact: { name: string; firstName: string; whatsapp: string | null };
  expiresAt: string;
  units: ProposalUnit[];
  interestedUnitIds: string[];
};

/** "AED 1,000,000" or "USD 272,294": the price in the proposal's currency, whole units. */
export function proposalPrice(priceAed: number, currency: ProposalCurrency): string {
  const amount = currency === "USD" ? priceAed / AED_PER_USD : priceAed;
  return `${currency} ${Math.round(amount).toLocaleString("en-US")}`;
}

/** The WhatsApp message that carries the link, in the page's language. */
export function proposalMessage(p: {
  firstName: string | null;
  count: number;
  url: string;
  agentFirstName: string | null;
  businessName: string;
  language: ProposalLanguage;
}): string {
  const from = p.agentFirstName ? `${p.agentFirstName}, ${p.businessName}` : p.businessName;
  if (p.language === "ar") {
    const hi = p.firstName ? `مرحباً ${p.firstName}، ` : "مرحباً، ";
    const what = p.count === 1 ? "هذا عقار اخترته لك" : `هذه ${p.count} عقارات اخترتها لك`;
    return `${hi}${what}: ${p.url} — ${from}`;
  }
  const hi = p.firstName ? `Hi ${p.firstName},` : "Hi,";
  const what = p.count === 1 ? "here is a property I picked for you" : `here are ${p.count} properties I picked for you`;
  return `${hi} ${what}: ${p.url} — ${from}`;
}

export type ProposalOptions = {
  unitIds?: string[];
  currency: ProposalCurrency;
  language: ProposalLanguage;
  showPrice: boolean;
};

const UNIT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the send form may ask: currency, language, show price, and which offered units (all when left out). */
export function parseProposalOptions(raw: Record<string, unknown>): { options: ProposalOptions } | { error: string } {
  const currency = raw.currency ?? "AED";
  if (!PROPOSAL_CURRENCIES.includes(currency as ProposalCurrency)) return { error: "Currency must be AED or USD." };
  const language = raw.language ?? "en";
  if (!PROPOSAL_LANGUAGES.includes(language as ProposalLanguage)) return { error: "Language must be en or ar." };
  const showPrice = raw.showPrice ?? true;
  if (typeof showPrice !== "boolean") return { error: "showPrice must be true or false." };
  const options: ProposalOptions = { currency: currency as ProposalCurrency, language: language as ProposalLanguage, showPrice };
  if (raw.unitIds !== undefined) {
    const ids = raw.unitIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > PROPOSAL_MAX_UNITS || !ids.every((u) => typeof u === "string" && UNIT_ID.test(u))) {
      return { error: `Pick 1 to ${PROPOSAL_MAX_UNITS} units.` };
    }
    options.unitIds = [...new Set(ids as string[])];
  }
  return { options };
}
