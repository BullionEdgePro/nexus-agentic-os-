import { createHash } from "node:crypto";
import { AD_FILES, type AdFile } from "@nexus/shared";

/**
 * The JurisPrime ad files (22 Dec 2026): offline conversions for Google Ads and
 * Meta, and customer-match audience lists, as CSV in each platform's own upload
 * shape. No ad-account access is needed: an admin downloads and uploads them.
 *
 * WHAT NEVER GOES IN: a matter, a service name, a note, a name or a phone or
 * email in the clear. Audience files are two hash columns and nothing else;
 * conversion files carry a click id, an amount and hashes. File names say what
 * the file is and the date, never what a client asked for.
 *
 * NOT `toCsv` from @nexus/shared: that one is for spreadsheets — it starts with
 * a byte-order mark (Google then misreads the first column's name) and puts an
 * apostrophe before a cell starting with "-" (a Google click id may, and would
 * no longer match). These cells are machine values: click ids, hex hashes,
 * numbers and fixed words, so plain quoting is all they need.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §3
 */

export { AD_FILES, isAdFile, type AdFile } from "@nexus/shared";

/** Which platform an audience list is shaped for: the two hash a phone differently (22 Dec 2026). */
export type AudiencePlatform = "google" | "meta";
export function isAudiencePlatform(v: unknown): v is AudiencePlatform {
  return v === "google" || v === "meta";
}

export function adFileName(file: AdFile, on: Date, platform?: AudiencePlatform): string {
  return `${AD_FILES[file].name}${platform ? `-${platform}` : ""}-${on.toISOString().slice(0, 10)}.csv`;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** SHA-256 of the phone's digits (country code included, no +); "" when there are none. */
export function hashPhone(raw: string | null | undefined): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length >= 6 ? sha256Hex(digits) : "";
}

/**
 * SHA-256 of the phone in E.164 (a plus, then the digits): Google Customer
 * Match hashes it that way, so a digits-only hash would match nobody there.
 * A leading 00 is the international prefix, not part of the number.
 */
export function hashPhoneE164(raw: string | null | undefined): string {
  let digits = (raw ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  return digits.length >= 6 ? sha256Hex(`+${digits}`) : "";
}

/** SHA-256 of the trimmed, lower-cased email; "" when it is not one. */
export function hashEmail(raw: string | null | undefined): string {
  const email = (raw ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? sha256Hex(email) : "";
}

const DUBAI_MS = 4 * 3600e3;

/**
 * When a conversion happened: the desk keeps the day paid, not the hour, so
 * noon in Dubai on that day — but never before the click (a platform refuses a
 * conversion older than its click) and never in the future.
 */
export function conversionMoment(paidOn: string, clickAt: string | null, now: Date): Date {
  let at = Date.parse(`${paidOn}T12:00:00+04:00`);
  if (clickAt) at = Math.max(at, Date.parse(clickAt) + 60e3);
  return new Date(Math.min(at, now.getTime()));
}

/** yyyy-MM-dd HH:mm:ss+0400, as Google's import reads a time. */
export function dubaiTime(d: Date): string {
  const local = new Date(d.getTime() + DUBAI_MS).toISOString();
  return `${local.slice(0, 10)} ${local.slice(11, 19)}+0400`;
}

function cell(v: string | number | null | undefined): string {
  if (v == null) return "";
  const text = String(v);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | null>>): string {
  return [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

const amount = (v: number) => String(Math.round(v * 100) / 100);

export type GoogleConversion = { clickId: string; paidOn: string; paidAed: number; clickAt: string | null };

export const GOOGLE_HEADER = ["Google Click ID", "Conversion Name", "Conversion Time", "Conversion Value", "Conversion Currency"] as const;

export function googleConversionsCsv(rows: GoogleConversion[], now: Date): string {
  return csv(
    GOOGLE_HEADER,
    rows.map((r) => [r.clickId, "Paid client", dubaiTime(conversionMoment(r.paidOn, r.clickAt, now)), amount(r.paidAed), "AED"])
  );
}

export type MetaConversion = {
  paidOn: string;
  paidAed: number;
  /** The lead's own time: the fbclid was clicked then. */
  clickAt: string | null;
  phone: string | null;
  email: string | null;
  fbclid: string | null;
  ctwaClid: string | null;
};

export const META_HEADER = ["event_name", "event_time", "value", "currency", "phone", "email", "fbc", "ctwa_clid"] as const;

export function metaConversionsCsv(rows: MetaConversion[], now: Date): string {
  return csv(
    META_HEADER,
    rows.map((r) => [
      "Purchase",
      Math.floor(conversionMoment(r.paidOn, r.clickAt, now).getTime() / 1000),
      amount(r.paidAed),
      "AED",
      hashPhone(r.phone),
      hashEmail(r.email),
      // Meta's fbc: fb.1.<when the click was seen, ms>.<fbclid>
      r.fbclid && r.clickAt ? `fb.1.${Date.parse(r.clickAt)}.${r.fbclid}` : "",
      r.ctwaClid ?? "",
    ])
  );
}

export type AudienceRow = { phone: string | null; email: string | null };

/**
 * Customer-match format: hashed phone and hashed email, nothing else; one row
 * per person, none blank. Google's template is "Email,Phone" with the phone
 * hashed in E.164; Meta's is "phone,email" with the digits hashed.
 */
export function audienceCsv(rows: AudienceRow[], platform: AudiencePlatform): string {
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const r of rows) {
    const pair = platform === "google" ? [hashEmail(r.email), hashPhoneE164(r.phone)] : [hashPhone(r.phone), hashEmail(r.email)];
    const key = pair.join(",");
    if (key === "," || seen.has(key)) continue;
    seen.add(key);
    out.push(pair);
  }
  return csv(platform === "google" ? ["Email", "Phone"] : ["phone", "email"], out);
}
