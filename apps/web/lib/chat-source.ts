import type { ConversationSource, ConversationSourceKind } from "@nexus/shared";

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
