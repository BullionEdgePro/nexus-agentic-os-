import type { Metadata } from "next";
import { fontVariables } from "@/lib/fonts";
import { LeadFormPage, type DeskServiceChoice } from "./lead-form";
import "../../deck/deck.css";
import "../lead.css";

/**
 * A lead form's page (16 Dec 2026): what a QR code or a form link opens — the
 * business's name, the form's name and four fields. No sign-in.
 * Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: { absolute: "Get in touch" },
  description: "Tell us what you are looking for.",
  openGraph: { title: "Get in touch", description: "Tell us what you are looking for.", siteName: undefined, url: undefined },
  robots: { index: false, follow: false, nocache: true },
};

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

/** A JurisPrime form also carries its desk services (22 Dec 2026). */
type FormAnswer = { businessName: string; formName: string; desk?: true; services?: DeskServiceChoice[] };

async function load(token: string): Promise<FormAnswer | null> {
  try {
    const res = await fetch(`${API_URL}/lead-forms/${encodeURIComponent(token)}`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as FormAnswer) : null;
  } catch {
    return null;
  }
}

export default async function LeadRoute({ params }: { params: { token: string } }) {
  const form = await load(params.token);
  return (
    <main className={`lead-page ${fontVariables}`}>
      {form ? (
        <LeadFormPage
          token={params.token}
          apiUrl={API_URL}
          businessName={form.businessName}
          formName={form.formName}
          desk={form.desk ? { services: form.services ?? [] } : undefined}
        />
      ) : (
        <p className="lead-gone">This form is not taking messages any more.</p>
      )}
    </main>
  );
}
