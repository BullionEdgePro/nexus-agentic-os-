/**
 * The conflict search's name match (22 Dec 2026). A legal file's other party is
 * looked for among the JurisPrime family's clients and other files: lowercase,
 * punctuation gone, company words left out ("Al Noor Trading L.L.C." and "al
 * noor trading" are one name), and a match when every word of the shorter name
 * is a word of the longer one. A hint for a person, who still ticks the check.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §2
 */

/** Words that say what kind of company it is, not which one. */
const COMPANY_WORDS = new Set([
  "llc", "fze", "fzco", "fzc", "fz", "ltd", "limited", "est", "establishment", "trading", "co", "company", "inc", "plc",
]);

/** A name's own words: lowercase, letters and digits only, company words and single letters left out. */
export function conflictWords(name: string): string[] {
  const words = name
    .toLowerCase()
    // "L.L.C." and "L L C" before the dots go, or they would read as three letters.
    .replace(/\bl\.?\s*l\.?\s*c\b\.?/gu, " llc ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !COMPANY_WORDS.has(w));
  return [...new Set(words)];
}

/** Whether two names are close enough to show as a possible conflict. */
export function namesMatch(a: string, b: string): boolean {
  const x = conflictWords(a);
  const y = conflictWords(b);
  if (x.length === 0 || y.length === 0) return false;
  const [shorter, longer] = x.length <= y.length ? [x, new Set(y)] : [y, new Set(x)];
  return shorter.every((w) => longer.has(w));
}
