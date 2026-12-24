/**
 * Cutting and saving text people wrote (24 Dec 2026).
 *
 * An emoji is TWO units of a JavaScript string, so `slice` can keep half of one.
 * PostgreSQL refuses half an emoji inside jsonb, and a WhatsApp message was lost
 * that way on 17 December; Claude's API refuses it inside a request too.
 */
const HALF_CHARACTER = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** At most `max` units of `s`, never ending on half an emoji. */
export function cutText(s: string, max: number): string {
  if (s.length <= max) return s;
  const last = s.charCodeAt(max - 1);
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** The same text with any half character shown as the usual "unknown" sign. */
export const wholeCharacters = (s: string): string => s.replace(HALF_CHARACTER, "\uFFFD");

/** JSON that a jsonb column always accepts, whatever text is inside. */
export const jsonForDb = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (typeof v === "string" ? wholeCharacters(v) : v));
