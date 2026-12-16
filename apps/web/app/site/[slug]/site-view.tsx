"use client";

import { useMemo, useState } from "react";
import { buyingCosts, mortgageMonthly } from "@nexus/shared";

/**
 * The agency website (16 Dec 2026, like REM's agency site): the business's own
 * advert-ready listings, its off-plan projects still selling, a mortgage
 * calculator and an enquiry form that lands in Leads. English only.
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
};
export type SiteOffPlan = {
  id: string;
  name: string;
  developer: string | null;
  area: string;
  handover: string;
  startingPriceAed: number | null;
  bedrooms: string | null;
  status: string;
  plan: { booking: number; construction: number; handover: number; postHandover: number; postHandoverMonths: number };
  brochureUrl: string | null;
};
export type SitePage = {
  businessName: string;
  headline: string | null;
  about: string | null;
  orn: string | null;
  takesEnquiries: boolean;
  listings: SiteListing[];
  offPlan: SiteOffPlan[];
};
export type SiteFilter = { purpose: "any" | "sale" | "rent"; minBeds: number; maxPriceAed: number | null; q: string };

const aed = (n: number) => `AED ${Math.round(n).toLocaleString("en-US")}`;

export function siteListingsShown(listings: SiteListing[], f: SiteFilter): SiteListing[] {
  const q = f.q.trim().toLowerCase();
  return listings.filter(
    (u) =>
      (f.purpose === "any" || u.purpose === f.purpose) &&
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
              <span className="site-tag">{u.purpose === "rent" ? "For rent" : "For sale"}</span>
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

function OffPlanList({ projects }: { projects: SiteOffPlan[] }) {
  return (
    <div className="site-grid">
      {projects.map((p) => {
        const plan = [
          p.plan.booking ? `${p.plan.booking}% on booking` : "",
          p.plan.construction ? `${p.plan.construction}% during construction` : "",
          p.plan.handover ? `${p.plan.handover}% on handover` : "",
          p.plan.postHandover ? `${p.plan.postHandover}% after handover over ${p.plan.postHandoverMonths} months` : "",
        ].filter(Boolean);
        const [y, q] = p.handover.split("-");
        return (
          <article key={p.id} className="site-card site-offplan">
            <div className="site-card-body">
              <span className="site-tag site-tag-gold">{p.status === "launching" ? "Launching soon" : "Selling"}</span>
              <h3>{p.name}</h3>
              <p className="site-place">{[p.developer, p.area].filter(Boolean).join(" · ")}</p>
              <p className="site-price">{p.startingPriceAed !== null ? `From ${aed(p.startingPriceAed)}` : "Price on request"}</p>
              <p className="site-facts">
                <span>Handover {q} {y}</span>
                {p.bedrooms ? <span>{p.bedrooms} beds</span> : null}
              </p>
              <p className="site-plan">{plan.join(" · ")}</p>
              {p.brochureUrl ? (
                <a className="site-link" href={p.brochureUrl} target="_blank" rel="noopener noreferrer">
                  Brochure
                </a>
              ) : null}
            </div>
          </article>
        );
      })}
    </div>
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

function EnquiryForm({ slug, apiUrl, about, onClear }: { slug: string; apiUrl: string; about: SiteListing | null; onClear: () => void }) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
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
        body: JSON.stringify({ ...data, unitId: about?.id }),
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
  const [about, setAbout] = useState<SiteListing | null>(null);
  const shown = useMemo(() => siteListingsShown(site.listings, filter), [site.listings, filter]);
  const enquire = (u: SiteListing) => {
    setAbout(u);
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
              {(["any", "sale", "rent"] as const).map((p) => (
                <button key={p} type="button" aria-pressed={filter.purpose === p} onClick={() => setFilter({ ...filter, purpose: p })}>
                  {p === "any" ? "All" : p === "sale" ? "Buy" : "Rent"}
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
              <SiteListings listings={shown} slug={slug} apiUrl={apiUrl} onEnquire={enquire} />
            </>
          )}
        </section>
        {site.offPlan.length > 0 ? (
          <section id="off-plan" className="site-section">
            <h2>Off-plan projects</h2>
            <OffPlanList projects={site.offPlan} />
          </section>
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
