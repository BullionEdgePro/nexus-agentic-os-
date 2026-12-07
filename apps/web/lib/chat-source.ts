import type { ConversationSource, ConversationSourceKind, CustomerChip } from "@nexus/shared";

/**
 * Where a chat came from, in words (5 Dec 2026).
 *
 * The owner: "add the tab also where we can find out where is that came from
 * facebook, email, whatsapp etc be smart on it". The server works the source
 * out (packages/db conversations.ts); this names it for the "Came from"
 * filter and the tag on each row. Most specific first, the order the filter
 * lists them in.
 */
export const SOURCE_KINDS: ConversationSourceKind[] = [
  "bayut",
  "dubizzle",
  "property_finder",
  "ad",
  "campaign",
  "staff_link",
  "staff_number",
  "whatsapp",
  "facebook",
  "instagram",
  "email",
];

const LABELS: Record<ConversationSourceKind, string> = {
  bayut: "Bayut",
  dubizzle: "dubizzle",
  property_finder: "Property Finder",
  ad: "Facebook / Instagram ad",
  campaign: "Reply to a campaign",
  staff_link: "A staff member's link",
  staff_number: "A staff member's own number",
  whatsapp: "WhatsApp",
  facebook: "Facebook Messenger",
  instagram: "Instagram",
  email: "Email",
};

export function sourceLabel(kind: ConversationSourceKind): string {
  return LABELS[kind] ?? kind;
}

/**
 * The short tag on a chat row, or null when the channel icon already says it
 * all (a plain WhatsApp, Messenger, Instagram or email chat).
 */
export function sourceTag(source: ConversationSource | undefined | null): string | null {
  if (!source) return null;
  const detail = source.detail?.trim() || null;
  switch (source.kind) {
    case "bayut":
    case "dubizzle":
    case "property_finder":
      return detail ? `${LABELS[source.kind]} · ${detail}` : LABELS[source.kind];
    case "ad":
      return detail ? `Ad · ${detail}` : "Ad";
    case "campaign":
      return detail ? `Campaign · ${detail}` : "Campaign";
    case "staff_link":
      return detail ? `${detail}'s link` : "A staff link";
    case "staff_number":
      return detail ? `${detail}'s number` : "A staff number";
    default:
      return null;
  }
}

/**
 * The Customers tab's chips (7 Dec 2026), in the order they show. Every source
 * falls into exactly one; "Direct" is a staff number, plain WhatsApp,
 * Messenger, Instagram or email.
 */
export const CUSTOMER_CHIPS: Array<{ chip: CustomerChip; label: string }> = [
  { chip: "bayut", label: "Bayut" },
  { chip: "dubizzle", label: "dubizzle" },
  { chip: "property_finder", label: "Property Finder" },
  { chip: "ad", label: "Meta ads" },
  { chip: "campaign", label: "Campaign" },
  { chip: "staff_link", label: "Staff link" },
  { chip: "direct", label: "Direct" },
];

export function chipFor(kind: ConversationSourceKind): CustomerChip {
  switch (kind) {
    case "bayut":
    case "dubizzle":
    case "property_finder":
    case "ad":
    case "campaign":
    case "staff_link":
      return kind;
    default:
      return "direct";
  }
}
