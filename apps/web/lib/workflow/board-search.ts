import type { BoardCard } from "@nexus/shared";

/**
 * The board's search bar (10 Dec 2026): staff find a property by any word they
 * know — building, area, reference, title, Bayut's number or reference, permit,
 * owner, agent, bedrooms or type. Every word typed must be found on the card;
 * case, accents and extra spaces do not matter. Kept pure so it can be tested.
 */

const plain = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** "4 bed", "4 bedrooms", "4bhk" and "4 br" all mean 4br. */
const bedrooms = (s: string) => s.replace(/(\d+)\s*(bedrooms?|beds?|bhk|br|bd)\b/g, "$1br");

/** The words of a search, plain; none for an empty one. */
export function searchWords(query: string): string[] {
  // "1,500,000" is the price 1500000 (review, 10 Dec 2026).
  return bedrooms(plain(query).replace(/(\d),(?=\d)/g, "$1"))
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
}

/** Everything on a card a person may search by, as one plain string. */
function haystack(card: BoardCard): string {
  const parts: (string | number | null | undefined)[] = [card.agent?.name, card.notes];
  if (card.kind === "unit") {
    const beds = card.bedrooms;
    parts.push(
      card.reference,
      card.title,
      card.community,
      card.subCommunity,
      card.building,
      card.city,
      card.propertyType,
      card.purpose,
      card.permitNumber,
      card.owner?.name,
      card.bayutLocation?.name,
      card.bayutImport?.bayutId,
      card.bayutImport?.bayutReference,
      card.priceAed,
      beds === null ? null : beds === 0 ? "studio" : `${beds}br`
    );
  } else {
    parts.push(card.contact.name, card.purpose, card.budgetAed, card.ejariNumber);
  }
  return bedrooms(plain(parts.filter((p) => p !== null && p !== undefined && p !== "").join(" ")));
}

/** Whether every search word is found on the card; true when there are no words. */
export function cardMatches(card: BoardCard, words: string[]): boolean {
  if (words.length === 0) return true;
  const hay = haystack(card);
  // "1br" is not found inside "11br" (review, 10 Dec 2026).
  return words.every((w) => (/^\d+br$/.test(w) ? new RegExp(`(?:^|\\D)${w}`).test(hay) : hay.includes(w)));
}
