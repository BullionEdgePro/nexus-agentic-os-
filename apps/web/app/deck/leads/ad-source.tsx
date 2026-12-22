import { LEAD_PLATFORM_WORDS, type LeadAdSource } from "@nexus/shared";

/**
 * Where a JurisPrime lead came from (22 Dec 2026): the ad platform, campaign
 * and ad, whether they ticked consent, and the desk file the lead opened. The
 * API sends `ad` only for the JurisPrime family, so every other business's
 * Leads page shows nothing new.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §1
 */

const fileHref = (fileId: string, slug?: string | null) =>
  `/deck/desk?f=${encodeURIComponent(fileId)}${slug ? `&business=${encodeURIComponent(slug)}` : ""}`;

/** The table's Source cell: one quiet line under the form's source. */
export function AdSourceChips({ ad, slug }: { ad: LeadAdSource; slug?: string | null }) {
  return (
    <span className="ld-ad">
      {ad.platform ? <span className="ld-pill quiet">{LEAD_PLATFORM_WORDS[ad.platform]}</span> : null}
      {ad.campaign ? <span className="ld-ad-words" title="Campaign">{ad.campaign}</span> : null}
      {ad.adId ? <span className="ld-ad-words" title="Ad">Ad {ad.adId}</span> : null}
      <span className={ad.consentContact ? "ld-pill ld-ad-ok" : "ld-pill ld-ad-no"}>{ad.consentContact ? "Consent ✓" : "No consent"}</span>
      {ad.file ? (
        <a className="ld-ad-file" href={fileHref(ad.file.id, slug)}>
          {ad.service ?? ad.file.lane} · {ad.file.step}
        </a>
      ) : ad.service ? (
        <span className="ld-ad-words">{ad.service}</span>
      ) : null}
    </span>
  );
}

/** The lead's panel: the same facts, one per line. */
export function AdSourceBlock({ ad, slug }: { ad: LeadAdSource; slug?: string | null }) {
  const rows: [string, string][] = [];
  if (ad.platform) rows.push(["Platform", LEAD_PLATFORM_WORDS[ad.platform]]);
  if (ad.campaign) rows.push(["Campaign", ad.campaign]);
  if (ad.adId) rows.push(["Ad", ad.adId]);
  if (ad.service) rows.push(["Service", ad.service]);
  return (
    <section className="ld-ad-block" aria-label="Where it came from">
      <h3>Where it came from</h3>
      {rows.length ? (
        <dl>
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p className="ld-ad">
        <span className={ad.consentContact ? "ld-pill ld-ad-ok" : "ld-pill ld-ad-no"}>{ad.consentContact ? "Consent ✓" : "No consent"}</span>
        {ad.consentMarketing ? <span className="ld-pill ld-ad-ok">Offers ✓</span> : null}
        {ad.b2b ? <span className="ld-pill quiet">Business</span> : null}
      </p>
      {ad.file ? (
        <a className="kit-pill quiet" href={fileHref(ad.file.id, slug)}>
          Open the file ({ad.file.lane} · {ad.file.step}{ad.file.closed ? ", closed" : ""})
        </a>
      ) : null}
    </section>
  );
}
