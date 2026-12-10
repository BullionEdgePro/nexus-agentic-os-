import type { PropertyType } from "@nexus/shared";

/**
 * The listing helper's check (10 Dec 2026): before a unit goes to Bayut, what
 * Bayut would refuse, in plain words — the refusals SFS actually met. Kept pure
 * and instant (no model): it reads only what the staff member entered, so it is
 * the same every time. "stop": Bayut refuses it. "warn": check it. "tip": how
 * Bayut's permit check works.
 */

export type ListingCheckIn = {
  purpose: "rent" | "sale" | null;
  propertyType: PropertyType | null;
  bedrooms: number | null;
  city: string | null;
  permitNumber: string | null;
  title: string | null;
  description: string | null;
};

export type Finding = {
  level: "stop" | "warn" | "tip";
  field: "title" | "description" | "bedrooms" | "purpose" | "permit";
  text: string;
};

/** The words that say each type; a penthouse is its own type on Bayut. */
const TYPE_WORDS: Record<PropertyType, RegExp> = {
  apartment: /\b(apartments?|flats?|studios?)\b/,
  villa: /\bvillas?\b/,
  townhouse: /\b(townhouses?|town houses?)\b/,
  penthouse: /\bpenthouses?\b/,
  office: /\boffices?\b/,
  shop: /\b(shops?|retail)\b/,
  warehouse: /\bwarehouses?\b/,
  land: /\b(plots?|land)\b/,
  other: /$^/,
};
const TYPE_NAME: Record<PropertyType, string> = {
  apartment: "an apartment",
  villa: "a villa",
  townhouse: "a townhouse",
  penthouse: "a penthouse",
  office: "an office",
  shop: "a shop",
  warehouse: "a warehouse",
  land: "a plot",
  other: "another type",
};
/** Words that name a type without being the listing's own ("studio" is the bedrooms of an apartment). */
const TYPE_WORD: Record<PropertyType, string> = {
  apartment: "apartment",
  villa: "villa",
  townhouse: "townhouse",
  penthouse: "penthouse",
  office: "office",
  shop: "shop",
  warehouse: "warehouse",
  land: "plot",
  other: "",
};

// A phone number: international (+ or 00), UAE without the + (971 5x…), or local (05x…, 04…).
// A bare run of digits is not one: SFS's permits are 10-11 digits, and prices and sizes are digits too
// (review, 10 Dec 2026: an 11-digit permit in the text was called a phone number).
const PHONE = /(?:\+|\b00)\s?\d(?:[\s-]?\d){7,13}|(?<!\d)971[\s-]?5\d(?:[\s-]?\d){7}(?!\d)|(?<!\d)0[2-9](?:[\s-]?\d){7,8}(?!\d)/;
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[\w.-]+\.(?:com|ae|net|org|io)\b/i;
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/;

const lower = (s: string | null | undefined) => (s ?? "").toLowerCase();

/** Other types the text names; for the description, only when it never names the unit's own. */
function otherTypes(text: string, own: PropertyType, strict: boolean): PropertyType[] {
  const ownToo = TYPE_WORDS[own].test(text);
  if (!strict && ownToo) return [];
  return (Object.keys(TYPE_WORDS) as PropertyType[]).filter((t) => {
    if (t === own || t === "other") return false;
    // "studio" belongs to apartments; a penthouse listing may say apartment.
    if (own === "penthouse" && t === "apartment") return false;
    return TYPE_WORDS[t].test(text);
  });
}

/** The bedrooms the title says, or null when it says none. 0 = studio. */
function titleBedrooms(title: string): number | null {
  if (/\bstudio\b/.test(title)) return 0;
  const m = title.match(/\b(\d{1,2})\s*-?\s*(?:br|bed|beds|bedroom|bedrooms|bhk|bd)\b/);
  return m ? Number(m[1]) : null;
}

export function listingCheck(f: ListingCheckIn): Finding[] {
  const out: Finding[] = [];
  const title = lower(f.title).trim();
  const description = lower(f.description).trim();
  const own = f.propertyType;

  if (own && own !== "other") {
    const inTitle = title ? otherTypes(title, own, true) : [];
    if (inTitle.length > 0) {
      out.push({
        level: "stop",
        field: "title",
        text: `The title says ${TYPE_WORD[inTitle[0] as PropertyType]} but the unit is ${TYPE_NAME[own]}. Bayut refuses a type that differs from the title — change the type or the title.`,
      });
    }
    const inText = description ? otherTypes(description, own, false) : [];
    if (inText.length > 0) {
      out.push({
        level: "stop",
        field: "description",
        text: `The description says ${TYPE_WORD[inText[0] as PropertyType]} and never ${TYPE_WORD[own]}, but the unit is ${TYPE_NAME[own]}. Bayut refuses a type that differs from the description.`,
      });
    }
  }

  if (title && f.bedrooms !== null) {
    const said = titleBedrooms(title);
    if (said !== null && said !== f.bedrooms) {
      const word = (n: number) => (n === 0 ? "a studio" : `${n} bedroom${n === 1 ? "" : "s"}`);
      out.push({ level: "stop", field: "bedrooms", text: `The title says ${word(said)} but the unit has ${word(f.bedrooms)}. Make them the same.` });
    }
  }

  if (f.purpose) {
    const text = `${title} ${description}`;
    const saysSale = /\bfor sale\b|\bto buy\b/.test(text);
    const saysRent = /\bfor rent\b|\bto rent\b|\bto let\b|\bfor lease\b/.test(text);
    if ((f.purpose === "rent" && saysSale && !saysRent) || (f.purpose === "sale" && saysRent && !saysSale)) {
      out.push({
        level: "stop",
        field: "purpose",
        text: `The text says ${f.purpose === "rent" ? "for sale" : "for rent"} but the unit is ${f.purpose === "rent" ? "for rent" : "for sale"}. Make them the same.`,
      });
    }
  }

  for (const [field, text] of [["title", title], ["description", description]] as const) {
    if (!text) continue;
    const what = PHONE.test(text) ? "a phone number" : EMAIL.test(text) ? "an email address" : LINK.test(text) ? "a website link" : null;
    if (what) out.push({ level: "stop", field, text: `The ${field} has ${what}. Bayut refuses contact details in the listing text — take it out.` });
  }
  if (title && (title.length < 10 || title.length > 100)) {
    out.push({ level: "stop", field: "title", text: `The title must be 10 to 100 characters (it is ${title.length}).` });
  }
  if (description && description.length < 50) {
    out.push({ level: "stop", field: "description", text: `The description must be at least 50 characters (it is ${description.length}).` });
  }

  // Nothing typed yet: nothing to say about the permit either.
  const started = !!(f.purpose || own || title || description);
  const permit = (f.permitNumber ?? "").trim();
  const dubai = lower(f.city ?? "dubai").includes("dubai");
  if (!started) return out;
  if (dubai && !permit) {
    out.push({ level: "stop", field: "permit", text: "Bayut needs the DLD permit number (Trakheesi) for a Dubai listing." });
  } else if (permit && !/^\d{10,12}$/.test(permit)) {
    out.push({ level: "warn", field: "permit", text: "SFS's Dubai permits are numbers of 11 digits. Check this one against the permit, digit by digit." });
  }
  if (permit || dubai) {
    out.push({
      level: "tip",
      field: "permit",
      text: "Bayut checks the size, bedrooms, price and building against the DLD permit: enter them exactly as the permit has them.",
    });
  }

  const order = { stop: 0, warn: 1, tip: 2 } as const;
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
