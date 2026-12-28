import type { PropertyType, Purpose } from "./board.js";
import { readPrice } from "./offplan-sheet.js";

/**
 * Staff Inventory (28 Dec 2026): units the staff of a business share with each
 * other, read from a sheet somebody attached or typed in by hand. Every staff
 * member of the business sees all of it; whoever added something, or an admin,
 * changes it. Nothing here goes to Bayut or the website.
 *
 * The headings are matched by the names agents use. A cell that cannot be read,
 * and a column nobody knows, is kept as it was written, never guessed or lost.
 * The preview and the server judge a row by the same function, so what the
 * preview promises is what is saved.
 */

export const INVENTORY_UNITS_MOST = 2000;
export const INVENTORY_EXTRAS_MOST = 40;

export type InventoryStatus = "available" | "reserved" | "sold" | "rented";
export const INVENTORY_STATUSES: readonly { key: InventoryStatus; label: string }[] = [
  { key: "available", label: "Available" },
  { key: "reserved", label: "Reserved" },
  { key: "sold", label: "Sold" },
  { key: "rented", label: "Rented" },
];
export const INVENTORY_TYPES: readonly { key: PropertyType; label: string }[] = [
  { key: "apartment", label: "Apartment" },
  { key: "villa", label: "Villa" },
  { key: "townhouse", label: "Townhouse" },
  { key: "penthouse", label: "Penthouse" },
  { key: "office", label: "Office" },
  { key: "shop", label: "Shop" },
  { key: "warehouse", label: "Warehouse" },
  { key: "land", label: "Land" },
  { key: "other", label: "Other" },
];

export type InventoryExtra = { label: string; value: string };
export type InventoryFields = {
  building: string | null;
  unitNo: string | null;
  community: string | null;
  propertyType: PropertyType | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sizeSqft: number | null;
  priceAed: number | null;
  purpose: Purpose | null;
  status: InventoryStatus;
  contact: string | null;
  notes: string | null;
  extra: InventoryExtra[];
};
export type InventoryUnit = InventoryFields & {
  id: string;
  fileId: string | null;
  addedBy: string;
  /** The person looking added it. */
  mine: boolean;
  createdAt: string;
  updatedAt: string;
  /** The person looking may change it: they added it, or they are an admin. */
  canEdit: boolean;
};
export type InventoryFile = {
  id: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
  note: string | null;
  addedBy: string;
  createdAt: string;
  /** Units from this file that are on the list now. */
  units: number;
  canEdit: boolean;
};

// ---------------------------------------------------------------- one unit, checked

const TYPES = new Set<string>(INVENTORY_TYPES.map((t) => t.key));
const STATUSES = new Set<string>(INVENTORY_STATUSES.map((s) => s.key));
type Raw = Record<string, unknown>;

/** Checks one unit as it is sent, by hand or from a sheet. */
export function parseInventoryUnit(raw: unknown): { ok: true; value: InventoryFields } | { ok: false; error: string } {
  const r: Raw = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Raw) : {};
  let error: string | null = null;
  const no = (words: string) => ((error ??= words), null);
  const text = (key: string, label: string, max: number): string | null => {
    const v = r[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== "string") return no(`${label} could not be read.`);
    // A NUL cannot be stored; the rest is kept as written.
    const t = v.replace(/\u0000/g, "").trim();
    return t.length > max ? no(`Keep ${label.toLowerCase()} under ${max} characters.`) : t || null;
  };
  const whole = (key: string, label: string, min: number, max: number): number | null => {
    const v = r[key];
    if (v === undefined || v === null || v === "") return null;
    return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : no(`${label} must be a whole number${min > 0 ? " above zero" : ""}.`);
  };
  const oneOf = (key: string, label: string, set: Set<string>): string | null => {
    const v = r[key];
    if (v === undefined || v === null || v === "") return null;
    return typeof v === "string" && set.has(v) ? v : no(`${label} is not one Nexus knows.`);
  };
  const extra: InventoryExtra[] = [];
  if (Array.isArray(r.extra)) {
    for (const e of r.extra.slice(0, INVENTORY_EXTRAS_MOST)) {
      const { label, value } = (e ?? {}) as { label?: unknown; value?: unknown };
      if (typeof label !== "string" || typeof value !== "string") continue;
      const l = label.replace(/\u0000/g, "").trim().slice(0, 80);
      const v = value.replace(/\u0000/g, "").trim().slice(0, 500);
      if (l && v) extra.push({ label: l, value: v });
    }
  }
  const value: InventoryFields = {
    building: text("building", "The building", 120),
    unitNo: text("unitNo", "The unit number", 40),
    community: text("community", "The community", 120),
    propertyType: oneOf("propertyType", "That property type", TYPES) as PropertyType | null,
    bedrooms: whole("bedrooms", "Bedrooms", 0, 50),
    bathrooms: whole("bathrooms", "Bathrooms", 0, 50),
    sizeSqft: whole("sizeSqft", "The size", 1, 100_000_000),
    priceAed: whole("priceAed", "The price", 1, 100_000_000_000),
    purpose: oneOf("purpose", "Sale or rent", new Set(["sale", "rent"])) as Purpose | null,
    status: (oneOf("status", "That status", STATUSES) ?? "available") as InventoryStatus,
    contact: text("contact", "The contact", 200),
    notes: text("notes", "The notes", 2000),
    extra,
  };
  if (error) return { ok: false, error };
  if (!value.building && !value.unitNo && !value.community) return { ok: false, error: "Give the building, the unit number or the community." };
  return { ok: true, value };
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/**
 * What makes two rows the same unit: its building, its number, and sale or rent.
 * Null without a building and a number: "Marina, 2 beds" may be many units.
 */
