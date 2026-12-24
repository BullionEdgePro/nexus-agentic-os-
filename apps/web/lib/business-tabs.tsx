"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { BusinessSlug } from "@nexus/shared";
import { getMe } from "@/lib/api";
import { TENANTS } from "@/lib/tenants";

/**
 * The business switcher, once, for every screen that has one.
 *
 * ============================================================
 * WHY THIS IS ONE COMPONENT
 * ============================================================
 *
 * Thirteen screens each rendered their own copy of the same five buttons. Two
 * things were wrong with all thirteen at once, and neither could be fixed in
 * one place because there was no one place.
 *
 * FIRST, THEY WERE LABELLED N-01 TO N-05. Internal reference codes on the
 * screen a person uses to choose which of their own companies they are looking
 * at. The owner reads "ABR Advocates"; nobody reads "N-05" without translating.
 *
 * SECOND, AND WORSE, THEY WERE ALL SHOWN TO EVERYONE. An employee of one
 * business saw five tabs, four of which answered 403. The API is scoped
 * correctly -- `requireTenantScope` refuses a slug outside the employee's own
 * business, and its header says why that is the half that matters -- so no data
 * leaked. What leaked was the impression of a broken product: buttons that
 * exist, look enabled, and fail.
 *
 * ============================================================
 * IT WAITS RATHER THAN GUESSING
 * ============================================================
 *
 * Until `me` arrives this renders nothing. The alternative -- assume operator
 * and show all five -- would flash every business's name at an employee for a
 * moment on every page load, which is the one thing the scoping exists to
 * prevent. Assuming the narrower thing instead would flicker the owner's own
 * tabs away and back on every navigation.
 *
 * Waiting is the honest third option: a switcher that is not yet knowable is
 * not yet drawn.
 */
export function BusinessTabs({
  value,
  onChange,
  includeAll = true,
  allLabel = "All businesses",
  logo,
}: {
  value: BusinessSlug | "";
  onChange: (slug: BusinessSlug | "") => void;
  /** Some screens are meaningless without one business chosen. */
  includeAll?: boolean;
  allLabel?: string;
  /** Each business's own logo before its name, on a page that shows them (the AI team, 24 Dec 2026). */
  logo?: (slug: BusinessSlug) => ReactNode;
}) {
  const { businesses, isOperator, known } = useVisibleBusinesses();

  if (!known) return <div className="act-tabs bt-waiting" aria-hidden="true" />;

  // An employee has exactly one business, so a switcher is furniture. The name
  // is still shown -- on a platform where five companies share one number,
  // "which of them am I looking at" is worth answering even when the answer
  // cannot change.
  if (!isOperator) {
    return (
      <div className="act-tabs">
        <span className="bt-only">{businesses[0]?.name ?? "Your business"}</span>
      </div>
    );
  }

  return (
    <div className="act-tabs">
      {includeAll ? (
        <button type="button" aria-pressed={value === ""} onClick={() => onChange("")}>
          {allLabel}
        </button>
      ) : null}
      {businesses.map((tenant) => (
        <button
          key={tenant.slug}
          type="button"
          aria-pressed={value === tenant.slug}
          onClick={() => onChange(tenant.slug)}
        >
          {logo?.(tenant.slug)}
          {tenant.name}
        </button>
      ))}
    </div>
  );
}

/**
 * Which businesses this person may actually look at.
 *
 * `known` is the third state and the reason this is a hook rather than a
 * constant: "operator" and "employee" are answers, and "we have not been told
 * yet" is not either of them.
 */
