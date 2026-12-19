"use client";

import { useEffect, useState } from "react";
import { BUSINESSES_WITH_DESK, BUSINESSES_WITH_WORKFLOW, type BusinessSlug } from "@nexus/shared";
import { TENANTS } from "@/lib/tenants";
import { viewingAs } from "@/lib/api";
import { RemDashboard } from "./rem-dashboard";
import { DeskDashboard } from "./desk-dashboard";
import { ChatDashboard } from "./chat-dashboard";
import { BusinessLogo } from "./business-brand";
import { readFocus, setFocusBusiness, storedFocus } from "@/lib/focus-business";

/**
 * The admin home's dashboards (19 Dec 2026): SFS keeps REM's leads dashboard,
 * Juris Prime and Juris Prime Legal get theirs from the Client Desk. One switch
 * picks the business; the choice rides in the address (?dashboard=juris-prime)
 * so a link or a reload opens the same one. Every other business (Zipicka, ABR)
 * gets the chat dashboard, from its chats, appointments and tasks (19 Dec 2026).
 */
export const CHAT_DASHBOARD_BUSINESSES: readonly string[] = TENANTS.map((t) => t.slug as string).filter(
  (s) => !BUSINESSES_WITH_WORKFLOW.includes(s) && !BUSINESSES_WITH_DESK.includes(s)
);
export const DASHBOARD_BUSINESSES: readonly string[] = [...BUSINESSES_WITH_WORKFLOW, ...BUSINESSES_WITH_DESK, ...CHAT_DASHBOARD_BUSINESSES];

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export function BusinessDashboards() {
  // Decided after mount (preview, then the address, then SFS), so nothing loads for the wrong business first.
  const [slug, setSlug] = useState<string>("");

  // On "View as staff" the home is the previewed business's dashboard, and only
  // that one: the others are outside what its staff may read, and asking for them
  // under the preview is refused (audit 19 Dec 2026: an SFS preview showed the switch).
  const [previewing, setPreviewing] = useState(false);
  useEffect(() => {
    const preview = viewingAs();
    if (preview && DASHBOARD_BUSINESSES.includes(preview)) {
      setSlug(preview);
      setPreviewing(true);
      return;
    }
    // The address, else the business the side menu is on (19 Dec 2026), else SFS.
    const asked = new URLSearchParams(window.location.search).get("dashboard");
    const remembered = readFocus(storedFocus());
    setSlug(
      asked && DASHBOARD_BUSINESSES.includes(asked)
        ? asked
        : remembered && DASHBOARD_BUSINESSES.includes(remembered)
          ? remembered
          : (DASHBOARD_BUSINESSES[0] ?? ""),
    );
  }, []);

  const pick = (next: string) => {
    setSlug(next);
    const url = new URL(window.location.href);
    url.searchParams.set("dashboard", next);
    window.history.replaceState(null, "", url);
    // The side menu follows: only this business's doors (19 Dec 2026).
    setFocusBusiness(next);
  };

  if (!slug) return null;
  return (
    <>
      {previewing ? null : (
        <nav className="dash-biz-switch" aria-label="Dashboard for">
          {DASHBOARD_BUSINESSES.map((s) => (
            <button key={s} type="button" aria-pressed={slug === s} className={`dash-chip${slug === s ? " on" : ""}`} onClick={() => pick(s)}>
              <BusinessLogo slug={s} size={18} />
              {nameOf(s)}
            </button>
          ))}
        </nav>
      )}
      {BUSINESSES_WITH_DESK.includes(slug) ? (
        <DeskDashboard key={slug} slug={slug as BusinessSlug} owner={!previewing} />
      ) : CHAT_DASHBOARD_BUSINESSES.includes(slug) ? (
        <ChatDashboard key={slug} slug={slug as BusinessSlug} />
      ) : (
        <RemDashboard key={slug} slug={slug as BusinessSlug} />
      )}
    </>
  );
}
