import type { StaffActKind } from "@nexus/shared";

/** Line drawings on a 24 by 24 grid, in the same hand as the AI team's (../ai-team/icons.tsx). */
const CHAT = ["M4 5.5h16v10h-9.5L6.5 19v-3.5H4z"];
const HOUSE = ["M3.8 11.6 12 4.8l8.2 6.8", "M6 10.2V19.5h12v-9.3", "M10 19.5v-5h4v5"];
const PAPER = ["M7 3.5h6.8L17.5 7.3V20.5H7z", "M13.8 3.5v3.8h3.7", "M10 12h4.6M10 15.5h4.6"];
const LINK = ["M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 1 0 13 5.3l-1 1", "M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 1 0 11 18.7l1-1"];
const PATHS = {
  reply: [...CHAT, "M8 9h8M8 12h5"],
  note: ["M4.5 19.5h15", "m6 15.5.8-3.4 8.4-8.4 2.6 2.6-8.4 8.4z"],
  chat: ["M4 8h13m-3.4-3.4L17 8l-3.4 3.4", "M20 16H7m3.4-3.4L7 16l3.4 3.4"],
  task: ["M4.5 4.5h15v15h-15z", "m8.3 12.2 2.6 2.6 4.9-5.4"],
  call: ["M6 4h3.4l1.5 4-2 1.4a11 11 0 0 0 5.7 5.7l1.4-2 4 1.5V18a2 2 0 0 1-2.2 2A15.5 15.5 0 0 1 4 6.2 2 2 0 0 1 6 4z"],
  booking: ["M4.5 6h15v13.5h-15z", "M4.5 10.2h15M8.5 3.8V7M15.5 3.8V7"],
  campaign: ["M4 10v4h3l8.5 4.6V5.4L7 10z", "M18.5 9.4a3.7 3.7 0 0 1 0 5.2"],
  team: ["M3.5 5h11v7.5H8L5.5 15v-2.5h-2z", "M10.5 15.5h5.6l2.6 2.7v-2.7h1.8V9h-3"],
  listing: HOUSE,
  photo: ["M4 7.5h4L9.6 5h4.8L16 7.5h4v11H4z", "M12 9.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z"],
  portal: ["M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z", "M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z"],
  document: PAPER,
  pocket: LINK,
  proposal: ["M4 5h16v11H4z", "M8 12.5V10M12 12.5V7.8M16 12.5V9.2M12 16v4M8.5 20h7"],
  agreement: [...PAPER.slice(0, 2), "M9.8 15.8c1.2-2.4 2-2.4 2.3 0 .8-1.2 1.6-1.2 2.6 0"],
  file: ["M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.2h8A1.5 1.5 0 0 1 20.5 9.2v8.3A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"],
  customer: ["M10 4.5a3.7 3.7 0 1 0 0 7.4 3.7 3.7 0 0 0 0-7.4z", "M3.5 19.5c.5-3.6 3-5.4 6.5-5.4 1.4 0 2.6.3 3.6.8", "M17.5 13.5v6M14.5 16.5h6"],
  connected: LINK,
  // The accounts.
  whatsapp: ["M12 3.8a8.2 8.2 0 0 0-7 12.4L3.8 20.2l4.1-1.1A8.2 8.2 0 1 0 12 3.8z", "M9 8.3c-1 1.8.2 4 1.6 5.2s3.4 2 4.6.8l-1.7-1.6-1.1.6c-.9-.4-1.5-1-1.9-1.9l.6-1z"],
  mail: ["M3.8 6h16.4v12H3.8z", "m4.2 6.6 7.8 6 7.8-6"],
  facebook: ["M14 20.5v-7h2.6l.4-3H14V8.8c0-.9.4-1.5 1.6-1.5H17V4.6c-3.6-.6-5.8.7-5.8 3.8v2.1H8.6v3h2.6v7"],
  instagram: ["M8 4h8a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z", "M12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2zM16.7 7.3h.01"],
} satisfies Record<StaffActKind | "whatsapp" | "mail" | "facebook" | "instagram", string[]>;
export type StaffIconKey = keyof typeof PATHS;

export function StaffIcon({ icon, size = 18 }: { icon: StaffIconKey; size?: number }) {
  return (
    <svg className="ait-ico" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      {PATHS[icon].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** The app a reply went through, or the kind of work it was. */
export const iconOf = (kind: StaffActKind, channel: string | null): StaffIconKey =>
  kind !== "reply" ? kind : channel === "whatsapp" ? "whatsapp" : channel === "email" ? "mail" : channel === "facebook" || channel === "instagram" ? channel : "reply";
export const providerIcon = (provider: string): StaffIconKey =>
  provider === "whatsapp" || provider === "facebook" || provider === "instagram" ? provider : provider === "gmail" || provider === "imap" ? "mail" : "connected";

/** How an account or a person stands. Always beside its word. */
export function Mark({ mark }: { mark: "good" | "warn" | "bad" | "none" }) {
  return (
    <svg className={`stf-mark is-${mark}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      {mark === "good" ? <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM4.9 8.2l2.1 2.2 4.1-4.6" /> : null}
      {mark === "warn" ? <path d="M8 1.8 15 14H1zM8 6.2v3.6M8 11.9h.01" /> : null}
      {mark === "bad" ? <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6" /> : null}
      {mark === "none" ? <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM5 8h6" /> : null}
    </svg>
  );
}