export function inventoryKey(f: Pick<InventoryFields, "building" | "unitNo" | "purpose">): string | null {
  const building = plain(f.building ?? "");
  const unit = plain(f.unitNo ?? "").replace(/^(unit|apt|flat|villa|no)(?=\d)/, "");
  return building && unit ? `${building}|${unit}|${f.purpose ?? ""}` : null;
}

export function inventoryTitle(f: Pick<InventoryFields, "building" | "unitNo" | "community">): string {
  return [f.building ?? f.community, f.unitNo ? (/^\d/.test(f.unitNo) ? `Unit ${f.unitNo}` : f.unitNo) : null].filter(Boolean).join(" · ");
}
export const bedsLabel = (n: number | null): string => (n === null ? "" : n === 0 ? "Studio" : `${n} bed${n === 1 ? "" : "s"}`);

// ---------------------------------------------------------------- a sheet, read

type Column =
  | "building" | "unitNo" | "community" | "propertyType" | "bedrooms" | "bathrooms" | "sizeSqft" | "salePrice" | "rentPrice" | "priceAed" | "purpose" | "status"
  | "ownerName" | "contact" | "notes";
const COLUMNS: readonly { key: Column; heading: string; also: string[] }[] = [
  { key: "building", heading: "Building", also: ["buildingname", "project", "projectname", "tower", "towername", "property", "propertyname", "development"] },
  { key: "unitNo", heading: "Unit no", also: ["unit", "unitnumber", "unitnum", "unitid", "aptno", "apartmentno", "apartmentnumber", "flatno", "flatnumber", "flat", "villano", "villanumber", "plotno", "plotnumber", "officeno", "doorno"] },
  { key: "community", heading: "Community", also: ["area", "areaname", "location", "district", "subcommunity", "masterproject", "mastercommunity", "cluster"] },
  { key: "propertyType", heading: "Type", also: ["propertytype", "unittype", "category", "typeofproperty"] },
  { key: "bedrooms", heading: "Beds", also: ["bed", "bedroom", "bedrooms", "br", "bhk", "noofbedrooms", "noofbeds", "rooms", "bedroomno", "layout"] },
  { key: "bathrooms", heading: "Baths", also: ["bath", "bathroom", "bathrooms", "noofbathrooms", "toilets"] },
  { key: "sizeSqft", heading: "Size (sq ft)", also: ["size", "sqft", "sizesqft", "areasqft", "totalarea", "totalareasqft", "bua", "builtuparea", "unitsize", "unitarea", "totalsize", "sqm", "sizesqm", "areasqm", "totalareasqm", "squarefeet"] },
  { key: "salePrice", heading: "Sale price", also: ["sellingprice", "askingprice", "saleprice", "salespriceaed", "sellingpriceaed", "salepriceaed"] },
  { key: "rentPrice", heading: "Rent", also: ["rentprice", "annualrent", "yearlyrent", "rentalprice", "rentaed", "rentpriceaed", "rentperyear", "annualrentaed", "rental"] },
  { key: "priceAed", heading: "Price (AED)", also: ["price", "aed", "amount", "totalprice", "listprice", "listingprice", "netprice", "startingprice", "value"] },
  { key: "purpose", heading: "Sale or rent", also: ["purpose", "salerent", "rentsale", "listingtype", "offering", "transactiontype", "for", "offeringtype"] },
  { key: "status", heading: "Status", also: ["availability", "unitstatus", "available", "listingstatus"] },
  { key: "ownerName", heading: "Owner", also: ["ownername", "landlord", "landlordname", "contactname", "contactperson", "seller", "sellername", "agent", "agentname"] },
  { key: "contact", heading: "Contact", also: ["contactnumber", "contactno", "ownercontact", "ownerphone", "ownermobile", "ownernumber", "phone", "phonenumber", "mobile", "mobilenumber", "mobileno", "whatsapp", "contactdetails"] },
  { key: "notes", heading: "Notes", also: ["note", "remarks", "remark", "comments", "comment", "description"] },
];
/** The blank sheet's headings. */
export const INVENTORY_SHEET_HEADINGS: readonly string[] = ["Building", "Unit no", "Community", "Type", "Beds", "Baths", "Size (sq ft)", "Price (AED)", "Sale or rent", "Status", "Owner", "Contact", "Notes"];

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

