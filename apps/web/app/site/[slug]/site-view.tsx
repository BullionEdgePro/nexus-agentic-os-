"use client";

import { useEffect, useMemo, useState } from "react";
import { NO_OFFPLAN_FILTER, buyingCosts, mortgageMonthly, offPlanShown, type OffPlanFilter, type PublicOffPlan } from "@nexus/shared";
import { OffPlanCard, OffPlanSearch, useSteps } from "@/app/deck/off-plan/offplan-search";

/**
 * The agency website (16 Dec 2026, like REM's agency site): the business's own
 * advert-ready listings, its off-plan projects still selling, a mortgage
 * calculator and an enquiry form that lands in Leads. English only. Since 26
 * Dec 2026 the off-plan projects have the CRM's search, and a buyer can enquire
 * about one.
 */

export type SiteListing = {
  id: string;
  title: string;
  description: string;
  purpose: "rent" | "sale";
  priceAed: number;
  propertyType: string;
  bedrooms: number | null;
  bathrooms: number | null;
  sizeSqft: number;
  furnishing: string | null;
  community: string;
  subCommunity: string | null;
  amenities: string[];
  photoIds: string[];
  agent: { name: string; brn: string; whatsapp: string | null };
  permitNumber: string;
  /** Not completed yet, Bayut says (26 Dec 2026). */
  offPlan?: boolean;
};
export type SitePage = {
  businessName: string;
  headline: string | null;
  about: string | null;
  orn: string | null;
  takesEnquiries: boolean;
  listings: SiteListing[];
  /** The newest 24 of them; offPlanTotal says how many there are. */
  offPlan: PublicOffPlan[];
  offPlanTotal: number;
};
/** What an enquiry is about: a listing or an off-plan project. */
type About = { title: string; unitId?: string; projectId?: string };
export type SiteFilter = { purpose: "any" | "sale" | "rent" | "off-plan"; minBeds: number; maxPriceAed: number | null; q: string };

const aed = (n: number) => `AED ${Math.round(n).toLocaleString("en-US")}`;

export function siteListingsShown(listings: SiteListing[], f: SiteFilter): SiteListing[] {
  const q = f.q.trim().toLowerCase();
  return listings.filter(
    (u) =>
      (f.purpose === "any" || (f.purpose === "off-plan" ? u.offPlan === true : u.purpose === f.purpose)) &&
      (f.minBeds === 0 || (u.bedrooms ?? 0) >= f.minBeds) &&
      (f.maxPriceAed === null || u.priceAed <= f.maxPriceAed) &&
      (!q || [u.title, u.community, u.subCommunity ?? "", u.propertyType].some((s) => s.toLowerCase().includes(q)))
  );
}

