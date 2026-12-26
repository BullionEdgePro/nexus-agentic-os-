"use client";

import { useState } from "react";
import { bayutPermitWords, type LiveListing } from "@nexus/shared";
import { WHERE_WORD, bayutWhy, canTakeOff, everSent, notLiveWhy, type BayutRow, type BayutWhere } from "@/lib/workflow/bayut-listings";

/**
 * One property on My properties (26 Dec 2026), the same in every tab: photo,
 * price, title, place, beds and size, where it is, and what can be done. A live
 * listing brings what the portals show; the viewer's own card (`row`) adds the
 * rest: its board reference, Bayut's last answer and Take off Bayut.
 */

export type PropertyItem = {
  unitId: string;
  cover: string | null;
  purpose: "rent" | "sale" | null;
  price: string | null;
  title: string;
  place: string | null;
  size: string;
  meta: string;
  agentName: string | null;
  chips: { text: string; kind: string }[];
  why: string | null;
  canOpen: boolean;
  takeOff: boolean;
  /** Made in Nexus: it comes off with the card's own switch. */
  offOnCard: boolean;
};

export const aed = (n: number | null) => (n === null ? null : `AED ${Math.round(n).toLocaleString("en-US")}`);

const priceWords = (n: number | null, purpose: "rent" | "sale" | null) => {
  const price = aed(n);
  return price ? `${price}${purpose === "rent" ? " / year" : ""}` : null;
};

export function sizeWords(l: { bedrooms: number | null; bathrooms?: number | null; sizeSqft: number | null }): string {
  const beds = l.bedrooms === null ? null : l.bedrooms === 0 ? "Studio" : `${l.bedrooms} bed`;
  const baths = l.bathrooms ? `${l.bathrooms} bath` : null;
  const size = l.sizeSqft === null ? null : `${Math.round(l.sizeSqft).toLocaleString("en-US")} sq ft`;
  return [beds, baths, size].filter(Boolean).join(" · ");
}

const SOURCE = { bayut: "From Bayut", nexus: "Made in Nexus" } as const;
const waits = (w: BayutWhere) => w === "waiting" || w === "draft" || w === "refused";
const permitWords = (permit: string | null, row: BayutRow | undefined) =>
  [permit ? `Permit ${permit}` : "No permit yet", bayutPermitWords(row?.unit.bayutImport?.permitStatus)].filter(Boolean).join(" · ");

export function liveItem(l: LiveListing, row?: BayutRow): PropertyItem {
  const chips: PropertyItem["chips"] = [];
  if (l.onBayut) chips.push({ text: "Live on Bayut", kind: "live" });
  if (l.onDubizzle) chips.push({ text: "Live on dubizzle", kind: "live" });
  // Live on one and still on its way to the other: say so, as the old list did.
  if (row && !l.onBayut && waits(row.bayut)) chips.push({ text: `Bayut: ${WHERE_WORD[row.bayut]}`, kind: row.bayut });
  if (row && !l.onDubizzle && waits(row.dubizzle)) chips.push({ text: `dubizzle: ${WHERE_WORD[row.dubizzle]}`, kind: row.dubizzle });
  return {
    unitId: l.unitId,
    cover: l.cover,
    purpose: l.purpose,
    price: priceWords(l.priceAed, l.purpose),
    title: l.title ?? "No title",
    place: l.place,
    size: sizeWords(l),
    meta: [l.reference ? `Ref ${l.reference}` : null, permitWords(l.permitNumber, row), row ? `Card ${row.unit.reference}` : null, SOURCE[l.source]]
      .filter(Boolean)
      .join(" · "),
    agentName: l.agentName,
    chips,
    why: row ? bayutWhy(row) : null,
    canOpen: l.canOpen,
    takeOff: !!row && canTakeOff(row),
    offOnCard: l.canOpen && l.source === "nexus",
  };
}

