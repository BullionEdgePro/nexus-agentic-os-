"use client";

import { ThemeToggle } from "./theme-toggle";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ViewAsStaff } from "./view-as-staff";
import { Assistant } from "./assistant";
import { CommandPalette } from "./command-palette";
import { AssignmentAlerts } from "./assignment-alerts";
import { TeamChatAlerts, TeamChatBadge } from "./team-chat-alerts";
import { AttentionBadge } from "./attention-badge";
import { MobileTabs } from "./mobile-tabs";
import { PhoneMenu } from "./phone-menu";
import { signOutHere } from "@/lib/sign-out";
import { InstallBanner } from "./install-app";
import { MotionBoot } from "./motion-boot";
import { SoundToggle } from "./sound-toggle";
import { play } from "@/lib/sound";
import { RAIL_FROM_KEY, RAIL_KEY, readRailMode, type RailMode } from "@/lib/rail";
import { activeHref, menuScope, readPins, railSections, sectionStartsOpen, sideDoors, togglePin, toneOf, visibleNav, type NavItem, type RailSection } from "@/lib/nav";
import { NEXUS_VERSION } from "@/lib/whats-new";
import { HeaderSearch, WorkMenu, NotificationsMenu, AccountMenu } from "./header-menus";
import { AiTeamTab } from "./ai-team-tab";
import { StaffTab } from "./staff-tab";
import { fontVariables } from "@/lib/fonts";
import { getMe, viewingAs, type Me } from "@/lib/api";
import { railFootLabel } from "@/lib/business-admin";
import { focusHref, setFocusBusiness, useFocusBusiness } from "@/lib/focus-business";
import { TENANTS } from "@/lib/tenants";
import "./deck/deck.css";
import "./console-shell.css";
import "./ai-team-tab.css";
import "./motion.css";

/**
 * The frame every signed-in screen sits in.
 *
 * WHAT THIS REPLACES. Nexus was one product wearing several coats. The console
 * had a navigation rail; the nine screens it linked to had none, just a "←
 * Command deck" link back to where you came from — so reaching Follow-ups from
 * Operators meant going home first. And the inbox was a different visual world
 * altogether: Tailwind, near-black, no relation to the vellum-and-ink of
 * everything else. Two designs, one product, and a menu that existed on exactly
 * one page.
 *
 * Now there is one shell. It renders the same rail on every authenticated
 * screen, from one list (lib/nav.tsx), so a new screen appears everywhere the
 * moment it is added — and nothing can drift out of step with a second copy,
 * because there is no second copy.
 *
 * WHAT IT DELIBERATELY DOES NOT WRAP. The landing page, sign-in and the privacy
 * notice. A visitor who is not signed in has nowhere to navigate to, and a rail
 * full of links that all bounce off the auth middleware would be a menu of
 * closed doors. `/` decides for itself which face to show — see app/page.tsx.
 */
/**
 * The links themselves, so the front page and the shell cannot disagree.
 *
 * The front page builds its own grid — a header row above a rail — and this
 * shell does not. Rather than force one layout on both, they share the CONTENTS
 * of the rail and each positions it. That is the part that was drifting: the
 * items, not the geometry.
 */
/**
 * The doors this person may open, in rail order (lib/nav.tsx since 17 Dec 2026,
 * where it is tested): the dock's list and the phone's Menu, one list.
 */
export { visibleNav };

/** The browser's open/closed choice per menu section, and its pinned doors (17 Dec 2026). */
const SECTIONS_KEY = "nexus.rail.sections";
const PINS_KEY = "nexus.rail.pins";

/** Initials for the profile foot's avatar: "Atif Ali" → "AA", "Admin" → "A". */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? "?")[0]).toUpperCase();
}

