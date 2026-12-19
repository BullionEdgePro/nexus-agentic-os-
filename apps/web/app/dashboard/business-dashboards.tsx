"use client";

import { useEffect, useState } from "react";
import { BUSINESSES_WITH_DESK, BUSINESSES_WITH_WORKFLOW, type BusinessSlug } from "@nexus/shared";
import { TENANTS } from "@/lib/tenants";
import { RemDashboard } from "./rem-dashboard";
import { DeskDashboard } from "./desk-dashboard";

/**
 * The admin home's dashboards (19 Dec 2026): SFS keeps REM's leads dashboard,
 * Juris Prime and Juris Prime Legal get theirs from the Client Desk. One switch
 * picks the business; the choice rides in the address (?dashboard=juris-prime)
 * so a link or a reload opens the same one.
 */
export const DASHBOARD_BUSINESSES: readonly string[] = [...BUSINESSES_WITH_WORKFLOW, ...BUSINESSES_WITH_DESK];

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export function BusinessDashboards() {
  const [slug, setSlug] = useState<string>(DASHBOARD_BUSINESSES[0] ?? "");

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("dashboard");
    if (asked && DASHBOARD_BUSINESSES.includes(asked)) setSlug(asked);
  }, []);

  const pick = (next: string) => {
    setSlug(next);
    const url = new URL(window.location.href);
    url.searchParams.set("dashboard", next);
    window.history.replaceState(null, "", url);
  };

  if (!slug) return null;
  return (
    <>
      <nav className="dash-biz-switch" aria-label="Dashboard for">
        {DASHBOARD_BUSINESSES.map((s) => (
          <button key={s} type="button" aria-pressed={slug === s} className={`dash-chip${slug === s ? " on" : ""}`} onClick={() => pick(s)}>
            {nameOf(s)}
          </button>
        ))}
      </nav>
      {BUSINESSES_WITH_DESK.includes(slug) ? <DeskDashboard key={slug} slug={slug as BusinessSlug} /> : <RemDashboard key={slug} slug={slug as BusinessSlug} />}
    </>
  );
}
