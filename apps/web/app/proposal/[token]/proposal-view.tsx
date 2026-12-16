import { AMENITY_WORDS, proposalPrice, whatsappLink, type ProposalUnit, type ProposalView } from "@nexus/shared";
import { PrintButton, ProposalBeacon, UnitInterest } from "./proposal-actions";

/**
 * What a client sees on a proposal link (16 Dec 2026): each unit as the
 * portals show it — photos, price, facts, area, description, amenities — with
 * the permit and the listing agent's BRN, the agency's ORN, "I'm interested"
 * per unit and the agent's WhatsApp. Never the owner, notes, building or the
 * unit's reference: the API never sends them. Prints as a PDF.
 * Spec: docs/superpowers/specs/2026-12-16-proposals-design.md "Screen"
 */

type Words = {
  forName: (n: string) => string;
  count: (n: number) => string;
  interested: string;
  thanks: (agent: string) => string;
  failed: (agent: string) => string;
  pdf: string;
  whatsapp: (agent: string) => string;
  yourAgent: string;
  listedBy: string;
  permit: string;
  until: (d: string) => string;
  onRequest: string;
  perYear: string;
  bed: (n: number) => string;
  bath: (n: number) => string;
  sqft: string;
  available: (d: string) => string;
  gone: string;
};

const EN: Words = {
  forName: (n) => `For ${n}`,
  count: (n) => (n === 1 ? "1 property" : `${n} properties`),
  interested: "I'm interested",
  thanks: (a) => `You said you are interested — ${a} will be in touch.`,
  failed: (a) => `That did not go through — please message ${a} directly.`,
  pdf: "Download PDF",
  whatsapp: (a) => `WhatsApp ${a}`,
  yourAgent: "Your agent",
  listedBy: "Listed by",
  permit: "Trakheesi permit",
  until: (d) => `This link works until ${d}.`,
  onRequest: "Price on request",
  perYear: " a year",
  bed: (n) => (n === 0 ? "Studio" : n === 1 ? "1 bedroom" : `${n} bedrooms`),
  bath: (n) => (n === 1 ? "1 bathroom" : `${n} bathrooms`),
  sqft: "sq ft",
  available: (d) => `Available from ${d}`,
  gone: "This proposal is no longer available. Ask the agent who sent it.",
};

const AR: Words = {
  forName: (n) => `إلى ${n}`,
  count: (n) => (n === 1 ? "عقار واحد" : `${n} عقارات`),
  interested: "أنا مهتم",
  thanks: (a) => `شكراً — سيتواصل معك ${a}.`,
  failed: (a) => `لم يتم الإرسال — يرجى مراسلة ${a} مباشرة.`,
  pdf: "تنزيل PDF",
  whatsapp: (a) => `واتساب ${a}`,
  yourAgent: "وكيلك",
  listedBy: "معروض من",
  permit: "تصريح تراخيصي",
  until: (d) => `هذا الرابط صالح حتى ${d}.`,
  onRequest: "السعر عند الطلب",
  perYear: " سنوياً",
  bed: (n) => (n === 0 ? "استوديو" : `${n} غرف نوم`),
  bath: (n) => `${n} حمامات`,
  sqft: "قدم مربع",
  available: (d) => `متاح من ${d}`,
  gone: "هذا العرض لم يعد متاحاً. اسأل الوكيل الذي أرسله.",
};

