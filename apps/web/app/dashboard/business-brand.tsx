"use client";

import { useId, type CSSProperties } from "react";
import { TENANTS } from "@/lib/tenants";

/**
 * Each business's REAL logo at the head of its dashboard (20 Dec 2026, the
 * owner: "put the real logo of each business on their dashboard be creative on
 * that"; 19 Dec it was a drawn emblem). Each logo is the business's own, from
 * the website Business HQ records for it, kept in public/brands so a dashboard
 * never waits on, or breaks with, another site (zipicka.com's certificate has
 * lapsed before). `logo` is the full logo for the banner, `mark` the square for
 * the switch's chips; `a` and `b` are the logo's own two colours, for the glow;
 * `dark` puts the logo on its own dark ground, as its website shows it.
 * A business without a logo of its own gets its initials on a slate tile.
 */
type Brand = { name: string; role: string; logo: string; mark: string; site: string; a: string; b: string; wide: boolean; dark?: boolean };

const roleOf = (slug: string, fallback: string) => TENANTS.find((t) => t.slug === slug)?.role ?? fallback;
const nameOf = (slug: string, fallback: string) => TENANTS.find((t) => t.slug === slug)?.name ?? fallback;

export const BRANDS: Record<string, Brand> = {
  // zipicka.com: the blue swoosh wordmark.
  zipicka: {
    name: nameOf("zipicka", "Zipicka"),
    role: roleOf("zipicka", "E-commerce"),
    logo: "/brands/zipicka-logo.png",
    mark: "/brands/zipicka-mark.png",
    site: "https://zipicka.com",
    a: "#0B47C1",
    b: "#3FA1F2",
    wide: true,
  },
  // truecopyattestions.com: True Copy Attestation, copper scales in a navy shield.
  "juris-prime": {
    name: nameOf("juris-prime", "Juris Prime"),
    role: roleOf("juris-prime", "Attestation & Notary"),
    logo: "/brands/juris-prime-logo.png",
    mark: "/brands/juris-prime-mark.png",
    site: "https://truecopyattestions.com",
    a: "#B8692F",
    b: "#252A3A",
    wide: true,
  },
  // jurisprimelegal.ae: the gold shield with the scales and the column.
  "juris-prime-legal": {
    name: nameOf("juris-prime-legal", "Juris Prime Legal"),
    role: roleOf("juris-prime-legal", "Law Firm"),
    logo: "/brands/juris-prime-legal-logo.svg",
    mark: "/brands/juris-prime-legal-mark.svg",
    site: "https://jurisprimelegal.ae",
    a: "#D4A93E",
    b: "#0E0E10",
    wide: false,
  },
  // sfsintrealestate.com: the gold house whose roof runs on into a key.
  "sfs-international": {
    name: nameOf("sfs-international", "SFS International"),
    role: roleOf("sfs-international", "Real Estate"),
    logo: "/brands/sfs-international-logo.svg",
    mark: "/brands/sfs-international-mark.svg",
    site: "https://sfsintrealestate.com",
    a: "#D4A253",
    b: "#0F0B1E",
    wide: true,
    dark: true,
  },
  // abshlaw.com: the green and gold ABR badge.
  abr: {
    name: nameOf("abr", "ABR Advocates"),
    role: roleOf("abr", "Litigation & Criminal Defence"),
    logo: "/brands/abr-logo.png",
    mark: "/brands/abr-mark.png",
    site: "https://www.abshlaw.com",
    a: "#0E4A36",
    b: "#C9A55A",
    wide: false,
  },
};

const initials = (name: string) =>
  name
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** The address without its scheme, for the banner's link: "abshlaw.com". */
const hostOf = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

/** The square mark (the switch's chips); initials on slate for a business without one. */
export function BusinessLogo({ slug, size = 44 }: { slug: string; size?: number }) {
  const gradient = `bl${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const brand = BRANDS[slug];
  if (brand) {
    return <img className="dash-logo dash-logo-img" src={brand.mark} alt={`${brand.name} logo`} width={size} height={size} decoding="async" />;
  }
  const name = nameOf(slug, slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()));
  return (
    <svg className="dash-logo" width={size} height={size} viewBox="0 0 48 48" role="img" aria-label={`${name} logo`}>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#475569" />
          <stop offset="1" stopColor="#1E293B" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="46" height="46" rx="13" fill={`url(#${gradient})`} />
      <text x="24" y="29.5" textAnchor="middle" fontSize="15" fontWeight="700" fill="#FFFFFF" fontFamily="Inter, system-ui, sans-serif">
        {initials(name)}
      </text>
    </svg>
  );
}

/**
 * The brand banner at the top of a dashboard: the full logo on a white plate,
 * ringed and lit in the logo's own two colours with a slow shine, then the
 * business's name, what it does, and a link to its website.
 */
export function BusinessBrand({ slug }: { slug: string }) {
  const brand = BRANDS[slug];
  if (!brand) {
    return (
      <div className="dash-brand">
        <BusinessLogo slug={slug} size={44} />
        <span className="dash-brand-text">
          <strong>{nameOf(slug, slug)}</strong>
        </span>
      </div>
    );
  }
  const glow = { "--brand-a": brand.a, "--brand-b": brand.b } as CSSProperties;
  return (
    <div className="dash-brand" data-shape={brand.wide ? "wide" : "square"} data-plate={brand.dark ? "dark" : undefined} style={glow}>
      <span className="dash-brand-plate">
        <img className="dash-brand-logo" src={brand.logo} alt={`${brand.name} logo`} decoding="async" />
      </span>
      <span className="dash-brand-text">
        <strong>{brand.name}</strong>
        <small>{brand.role}</small>
        <a className="dash-brand-site" href={brand.site} target="_blank" rel="noreferrer noopener">
          {hostOf(brand.site)} ↗
        </a>
      </span>
    </div>
  );
}
