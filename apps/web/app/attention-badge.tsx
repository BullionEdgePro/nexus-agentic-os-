"use client";

import { useEffect, useState } from "react";
import type { BusinessSlug } from "@nexus/shared";
import { getAttention } from "@/lib/api";
import { ATTENTION_EVENT } from "@/lib/attention";

/**
 * The staff sidebar's count beside Needs attention (7 Dec 2026, piece 2): how
 * many things on their own list need them, from the same list the page shows.
 *
 * Nothing until a count is known, so a badge never stands for a real 0. A
 * failed check keeps the last good number and says so on hover.
 */
export function AttentionBadge({ slug }: { slug: string | null }) {
  const [count, setCount] = useState<number | null>(null);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    const refresh = () =>
      getAttention(slug as BusinessSlug)
        .then((list) => {
          if (cancelled) return;
          setCount(list.total);
          setStale(false);
        })
        .catch(() => {
          if (!cancelled) setStale(true);
        });
    // The Needs attention page says its total after each load (a snooze too).
    const fromPage = (event: Event) => {
      const total = (event as CustomEvent<number>).detail;
      if (typeof total !== "number") return;
      setCount(total);
      setStale(false);
    };
    void refresh();
    const timer = setInterval(refresh, 120_000); // every two minutes, as the page
    window.addEventListener(ATTENTION_EVENT, fromPage);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener(ATTENTION_EVENT, fromPage);
    };
  }, [slug]);

  if (count === null || count === 0) return null;
  return (
    <span
      className="rail-badge"
      aria-label={`${count} ${count === 1 ? "thing needs" : "things need"} you`}
      title={stale ? "Could not check — showing the last count" : undefined}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
