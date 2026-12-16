/**
 * The agency website (16 Dec 2026, like REM's agency site): one public page per
 * business, off until an admin switches it on. It shows only units that pass
 * the same advert checks as Bayut (permit, agent BRN, office ORN) and are not
 * pocket listings, the off-plan projects still selling, a mortgage calculator
 * and an enquiry form that lands in Leads.
 */

export type WebsiteSettingsFields = { enabled: boolean; headline: string | null; about: string | null };

export function parseWebsiteSettings(raw: unknown): { ok: true; value: WebsiteSettingsFields } | { ok: false; error: string } {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  if (typeof r.enabled !== "boolean") return { ok: false, error: "Say whether the website is on or off." };
  const text = (v: unknown, max: number): string | null | undefined => {
    if (v === null || v === undefined) return null;
    if (typeof v !== "string") return undefined;
    const t = v.trim();
    return !t ? null : t.length > max ? undefined : t;
  };
  const headline = text(r.headline, 120);
  if (headline === undefined) return { ok: false, error: "Keep the headline under 120 characters." };
  const about = text(r.about, 1000);
  if (about === undefined) return { ok: false, error: "Keep the about text under 1,000 characters." };
  return { ok: true, value: { enabled: r.enabled, headline, about } };
}

/** A unit goes on the site only when it could go on Bayut, is not a pocket listing and has an agent. */
export function websiteShows(unit: { pocket: { on: boolean }; agent: { id: string } | null }, problems: string[]): boolean {
  return problems.length === 0 && !unit.pocket.on && unit.agent !== null;
}

export type MortgageInput = { priceAed: number; downPct: number; ratePct: number; years: number };

/** The monthly repayment on what is borrowed (a standard repayment mortgage). */
export function mortgageMonthly({ priceAed, downPct, ratePct, years }: MortgageInput): number {
  const loan = priceAed * (1 - downPct / 100);
  const n = Math.round(years * 12);
  if (loan <= 0 || n <= 0) return 0;
  const r = ratePct / 100 / 12;
  if (r === 0) return loan / n;
  return (loan * r) / (1 - Math.pow(1 + r, -n));
}

/**
 * The one-off costs a Dubai buyer should expect, as an estimate: the DLD's 4%
 * transfer fee, mortgage registration (0.25% of the loan + AED 290) and the
 * agency's 2% + 5% VAT.
 */
export function buyingCosts(priceAed: number, loanAed: number) {
  const dldFee = Math.round(priceAed * 0.04);
  const mortgageRegistration = loanAed > 0 ? Math.round(loanAed * 0.0025 + 290) : 0;
  const agencyFee = Math.round(priceAed * 0.02 * 1.05);
  return { dldFee, mortgageRegistration, agencyFee, total: dldFee + mortgageRegistration + agencyFee };
}