export function RailLinks({ role, mySlug = null, email = null }: { role: "operator" | "employee"; mySlug?: string | null; email?: string | null }) {
  const pathname = usePathname() ?? "";
  // The query picks a narrower door (Pool leads is /deck/leads?view=pool). Read
  // in the browser, not through useSearchParams, which would stop every page
  // from rendering ahead of time; a page that changes its own address in place
  // says so with "nexus:address".
  const [search, setSearch] = useState("");
  useEffect(() => {
    const read = () => setSearch(window.location.search);
    read();
    window.addEventListener("popstate", read);
    window.addEventListener("nexus:address", read);
    return () => {
      window.removeEventListener("popstate", read);
      window.removeEventListener("nexus:address", read);
    };
  }, [pathname]);
  const current = activeHref(pathname, search);

  // An employee never sees a door they cannot open (visibleNav): a door that
  // answers "this is not yours" teaches that the product is broken rather than
  // that the screen is somebody else's.
  const labelFor = (item: NavItem) => item.label;
  // On "View as staff" for Juris Prime the rail is its staff's rail (menuScope).
  // Read after mount: the preview lives in sessionStorage, which the server has not.
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => setPreview(viewingAs()), []);
  const menu = menuScope(role, mySlug, preview);
  // The admin's menu follows the business being looked at (19 Dec 2026): only
  // its doors, each opening on it. Not in a preview, never for staff.
  const picked = useFocusBusiness(menu.role === "operator" && preview === null);

  // Whether a staff member is their business's admin (migration 119) is read
  // from Me, which the API answers from the staff record -- never the cookie.
  const [me, setMe] = useState<Pick<Me, "businessAdmin" | "businessName" | "email" | "fullName" | "avatarUrl"> | null>(null);
  useEffect(() => {
    if (role !== "employee") return;
    let cancelled = false;
    getMe()
      .then((fresh) => {
        if (!cancelled) setMe({ businessAdmin: fresh.businessAdmin, businessName: fresh.businessName, email: fresh.email, fullName: fresh.fullName, avatarUrl: fresh.avatarUrl });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [role]);
  // A business admin's own doors (audit 19 Dec 2026, B7); never in the owner's preview.
  const adminDoors = role === "employee" && me?.businessAdmin === true;
  const visible = visibleNav(menu.role, menu.slug, adminDoors, picked);
  const foot = railFootLabel(role, me);
  const shownName = (role === "employee" && me?.fullName) || foot.name;
  const shownEmail = role === "employee" ? (me?.email ?? null) : email;

  // REM's pin on hover: pinned doors sit in their own section at the top.
  const [pins, setPins] = useState<string[]>([]);
  useEffect(() => {
    const allowed = sideDoors(visibleNav(menu.role, menu.slug, adminDoors, picked)).map((item) => item.href);
    try { setPins(readPins(window.localStorage.getItem(PINS_KEY), allowed)); } catch { /* blocked storage: no pins */ }
  }, [menu.role, menu.slug, adminDoors, picked]);
  const pin = (href: string) => {
    const next = togglePin(pins, href);
    setPins(next);
    try { window.localStorage.setItem(PINS_KEY, JSON.stringify(next)); } catch { /* blocked: this page only */ }
    play("tick");
  };

  // REM's folding headings: each section's open or closed choice is kept; the
  // section holding this page opens on arrival (sectionStartsOpen).
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try { const raw: unknown = JSON.parse(window.localStorage.getItem(SECTIONS_KEY) ?? "{}"); if (raw && typeof raw === "object" && !Array.isArray(raw)) setSaved(raw as Record<string, boolean>); } catch { /* blocked or unreadable: the defaults */ }
  }, []);
  const toggleSection = (title: string, open: boolean) => {
    const next = { ...saved, [title]: !open };
    setSaved(next);
    setTouched((t) => ({ ...t, [title]: !open }));
    try { window.localStorage.setItem(SECTIONS_KEY, JSON.stringify(next)); } catch { /* blocked: not remembered */ }
  };
  // Doors appear and go, so the sliding highlight measures again.
  useEffect(() => {
    window.dispatchEvent(new Event("nexus:rail-relayout"));
  }, [saved, touched, pins]);

  // A door, then its pin. The doors stay direct children of the rail, so the
  // sliding highlight (RailPill) still finds the current one; the pin sits over
  // the door's right end and shows on hover or keyboard focus.
  const link = (item: NavItem) => {
    const pinned = pins.includes(item.href);
    return (
      <Fragment key={item.href}>
        <a
          href={focusHref(item.href, picked)}
          title={labelFor(item)}
          className={item.href === current ? "on" : undefined}
          // The current page is announced, not merely coloured.
          aria-current={item.href === current ? "page" : undefined}
        >
          {/* A soft tile in the door's own colour (toneOf). */}
          <span className="rail-icon" data-tone={toneOf(item.href)}>{item.icon}</span>
          <span className="rail-label">{labelFor(item)}</span>
          {item.href === "/deck/team-chat" ? <TeamChatBadge /> : null}
          {item.href === "/deck/operators" && role === "employee" ? <AttentionBadge slug={mySlug} /> : null}
        </a>
        <button
          type="button"
          className="rail-pin"
          aria-pressed={pinned}
          aria-label={`${pinned ? "Unpin" : "Pin"} ${labelFor(item)}`}
          title={pinned ? "Unpin from the top" : "Pin to the top"}
          onClick={() => pin(item.href)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 4h6l-1 5 3.5 3.5V14h-11v-1.5L10 9 9 4Z" />
            <path d="M12 14v6" />
          </svg>
        </button>
      </Fragment>
    );
  };

  // Section by section, in REM's order (NAV_GROUPS): Main has no heading and is
  // always open; every other heading folds its doors away.
  const section = (s: RailSection<NavItem>) => {
    const titled = s.title !== "" && s.title !== "Main";
    const open = !titled || (s.title in touched ? touched[s.title] : sectionStartsOpen(s.title, s.items.map((i) => i.href), current, saved));
    return (
      <Fragment key={s.title || "unfiled"}>
        {titled ? (
          <button type="button" className="rail-group" aria-expanded={open} title={s.title} onClick={() => toggleSection(s.title, open)}>
            <span className="rail-group-title">{s.title}</span>
            <svg className="rail-group-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        ) : null}
        {open ? s.items.map(link) : null}
      </Fragment>
    );
  };

  const sections = railSections(visible);

  // The Business picker: remember the choice, then stay on this page for the
  // new business, or go to its dashboard when this page is not one of its doors.
  const pickBusiness = (next: string | null) => {
    // The address is cleared first: while it still names a business, the menu
    // would read that back instead of the choice (live check, 20 Dec 2026).
    const url = new URL(window.location.href);
    url.searchParams.delete("business");
    url.searchParams.delete("dashboard");
    window.history.replaceState(null, "", url);
    setFocusBusiness(next);
    const stays = visibleNav("operator", null, false, next).some((item) => item.href === current);
    window.location.assign(stays ? focusHref(url.pathname + url.search + url.hash, next) : focusHref("/", next));
  };
  const pinned = pins.map((href) => visible.find((item) => item.href === href)).filter((item): item is NavItem => item !== undefined);

  return (
    <>
      {menu.role === "operator" && preview === null ? (
        <select className="rail-business" aria-label="Business" title="Business" value={picked ?? ""} onChange={(e) => pickBusiness(e.target.value || null)}>
          <option value="">All businesses</option>
          {TENANTS.map((tenant) => (
            <option key={tenant.slug} value={tenant.slug}>
              {tenant.name}
            </option>
          ))}
        </select>
      ) : null}
      {pinned.length > 0 ? section({ title: "Pinned", items: pinned }) : null}
      {[...sections.main, ...sections.more].map(section)}

      {/* REM's profile foot: who is signed in, the version and what changed.
          Sign-out is always a real link to a real route, working without
          JavaScript. */}
      <div className="rail-foot">
        <span className="rail-foot-who">
          <span className="rail-foot-avatar" aria-hidden="true">
            {role === "employee" && me?.avatarUrl ? <img src={me.avatarUrl} alt="" /> : initialsOf(shownName)}
          </span>
          <span className="rail-foot-text">
            <span className="rail-foot-name">{shownName}</span>
            <span className="rail-foot-role">{shownEmail || foot.role}</span>
          </span>
        </span>
        <div className="rail-foot-version">
          <span>Nexus v{NEXUS_VERSION}</span>
          <a href="/deck/whats-new">What&apos;s new</a>
        </div>
        {/* Light or dark, and sound on or off, beside the way out. */}
        <div className="rail-foot-controls">
          <ThemeToggle compact />
          <SoundToggle />
          <a href="/api/auth/logout" title="Sign out" onClick={signOutHere}>
            <span className="rail-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11" />
              </svg>
            </span>
            <span className="rail-label">Sign out</span>
          </a>
        </div>
      </div>
    </>
  );
}

/**
 * « — shrink the dock to the video's icon-only strip, or open it again.
 * THEME_BOOT applies the saved choice before paint; this keeps it.
 */
function RailCollapse() {
  const [mode, setMode] = useState<RailMode>("full");

  useEffect(() => setMode(readRailMode(() => localStorage.getItem(RAIL_KEY))), []);

  function toggle() {
    const next: RailMode = mode === "icons" ? "full" : "icons";
    const root = document.documentElement;
    if (next === "icons") root.setAttribute("data-rail", "icons");
    else root.removeAttribute("data-rail");
    try {
      localStorage.setItem(RAIL_KEY, next);
    } catch {
      // Blocked storage: the choice lasts for this page only.
    }
    setMode(next);
    play("tick");
  }

  const shrunk = mode === "icons";
  return (
    <button
      type="button"
      className="rail-collapse"
      onClick={toggle}
      aria-pressed={shrunk}
      aria-label={shrunk ? "Expand sidebar" : "Shrink sidebar"}
      title={shrunk ? "Expand sidebar" : "Shrink sidebar"}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m11 17-5-5 5-5M18 17l-5-5 5-5" />
      </svg>
    </button>
  );
}

/** useLayoutEffect in the browser, nothing on the server (where it warns). */
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * The cream pill behind the current page's link.
 *
 * One element, moved — not a background on each link — so it can slide. On
 * load it starts where the person clicked on the previous page (MotionBoot
 * notes that href under RAIL_FROM_KEY) and slides here; with nothing noted, or
 * under reduced motion, it is simply placed. Until it is placed, the link wears
 * the cream itself, so the first paint already shows where you are.
 */
/**
 * The page the person just left, read once per page.
 *
 * Kept here rather than re-read in the effect: React runs a layout effect twice
 * in development, and the first run removing the key left the second with
 * nothing to slide from. Keyed by path, so a later client-side page change does
 * not reuse an old start point.
 */
let railFrom: { path: string; href: string | null } | null = null;
function takeRailFrom(path: string): string | null {
  if (railFrom?.path !== path) {
    let href: string | null = null;
    try {
      href = sessionStorage.getItem(RAIL_FROM_KEY);
      sessionStorage.removeItem(RAIL_FROM_KEY);
    } catch {
      // Blocked storage: no slide, just the pill in place.
    }
    railFrom = { path, href };
  }
  return railFrom.href;
}

function RailPill() {
  const ref = useRef<HTMLSpanElement>(null);
  const pathname = usePathname() ?? "";

  useBrowserLayoutEffect(() => {
    const pill = ref.current;
    const nav = pill?.parentElement;
    if (!pill || !nav) return;
    const current = nav.querySelector<HTMLElement>(":scope > a.on");
    if (!current) {
      delete nav.dataset.pill;
      return;
    }

    const place = (link: HTMLElement) => {
      pill.style.setProperty("--pill-x", `${link.offsetLeft}px`);
      pill.style.setProperty("--pill-y", `${link.offsetTop}px`);
      pill.style.setProperty("--pill-w", `${link.offsetWidth}px`);
      pill.style.setProperty("--pill-h", `${link.offsetHeight}px`);
    };

    // Only the dock's own destinations: the logo and the foot's sign-out are
    // links too, and a slide must never start from either.
    const fromHref = takeRailFrom(pathname);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from =
      !reduce && fromHref
        ? [...nav.querySelectorAll<HTMLElement>(":scope > a[href]")].find((a) => a.getAttribute("href") === fromHref && a !== current) ?? null
        : null;

    // On a phone the dock is a sideways-scrolling bar: bring this page's icon
    // into view, so the pill is never off the end of it.
    if (nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
    }

    // First placement (or a fresh start point) without a transition; a pill
    // already showing slides on from where it is (a client-side page change).
    if (from || nav.dataset.pill !== "ready") {
      pill.classList.remove("sliding");
      place(from ?? current);
    }
    nav.dataset.pill = "ready";
    document.documentElement.removeAttribute("data-rail-from");
    // Commit that position as the start of the slide, then slide. The class
    // goes on before the ResizeObserver below exists, so its first call (which
    // always comes, before paint) cannot snap the pill home un-animated.
    void pill.offsetWidth;
    if (!reduce) pill.classList.add("sliding");
    place(current);

    // Follow the link when the dock changes size (shrunk, opened, rotated phone)
    // or its doors change (the staff menu's More opening or closing, 27 Nov
    // 2026): the current door is found again each time, since closing More
    // removes it and opening More draws a new one.
    const follow = () => {
      const link = nav.querySelector<HTMLElement>(":scope > a.on");
      if (!link) {
        delete nav.dataset.pill;
        return;
      }
      if (nav.dataset.pill !== "ready") {
        pill.classList.remove("sliding");
        nav.dataset.pill = "ready";
      }
      place(link);
    };
    const resize = new ResizeObserver(follow);
    resize.observe(nav);
    window.addEventListener("nexus:rail-relayout", follow);
    return () => {
      resize.disconnect();
      window.removeEventListener("nexus:rail-relayout", follow);
    };
  }, [pathname]);

  return <span ref={ref} className="rail-pill" aria-hidden="true" />;
}

export function ConsoleShell({
  children,
  role,
  me,
  signedInAs,
}: {
  children: React.ReactNode;
  role: "operator" | "employee";
  /** Who is signed in, for the admin's account menu. */
  signedInAs?: string;
  /** A signed-in staff member — who "a chat is now yours" alerts are for. */
  me?: { employeeId: string; organizationSlug: string } | null;
}) {
  // The inbox is a full-screen workspace with its own header: the admin's top
  // bar would push its composer below the fold, so it is left off there.
  const pathname = usePathname() ?? "";
  // The admin's phone Menu follows a Juris Prime preview like the rail (menuScope).
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => setPreview(viewingAs()), []);
  const adminMenu = menuScope("operator", null, preview);
  // The admin's phone Menu follows the picked business like the rail (19 Dec 2026).
  const phonePicked = useFocusBusiness(role === "operator" && preview === null);
  // Whether this member of staff runs their business, from Me (never the cookie),
  // so the phone Menu has her admin doors too (audit 19 Dec 2026, B7).
  const [adminDoors, setAdminDoors] = useState(false);
  useEffect(() => {
    if (role !== "employee") return;
    let cancelled = false;
    getMe()
      .then((fresh) => {
        if (!cancelled) setAdminDoors(fresh.businessAdmin === true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [role]);
  return (
    <div className={`deck-root shell ${fontVariables}`}>
      <nav className="rail shell-rail" aria-label="Sections">
        {/* The mark, then the destinations. An icon-only strip made everyone
            hover each square to find out what it was — the label IS the
            navigation, the glyph is only there to make a familiar one findable
            at a glance. */}
        <div className="rail-brand-row">
          {/* The Nexus mark (17 Dec 2026): two towers joined into an N, with a
              gold keystone -- Nexus's own, in the clean style of the CRM
              sidebars it sits beside, and a small pill for the product. */}
          <a className="rail-brand" href="/" title="Nexus CRM">
            <svg viewBox="0 0 32 32" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8.5 25V11l4-2.6V25" />
              <path d="M19.5 25V9.6l4-2.6V25" />
              <path d="m12.5 9 7 13" />
              <path d="M5.5 25h21" />
              <circle cx="23.5" cy="4.6" r="1.7" />
            </svg>
            <span className="rail-wordmark">Nexus</span>
            <span className="rail-brand-pill">CRM</span>
          </a>
          {/* « shrinks the dock to icons; the theme switch moved to the foot. */}
          <RailCollapse />
        </div>
        {/* A visible way in to the search that ⌘K already opened — the shortcut
            is fast once known and invisible until then, so the box makes it
            findable. It dispatches the same event the palette listens for, so
            there is one search with two triggers, not two searches. */}
        <button
          type="button"
          className="rail-search"
          onClick={() => window.dispatchEvent(new CustomEvent("nexus:open-search"))}
          title="Search (⌘K)"
        >
          <svg className="rail-search-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.2-3.2" />
          </svg>
          <span className="rail-search-label">Search</span>
          <kbd className="rail-search-kbd" aria-hidden="true">⌘K</kbd>
        </button>
        <RailPill />
        <RailLinks role={role} mySlug={me?.organizationSlug ?? null} email={signedInAs ?? null} />
      </nav>
      <main className="shell-main">
        {/* The admin's tools on every page — search, work, notifications, account —
            which used to exist only on the front page's own header. Staff
            have none of these menus. */}
        {role === "operator" && !pathname.startsWith("/inbox") ? (
          <header className="shell-top">
            {/* The admin's search across customers and conversations — wider
                than the dock's ⌘K palette, which finds screens. */}
            <HeaderSearch />
            {/* The admin account's own two pages (24 Dec 2026): what the AI did, and what the staff did. */}
            <nav className="shell-tabs" aria-label="AI team and staff">
              <AiTeamTab />
              <StaffTab />
            </nav>
            <div className="shell-top-tools">
              <WorkMenu />
              <NotificationsMenu />
              <AccountMenu signedInAs={signedInAs ?? ""} />
            </div>
          </header>
        ) : null}
        {/* Operator-only, and above everything: a narrowed console is
            indistinguishable from a quiet one unless something says so on every
            page. See ViewAsStaff. */}
        {role === "operator" ? <ViewAsStaff /> : null}
        {/* The admin's phone (30 Nov 2026): the Menu with every page, View as staff
            and light/dark and mute on one row, as staff have — the dock steps aside
            for the tabs at the bottom. Shown only at phone width. */}
        {role === "operator" ? (
          <div className="shell-phone-tools shell-phone-tools-admin">
            <PhoneMenu items={visibleNav(adminMenu.role, adminMenu.slug, false, phonePicked)} focus={phonePicked} />
            <ViewAsStaff />
            <ThemeToggle compact />
            <SoundToggle />
          </div>
        ) : null}
        {/* A staff phone hides the dock for its four tabs (mobile-tabs.tsx), so
            light/dark and mute come along here instead — staff are the ones
            the pings are for. Shown only at phone width. */}
        {role === "employee" ? (
          <div className="shell-phone-tools">
            {/* Every page the hidden dock would offer, with Search and Sign out
                (audit, 4 Nov 2026): a phone had no way to sign out at all. */}
            <PhoneMenu items={visibleNav("employee", me?.organizationSlug ?? null, adminDoors)} />
            <ThemeToggle compact />
            <SoundToggle />
          </div>
        ) : null}
        {/* Offers to install Nexus as an app; shows nothing once installed. */}
        <InstallBanner />
        {children}
      </main>
      {/* Every signed-in screen, both roles. It sits outside <main> because it
          is fixed to the viewport rather than part of the page's flow, and
          starts closed so it is never in the way of the work. */}
      <Assistant />
      {/* ⌘K / Ctrl-K from anywhere signed in. Role-filtered like the rail. */}
      <CommandPalette role={role} mySlug={me?.organizationSlug ?? null} />
      {/* The motion and sound kit, once per signed-in screen. */}
      <MotionBoot />
      {/* "New chat for you" — wherever a staff member is in the product. */}
      {/* Team chat's unread count and @mention alerts, both roles. */}
      <TeamChatAlerts employeeId={role === "employee" ? (me?.employeeId ?? null) : null} />
      {/* A phone's tabs at the bottom: staff's Queue, Team, Follow-ups, Today; the
          admin's Inbox, Team, Attention, Overview (30 Nov 2026). */}
      <MobileTabs role={role} />
      {role === "employee" && me ? (
        <AssignmentAlerts employeeId={me.employeeId} organizationSlug={me.organizationSlug} />
      ) : null}
    </div>
  );
}