export function notLiveItem(row: BayutRow): PropertyItem {
  const u = row.unit;
  const place = [u.building, u.subCommunity, u.community].filter((p): p is string => !!p && p.trim() !== "").join(", ");
  const ref = u.bayutImport?.bayutReference ?? u.bayutImport?.bayutId ?? null;
  return {
    unitId: u.id,
    cover: row.cover,
    purpose: u.purpose,
    price: priceWords(u.priceAed, u.purpose),
    title: u.title ?? u.reference,
    place: place || null,
    size: sizeWords(u),
    meta: [ref ? `Ref ${ref}` : null, permitWords(u.permitNumber, row), u.title ? `Card ${u.reference}` : null, SOURCE[row.source]].filter(Boolean).join(" · "),
    agentName: u.agent?.name ?? null,
    chips: everSent(u)
      ? [
          { text: `Bayut: ${WHERE_WORD[row.bayut]}`, kind: row.bayut },
          { text: `dubizzle: ${WHERE_WORD[row.dubizzle]}`, kind: row.dubizzle },
        ]
      : [{ text: "Not on Bayut yet", kind: "off" }],
    why: notLiveWhy(row),
    canOpen: true,
    takeOff: canTakeOff(row),
    offOnCard: row.source === "nexus" && (waits(row.bayut) || waits(row.dubizzle)),
  };
}

/** Take off Bayut, asked first (5 Dec 2026). */
function TakeOff({ name, onTakeOff }: { name: string; onTakeOff: () => Promise<boolean> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="kit-pill quiet" onClick={() => setAsking(true)}>
        Take off Bayut
      </button>
    );
  }
  return (
    <div className="wf-from-bayut-confirm" role="group" aria-label={`Take ${name} off Bayut`}>
      <p>Take it off Bayut? It stops showing at once. No credits are used.</p>
      <button
        type="button"
        className="kit-pill wf-from-bayut-yes"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const done = await onTakeOff();
          setBusy(false);
          if (done) setAsking(false);
        }}
      >
        {busy ? "Taking it off…" : "Yes, take it off"}
      </button>{" "}
      <button type="button" className="kit-pill quiet" disabled={busy} onClick={() => setAsking(false)}>
        Keep it
      </button>
    </div>
  );
}

export function Property({
  item,
  shape,
  showPurpose,
  showAgent,
  cardHref,
  onTakeOff,
}: {
  item: PropertyItem;
  shape: "row" | "card";
  /** "For rent" or "For sale" on it, where the tab does not already say. */
  showPurpose: boolean;
  showAgent: boolean;
  cardHref: (unitId: string) => string;
  onTakeOff?: (unitId: string) => Promise<boolean>;
}) {
  return (
    <li className={`mp-item is-${shape}`}>
      <div className="mp-photo">
        {item.cover ? <img src={item.cover} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="mp-nophoto">No photo</span>}
        {showPurpose && item.purpose ? <span className="mp-purpose">{item.purpose === "rent" ? "For rent" : "For sale"}</span> : null}
      </div>
      <div className="mp-text">
        <strong className="mp-price">{item.price ?? "No price"}</strong>
        <span className="mp-title" dir="auto">
          {item.title}
        </span>
        {item.place ? (
          <span className="mp-place" dir="auto">
            {item.place}
          </span>
        ) : null}
        {item.size ? <span className="mp-size">{item.size}</span> : null}
        <span className="mp-meta" dir="auto">
          {item.meta}
        </span>
        {showAgent || !item.canOpen ? <span className="mp-agent">{item.agentName ? `Listed by ${item.agentName}` : "No agent"}</span> : null}
      </div>
      <div className="mp-side">
        <div className="mp-chips">
          {item.chips.map((c) => (
            <span key={c.text} className={`wf-bayut-chip is-${c.kind}`}>
              {c.text}
            </span>
          ))}
        </div>
        {item.why ? (
          <p className="mp-why" dir="auto">
            {item.why}
          </p>
        ) : null}
        <div className="mp-actions">
          {item.canOpen ? (
            <a className="kit-pill" href={cardHref(item.unitId)}>
              Open card
            </a>
          ) : null}
          {item.takeOff && onTakeOff ? <TakeOff name={item.title} onTakeOff={() => onTakeOff(item.unitId)} /> : null}
          {item.offOnCard ? <span className="mp-note">Switch it off on the card</span> : null}
        </div>
      </div>
    </li>
  );
}
