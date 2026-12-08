/**
 * Why Bayut refused a listing, for staff (8 Dec 2026). The owner: "show to my
 * staff also the reason why bayut if failed to list the property".
 *
 * Bayut's answer reaches Nexus as "<message> <field>: <first error>." (the API
 * client's bodyMessage), or as a sentence from Bayut's rejected list. Its field
 * names are Bayut's (locationId, permit_number, images.0.path) and the error
 * often repeats the message. `said` is Bayut's reason once, with the field in
 * the words staff see on the unit; `fix` is what to change. Nexus holds a
 * refused unit only as it is (bayut-sync's refusedAsIs), so once something on
 * it changes Nexus sends it again by itself.
 */

type Field = "location" | "permit" | "photos" | "price" | "title" | "description" | "size" | "bedrooms" | "bathrooms" | "agent" | "type" | "purpose" | "other";

/** Bayut's field names, lower case without "_" (the first part of a dotted path), to what staff call them. */
const FIELDS: Record<string, { field: Field; label: string }> = {
  locationid: { field: "location", label: "Bayut location" },
  location: { field: "location", label: "Bayut location" },
  permitnumber: { field: "permit", label: "Permit number" },
  permit: { field: "permit", label: "Permit number" },
  images: { field: "photos", label: "Photos" },
  image: { field: "photos", label: "Photos" },
  photos: { field: "photos", label: "Photos" },
  price: { field: "price", label: "Price" },
  title: { field: "title", label: "Title" },
  description: { field: "description", label: "Description" },
  area: { field: "size", label: "Size" },
  size: { field: "size", label: "Size" },
  bedrooms: { field: "bedrooms", label: "Bedrooms" },
  bathrooms: { field: "bathrooms", label: "Bathrooms" },
  userid: { field: "agent", label: "Agent" },
  user: { field: "agent", label: "Agent" },
  agent: { field: "agent", label: "Agent" },
  category: { field: "type", label: "Property type" },
  purpose: { field: "purpose", label: "Rent or sale" },
  reference: { field: "other", label: "Reference" },
  amenities: { field: "other", label: "Amenities" },
  furnishingstatus: { field: "other", label: "Furnishing" },
  rentaldetails: { field: "other", label: "Rent details" },
  constructionstatus: { field: "other", label: "Completion status" },
};

const AGAIN = "Nexus sends it again by itself once you save a change.";

const FIX: Record<Exclude<Field, "location" | "agent" | "other">, string> = {
  permit: "Check the permit number and its dates on the unit — they must match the DLD permit for this unit.",
  photos: "Check the unit's photos and replace any Bayut cannot use.",
  price: "Check the price on the unit.",
  title: "Check the title on the unit — Write it for me can help.",
  description: "Check the description on the unit — Write it for me can help.",
  size: "Check the size on the unit.",
  bedrooms: "Check the bedrooms on the unit.",
  bathrooms: "Check the bathrooms on the unit.",
  type: "Check the property type on the unit.",
  purpose: "Check whether the unit is for rent or for sale.",
};

/** What Bayut's own sentences name, most telling first. */
const WORDS: [RegExp, Field][] = [
  [/\blocation\b/, "location"],
  [/\bpermit\b/, "permit"],
  [/\b(photo|photos|image|images|picture|pictures)\b/, "photos"],
  [/\bprice\b/, "price"],
  [/\btitle\b/, "title"],
  [/\bdescription\b/, "description"],
  [/\b(agent|user)\b/, "agent"],
];

const fieldOf =(token: string) => FIELDS[(token.split(".")[0] ?? "").replace(/_/g, "").toLowerCase()];
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

export function bayutRefusal(raw: string | null | undefined): { said: string; fix: string } {
  const text = (raw ?? "").trim();
  if (!text) return { said: "Bayut gave no reason.", fix: "Ask an admin to look at it." };

  // "<field>: " where the field is one Bayut names; anything else is Bayut's own sentence.
  const marks = [...text.matchAll(/(?:^|\s)([A-Za-z_][\w.]*): /g)].filter((m) => fieldOf(m[1] as string));
  const fields: Field[] = [];
  let said = text;
  if (marks.length > 0) {
    const first = marks[0] as RegExpMatchArray;
    const message = text.slice(0, first.index ?? 0).trim();
    const parts = marks.map((m, i) => {
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < marks.length ? (marks[i + 1] as RegExpMatchArray).index ?? text.length : text.length;
      const known = fieldOf(m[1] as string) as { field: Field; label: string };
      fields.push(known.field);
      return { label: known.label, error: text.slice(start, end).trim() };
    });
    const repeated = parts.some((p) => plain(p.error) === plain(message));
    said = [repeated ? "" : message, ...parts.map((p) => `${p.label}: ${sentence(p.error.replace(/\.$/, ""))}`)].filter(Boolean).join(" ");
  }

  const words = plain(text);
  // A field Bayut named; else the first thing its words name ("Too many photos", "Price must be …").
  const field = fields.find((f) => f !== "other") ?? WORDS.find(([re]) => re.test(words))?.[1] ?? null;
  let fix: string;
  if (field === "location") {
    fix = /ineligible for rent/.test(words)
      ? `Bayut does not take rent listings at this location. In the unit's Listing section, pick a more exact Bayut location (the building or tower, not just the area) and save. ${AGAIN}`
      : `Check the Bayut location in the unit's Listing section — pick the building or tower. ${AGAIN}`;
  } else if (field === "agent") {
    fix = `The agent on the unit needs an active Bayut (Profolio) user — ask an admin to check it. ${AGAIN}`;
  } else if (field && field !== "other") {
    fix = `${FIX[field]} ${AGAIN}`;
  } else {
    fix = `Fix it on the unit and save — ${AGAIN.charAt(0).toLowerCase()}${AGAIN.slice(1)} If it is not clear what to change, ask an admin.`;
  }
  return { said, fix };
}

/** The reason and the fix in one line, as the unit window and Needs attention show it. */
export const bayutRefusalLine = (raw: string | null | undefined) => {
  const r = bayutRefusal(raw);
  return `${r.said} ${r.fix}`;
};
