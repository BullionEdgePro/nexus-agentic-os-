import type { Metadata } from "next";
import type { AgreementForSigning } from "@nexus/shared";
import { fontVariables } from "@/lib/fonts";
import { AgreementGone, SigningPage } from "../agreement-view";
import "../../deck/deck.css";
import "../sign.css";

/**
 * A signer's private page (16 Dec 2026), opened from the link their agent
 * sent — no sign-in. Read fresh on every request; the title says nothing about
 * the agreement, so a link preview shows nothing.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: { absolute: "Agreement to sign" },
  description: "An agreement for you to review and sign.",
  openGraph: { title: "Agreement to sign", description: "An agreement for you to review and sign.", siteName: undefined, url: undefined },
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

async function load(token: string): Promise<AgreementForSigning | null> {
  try {
    const res = await fetch(`${API_URL}/agreements/sign/${encodeURIComponent(token)}`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as AgreementForSigning) : null;
  } catch {
    return null;
  }
}

export default async function SignRoute({ params }: { params: { token: string } }) {
  const view = await load(params.token);
  return (
    <main className={`sign-page ${fontVariables}`}>
      {view ? <SigningPage view={view} token={params.token} apiUrl={API_URL} /> : <AgreementGone />}
    </main>
  );
}
