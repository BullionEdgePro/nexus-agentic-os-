"use client";

import { useEffect, useState } from "react";
import { BUSINESSES_WITH_DESK, BUSINESSES_WITH_WORKFLOW, type BusinessSlug } from "@nexus/shared";
import { TENANTS } from "@/lib/tenants";
import { viewingAs } from "@/lib/api";
import { SalesDashboard } from "./sales-dashboard";
import { DeskDashboard } from "./desk-dashboard";
import { ChatDashboard } from "./chat-dashboard";
import { BusinessLogo } from "./business-brand";
import { setFocusBusiness } from "@/lib/focus-business";

/**
 * The admin home's dashboards (19 Dec 2026): SFS has the simple listings and leads dashboard,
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

/**
 * The switch and the picked business's dashboard. `picked` is the business the
 * side menu is on (the address, else this browser); none is All businesses:
 * the switch alone, with no business's dashboard, and the home shows the
 * cross-business overview instead (20 Dec 2026, the owner: "make sure ... each
 * business has different features and dash board" -- every dashboard had the
 * all-businesses overview under it).
 */
export function BusinessDashboards({ picked }: { picked: string | null }) {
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
    // The business the side menu is on, or none: All businesses.
    setSlug(picked && DASHBOARD_BUSINESSES.includes(picked) ? picked : "");
  }, [picked]);

  /** A business, or "" for All businesses; the side menu follows either way. */
  const pick = (next: string) => {
    setSlug(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("dashboard", next);
    else url.searchParams.delete("dashboard");
    window.history.replaceState(null, "", url);
    setFocusBusiness(next || null);
  };

  return (
    <>
      {previewing ? null : (
        <nav className="dash-biz-switch" aria-label="Dashboard for">
          <button type="button" aria-pressed={slug === ""} className={`dash-chip${slug === "" ? " on" : ""}`} onClick={() => pick("")}>
            All businesses
          </button>
          {DASHBOARD_BUSINESSES.map((s) => (
            <button key={s} type="button" aria-pressed={slug === s} className={`dash-chip${slug === s ? " on" : ""}`} onClick={() => pick(s)}>
              <BusinessLogo slug={s} size={18} />
              {nameOf(s)}
            </button>
          ))}
        </nav>
      )}
      {!slug ? null : BUSINESSES_WITH_DESK.includes(slug) ? (
        <DeskDashboard key={slug} slug={slug as BusinessSlug} owner={!previewing} />
      ) : CHAT_DASHBOARD_BUSINESSES.includes(slug) ? (
        <ChatDashboard key={slug} slug={slug as BusinessSlug} />
      ) : (
        <SalesDashboard key={slug} slug={slug as BusinessSlug} />
      )}
    </>
  );
}