const word = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll("_", " ");
const FURNISHING: Record<string, string> = { furnished: "Furnished", semi_furnished: "Semi-furnished", unfurnished: "Unfurnished" };
const date = (iso: string, lang: "en" | "ar") =>
  new Date(iso).toLocaleDateString(lang === "ar" ? "ar-AE" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dubai" });

function photoSrc(photo: string, token: string, apiUrl: string): string {
  return /^https:\/\//.test(photo) ? photo : `${apiUrl}/proposals/${token}/photos/${photo}.jpg`;
}

function UnitBlock({ unit, view, token, apiUrl, t }: { unit: ProposalUnit; view: ProposalView; token: string; apiUrl: string; t: Words }) {
  const price =
    unit.priceAed === null ? t.onRequest : `${proposalPrice(unit.priceAed, view.currency)}${unit.purpose === "rent" ? t.perYear : ""}`;
  const place = [unit.subCommunity, unit.community].filter(Boolean).join(", ");
  const facts = [
    unit.propertyType ? word(unit.propertyType) : null,
    unit.bedrooms !== null ? t.bed(unit.bedrooms) : null,
    unit.bathrooms !== null ? t.bath(unit.bathrooms) : null,
    unit.sizeSqft !== null ? `${unit.sizeSqft.toLocaleString("en-US")} ${t.sqft}` : null,
    unit.furnishing ? FURNISHING[unit.furnishing] ?? word(unit.furnishing) : null,
  ].filter((f): f is string => !!f);
  return (
    <article className="proposal-unit">
      <div className="proposal-photos">
        {unit.photos.map((p, i) => (
          // eslint-disable-next-line @next/next/no-img-element -- photos come through the link or from Bayut
          <img key={p} src={photoSrc(p, token, apiUrl)} alt={`${unit.title} — ${i + 1}`} loading={i === 0 ? "eager" : "lazy"} referrerPolicy="no-referrer" />
        ))}
      </div>
      <h2 className="proposal-title" dir="auto">
        {unit.title}
      </h2>
      <p className="proposal-price">{price}</p>
      {place ? <p className="proposal-place">{place}</p> : null}
      <ul className="proposal-facts">
        {facts.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
      {unit.description ? (
        <p className="proposal-description" dir="auto">
          {unit.description}
        </p>
      ) : null}
      {unit.amenities.length > 0 ? (
        <ul className="proposal-facts">
          {unit.amenities.map((a) => (
            <li key={a}>{AMENITY_WORDS[a as keyof typeof AMENITY_WORDS] ?? word(a)}</li>
          ))}
        </ul>
      ) : null}
      {unit.availableFrom ? <p className="proposal-note">{t.available(date(unit.availableFrom, view.language))}</p> : null}
      <p className="proposal-licence">
        {t.listedBy} {unit.agent.name}
        {unit.agent.brn ? ` · BRN ${unit.agent.brn}` : ""}
        {unit.permitNumber ? ` · ${t.permit} ${unit.permitNumber}` : ""}
      </p>
      <div className="proposal-actions proposal-no-print">
        <UnitInterest
          token={token}
          apiUrl={apiUrl}
          unitId={unit.unitId}
          already={view.interestedUnitIds.includes(unit.unitId)}
          label={t.interested}
          thanks={t.thanks(view.contact.firstName)}
          failed={t.failed(view.contact.firstName)}
        />
      </div>
    </article>
  );
}

export function ProposalPage({ view, token, apiUrl }: { view: ProposalView; token: string; apiUrl: string }) {
  const t = view.language === "ar" ? AR : EN;
  const whatsapp = whatsappLink(view.contact.whatsapp, view.language === "ar" ? "مرحباً، بخصوص العقارات التي أرسلتها" : "Hi, about the properties you sent me");
  return (
    <div className="proposal-card" dir={view.language === "ar" ? "rtl" : "ltr"} lang={view.language}>
      <ProposalBeacon token={token} apiUrl={apiUrl} />
      <header className="proposal-head">
        <p className="proposal-business">{view.businessName}</p>
        <p className="proposal-for">
          {view.recipientFirstName ? `${t.forName(view.recipientFirstName)} · ` : ""}
          {t.count(view.units.length)}
        </p>
        <div className="proposal-actions proposal-no-print">
          <PrintButton label={t.pdf} />
          {whatsapp ? (
            <a className="proposal-button quiet" href={whatsapp} target="_blank" rel="noopener noreferrer">
              {t.whatsapp(view.contact.firstName)}
            </a>
          ) : null}
        </div>
      </header>
      {view.units.map((u) => (
        <UnitBlock key={u.unitId} unit={u} view={view} token={token} apiUrl={apiUrl} t={t} />
      ))}
      <footer className="proposal-agent">
        <p className="proposal-agent-name">
          {t.yourAgent}: {view.contact.name}
        </p>
        <p className="proposal-licence">
          {view.businessName}
          {view.orn ? ` · ORN ${view.orn}` : ""}
        </p>
        <p className="proposal-note">{t.until(date(view.expiresAt, view.language))}</p>
      </footer>
    </div>
  );
}

export function ProposalGone() {
  return (
    <div className="proposal-card">
      <p className="proposal-gone">{EN.gone}</p>
    </div>
  );
}