function columnsOf(header: string[]): Map<Column, number> {
  const cells = header.map(norm);
  const at = new Map<Column, number>();
  const taken = new Set<number>();
  for (const c of COLUMNS) {
    for (const n of [norm(c.heading), ...c.also]) {
      const i = cells.findIndex((h, k) => h === n && !taken.has(k));
      if (i >= 0 && !at.has(c.key)) (at.set(c.key, i), taken.add(i));
    }
  }
  // Then a heading that only contains the name ("Price in AED (net)"); never a rate ("Price per sq ft").
  for (const c of COLUMNS) {
    if (at.has(c.key)) continue;
    for (const n of [norm(c.heading), ...c.also].filter((x) => x.length >= (c.key === "sizeSqft" ? 3 : 5))) {
      const i = cells.findIndex((h, k) => !taken.has(k) && h.includes(n) && !/\bper\b|\/\s*sq|psf|percent|%/i.test(header[k]) && !(c.key === "sizeSqft" && /price|rate|cost|aed|charge|parking|plot/i.test(header[k])));
      if (i >= 0) {
        at.set(c.key, i);
        taken.add(i);
        break;
      }
    }
  }
  return at;
}

const NAMES: Column[] = ["building", "unitNo", "community"];
/** Agents put a title and a date above the headings: the headings are the row, in the first 20, that names the most columns. */
function headingRow(grid: string[][]): { row: number; at: Map<Column, number> } | null {
  let best: { row: number; at: Map<Column, number> } | null = null;
  for (let row = 0; row < Math.min(grid.length, 20); row++) {
    const at = columnsOf(grid[row]);
    if (at.size >= 2 && NAMES.some((n) => at.has(n)) && at.size > (best?.at.size ?? 0)) best = { row, at };
  }
  return best;
}

