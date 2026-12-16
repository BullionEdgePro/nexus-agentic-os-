import type { Metadata } from "next";
import type { AgreementForSigning } from "@nexus/shared";
import { fontVariables } from "@/lib/fonts";
import { AgreementGone, SignedCopy } from "../../sign/agreement-view";
import "../../deck/deck.css";
import "../../sign/sign.css";

/**
 * An agreement's copy (16 Dec 2026): every field, the terms and each
 * signature, ready to print or save as a PDF. Opened from the deal's window by
 * the agreement's own private link.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: { absolute: "Agreement" },
  description: "A signed agreement.",
  openGraph: { title: "Agreement", description: "A signed agreement.", siteName: undefined, url: undefined },
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

async function load(token: string): Promise<AgreementForSigning | null> {
  try {
    const res = await fetch(`${API_URL}/agreements/copy/${encodeURIComponent(token)}`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as AgreementForSigning) : null;
  } catch {
    return null;
  }
}

export default async function AgreementCopyRoute({ params }: { params: { token: string } }) {
  const view = await load(params.token);
  return (
    <main className={`sign-page ${fontVariables}`}>
      {view ? <SignedCopy view={view} token={params.token} apiUrl={API_URL} /> : <AgreementGone />}
    </main>
  );
}
