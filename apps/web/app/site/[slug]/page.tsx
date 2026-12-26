import type { Metadata } from "next";
import { fontVariables } from "@/lib/fonts";
import { SiteView, type SitePage } from "./site-view";
import "../../deck/off-plan/offplan-search.css";
import "../site.css";

/**
 * The agency website (16 Dec 2026): a business's public page, off until an
 * admin switches it on in the console (Website). Read fresh on every visit so
 * a listing taken off Bayut, closed or made a pocket listing leaves at once.
 */

export const dynamic = "force-dynamic";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

async function load(slug: string): Promise<SitePage | null> {
  try {
    const res = await fetch(`${API_URL}/site/${encodeURIComponent(slug)}`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as SitePage) : null;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const site = await load(params.slug);
  if (!site) return { title: { absolute: "Not available" }, robots: { index: false, follow: false } };
  const description = site.about ?? `Properties for sale and rent in Dubai from ${site.businessName}.`;
  return {
    title: { absolute: `${site.businessName} · Properties in Dubai` },
    description,
    openGraph: { title: site.businessName, description, siteName: site.businessName, url: undefined },
  };
}

export default async function AgencySitePage({ params }: { params: { slug: string } }) {
  const site = await load(params.slug);
  return (
    <div className={`site-page ${fontVariables}`}>
      {site ? (
        <SiteView site={site} slug={params.slug} apiUrl={API_URL} />
      ) : (
        <main className="site-wrap site-missing">
          <h1>This website is not available.</h1>
          <p>Check the address, or contact the agency directly.</p>
        </main>
      )}
    </div>
  );
}
