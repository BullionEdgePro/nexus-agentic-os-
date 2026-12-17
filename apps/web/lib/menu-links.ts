/**
 * What the side menu's narrower doors ask a page for (REM's side menu, 17 Dec
 * 2026). The menu links straight to a view of an existing page -- Pool leads is
 * /deck/leads?view=pool, Sale listings is /deck/bayut?purpose=sale -- and each
 * page reads its address once, through these, so an odd or hand-typed address
 * falls back to the page's ordinary view instead of a broken one.
 */

export type LeadView = "live" | "pool" | "data";
export type LeadTab = "leads" | "reports" | "settings";

/** The Leads page's list (live, pool or data) and tab, from its address. */
export function leadPageFromSearch(search: string): { view: LeadView; tab: LeadTab } {
  const params = new URLSearchParams(search);
  const view = params.get("view");
  const tab = params.get("tab");
  return {
    view: view === "pool" || view === "data" ? view : "live",
    tab: tab === "reports" || tab === "settings" ? tab : "leads",
  };
}

/** Sale or rental listings, when the address asks for one; otherwise null (all). */
export function purposeFromSearch(search: string): "sale" | "rent" | null {
  const purpose = new URLSearchParams(search).get("purpose");
  return purpose === "sale" || purpose === "rent" ? purpose : null;
}

/** ?new=1: open the page's create form (an off-plan project, a document template). */
export function asksForNew(search: string): boolean {
  return new URLSearchParams(search).get("new") === "1";
}

/** ?add=unit: open Workflow's Add a unit form (the menu's Create property). */
export function asksToAddUnit(search: string): boolean {
  return new URLSearchParams(search).get("add") === "unit";
}
