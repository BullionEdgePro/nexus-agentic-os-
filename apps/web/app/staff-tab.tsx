"use client";

import { useEffect, useState, type Ref } from "react";
import { usePathname } from "next/navigation";
import { getStaffNow, viewingAs } from "@/lib/api";
import { focusHref, useFocusBusiness } from "@/lib/focus-business";
import { EVERY_BUSINESS, STAFF_EVENT, staffFigures, staffTitle, staffWords, type StaffPulseNow } from "@/lib/staff-pulse";
import { TENANTS } from "@/lib/tenants";
import { worldStyle } from "./deck/ai-team/worlds";
import { tracePath } from "./deck/staff-activity/wall-layout";
import { Neck, useNeck, type NeckSize } from "./header-tab";

/**
 * Staff activity's tab (24 Dec 2026), beside the AI team's. The owner: "make
 * another tab for this only full admin can see that tab ... put it also on the
 * header next to ai team be creative also on that".
 *
 * A small monitor: the last 24 hours of everybody's work as one heartbeat, with
 * now at its right edge, and how many people did something. Of the picked
 * business, or of all of them. It lives in the admin's header, which staff do
 * not have, and steps aside in "View as staff". Styles: ai-team-tab.css.
 * Spec: docs/superpowers/specs/2026-12-24-staff-activity-design.md
 */
const HREF = "/deck/staff-activity";
const FRESH_MS = 2 * 60_000;

export function StaffTab() {
  const here = (usePathname() ?? "").startsWith(HREF);
  // Not known until the browser is asked: then the business viewed as, or null.
  const [preview, setPreview] = useState<string | null | undefined>(undefined);
  useEffect(() => setPreview(viewingAs()), []);
  const slug = useFocusBusiness(preview === null);
  const [now, setNow] = useState<StaffPulseNow | null>(null);
  const { tab, neck } = useNeck(here);

  useEffect(() => {
    if (preview !== null) return;
    const key = slug ?? EVERY_BUSINESS;
    const read = () => setNow(staffFigures.stored(key));
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      const have = staffFigures.stored(key);
      if (have && Date.now() - have.readAt < FRESH_MS) return;
      getStaffNow(slug)
        .then((figure) => staffFigures.keep(key, { ...figure, readAt: Date.now() }))
        .catch(() => staffFigures.drop(key));
    };
    read();
    ask();
    window.addEventListener(STAFF_EVENT, read);
    const timer = window.setInterval(ask, 60_000);
    document.addEventListener("visibilitychange", ask);
    return () => {
      window.removeEventListener(STAFF_EVENT, read);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [slug, preview]);

  if (preview) return null;
  return <StaffTabView slug={slug} now={now} here={here} neck={neck} tab={tab} />;
}

type TabProps = { slug: string | null; now: StaffPulseNow | null; here: boolean; neck?: NeckSize | null; tab?: Ref<HTMLAnchorElement> };

export function StaffTabView({ slug, now, here, neck, tab }: TabProps) {
  const words = now ? staffWords(now) : null;
  const name = TENANTS.find((t) => t.slug === slug)?.name ?? "All businesses";
  return (
    <a
      ref={tab}
      className="aitab stafftab"
      href={focusHref(HREF, slug)}
      aria-current={here ? "page" : undefined}
      title={now ? `${name}: ${staffTitle(now)}` : "Everything your staff did"}
      style={slug ? worldStyle(slug) : undefined}
    >
      {here && neck ? <Neck {...neck} /> : null}
      <span className="aitab-edge" aria-hidden="true" />
      <Monitor beats={now?.beats ?? []} />
      <span className="aitab-name">
        Staff<span className="aitab-long"> activity</span>
      </span>
      <span className="aitab-now" data-tone={words?.tone}>
        <span>{words?.text}</span>
      </span>
    </a>
  );
}

/** The page's own line in small. Two hours to a beat: a tab has room for twelve. */
const SCREEN = { width: 48, y: 25, room: 17, end: 44 };
function Monitor({ beats }: { beats: number[] }) {
  const pairs = beats.length ? Array.from({ length: 12 }, (_, i): [number, number] => [i, (beats[2 * i] ?? 0) + (beats[2 * i + 1] ?? 0)]).filter(([, n]) => n > 0) : [];
  const most = Math.max(1, ...pairs.map(([, n]) => n));
  const d = tracePath(pairs, { step: SCREEN.end / 12, y: SCREEN.y, most, room: SCREEN.room }, SCREEN.end);
  return (
    <svg className="aitab-stage stafftab-monitor" viewBox="0 0 48 36" width="48" height="36" aria-hidden="true">
      <path className="trace" d={d} />
      <path className="run" pathLength="100" d={d} />
      <circle className="now" cx={SCREEN.end} cy={SCREEN.y} r="2.4" />
    </svg>
  );
}
