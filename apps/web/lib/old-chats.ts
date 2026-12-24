import type { SocialConnection, WhatsAppHistoryStatus } from "@/lib/api";

/**
 * What to say about chats and mail from before something was connected (24 Dec
 * 2026). One place, because the person's own Connections, the admin's Team
 * list and Staff activity all say it, and must say the same.
 */
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dubai" });
export const dayOf = (iso: string): string => DAY.format(new Date(iso));
const count = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/**
 * in: they are here (or there were none). coming: on their way. part: WhatsApp
 * stopped halfway. none: not here. The last two change only by connecting again.
 */
export interface PastChatsSaid {
  state: "in" | "coming" | "part" | "none";
  text: string;
}

export function pastChatsSaid(status: WhatsAppHistoryStatus | null): PastChatsSaid {
  if (!status) return { state: "none", text: "Chats from before this number was connected are not in Nexus." };
  const amount = `${count(status.imported, "message")} in ${count(status.chats, "chat")}`;
  const back = status.oldest ? `, back to ${dayOf(status.oldest)}` : "";
  // From an earlier connection of the same number.
  const before = status.imported > 0 ? ` ${amount}${back}, are here from before.` : "";
  switch (status.state) {
    case "done":
      return { state: "in", text: status.imported > 0 ? `Past chats are in: ${amount}${back}.` : "WhatsApp had no past chats to send." };
    case "importing":
      return status.stalled
        ? { state: "part", text: `WhatsApp sent only part of the past chats (${status.progress}%): ${amount}${back}.` }
        : { state: "coming", text: `Past chats are coming in: ${status.progress}%, ${amount} so far.` };
    case "requested":
      return status.stalled
        ? {
            state: "none",
            text: `WhatsApp was asked for the past chats${status.requestedAt ? ` on ${dayOf(status.requestedAt)}` : ""} and sent none.${before}`,
          }
        : { state: "coming", text: "WhatsApp was asked for the past chats. They usually start to arrive within a few minutes." };
    case "declined":
      return { state: "none", text: `Chat history sharing was switched off when this number was connected, so WhatsApp sent none.${before}` };
    default:
      return { state: "none", text: `WhatsApp refused to send the past chats. It sends them once, within 24 hours of connecting.${before}` };
  }
}

/** Old mail, or old Facebook and Instagram messages. Null before the first read. */
export function broughtInSaid(brought: SocialConnection["broughtIn"], one: "email" | "message"): string | null {
  if (!brought) return null;
  if (brought.messages === 0) return brought.done ? `No old ${one}s to bring in.` : `Looking through the old ${one}s.`;
  const back = brought.oldest ? `, back to ${dayOf(brought.oldest)}` : "";
  const amount = count(brought.messages, `old ${one}`);
  return brought.done ? `${amount}${back}.` : `${amount} so far${back}. Still reading.`;
}