const EMPTY = /^(-+|–|—|n\/?a|tba|tbc|nil|none|\?)?$/i;
const figure = (c: string): number | null => {
  const m = /\d[\d,]*(?:\.\d+)?/.exec(c);
  const n = m ? Number(m[0].replace(/,/g, "")) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** "85,000/-", "95,000 per year": a price as agents write it. */
const money = (cell: string) => readPrice(cell.replace(/\/-?\s*$/, "").replace(/(\/|\bper\b)?\s*(year|yr|annum|yearly|annually|pa|p\.a\.?)\s*$/i, "").trim());

export function readBeds(cell: string): number | undefined {
  const s = cell.trim().toLowerCase();
  if (/studio|^st$|^s$/.test(s)) return 0;
  const m = /^(\d{1,2})(?:\.0+)?(?![\d.,])/.exec(s) ?? /\b(\d{1,2})\s*-?\s*(?:br|bhk|bed|b\/r)/.exec(s);
  return m ? Number(m[1]) : undefined;
}
export function readInventoryType(cell: string): PropertyType | undefined {
  const s = cell.toLowerCase();
  if (/pent/.test(s)) return "penthouse";
  if (/town/.test(s)) return "townhouse";
  if (/villa|mansion|bungalow/.test(s)) return "villa";
  if (/office/.test(s)) return "office";
  if (/shop|retail|showroom/.test(s)) return "shop";
  if (/warehouse|factory/.test(s)) return "warehouse";
  if (/plot|land/.test(s)) return "land";
  if (/apart|flat|studio|loft|duplex|\d\s*(br|bhk|bed)/.test(s)) return "apartment";
  return undefined;
}
export function readInventoryStatus(cell: string): InventoryStatus | undefined {
  const s = cell.toLowerCase();
  // "Not available" says it is gone, not why: it is kept as written, never read as Available.
  if (/\b(not|un)\s*-?avail|unavailable|^no$/.test(s)) return undefined;
  if (/\bunsold\b/.test(s)) return "available";
  if (/sold/.test(s)) return "sold";
  if (/\b(rented|leased|let)\b/.test(s)) return "rented";
  if (/reserv|hold|block|booked/.test(s)) return "reserved";
  if (/avail|^yes$|^open$|for (sale|rent)/.test(s)) return "available";
  return undefined;
}
function readPurpose(cell: string): Purpose | undefined {
  const s = cell.toLowerCase();
  const rent = /rent|lease|let\b/.test(s);
  const sale = /sale|sell|buy|resale/.test(s);
  return rent === sale ? undefined : rent ? "rent" : "sale";
}

/** A row as it is sent to be saved. */
export type InventoryRaw = Partial<InventoryFields> & { line: number; sheet?: string };
export type InventoryRow = { line: number; sheet: string | null; raw: InventoryRaw; notes: string[]; problem: string | null };
export type InventorySheet = {
  rows: InventoryRow[];
  /** Headings used, and those kept as extra details. */
  used: string[];
  kept: string[];
  /** Sheets with nothing that reads as units. */
  unread: string[];
  problem: string | null;
};

const HARD = "No headings were found. Name the columns in one row, for example Building, Unit no, Beds, Price.";

/**
 * A workbook as units. `purpose`: what the person says the units are for, used
 * where the sheet does not say.
 */
export function readInventorySheets(sheets: { name: string; rows: string[][] }[], purpose: Purpose | null = null): InventorySheet {
  const rows: InventoryRow[] = [];
  const used = new Set<string>();
  const kept = new Set<string>();
  const unread: string[] = [];
  const many = sheets.length > 1;
  for (const sheet of sheets) {
    const head = headingRow(sheet.rows);
    if (!head) {
      if (sheet.rows.some((r) => r.some((c) => c.trim()))) unread.push(sheet.name);
      continue;
    }
    const header = sheet.rows[head.row].map((h) => h.replace(/^\ufeff/, "").trim());
    for (const c of COLUMNS) if (head.at.has(c.key)) used.add(header[head.at.get(c.key)!]);
    const spare = header.flatMap((h, i) => (h && ![...head.at.values()].includes(i) ? [{ h, i }] : []));
    for (const s of spare) kept.add(s.h);
    const metres = /sq\.?\s*m|m2|m²|sqm|metre|meter/i.test(header[head.at.get("sizeSqft") ?? -1] ?? "");
    sheet.rows.slice(head.row + 1).forEach((cells, k) => {
      const filled = cells.filter((c) => c.trim());
      if (filled.length === 0) return;
      const line = head.row + 2 + k;
      rows.push(readRow({ cells, header, at: head.at, spare, metres, line, sheet: many ? sheet.name : null, purpose, filled: filled.length }));
    });
  }
  return {
    rows,
    used: [...used],
    kept: [...kept],
    unread,
    problem:
      rows.length === 0
        ? HARD
        : rows.length > INVENTORY_UNITS_MOST
          ? `That is ${rows.length.toLocaleString("en-US")} rows. List up to ${INVENTORY_UNITS_MOST.toLocaleString("en-US")} at a time.`
          : null,
  };
}

function readRow(o: {
  cells: string[]; header: string[]; at: Map<Column, number>; spare: { h: string; i: number }[]; metres: boolean; line: number; sheet: string | null; purpose: Purpose | null; filled: number;
}): InventoryRow {
  const { at, header, line, sheet } = o;
  const cell = (key: Column) => {
    const t = (o.cells[at.get(key) ?? -1] ?? "").trim();
    return EMPTY.test(t) ? "" : t;
  };
  const heading = (key: Column) => header[at.get(key)!] || COLUMNS.find((c) => c.key === key)!.heading;
  const raw: InventoryRaw = { line, ...(sheet ? { sheet } : {}) };
  const notes: string[] = [];
  const extra: InventoryExtra[] = [];
  const keep = (label: string, value: string) => extra.push({ label: label.slice(0, 80), value: value.slice(0, 500) });
  /** Reads a cell; what cannot be read is kept as written, among the details. */
  const read = <T>(key: Column, how: (c: string) => T | undefined): T | undefined => {
    const c = cell(key);
    if (!c) return undefined;
    const v = how(c);
    if (v === undefined) {
      keep(heading(key), c);
      notes.push(`${heading(key)} kept as written: "${c.slice(0, 40)}"`);
    }
    return v;
  };

  const words = (key: "building" | "unitNo" | "community", max: number) => {
    const c = cell(key).replace(/\s+/g, " ");
    if (!c) return;
    raw[key] = c.slice(0, max);
    if (c.length > max) keep(heading(key), c);
  };
  words("building", 120);
  words("unitNo", 40);
  words("community", 120);
  raw.propertyType = read("propertyType", readInventoryType);
  raw.bedrooms = read("bedrooms", readBeds);
  // "2BR + Maid" is 2 beds, and the maid's room is still said.
  if (raw.bedrooms !== undefined && !/^(studio|\d+(\.0+)?\s*-?\s*(br|bhk|beds?|bedrooms?|b\/r)?)$/i.test(cell("bedrooms"))) keep(heading("bedrooms"), cell("bedrooms"));
  // "Type: 2BR Apartment" gives the beds when no other column does; "Studio" too.
  if (raw.bedrooms === undefined && !cell("bedrooms") && /studio|\d\s*-?\s*(br|bhk|bed)/i.test(cell("propertyType"))) raw.bedrooms = readBeds(cell("propertyType"));
  if (raw.propertyType === undefined && !cell("propertyType") && raw.bedrooms === 0) raw.propertyType = "apartment";
  raw.bathrooms = read("bathrooms", (c) => (/^\d{1,2}(\.\d+)?$/.test(c) ? Math.floor(Number(c)) : undefined));
  raw.sizeSqft = read("sizeSqft", (c) => {
    const n = figure(c);
    const m = o.metres || /sq\.?\s*m\b|sqm|m2|m²/i.test(c);
    return n && n > 0 ? Math.max(1, Math.round(m ? n * 10.7639 : n)) : undefined;
  });

  raw.purpose = read("purpose", readPurpose);
  const sale = read("salePrice", money);
  const rent = read("rentPrice", money);
  const price = read("priceAed", money);
  if (raw.purpose === "rent") raw.priceAed = rent ?? price;
  else if (raw.purpose === "sale") raw.priceAed = sale ?? price;
  else if (sale !== undefined || rent !== undefined) {
    raw.purpose = sale !== undefined ? "sale" : "rent";
    raw.priceAed = sale ?? rent;
  } else raw.priceAed = price;
  // A second price is not lost: "Rent" beside a sale price stays among the details.
  for (const [key, v] of [["salePrice", sale], ["rentPrice", rent], ["priceAed", price]] as const) if (v !== undefined && v !== raw.priceAed) keep(heading(key), cell(key));
  raw.purpose ??= o.purpose ?? undefined;

  raw.status = read("status", readInventoryStatus);
  if (raw.status === undefined && /\b(not|un)\s*-?avail|unavailable|^no$/i.test(cell("status"))) {
    raw.status = "reserved";
    notes.push("Not available in the sheet, so it is listed as Reserved");
  }
  const contact = [cell("ownerName"), cell("contact")].filter(Boolean).join(" · ");
  if (contact) raw.contact = contact.slice(0, 200);
  if (cell("notes")) raw.notes = cell("notes").slice(0, 2000);
  for (const s of o.spare) {
    const c = (o.cells[s.i] ?? "").trim();
    if (!EMPTY.test(c)) keep(s.h, c);
  }
  if (extra.length) raw.extra = extra.slice(0, INVENTORY_EXTRAS_MOST);
  for (const k of Object.keys(raw) as (keyof InventoryRaw)[]) if (raw[k] === undefined) delete raw[k];

  const first = o.cells.find((c) => c.trim())?.trim() ?? "";
  let problem: string | null = null;
  if (/^(grand |sub ?)?total\b/i.test(first)) problem = "This is a total, not a unit.";
  // "Elz Residence" on a line of its own, numbered or not, heads the units under it.
  else if (at.size > 2 && (o.filled === 1 || (!raw.unitNo && raw.bedrooms === undefined && raw.sizeSqft === undefined && raw.priceAed === undefined)))
    problem = "It has only a name, so it reads as a title, not a unit.";
  else {
    const checked = parseInventoryUnit(raw);
    if (!checked.ok) problem = checked.error;
  }
  return { line, sheet, raw, notes, problem };
}

export type InventoryRowProblem = { line: number; sheet: string | null; name: string; problem: string };

/** Checks every row sent; the same unit twice in one sheet is kept once, the first time. */
export function parseInventoryRows(raw: unknown[]): { rows: { line: number; sheet: string | null; value: InventoryFields; hasStatus: boolean }[]; problems: InventoryRowProblem[] } {
  const rows: { line: number; sheet: string | null; value: InventoryFields; hasStatus: boolean }[] = [];
  const problems: InventoryRowProblem[] = [];
  const seen = new Map<string, number>();
  raw.forEach((item, i) => {
    const r = item && typeof item === "object" ? (item as Raw) : {};
    const line = typeof r.line === "number" && Number.isInteger(r.line) ? r.line : i + 2;
    const sheet = typeof r.sheet === "string" && r.sheet ? r.sheet.slice(0, 60) : null;
    const parsed = parseInventoryUnit(r);
    if (!parsed.ok) return void problems.push({ line, sheet, name: "", problem: parsed.error });
    const key = inventoryKey(parsed.value);
    const twin = key === null ? undefined : seen.get(key);
    if (twin !== undefined) return void problems.push({ line, sheet, name: inventoryTitle(parsed.value), problem: `The same unit as row ${twin}.` });
    if (key !== null) seen.set(key, line);
    rows.push({ line, sheet, value: parsed.value, hasStatus: typeof r.status === "string" });
  });
  return { rows, problems };
}

// ---------------------------------------------------------------- the file itself

export type InventoryMime =
  | "application/pdf" | "image/jpeg" | "image/png" | "image/webp" | "text/csv" | "application/vnd.ms-excel"
  | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const INVENTORY_ACCEPT = ".xlsx,.xls,.csv,.pdf,.jpg,.jpeg,.png,.webp";
export const INVENTORY_FILE_KINDS = "Excel, CSV, PDF, JPG, PNG or WebP";

/** What the file really is, from its bytes; the name only settles which kind of zip or text. Null: not one that is kept. */
export function inventoryMime(name: string, b: Uint8Array): InventoryMime | null {
  const starts = (...x: number[]) => x.every((v, i) => b[i] === v);
  const ext = /\.([a-z0-9]+)$/i.exec(name.trim())?.[1].toLowerCase() ?? "";
  if (starts(0x25, 0x50, 0x44, 0x46)) return "application/pdf";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (starts(0x50, 0x4b, 0x03, 0x04) && ext === "xlsx") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (starts(0xd0, 0xcf, 0x11, 0xe0) && ext === "xls") return "application/vnd.ms-excel";
  if (ext === "csv" && b.length > 0 && !b.subarray(0, 4096).includes(0)) return "text/csv";
  return null;
}

// ---------------------------------------------------------------- finding a unit

export type InventoryFilter = { words: string; purpose: "" | Purpose; status: "" | InventoryStatus; beds: "" | "0" | "1" | "2" | "3" | "4" | "5"; mine: boolean };
export const NO_INVENTORY_FILTER: InventoryFilter = { words: "", purpose: "", status: "available", beds: "", mine: false };

/** Every word typed must be somewhere on the unit, in any order. */
export function inventoryShown(units: InventoryUnit[], f: InventoryFilter): InventoryUnit[] {
  const words = f.words.toLowerCase().split(/\s+/).filter(Boolean);
  return units.filter((u) => {
    if (f.purpose && u.purpose !== f.purpose) return false;
    if (f.status && u.status !== f.status) return false;
    if (f.beds && !(f.beds === "5" ? (u.bedrooms ?? -1) >= 5 : u.bedrooms === Number(f.beds))) return false;
    if (f.mine && !u.mine) return false;
    if (words.length === 0) return true;
    const type = INVENTORY_TYPES.find((t) => t.key === u.propertyType)?.label ?? "";
    const hay = [u.building, u.unitNo, u.community, type, bedsLabel(u.bedrooms), u.contact, u.notes, u.addedBy, ...u.extra.map((e) => `${e.label} ${e.value}`)].filter(Boolean).join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