export function SiteListings({
  listings,
  slug,
  apiUrl,
  onEnquire,
}: {
  listings: SiteListing[];
  slug: string;
  apiUrl: string;
  onEnquire: (unit: SiteListing) => void;
}) {
  if (listings.length === 0) return <p className="site-empty">No properties match. Try fewer filters, or send us a message below.</p>;
  return (
    <div className="site-grid">
      {listings.map((u) => {
        const place = [u.subCommunity, u.community].filter(Boolean).join(", ");
        const wa = u.agent.whatsapp ? `https://wa.me/${u.agent.whatsapp}?text=${encodeURIComponent(`Hello ${u.agent.name}, I'm interested in "${u.title}" (permit ${u.permitNumber}).`)}` : null;
        return (
          <article key={u.id} className="site-card">
            <div className="site-photo">
              {u.photoIds[0] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`${apiUrl}/site/${encodeURIComponent(slug)}/photos/${u.id}/${u.photoIds[0]}.jpg`} alt={u.title} loading="lazy" />
              ) : null}
              <span className="site-tag">{u.offPlan ? "Off-plan" : u.purpose === "rent" ? "For rent" : "For sale"}</span>
            </div>
            <div className="site-card-body">
              <p className="site-price">
                {aed(u.priceAed)}
                {u.purpose === "rent" ? " / year" : ""}
              </p>
              <h3>{u.title}</h3>
              <p className="site-place">{place}</p>
              <p className="site-facts">
                <span>{u.propertyType.charAt(0).toUpperCase() + u.propertyType.slice(1)}</span>
                {u.bedrooms !== null ? <span>{u.bedrooms === 0 ? "Studio" : `${u.bedrooms} beds`}</span> : null}
                {u.bathrooms !== null ? <span>{u.bathrooms} baths</span> : null}
                <span>{u.sizeSqft.toLocaleString("en-US")} sq ft</span>
              </p>
              <p className="site-legal">
                Permit {u.permitNumber} · {u.agent.name}, BRN {u.agent.brn}
              </p>
              <div className="site-actions">
                <button type="button" className="site-btn" onClick={() => onEnquire(u)}>
                  Enquire
                </button>
                {wa ? (
                  <a className="site-btn site-btn-wa" href={wa} target="_blank" rel="noopener noreferrer">
                    WhatsApp
                  </a>
                ) : null}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

/**
 * The off-plan projects with the CRM's own search (26 Dec 2026). The page
 * arrives with the newest 24; the rest are fetched once it is open, so a
 * thousand projects do not slow it down.
 */
const OFFPLAN_STATUS_PICKS = ["open", "selling", "launching"] as const;
export function SiteOffPlanSection({
  first,
  total,
  slug,
  apiUrl,
  onEnquire,
}: {
  first: PublicOffPlan[];
  total: number;
  slug: string;
  apiUrl: string;
  /** Null when the site takes no enquiries. */
  onEnquire: ((p: PublicOffPlan) => void) | null;
}) {
  const [all, setAll] = useState(first);
  const [state, setState] = useState<"ready" | "loading" | "failed">(total > first.length ? "loading" : "ready");
  const [filter, setFilter] = useState<OffPlanFilter>(NO_OFFPLAN_FILTER);
  useEffect(() => {
    if (total <= first.length) return;
    let left = false;
    fetch(`${apiUrl}/site/${encodeURIComponent(slug)}/off-plan`)
      .then((r) => (r.ok ? (r.json() as Promise<{ projects: PublicOffPlan[] }>) : Promise.reject(new Error(String(r.status)))))
      .then((r) => !left && (setAll(r.projects), setState("ready")))
      .catch(() => !left && setState("failed"));
    return () => {
      left = true;
    };
  }, [apiUrl, slug, total, first.length]);
  const shown = useMemo(() => offPlanShown(all, filter), [all, filter]);
  const [steps, more] = useSteps(shown.length, filter);
  const note =
    state === "loading" ? `Loading all ${total.toLocaleString("en-US")} projects…` : state === "failed" ? `These are the newest ${all.length} of ${total.toLocaleString("en-US")}. Refresh the page to see the rest.` : undefined;
  return (
    <section id="off-plan" className="site-section">
      <h2>Off-plan projects</h2>
      <OffPlanSearch projects={all} filter={filter} onChange={setFilter} shown={shown.length} statuses={OFFPLAN_STATUS_PICKS} note={note} />
      {shown.length === 0 ? (
        <p className="site-empty">No projects match. Try fewer filters, or send us a message below.</p>
      ) : (
        <ul className="op-grid">
          {shown.slice(0, steps).map((p) => (
            <li key={p.id}>
              <OffPlanCard project={p}>
                {onEnquire ? (
                  <button type="button" className="site-btn" onClick={() => onEnquire(p)}>
                    Enquire
                  </button>
                ) : null}
              </OffPlanCard>
            </li>
          ))}
        </ul>
      )}
      {more}
    </section>
  );
}

export function MortgageCalculator({ initialPrice = 1_500_000 }: { initialPrice?: number }) {
  const [price, setPrice] = useState(initialPrice);
  const [downPct, setDownPct] = useState(20);
  const [ratePct, setRatePct] = useState(4.5);
  const [years, setYears] = useState(25);
  const monthly = mortgageMonthly({ priceAed: price, downPct, ratePct, years });
  const loan = Math.max(0, price * (1 - downPct / 100));
  const costs = buyingCosts(price, loan);
  const num = (set: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const n = Number(e.target.value.replace(/,/g, ""));
    if (Number.isFinite(n) && n >= 0) set(n);
  };
  return (
    <div className="site-calc">
      <h2>Mortgage calculator</h2>
      <div className="site-calc-grid">
        <label>
          Property price (AED)
          <input inputMode="numeric" value={price.toLocaleString("en-US")} onChange={num(setPrice)} />
        </label>
        <label>
          Down payment (%)
          <input type="number" min={0} max={100} value={downPct} onChange={num((n) => setDownPct(Math.min(100, n)))} />
        </label>
        <label>
          Interest rate (%)
          <input type="number" min={0} max={20} step={0.1} value={ratePct} onChange={num((n) => setRatePct(Math.min(20, n)))} />
        </label>
        <label>
          Years
          <input type="number" min={1} max={30} value={years} onChange={num((n) => setYears(Math.min(30, Math.max(1, n))))} />
        </label>
      </div>
      <p className="site-calc-result">
        <strong>{aed(monthly)}</strong> per month on {aed(loan)} borrowed
      </p>
      <dl className="site-calc-costs">
        <dt>DLD fee (4%)</dt>
        <dd>{aed(costs.dldFee)}</dd>
        <dt>Mortgage registration</dt>
        <dd>{aed(costs.mortgageRegistration)}</dd>
        <dt>Agency fee (2% + VAT)</dt>
        <dd>{aed(costs.agencyFee)}</dd>
        <dt>One-off costs</dt>
        <dd>{aed(costs.total)}</dd>
      </dl>
      <p className="site-note">An estimate only. Your bank sets the final rate and terms.</p>
    </div>
  );
}

function EnquiryForm({ slug, apiUrl, about, onClear }: { slug: string; apiUrl: string; about: About | null; onClear: () => void }) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  // Enquire pressed on another one after sending: the form comes back for it.
  useEffect(() => {
    if (about) setState((s) => (s === "sent" ? "idle" : s));
  }, [about]);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    setState("sending");
    setError("");
    const failed = (text: string) => {
      setError(text);
      setState("idle");
    };
    let res: Response;
    try {
      res = await fetch(`${apiUrl}/site/${encodeURIComponent(slug)}/enquiry`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...data, unitId: about?.unitId, projectId: about?.projectId }),
      });
    } catch {
      // The browser's own words ("Failed to fetch") mean nothing to a buyer.
      return failed("We could not reach the agency just now. Please try again in a moment, or call us.");
    }
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return failed(body.error ?? "We could not send that. Please try again, or call us.");
    setState("sent");
  }
  if (state === "sent") return <p className="site-thanks">Thank you. One of our agents will contact you shortly.</p>;
  return (
    <form className="site-form" onSubmit={submit}>
      {about ? (
        <p className="site-about">
          About: <strong>{about.title}</strong>{" "}
          <button type="button" className="site-link" onClick={onClear}>
            Clear
          </button>
        </p>
      ) : null}
      <label>
        Your name
        <input name="name" required maxLength={100} autoComplete="name" />
      </label>
      <label>
        Phone or WhatsApp
        <input name="phone" type="tel" autoComplete="tel" placeholder="+971 50 123 4567" />
      </label>
      <label>
        Email
        <input name="email" type="email" autoComplete="email" />
      </label>
      <label className="site-form-wide">
        Message
        <textarea name="message" rows={3} maxLength={1500} placeholder="What are you looking for?" />
      </label>
      {/* Left empty by people; bots fill it in. */}
      <input name="website" tabIndex={-1} autoComplete="off" className="site-trap" aria-hidden="true" />
      {error ? (
        <p className="site-error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="site-btn" disabled={state === "sending"}>
        {state === "sending" ? "Sending…" : "Send"}
      </button>
    </form>
  );
}

export function SiteView({ site, slug, apiUrl }: { site: SitePage; slug: string; apiUrl: string }) {
  const [filter, setFilter] = useState<SiteFilter>({ purpose: "any", minBeds: 0, maxPriceAed: null, q: "" });
  const [about, setAbout] = useState<About | null>(null);
  const shown = useMemo(() => siteListingsShown(site.listings, filter), [site.listings, filter]);
  const hasOffPlanUnits = site.listings.some((u) => u.offPlan);
  const enquire = (what: About) => {
    setAbout(what);
    document.getElementById("contact")?.scrollIntoView({ behavior: "smooth" });
  };
  return (
    <>
      <header className="site-hero">
        <div className="site-wrap">
          <p className="site-brand">{site.businessName}</p>
          <h1>{site.headline ?? "Find your next home in Dubai"}</h1>
          {site.about ? <p className="site-lead">{site.about}</p> : null}
          <nav className="site-nav" aria-label="Sections">
            <a href="#listings">Properties</a>
            {site.offPlan.length > 0 ? <a href="#off-plan">Off-plan</a> : null}
            <a href="#mortgage">Mortgage</a>
            {site.takesEnquiries ? <a href="#contact">Contact</a> : null}
          </nav>
        </div>
      </header>
      <main className="site-wrap">
        <section id="listings" className="site-section">
          <h2>Properties</h2>
          <div className="site-filters" role="search">
            <div className="site-pills" role="group" aria-label="Buy or rent">
              {(hasOffPlanUnits ? (["any", "sale", "rent", "off-plan"] as const) : (["any", "sale", "rent"] as const)).map((p) => (
                <button key={p} type="button" aria-pressed={filter.purpose === p} onClick={() => setFilter({ ...filter, purpose: p })}>
                  {p === "any" ? "All" : p === "sale" ? "Buy" : p === "rent" ? "Rent" : "Off-plan"}
                </button>
              ))}
            </div>
            <select aria-label="Bedrooms" value={filter.minBeds} onChange={(e) => setFilter({ ...filter, minBeds: Number(e.target.value) })}>
              <option value={0}>Any bedrooms</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}+ beds
                </option>
              ))}
            </select>
            <input
              aria-label="Budget up to (AED)"
              inputMode="numeric"
              placeholder="Budget up to (AED)"
              onChange={(e) => {
                const n = Number(e.target.value.replace(/[^0-9]/g, ""));
                setFilter({ ...filter, maxPriceAed: n > 0 ? n : null });
              }}
            />
            <input aria-label="Area or keyword" placeholder="Area or keyword" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
          </div>
          {site.listings.length === 0 ? (
            <p className="site-empty">New properties are coming soon. Tell us what you are looking for and an agent will call you.</p>
          ) : (
            <>
              <p className="site-count">
                {shown.length} of {site.listings.length} {site.listings.length === 1 ? "property" : "properties"}
              </p>
              <SiteListings listings={shown} slug={slug} apiUrl={apiUrl} onEnquire={(u) => enquire({ title: u.title, unitId: u.id })} />
            </>
          )}
        </section>
        {site.offPlan.length > 0 ? (
          <SiteOffPlanSection
            first={site.offPlan}
            total={site.offPlanTotal}
            slug={slug}
            apiUrl={apiUrl}
            onEnquire={site.takesEnquiries ? (p) => enquire({ title: p.name, projectId: p.id }) : null}
          />
        ) : null}
        <section id="mortgage" className="site-section">
          <MortgageCalculator initialPrice={site.listings.find((u) => u.purpose === "sale")?.priceAed ?? 1_500_000} />
        </section>
        {site.takesEnquiries ? (
          <section id="contact" className="site-section">
            <h2>Talk to an agent</h2>
            <EnquiryForm slug={slug} apiUrl={apiUrl} about={about} onClear={() => setAbout(null)} />
          </section>
        ) : null}
      </main>
      <footer className="site-foot">
        <div className="site-wrap">
          <p>
            © {new Date().getFullYear()} {site.businessName}
            {site.orn ? ` · ORN ${site.orn}` : ""}
          </p>
        </div>
      </footer>
    </>
  );
}
