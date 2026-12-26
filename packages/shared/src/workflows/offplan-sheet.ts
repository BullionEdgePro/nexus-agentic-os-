import { parseOffPlan, type OffPlanFields, type OffPlanStatus, type OffPlanType, type PaymentPlan } from "./offplan.js";

/**
 * Loading many off-plan projects from a spreadsheet (26 Dec 2026): rows pasted
 * from Excel, or a CSV or Excel file. The headings are matched by the names
 * people use, and a cell that cannot be read is left out and said so, never
 * guessed. The preview and the server judge a row by the same function, so
 * what the preview promises is what is saved.
 */

export const OFFPLAN_SHEET_MOST = 1000;

type Column =
  | "externalRef" | "name" | "developer" | "area" | "locationText" | "propertyTypes" | "bedrooms" | "sizeFromSqft" | "startingPriceAed"
  | "handover" | "plan" | "postMonths" | "percentComplete" | "status" | "onWebsite" | "brochureUrl" | "coverUrl" | "sourceUrl" | "notes";

/** Each column's own heading (the blank sheet's), then other names people give it. */
const COLUMNS: readonly { key: Column; heading: string; also: string[] }[] = [
  { key: "externalRef", heading: "Reference", also: ["ref", "projectid", "id", "code", "projectcode"] },
  { key: "name", heading: "Project", also: ["projectname", "nameofproject", "development", "name", "title", "building"] },
  { key: "developer", heading: "Developer", also: ["developername", "by", "builder"] },
  { key: "area", heading: "Area", also: ["community", "district", "areaname"] },
  { key: "locationText", heading: "Location", also: ["fulllocation", "address", "locationpath", "maplocation"] },
  { key: "propertyTypes", heading: "Type", also: ["types", "propertytype", "propertytypes", "unittype", "unittypes", "category"] },
  { key: "bedrooms", heading: "Beds", also: ["bedrooms", "bedroom", "bed", "br", "noofbedrooms"] },
  { key: "sizeFromSqft", heading: "Size from (sq ft)", also: ["sizefrom", "size", "sizesqft", "sqft", "bua", "areasqft", "minsize"] },
  { key: "startingPriceAed", heading: "Starting price (AED)", also: ["startingprice", "launchprice", "pricefrom", "startingfrom", "minprice", "price", "priceaed", "from"] },
  { key: "handover", heading: "Handover", also: ["handoverdate", "handoverby", "completiondate", "deliverydate", "delivery"] },
  { key: "plan", heading: "Payment plan", also: ["paymentplans", "plan"] },
  { key: "postMonths", heading: "Months after handover", also: ["posthandovermonths", "monthsposthandover"] },
  { key: "percentComplete", heading: "% complete", also: ["percentcomplete", "completepercent", "completionpercentage", "completion", "progress", "constructionprogress", "completed"] },
  { key: "status", heading: "Status", also: ["projectstatus", "salestatus", "salesstatus", "completionstatus"] },
  { key: "onWebsite", heading: "On website", also: ["website", "showonwebsite"] },
  { key: "brochureUrl", heading: "Brochure", also: ["brochurelink", "brochureurl", "pdf"] },
  { key: "coverUrl", heading: "Photo", also: ["photolink", "photourl", "image", "imageurl", "imagelink", "cover", "coverphoto", "picture"] },
  { key: "sourceUrl", heading: "Link", also: ["projectlink", "projectpage", "url", "projecturl", "webpage", "pagelink"] },
  { key: "notes", heading: "Notes", also: ["remarks", "comments", "note"] },
];
export const OFFPLAN_SHEET_HEADINGS: readonly string[] = COLUMNS.map((c) => c.heading);
/** One filled-in row, shown on the page beside the blank sheet. */
export const OFFPLAN_SHEET_EXAMPLE: readonly (readonly [string, string])[] = [
  ["Project", "Example Heights"],
  ["Developer", "Example Developer"],
  ["Area", "Dubai South"],
  ["Type", "Apartments & Penthouses"],
  ["Beds", "Studio to 3"],
  ["Starting price (AED)", "1,250,000"],
  ["Handover", "Q2 2030"],
  ["Payment plan", "60/40"],
  ["% complete", "35%"],
];

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Rows copied from Excel: tabs between cells, and quotes round a cell that holds a line break. */
export function parseTabs(text: string): string[][] {
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const row = rows[rows.length - 1];
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') row[row.length - 1] += ch;
      else if (text[i + 1] === '"') row[row.length - 1] += text[++i];
      else quoted = false;
    } else if (ch === '"' && row[row.length - 1] === "") quoted = true;
    else if (ch === "\t") row.push("");
    else if (ch === "\n") rows.push([""]);
    else if (ch !== "\r") row[row.length - 1] += ch;
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const EMPTY = /^(-+|–|—|n\/?a|tba|tbc|tbd|none|nil|to be (announced|confirmed)|on request|price on request|\?)?$/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const quarter = (year: number, month: number) => (month >= 1 && month <= 12 && year >= 2000 && year <= 2099 ? `${year}-Q${Math.ceil(month / 3)}` : undefined);
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