export function useVisibleBusinesses() {
  const [role, setRole] = useState<"operator" | "employee" | null>(null);
  const [mine, setMine] = useState<string | null>(null);
  const [myEmployeeId, setMyEmployeeId] = useState<string | null>(null);
  // Their business's admin (migration 119): sees the whole of their one business.
  const [businessAdmin, setBusinessAdmin] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((me) => {
        if (cancelled) return;
        setRole(me.role);
        setMine(me.businessSlug);
        setMyEmployeeId(me.employeeId ?? null);
        setBusinessAdmin(me.businessAdmin === true);
      })
      // FAILS CLOSED. If we cannot establish who is asking, the narrow answer
      // is the safe one: show nothing rather than every business's name to
      // somebody whose role we could not read.
      .catch(() => {
        if (!cancelled) {
          setRole("employee");
          setMine(null);
          setMyEmployeeId(null);
          setBusinessAdmin(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isOperator = role === "operator";
  const businesses = isOperator
    ? TENANTS.filter((tenant) => tenant.status !== "offline")
    : TENANTS.filter((tenant) => tenant.slug === mine);

  return { businesses, isOperator, known: role !== null, mySlug: mine, myEmployeeId, businessAdmin };
}

/**
 * May a page load this business yet? Only once who is asking is known, and only
 * a business that is theirs (14 Dec 2026: the inbox remembered "zipicka" and
 * asked for it before it knew an SFS member of staff was signed in).
 */
export function mayLoadBusiness(
  known: boolean,
  businesses: ReadonlyArray<{ slug: string }>,
  slug: string,
): boolean {
  return known && businesses.some((business) => business.slug === slug);
}

/**
 * Which business a one-business page opens on (26 Nov 2026, staff-first piece 5).
 *
 * Customers, Knowledge, Answer rules and Forecast each started on a fixed
 * business (Zipicka) and never changed it for an employee, so every member of
 * staff but Zipicka's was refused by the server ("You don't have access to that
 * business.") on four pages of their own menu. Now: nothing loads until who is
 * asking is known; staff get their own business, always; an admin gets the one
 * they chose, else the fallback.
 *
 * Staff whose `getMe` failed are read as employees with no business (fails
 * closed, above). They get the fallback and `ready`, so the page asks, and the
 * server's own reason shows with Try again, rather than an outline that never
 * ends.
 */
export function pageBusinessFor(
  v: { known: boolean; isOperator: boolean; mySlug: string | null },
  chosen: BusinessSlug | null,
  fallback: BusinessSlug,
): { business: BusinessSlug; ready: boolean } {
  if (!v.known) return { business: fallback, ready: false };
  if (v.isOperator) return { business: chosen ?? fallback, ready: true };
  return { business: (v.mySlug as BusinessSlug | null) ?? fallback, ready: true };
}

/**
 * The business a link names (?business=), if it is one this person can see; else
 * null. Audit 19 Dec 2026: the owner's "Chats and notes" link from Clients named
 * SFS and Customers opened Zipicka anyway.
 */
export function askedBusiness(
  asked: string | null,
  businesses: ReadonlyArray<{ slug: string }>,
): BusinessSlug | null {
  return asked && businesses.some((business) => business.slug === asked) ? (asked as BusinessSlug) : null;
}

/** The link's ?business=, read once in the browser (not during the server render). */
function useLinkBusiness(): string | null {
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => {
    setAsked(new URLSearchParams(window.location.search).get("business"));
  }, []);
  return asked;
}

/** `pageBusinessFor` with the state it needs. `setBusiness` is an admin's switch; staff cannot switch. */
export function usePageBusiness(fallback: BusinessSlug) {
  const visible = useVisibleBusinesses();
  const [chosen, setChosen] = useState<BusinessSlug | null>(null);
  const asked = useLinkBusiness();
  const { business, ready } = pageBusinessFor(visible, chosen ?? askedBusiness(asked, visible.businesses), fallback);
  return {
    business,
    ready,
    setBusiness: setChosen as (slug: BusinessSlug) => void,
    isOperator: visible.isOperator,
    myEmployeeId: visible.myEmployeeId,
    businessAdmin: visible.businessAdmin,
  };
}

/**
 * The same for a page that can also show every business at once (Tasks,
 * Appointments, Staff work, the Workspace): it opens on the business the link
 * names, else on all of them ("").
 */
export function usePageBusinessOrAll() {
  const visible = useVisibleBusinesses();
  const [chosen, setChosen] = useState<BusinessSlug | "" | null>(null);
  const asked = useLinkBusiness();
  return {
    business: chosen ?? askedBusiness(asked, visible.businesses) ?? "",
    ready: visible.known,
    setBusiness: setChosen as (slug: BusinessSlug | "") => void,
    businesses: visible.businesses,
    isOperator: visible.isOperator,
    myEmployeeId: visible.myEmployeeId,
  };
}
