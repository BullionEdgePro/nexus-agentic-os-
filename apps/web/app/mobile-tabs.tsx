"use client";

import { usePathname } from "next/navigation";
import { TeamChatBadge } from "./team-chat-alerts";
import "./mobile-tabs.css";
import { toneOf } from "@/lib/nav";

/**
 * A staff member's phone (24 Oct 2026, Focus workspace): four tabs at the
 * bottom, where a thumb reaches — the queue, the team, promises, and home.
 * Shown under 760px only; the sidebar is still there for everything else.
 */
const TABS = [
  { href: "/inbox", label: "Queue", d: "M4 5h16v11H8l-4 4V5Z" },
  {
    href: "/deck/team-chat",
    label: "Team",
    d: "M17 9h2a2 2 0 0 1 2 2v8l-3-2h-6a2 2 0 0 1-2-2v-1M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7l-4 3V5Z",
  },
  { href: "/deck/tasks", label: "Follow-ups", d: "m9 11 3 3 8-8M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11" },
  // "Today", with a house (27 Nov 2026, staff-first piece 6): it opens My Day —
  // labelled "Me" with a person, it read as a profile page.
  { href: "/", label: "Today", d: "M4 11 12 4l8 7M6 10v9a1 1 0 0 0 1 1h3.5v-5.5h3V20H17a1 1 0 0 0 1-1v-9" },
];

/**
 * The admin's phone (30 Nov 2026, compact admin inbox piece 3): the same four
 * tabs in place of the whole dock, which ran off the screen — the inbox, the
 * team, what needs attention, and the overview. The Menu has every other page.
 */
const ADMIN_TABS = [
  { href: "/inbox", label: "Inbox", d: "M4 5h16v11H8l-4 4V5Z" },
  {
    href: "/deck/team-chat",
    label: "Team",
    d: "M17 9h2a2 2 0 0 1 2 2v8l-3-2h-6a2 2 0 0 1-2-2v-1M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7l-4 3V5Z",
  },
  { href: "/deck/operators", label: "Attention", d: "M12 4 3 20h18L12 4Zm0 6v4m0 3h.01" },
  { href: "/", label: "Overview", d: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" },
];

export function MobileTabs({ role }: { role: "operator" | "employee" }) {
  const pathname = usePathname();
  return (
    <nav className="mtabs" aria-label="Main">
      {(role === "operator" ? ADMIN_TABS : TABS).map((tab) => {
        const on = tab.href === "/" ? pathname === "/" : pathname.startsWith(tab.href);
        return (
          <a key={tab.href} href={tab.href} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
            <span className="rail-icon" data-tone={toneOf(tab.href)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={tab.d} />
              </svg>
            </span>
            <span>{tab.label}</span>
            {tab.href === "/deck/team-chat" ? <TeamChatBadge /> : null}
          </a>
        );
      })}
    </nav>
  );
}
