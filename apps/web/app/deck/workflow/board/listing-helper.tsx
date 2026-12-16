"use client";

import type { BusinessSlug } from "@nexus/shared";
import { useEffect, useRef, useState } from "react";
import { getPriceCheck, readableError, writeListingText, type ListingFacts } from "@/lib/api";
import type { Finding } from "@/lib/workflow/listing-check";

/**
 * The add form's helper (SFS staff CRM piece 4, 7 Dec 2026): "Write it for me"
 * fills the title and description from the facts typed so far, for the staff
 * member to read and edit (nothing is saved until Save); and the price check
 * compares SFS's own listings like this one — never a suggested price.
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §4
 */

const HOMELESS = ["office", "shop", "warehouse", "land"];

export function listingGap(f: ListingFacts): string | null {
  const rooms = f.bedrooms !== null || (f.propertyType !== null && HOMELESS.includes(f.propertyType));
  return f.purpose && f.propertyType && rooms && f.community ? null : "Fill type, rooms and community first.";
}

export function ListingHelper({
  slug,
  facts,
  onWritten,
}: {
  slug: BusinessSlug;
  facts: ListingFacts;
  /** The Arabic is null when the writer could not give a usable one (16 Dec 2026). */
  onWritten: (title: string, description: string, ar: { titleAr: string | null; descriptionAr: string | null }) => void;
}) {
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState("");
  const gap = listingGap(facts);

  async function write() {
    if (gap || writing) return;
    setWriting(true);
    setNote("");
    try {
      const out = await writeListingText(slug, facts);
      onWritten(out.title, out.description, { titleAr: out.titleAr ?? null, descriptionAr: out.descriptionAr ?? null });
      setNote("Written from what you entered — read it and change anything before saving.");
    } catch (err) {
      setNote(/API 5\d\d /.test(String(err)) ? "Couldn't write it — try again." : readableError(err));
    } finally {
      setWriting(false);
    }
  }

  return (
    <div className="au-helper">
      <div className="au-row">
        <button type="button" className="kit-btn" onClick={() => void write()} disabled={gap !== null || writing} title={gap ?? undefined}>
          {writing ? "Writing…" : "Write it for me"}
        </button>
        <span className="au-dim">{gap ?? "Uses only the facts above."}</span>
      </div>
      {note ? <p className="wf-board-add-note">{note}</p> : null}
    </div>
  );
}

/** Under the price field: SFS's own listings like this one. */
export function PriceCheck({ slug, facts }: { slug: BusinessSlug; facts: ListingFacts }) {
  const [priceLine, setPriceLine] = useState<string | null>(null);
  const asked = useRef(0);

  const priceKey = [facts.purpose, facts.propertyType, facts.community, facts.bedrooms, facts.priceAed].join("|");
  useEffect(() => {
    if (!facts.purpose || !facts.propertyType || !facts.community) {
      asked.current += 1; // an answer still on its way is for facts no longer there
      setPriceLine(null);
      return;
    }
    const mine = ++asked.current;
    const timer = setTimeout(() => {
      getPriceCheck(slug, facts)
        .then((r) => mine === asked.current && setPriceLine(r.line))
        .catch(() => mine === asked.current && setPriceLine(null));
    }, 400);
    return () => clearTimeout(timer);
  }, [priceKey, slug]); // eslint-disable-line react-hooks/exhaustive-deps

  return priceLine ? <p className="au-price au-wide">{priceLine}</p> : null;
}

/**
 * The listing helper's check (10 Dec 2026): what Bayut would refuse, first, then
 * what to check, then how Bayut's permit check works. From listingCheck.
 */
export function ListingCheckList({ findings }: { findings: Finding[] }) {
  const stops = findings.filter((f) => f.level === "stop");
  const rest = findings.filter((f) => f.level !== "stop");
  return (
    <div className="au-check" aria-live="polite">
      <p className={stops.length > 0 ? "au-check-head au-check-stop" : "au-check-head au-check-ok"}>
        {stops.length > 0
          ? `Bayut would refuse this — ${stops.length === 1 ? "1 thing" : `${stops.length} things`} to fix first:`
          : "Nothing Bayut would refuse in what you entered."}
      </p>
      {findings.length > 0 ? (
        <ul className="au-check-list">
          {[...stops, ...rest].map((f, i) => (
            <li key={`${f.field}-${i}`} className={`au-check-${f.level}`}>
              {f.text}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