/** "Q2 2030", "Jun 2030", "30/06/2030" (day first), "2030" (its end) or an Excel date. Undefined: not readable. */
export function readHandover(cell: string): string | undefined {
  const s = cell.trim().toLowerCase().replace(/[’']/g, " ");
  let m = /^q([1-4])[\s\-/,]*(\d{4}|\d{2})$/.exec(s);
  if (m) return quarter(fullYear(m[2]), Number(m[1]) * 3);
  m = /^(\d{4})[\s\-/,]*q([1-4])$/.exec(s);
  if (m) return quarter(Number(m[1]), Number(m[2]) * 3);
  m = /^h([12])[\s\-/,]*(\d{4})$/.exec(s);
  if (m) return quarter(Number(m[2]), Number(m[1]) * 6);
  m = /^(?:\d{1,2}(?:st|nd|rd|th)?[\s\-/]+)?([a-z]{3})[a-z]*\.?[\s\-/,]*(\d{4}|\d{2})$/.exec(s);
  if (m && MONTHS.includes(m[1])) return quarter(fullYear(m[2]), MONTHS.indexOf(m[1]) + 1);
  m = /^(\d{4})-(\d{1,2})(?:-\d{1,2})?(?:[t ].*)?$/.exec(s);
  if (m) return quarter(Number(m[1]), Number(m[2]));
  m = /^(?:(\d{1,2})[/.-])?(\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return quarter(Number(m[3]), Number(m[2]) > 12 && m[1] ? Number(m[1]) : Number(m[2]));
  if (/^20\d\d$/.test(s)) return `${s}-Q4`;
  // An Excel file gives a date as its day number, counted from 30 December 1899.
  if (/^[4-6]\d{4}$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86_400_000);
    return quarter(d.getUTCFullYear(), d.getUTCMonth() + 1);
  }
  return undefined;
}

/** "AED 1.2M", "From 850K", "1,250,000"; the first figure of a range. */
export function readPrice(cell: string): number | undefined {
  const s = cell.toLowerCase().replace(/aed|dhs?\.?|starting|from|price|[,\s]/g, "");
  const m = /^(\d+(?:\.\d+)?)(million|mln|mn|m|thousand|k)?(?:\+|[-–—].*|to.*)?$/.exec(s);
  if (!m) return undefined;
  // "1.2 - 1.8M": the M belongs to both.
  const unit = m[2] ?? (Number(m[1]) < 1000 ? /(million|mln|mn|m|k)$/.exec(s)?.[1] : undefined);
  const n = Number(m[1]) * (!unit ? 1 : unit[0] === "m" ? 1_000_000 : 1000);
  return n >= 1000 ? Math.round(n) : undefined;
}

/**
 * "60/40" (during construction / on handover), "10/50/40" (booking first) or
 * "10/40/20/30" (and after handover). With "post" or "after" in the words the
 * last part is paid after handover, over the months given.
 */
export function readPlan(cell: string, monthsCell = ""): PaymentPlan | undefined {
  const s = cell.toLowerCase();
  const m = /^\D*(\d{1,3}(?:\s*%?\s*[/:\-–]\s*\d{1,3}){1,3})(?!\d)/.exec(s);
  if (!m) return undefined;
  const parts = m[1].split(/\D+/).filter(Boolean).map(Number);
  if (parts.reduce((a, b) => a + b, 0) !== 100) return undefined;
  const over = /(\d+)\s*-?\s*(month|mo\b|year|yr)/.exec(s.slice(m[0].length));
  const months = Number(monthsCell.replace(/\D/g, "")) || (over ? Number(over[1]) * (over[2][0] === "y" ? 12 : 1) : 0);
  const after = parts.length === 4 || /post|after/.test(s) || (parts.length === 3 && months > 0);
  const [booking, construction, handover, postHandover] =
    parts.length === 4 ? parts : parts.length === 3 ? (after ? [parts[0], parts[1], 0, parts[2]] : [...parts, 0]) : after ? [0, parts[0], 0, parts[1]] : [0, parts[0], parts[1], 0];
  // How long the last part runs is part of the plan: without it the plan is not known.
  if (postHandover > 0 && (months < 1 || months > 120)) return undefined;
  return { booking, construction, handover, postHandover, postHandoverMonths: postHandover > 0 ? months : 0 };
}

const TYPE_WORDS: [RegExp, OffPlanType][] = [
  [/pent/, "penthouse"],
  [/town/, "townhouse"],
  [/villa|mansion/, "villa"],
  [/duplex/, "duplex"],
  [/office|commercial/, "office"],
  [/apart|flat|residence|studio|loft/, "apartment"],
];
export function readTypes(cell: string): OffPlanType[] {
  const parts = cell.toLowerCase().split(/[,&/+;\n]|\band\b/).map((p) => p.trim()).filter(Boolean);
  return [...new Set(parts.map((p) => TYPE_WORDS.find(([re]) => re.test(p))?.[1] ?? "other"))];
}

function readStatus(cell: string): OffPlanStatus | undefined {
  const s = cell.toLowerCase();
  if (/sold/.test(s)) return "sold_out";
  if (/launch(ing)? soon|soon|upcoming|announced|eoi|pre.?launch|^launching$/.test(s)) return "launching";
  if (/under.?construction|off.?plan|selling|sale|available|launched|active|ongoing/.test(s)) return "selling";
  if (/complete|ready|handed over/.test(s)) return "completed";
  return undefined;
}

const TOO_WIDE = /^(dubai|abu dhabi|sharjah|ajman|uae|u\.a\.e\.?|united arab emirates)$/i;
/** The area in a location path: "Dubai > MBR City > Sobha Hartland" or "Sobha Hartland, MBR City, Dubai". */
function areaOf(location: string): string {
  const down = /[>›»|]/.test(location);
  const parts = location.split(down ? /[>›»|]/ : /,/).map((p) => p.trim()).filter((p) => p && !TOO_WIDE.test(p));
  return (down ? parts[parts.length - 1] : parts[0]) ?? location;
}

/** A row as it is sent to be saved. A field that is missing keeps what the project already has. */
export type OffPlanSheetRaw = Partial<Omit<OffPlanFields, "name">> & { line: number; name: string; externalRef?: string };
export type OffPlanSheetRow = { line: number; raw: OffPlanSheetRaw; notes: string[]; problem: string | null };
export type OffPlanSheet = { rows: OffPlanSheetRow[]; used: string[]; unused: string[]; problem: string | null };

function columnsOf(header: string[]): Map<Column, number> {
  const cells = header.map(norm);
  const at = new Map<Column, number>();
  const taken = new Set<number>();
  const take = (key: Column, i: number) => i >= 0 && !taken.has(i) && !at.has(key) && (at.set(key, i), taken.add(i));
  // The heading's exact names first, for every column, before a heading that only contains one.
  for (const c of COLUMNS) for (const n of [norm(c.heading), ...c.also]) take(c.key, cells.indexOf(n));
  for (const c of COLUMNS) {
    for (const n of [norm(c.heading), ...c.also].filter((x) => x.length >= 5)) take(c.key, cells.findIndex((h, i) => !taken.has(i) && h.includes(n) && !/\bper\b/i.test(header[i])));
  }
  return at;
}

/** The sheet as rows ready to save, each with what was left out of it and why it cannot be saved. */
export function readOffPlanSheet(grid: string[][]): OffPlanSheet {
  const header = (grid[0] ?? []).map((h) => h.replace(/^\ufeff/, "").trim());
  const at = columnsOf(header);
  const used = COLUMNS.filter((c) => at.has(c.key)).map((c) => c.heading);
  const unused = header.filter((h, i) => h && ![...at.values()].includes(i));
  if (!at.has("name")) return { rows: [], used, unused, problem: "There is no Project column. The first row must be the headings, with one called Project." };

  const rows = grid.slice(1).flatMap((cells, i): Omit<OffPlanSheetRow, "problem">[] => {
    if (cells.every((c) => !c.trim())) return [];
    const cell = (key: Column) => {
      const t = (cells[at.get(key) ?? -1] ?? "").trim();
      return EMPTY.test(t) ? "" : t;
    };
    const raw: OffPlanSheetRaw = { line: i + 2, name: cell("name") };
    const notes: string[] = [];
    /** Reads one cell into the row; one that cannot be read is left out and said. */
    const read = <K extends keyof OffPlanSheetRaw>(from: Column, to: K, how: (c: string) => OffPlanSheetRaw[K] | undefined, why = "") => {
      const c = cell(from);
      if (!c) return;
      const v = how(c);
      if (v === undefined) notes.push(`${COLUMNS.find((x) => x.key === from)!.heading} left out: "${c.slice(0, 40)}"${why || " could not be read"}`);
      else raw[to] = v;
    };
    const words = (c: string) => c;
    const link = (c: string) => (/^https:\/\/[^\s"'<>]+$/i.test(c) ? c : undefined);
    read("externalRef", "externalRef", words);
    read("developer", "developer", (c) => c.replace(/^by\s+/i, ""));
    const location = cell("locationText") || cell("area");
    if (location) {
      raw.area = areaOf(cell("area") || location);
      if (location !== raw.area) raw.locationText = location;
    }
    read("propertyTypes", "propertyTypes", readTypes);
    read("bedrooms", "bedrooms", words);
    read("sizeFromSqft", "sizeFromSqft", (c) => Math.round(Number(/\d[\d,]*(\.\d+)?/.exec(c)?.[0].replace(/,/g, "") ?? 0)) || undefined);
    read("startingPriceAed", "startingPriceAed", readPrice);
    read("handover", "handover", readHandover);
    read("plan", "plan", (c) => readPlan(c, cell("postMonths")), " needs parts that add up to 100, like 60/40, and the months for a part after handover");
    read("percentComplete", "percentComplete", (c) => {
      const n = /^\d+(\.\d+)?\s*%?$/.test(c) ? parseFloat(c) : NaN;
      // Excel keeps 45% as 0.45.
      const pct = n > 0 && n < 1 && !c.includes("%") ? n * 100 : n;
      if (pct >= 0 && pct <= 100) return Math.round(pct);
      // "Completion: Q4 2028" is the handover, not how much is built.
      if (!raw.handover) raw.handover = readHandover(c);
      return raw.handover ? null : undefined;
    });
    read("status", "status", readStatus);
    read("onWebsite", "onWebsite", (c) => (/^(y|yes|true|1|on|show)$/i.test(c) ? true : /^(n|no|false|0|off|hide)$/i.test(c) ? false : undefined));
    read("brochureUrl", "brochureUrl", link, " must start with https://");
    read("coverUrl", "coverUrl", link, " must start with https://");
    read("sourceUrl", "sourceUrl", link, " must start with https://");
    read("notes", "notes", words);
    return [{ line: i + 2, raw, notes }];
  });
  const { problems } = parseOffPlanRows(rows.map((r) => r.raw));
  const why = new Map(problems.map((p) => [p.line, p.problem]));
  return {
    rows: rows.map((r) => ({ ...r, problem: why.get(r.line) ?? null })),
    used,
    unused,
    problem: rows.length > OFFPLAN_SHEET_MOST ? `That is ${rows.length.toLocaleString("en-US")} projects. Load up to 1,000 at a time.` : null,
  };
}

/** What is saved from one row. Null (or no types) means the sheet did not say, so a project already here keeps its own. */
export type OffPlanSheetValue = Omit<OffPlanFields, "status" | "onWebsite"> & { status: OffPlanStatus | null; onWebsite: boolean | null; externalRef: string | null };
export type OffPlanRowProblem = { line: number; name: string; problem: string };

/** Checks every row; the same project twice in one sheet is kept once, the first time. */
export function parseOffPlanRows(raw: unknown[]): { rows: { line: number; value: OffPlanSheetValue }[]; problems: OffPlanRowProblem[] } {
  const rows: { line: number; value: OffPlanSheetValue }[] = [];
  const problems: OffPlanRowProblem[] = [];
  const names = new Map<string, number>();
  const refs = new Map<string, number>();
  raw.forEach((item, i) => {
    const r = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const line = typeof r.line === "number" && Number.isInteger(r.line) ? r.line : i + 2;
    const no = (problem: string) => problems.push({ line, name: typeof r.name === "string" ? r.name.slice(0, 120) : "", problem });
    const parsed = parseOffPlan(r, { planOptional: true });
    if (!parsed.ok) return no(parsed.error);
    const ref = typeof r.externalRef === "string" ? r.externalRef.trim() : "";
    if (ref.length > 120) return no("Keep the reference under 120 characters.");
    const { name } = parsed.value;
    const twin = names.get(name.toLowerCase());
    if (twin !== undefined) return no(`The same project name as row ${twin}.`);
    const refTwin = ref ? refs.get(ref.toLowerCase()) : undefined;
    if (refTwin !== undefined) return no(`The same reference as row ${refTwin}.`);
    names.set(name.toLowerCase(), line);
    if (ref) refs.set(ref.toLowerCase(), line);
    rows.push({
      line,
      value: {
        ...parsed.value,
        externalRef: ref || null,
        status: r.status === undefined || r.status === null ? null : parsed.value.status,
        onWebsite: typeof r.onWebsite === "boolean" ? r.onWebsite : null,
      },
    });
  });
  return { rows, problems };
}
