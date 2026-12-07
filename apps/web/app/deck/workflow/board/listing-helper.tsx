"use client";

import type { BusinessSlug } from "@nexus/shared";
import { useEffect, useRef, useState } from "react";
import { getPriceCheck, readableError, writeListingText, type ListingFacts } from "@/lib/api";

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
  onWritten: (title: string, description: string) => void;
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
      onWritten(out.title, out.description);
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
