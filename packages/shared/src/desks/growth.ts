import { LANES } from "./lanes.js";
import type { LaneId } from "./types.js";

/**
 * Where clients come from (22 Dec 2026): a JurisPrime business's figures per ad
 * platform for a period — leads, files, paid files, fees, the admin's monthly ad
 * spend, cost per lead and per paying client, how fast leads were first
 * contacted and quotes left unpaid — plus the same by lane and a cross-sell
 * rate. The database reads the rows (@nexus/db whereClientsComeFrom); the sums
 * are made here, so the dashboard card and the copilot count the same way.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §3
 */

export const GROWTH_PLATFORMS = ["google", "meta", "tiktok", "linkedin", "other"] as const;
export type GrowthPlatform = (typeof GROWTH_PLATFORMS)[number];

/** The platforms an admin enters ad spend for (ad_spend.platform). */
export const SPEND_PLATFORMS = ["google", "meta", "tiktok", "linkedin"] as const;
export type SpendPlatform = (typeof SPEND_PLATFORMS)[number];

export const GROWTH_PLATFORM_NAMES: Record<GrowthPlatform, string> = {
  google: "Google",
  meta: "Meta",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
  other: "Organic / other",
};

export const GROWTH_PERIODS = ["this_month", "last_month", "90d"] as const;
export type GrowthPeriod = (typeof GROWTH_PERIODS)[number];
export const GROWTH_PERIOD_NAMES: Record<GrowthPeriod, string> = {
  this_month: "This month",
  last_month: "Last month",
  "90d": "Last 90 days",
};

/** A period from a query string; anything unknown is this month. */
export function growthPeriod(v: unknown): GrowthPeriod {
  return GROWTH_PERIODS.includes(v as GrowthPeriod) ? (v as GrowthPeriod) : "this_month";
}

/** A lead's platform as one of the five buckets: organic, referral, other and none are "other". */
export function growthBucket(platform: string | null | undefined): GrowthPlatform {
  return platform === "google" || platform === "meta" || platform === "tiktok" || platform === "linkedin" ? platform : "other";
}

export function isSpendPlatform(v: unknown): v is SpendPlatform {
  return SPEND_PLATFORMS.includes(v as SpendPlatform);
}

/** A spend month as the admin types it: YYYY-MM, a real month, 2000 to 2100. */
export function isSpendMonth(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return false;
  const year = Number(v.slice(0, 4));
  return year >= 2000 && year <= 2100;
}

/**
 * The ad files an admin downloads (22 Dec 2026): what each is for and where it
 * is uploaded. The file names say what a file is, never what a client asked
 * for. The API shapes and hashes them (apps/api/src/lib/ad-files.ts).
 */
export const AD_FILES = {
  "google-conversions": {
    name: "jp-google-conversions",
    label: "Google Ads: paid clients",
    about: "Paid clients who came from a Google ad, with the amount paid.",
    upload: "Google Ads > Tools > Conversions > Uploads",
  },
  "meta-conversions": {
    name: "jp-meta-conversions",
    label: "Meta: paid clients",
    about: "Paid clients who agreed to marketing, hashed, with the amount paid.",
    upload: "Meta Events Manager > Offline events",
  },
  "audience-r3": {
    name: "jp-audience-r3-quiet",
    label: "Enquired, went quiet",
    about: "Enquiries waiting over 3 days with no reply from the client.",
    upload: "Customer list audience (Google or Meta)",
  },
  "audience-r4": {
    name: "jp-audience-r4-quoted",
    label: "Quoted, not paid",
    about: "Clients with a quote not paid yet.",
    upload: "Customer list audience (Google or Meta)",
  },
  "audience-r6": {
    name: "jp-audience-r6-clients",
    label: "Paying clients",
    about: "Paying clients with nothing open now, ready for their next service.",
    upload: "Customer list audience (Google or Meta)",
  },
  "audience-r7": {
    name: "jp-audience-r7-seed",
    label: "Lookalike seed",
    about: "Every paying client, to find people like them.",
    upload: "Customer list, then a lookalike audience",
  },
  "audience-exclusion": {
    name: "jp-audience-exclusion-paid",
    label: "Leave out paid clients",
    about: "Paid clients who agreed to marketing, to leave out of ads for new clients.",
    upload: "Customer list audience, set as excluded",
  },
} as const;
export type AdFile = keyof typeof AD_FILES;

export function isAdFile(v: unknown): v is AdFile {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(AD_FILES, v);
}

// ---------------------------------------------------------------------------
// Rows in, figures out
// ---------------------------------------------------------------------------

/** A lead in the period, its platform already resolved (lead, else first touch, else an ad chat). */
export type GrowthLeadRow = { platform: string | null; createdAt: string; contactedAt: string | null };

/** A file opened, quoted or paid in the period, its platform resolved by its client. */
export type GrowthFileRow = {
  platform: string | null;
  lane: LaneId;
  createdAt: string;
  quoteSentAt: string | null;
  /** The business's own date it was paid (YYYY-MM-DD). */
  paidOn: string | null;
  paidAed: number | null;
  closedAt: string | null;
};

