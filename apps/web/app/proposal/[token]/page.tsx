import type { Metadata } from "next";
import type { ProposalView } from "@nexus/shared";
import { fontVariables } from "@/lib/fonts";
import { ProposalGone, ProposalPage } from "./proposal-view";
import "../../deck/deck.css";
import "../proposal.css";

/**
 * A proposal's private page (16 Dec 2026), opened by a client from the link
 * their agent sent — no sign-in. Read fresh on every request: the API checks
 * every rule each time and drops a unit that closed or stopped being ready.
 * The title says nothing about the properties, so a link preview shows nothing.
 * Spec: docs/superpowers/specs/2026-12-16-proposals-design.md "Screen"
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: { absolute: "Property proposal" },
  description: "Properties picked for you.",
  openGraph: { title: "Property proposal", description: "Properties picked for you.", siteName: undefined, url: undefined },
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

async function load(token: string): Promise<ProposalView | null> {
  try {
    const res = await fetch(`${API_URL}/proposals/${encodeURIComponent(token)}`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as ProposalView) : null;
  } catch {
    return null;
  }
}

export default async function ProposalRoute({ params }: { params: { token: string } }) {
  const view = await load(params.token);
  return (
    <main className={`proposal-page ${fontVariables}`}>
      {view ? <ProposalPage view={view} token={params.token} apiUrl={API_URL} /> : <ProposalGone />}
    </main>
  );
}
