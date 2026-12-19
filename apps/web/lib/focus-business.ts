import { useEffect, useState } from "react";
import { TENANTS } from "@/lib/tenants";

/**
 * The business the admin is looking at (19 Dec 2026).
 *
 * On Juris Prime's dashboard the owner's side menu still offered Bayut, the
 * listings and the agency website -- SFS's real estate, under another business.
 * The owner: "make if everything for all business separated dashboard and
 * features access". So the admin picks a business (the rail's Business picker,
 * the dashboard switch, or any page opened for one with ?business=), and the
 * menu shows only that business's doors, each opening on it. Nothing here is
 * access: the API still decides what a person may read. It is what the menu
 * offers, and where its doors lead.
 *
 * Kept in this browser, so the menu stays on the business from page to page.
 */
export const FOCUS_KEY = "nexus.focusBusiness";
export const FOCUS_EVENT = "nexus:focus";

const KNOWN: readonly string[] = TENANTS.map((tenant) => tenant.slug as string);

/** A stored business, if it is one Nexus knows; else none (All businesses). */
export function readFocus(raw: string | null, known: readonly string[] = KNOWN): string | null {
  return raw && known.includes(raw) ? raw : null;
}

/**
 * The business an address names: ?business= on any page, ?dashboard= on the
 * home. `undefined` when it names none (or one Nexus does not know), so the
 * remembered choice stands.
 */
export function focusFromAddress(pathname: string, search: string, known: readonly string[] = KNOWN): string | undefined {
  const params = new URLSearchParams(search);
  const asked = params.get("business") ?? (pathname === "/" ? params.get("dashboard") : null);
  return asked !== null && known.includes(asked) ? asked : undefined;
}

/** A door that opens on the picked business: ?dashboard= for the home, ?business= for the rest. */
export function focusHref(href: string, focus: string | null): string {
  if (!focus) return href;
  const hashAt = href.indexOf("#");
  const hash = hashAt >= 0 ? href.slice(hashAt) : "";
  const bare = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const [path, query = ""] = bare.split("?");
  const params = new URLSearchParams(query);
  params.set(path === "/" ? "dashboard" : "business", focus);
  return `${path}?${params.toString()}${hash}`;
}

/** What this browser remembers (null where storage is blocked). */
export function storedFocus(): string | null {
  try {
    return window.localStorage.getItem(FOCUS_KEY);
  } catch {
    return null;
  }
}

/** Remember a business (or none: All businesses) and tell the menu. */
export function setFocusBusiness(slug: string | null): void {
  try {
    if (slug) window.localStorage.setItem(FOCUS_KEY, slug);
    else window.localStorage.removeItem(FOCUS_KEY);
  } catch {
    /* blocked storage: this page only */
  }
  window.dispatchEvent(new Event(FOCUS_EVENT));
}

/**
 * The picked business, for an admin's menu: the address first (and remembered),
 * else this browser. Always null when `enabled` is false (staff, a preview).
 */
export function useFocusBusiness(enabled: boolean): string | null {
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) {
      setFocus(null);
      return;
    }
    const read = () => {
      const fromAddress = focusFromAddress(window.location.pathname, window.location.search);
      if (fromAddress !== undefined) {
        try {
          window.localStorage.setItem(FOCUS_KEY, fromAddress);
        } catch {
          /* blocked: not remembered */
        }
        setFocus(fromAddress);
        return;
      }
      setFocus(readFocus(storedFocus()));
    };
    read();
    window.addEventListener(FOCUS_EVENT, read);
    window.addEventListener("popstate", read);
    window.addEventListener("nexus:address", read);
    return () => {
      window.removeEventListener(FOCUS_EVENT, read);
      window.removeEventListener("popstate", read);
      window.removeEventListener("nexus:address", read);
    };
  }, [enabled]);
  return focus;
}