export type GrowthFigures = {
  leads: number;
  filesOpened: number;
  paidFiles: number;
  feesAed: number;
  spendAed: number;
  /** Null when there is no spend or no lead: never 0, which would read as free. */
  costPerLeadAed: number | null;
  /** Spend over paid files; null when there is no spend or nobody paid. */
  costPerClientAed: number | null;
  medianContactMinutes: number | null;
  /** Quotes sent in the period, not paid, on open files, at least 3 (14) days old now. */
  unpaid3: number;
  unpaid14: number;
};

export type GrowthPlatformRow = GrowthFigures & { platform: GrowthPlatform; name: string };
export type GrowthLaneRow = { lane: LaneId; name: string; filesOpened: number; paidFiles: number; feesAed: number; unpaid3: number; unpaid14: number };

export type WhereClientsComeFrom = {
  period: GrowthPeriod | "days";
  periodName: string;
  from: string;
  to: string;
  /** The months whose spend counts (YYYY-MM-01). */
  months: string[];
  platforms: GrowthPlatformRow[];
  total: GrowthFigures;
  lanes: GrowthLaneRow[];
  /** Clients who first paid in the period, and those who paid for a second file within 90 days of the first. */
  crossSell: { clients: number; crossSold: number; rate: number | null };
  /** Whether any spend was entered for the period's months. */
  spendEntered: boolean;
};

export type GrowthInput = {
  period: GrowthPeriod | "days";
  periodName?: string;
  from: string;
  to: string;
  /** The period's first and last day in the business's own time (YYYY-MM-DD), for paid_on. */
  fromDay: string;
  toDay: string;
  now: Date;
  months: string[];
  leads: GrowthLeadRow[];
  files: GrowthFileRow[];
  spend: { platform: string; amountAed: number }[];
  crossSell: { clients: number; crossSold: number };
};

const DAY = 24 * 3600e3;
const money = (v: number) => Math.round(v * 100) / 100;
const per = (spend: number, n: number) => (spend > 0 && n > 0 ? money(spend / n) : null);

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2);
}

export function buildWhereClientsComeFrom(input: GrowthInput): WhereClientsComeFrom {
  const from = Date.parse(input.from);
  const to = Date.parse(input.to);
  const now = input.now.getTime();
  const inPeriod = (at: string | null) => at != null && Date.parse(at) >= from && Date.parse(at) < to;
  const paidInPeriod = (f: GrowthFileRow) => f.paidOn != null && f.paidOn >= input.fromDay && f.paidOn <= input.toDay;
  const unpaidFor = (f: GrowthFileRow, days: number) =>
    inPeriod(f.quoteSentAt) && f.paidOn == null && f.closedAt == null && now - Date.parse(f.quoteSentAt!) >= days * DAY;

  const figures = (leads: GrowthLeadRow[], files: GrowthFileRow[], spendAed: number): GrowthFigures => {
    const paid = files.filter(paidInPeriod);
    const minutes = leads
      .filter((l) => l.contactedAt != null)
      .map((l) => (Date.parse(l.contactedAt!) - Date.parse(l.createdAt)) / 60e3)
      .filter((m) => m >= 0);
    return {
      leads: leads.length,
      filesOpened: files.filter((f) => inPeriod(f.createdAt)).length,
      paidFiles: paid.length,
      feesAed: money(paid.reduce((a, f) => a + (f.paidAed ?? 0), 0)),
      spendAed: money(spendAed),
      costPerLeadAed: per(spendAed, leads.length),
      costPerClientAed: per(spendAed, paid.length),
      medianContactMinutes: median(minutes),
      unpaid3: files.filter((f) => unpaidFor(f, 3)).length,
      unpaid14: files.filter((f) => unpaidFor(f, 14)).length,
    };
  };

  const spendOf = (p: GrowthPlatform) => input.spend.filter((s) => growthBucket(s.platform) === p).reduce((a, s) => a + s.amountAed, 0);
  const platforms: GrowthPlatformRow[] = GROWTH_PLATFORMS.map((p) => ({
    platform: p,
    name: GROWTH_PLATFORM_NAMES[p],
    ...figures(
      input.leads.filter((l) => growthBucket(l.platform) === p),
      input.files.filter((f) => growthBucket(f.platform) === p),
      spendOf(p)
    ),
  }));
  const totalSpend = input.spend.reduce((a, s) => a + s.amountAed, 0);

  const laneIds = [...new Set(input.files.map((f) => f.lane))].sort(
    (a, b) => Object.keys(LANES).indexOf(a) - Object.keys(LANES).indexOf(b)
  );
  const lanes: GrowthLaneRow[] = laneIds.map((lane) => {
    const f = figures([], input.files.filter((x) => x.lane === lane), 0);
    return { lane, name: LANES[lane]?.name ?? lane, filesOpened: f.filesOpened, paidFiles: f.paidFiles, feesAed: f.feesAed, unpaid3: f.unpaid3, unpaid14: f.unpaid14 };
  });

  const { clients, crossSold } = input.crossSell;
  return {
    period: input.period,
    periodName: input.periodName ?? (input.period === "days" ? "The period" : GROWTH_PERIOD_NAMES[input.period]),
    from: input.from,
    to: input.to,
    months: input.months,
    platforms,
    total: figures(input.leads, input.files, totalSpend),
    lanes,
    crossSell: { clients, crossSold, rate: clients > 0 ? Math.round((crossSold / clients) * 100) / 100 : null },
    spendEntered: input.spend.some((s) => s.amountAed > 0),
  };
}
