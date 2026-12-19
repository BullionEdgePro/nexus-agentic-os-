"use client";

import { useId, type ReactElement } from "react";
import { TENANTS } from "@/lib/tenants";

/**
 * Each business's mark at the head of its dashboard (19 Dec 2026, the owner:
 * "add also logo at the head for each business dashboard so we can see what
 * business is that"). Drawn here, not uploaded: a rounded tile in the
 * business's colours with an emblem of what it does. A business without its
 * own mark gets its initials on a slate tile.
 */
type Brand = { name: string; role: string; from: string; to: string; emblem: (accent: string) => ReactElement; accent: string };

const roleOf = (slug: string, fallback: string) => TENANTS.find((t) => t.slug === slug)?.role ?? fallback;
const nameOf = (slug: string, fallback: string) => TENANTS.find((t) => t.slug === slug)?.name ?? fallback;

export const BRANDS: Record<string, Brand> = {
  // A shopping bag with a Z for its handle-to-base stroke.
  zipicka: {
    name: nameOf("zipicka", "Zipicka"),
    role: roleOf("zipicka", "E-commerce"),
    from: "#FB923C",
    to: "#EC4899",
    accent: "#FFFFFF",
    emblem: (a) => (
      <g fill="none" stroke={a} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 18h20l-1.6 17.5a2 2 0 0 1-2 1.8H17.6a2 2 0 0 1-2-1.8z" />
        <path d="M19 18v-2.5a5 5 0 0 1 10 0V18" />
        <path d="M20 24h8l-8 8h8" />
      </g>
    ),
  },
  // A notary's seal: a scalloped ring with a tick, in gold on indigo.
  "juris-prime": {
    name: nameOf("juris-prime", "Juris Prime"),
    role: roleOf("juris-prime", "Attestation & Notary"),
    from: "#4F46E5",
    to: "#7C3AED",
    accent: "#FCD34D",
    emblem: (a) => (
      <g fill="none" stroke={a} strokeLinecap="round" strokeLinejoin="round">
        <circle cx="24" cy="24" r="11" strokeWidth="2.2" strokeDasharray="3.2 1.6" />
        <circle cx="24" cy="24" r="7.5" strokeWidth="1.6" />
        <path d="M20.5 24.2l2.4 2.4 4.6-5" strokeWidth="2.4" />
      </g>
    ),
  },
  // The scales of justice, gold on deep navy.
  "juris-prime-legal": {
    name: nameOf("juris-prime-legal", "Juris Prime Legal"),
    role: roleOf("juris-prime-legal", "Law Firm"),
    from: "#0F172A",
    to: "#1E3A8A",
    accent: "#FCD34D",
    emblem: (a) => (
      <g fill="none" stroke={a} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M24 12v23M17 35h14M14 17h20" />
        <circle cx="24" cy="12.5" r="1.4" fill={a} />
        <path d="M17 17l-4 8h8zM31 17l-4 8h8z" />
        <path d="M13 25a4 2.2 0 0 0 8 0M27 25a4 2.2 0 0 0 8 0" />
      </g>
    ),
  },
  // A skyline of three towers on the waterline, white on sky blue.
  "sfs-international": {
    name: nameOf("sfs-international", "SFS International"),
    role: roleOf("sfs-international", "Real Estate"),
    from: "#0EA5E9",
    to: "#2563EB",
    accent: "#FFFFFF",
    emblem: (a) => (
      <g fill="none" stroke={a} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 35h24" />
        <path d="M15 35V22h6v13" />
        <path d="M21 35V13l7 4v18" />
        <path d="M28 35V24h5v11" />
        <path d="M24 20v1.5M24 25v1.5M24 30v1.5" />
      </g>
    ),
  },
  // A shield with a gavel, for litigation and defence, on burgundy.
  abr: {
    name: nameOf("abr", "ABR Advocates"),
    role: roleOf("abr", "Litigation & Criminal Defence"),
    from: "#7F1D1D",
    to: "#BE123C",
    accent: "#FDE68A",
    emblem: (a) => (
      <g fill="none" stroke={a} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M24 11l10 3.6v8.6c0 6.4-4.3 11-10 13-5.7-2-10-6.6-10-13v-8.6z" />
        <path d="M20.2 20.6l4.2-4.2 3 3-4.2 4.2zM22 22l-4.6 4.6M26.2 17.8l2.6 2.6" />
        <path d="M24.5 29.5h6" />
      </g>
    ),
  },
};

const initials = (name: string) =>
  name
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export function BusinessLogo({ slug, size = 44 }: { slug: string; size?: number }) {
  const gradient = `bl${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const brand = BRANDS[slug];
  const name = brand?.name ?? nameOf(slug, slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()));
  const from = brand?.from ?? "#475569";
  const to = brand?.to ?? "#1E293B";
  return (
    <svg className="dash-logo" width={size} height={size} viewBox="0 0 48 48" role="img" aria-label={`${name} logo`}>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="46" height="46" rx="13" fill={`url(#${gradient})`} />
      <rect x="1.5" y="1.5" width="45" height="45" rx="12.5" fill="none" stroke="#FFFFFF" strokeOpacity=".18" />
      {brand ? (
        brand.emblem(brand.accent)
      ) : (
        <text x="24" y="29.5" textAnchor="middle" fontSize="15" fontWeight="700" fill="#FFFFFF" fontFamily="Inter, system-ui, sans-serif">
          {initials(name)}
        </text>
      )}
    </svg>
  );
}

/** The logo with the business's name and what it does, for the top of a dashboard. */
export function BusinessBrand({ slug }: { slug: string }) {
  const brand = BRANDS[slug];
  const name = brand?.name ?? nameOf(slug, slug);
  return (
    <div className="dash-brand">
      <BusinessLogo slug={slug} size={44} />
      <span className="dash-brand-text">
        <strong>{name}</strong>
        {brand?.role ? <small>{brand.role}</small> : null}
      </span>
    </div>
  );
}
