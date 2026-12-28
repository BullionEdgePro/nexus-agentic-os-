/**
 * Staff Inventory (28 Dec 2026): staff add an inventory file or list a unit by
 * hand, and everyone in the business sees it. The workbook here is laid out as
 * agents keep theirs: a title above the headings, a tab per area, a hidden tab,
 * "2BR + Maid", "1.85M", square metres, a total row. The people in it are made up.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NO_INVENTORY_FILTER, inventoryShown, readInventorySheets } from "@nexus/shared";
import { readXlsxRows, readXlsxSheets } from "@/lib/xlsx-read";
import { InventoryReading } from "@/app/deck/inventory/add-file";
import { InventoryEditor, InventoryFiles, InventorySearch, InventoryUnits, fieldsOf } from "@/app/deck/inventory/inventory-view";

const bytes = readFileSync(new URL("./fixtures/staff-inventory.xlsx", import.meta.url));
const html = (c, p) => renderToStaticMarkup(createElement(c, p));

test("every visible tab of the workbook is read, a hidden one never; the one-sheet reader is as it was", async () => {
  const sheets = await readXlsxSheets(bytes);
  assert.deepEqual(sheets.map((s) => s.name), ["Arjan", "Rent - Lagoons", "Notes"]);
  assert.deepEqual(await readXlsxRows(bytes), sheets[0].rows);
});

test("an agent's workbook becomes units, with nothing guessed and nothing lost", async () => {
  const got = readInventorySheets(await readXlsxSheets(bytes));
  assert.equal(got.problem, null);
  assert.deepEqual(got.unread, ["Notes"]);
  const at = (sheet, line) => got.rows.find((r) => r.sheet === sheet && r.line === line);
  const first = at("Arjan", 5);
  assert.equal(first.problem, null);
  const { extra, ...raw } = first.raw;
  assert.deepEqual(raw, {
    line: 5, sheet: "Arjan", building: "Samana Hills", unitNo: "1204", bedrooms: 1, sizeSqft: 813, priceAed: 1140000, purpose: "sale", status: "available",
    contact: "Test Owner A · 971500000001", notes: "Vacant, keys with office",
  });
  assert.deepEqual(extra, [{ label: "Sr No", value: "1" }, { label: "Price per sqft", value: "1403" }, { label: "View", value: "Pool" }]);

  const maid = at("Arjan", 6).raw;
  assert.deepEqual([maid.bedrooms, maid.priceAed, maid.status], [2, 1850000, "reserved"]);
  assert.ok(maid.extra.some((e) => e.label === "BR" && e.value === "2BR + Maid"), "the maid's room is still said");

  const gone = at("Arjan", 7);
  assert.deepEqual([gone.raw.bedrooms, gone.raw.priceAed, gone.raw.status, gone.raw.propertyType], [0, 650000, "reserved", "apartment"]);
  assert.match(gone.notes.join(), /Not available in the sheet/, "never listed as available");

  assert.match(at("Arjan", 8).problem, /reads as a title/, "a building's name on its own line");
  assert.match(at("Arjan", 9).problem, /total/);
  const rent = at("Rent - Lagoons", 2).raw;
  assert.deepEqual([rent.purpose, rent.priceAed, rent.sizeSqft, rent.propertyType, rent.status], ["rent", 165000, 2260, "townhouse", "rented"], "square metres become square feet");
  assert.equal(at("Rent - Lagoons", 3).raw.status, "available");
});

test("what the sheet does not say, the person can; a sheet with no headings is kept as a file", () => {
  const plain = [{ name: "a.csv", rows: [["Building", "Unit no", "Price"], ["Marina Gate", "12", "90000"]] }];
  assert.equal(readInventorySheets(plain).rows[0].raw.purpose, undefined);
  assert.equal(readInventorySheets(plain, "rent").rows[0].raw.purpose, "rent");
  const none = readInventorySheets([{ name: "a.csv", rows: [["hello", "there"], ["1", "2"]] }]);
  assert.match(none.problem, /No headings/);
  assert.match(html(InventoryReading, { sheet: none, purpose: null, onPurpose() {} }), /added as a file only/);
});

test("the size is the unit's own: never a price or a charge by the square foot, nor the plot", () => {
  const size = (...h) => readInventorySheets([{ name: "a", rows: [["Building", "Unit no", ...h], ["Elz", "4", "1000", "2000"]] }]).rows[0].raw.sizeSqft;
  for (const h of ["BUA (sqft)", "Total Area (Sq.Ft)", "Size", "SQFT", "Unit size in sq ft"]) assert.equal(size(h, "Floor"), 1000, h);
  for (const h of ["Price Sqft", "Price per sqft", "Rate/sqft", "Service charge AED sqft", "Plot sqft"]) assert.equal(size(h, "BUA sqft"), 2000, h);
});

const unit = {
  id: "u1", fileId: "f1", building: "Samana Hills", unitNo: "1204", community: "Arjan", propertyType: "apartment", bedrooms: 1, bathrooms: 2, sizeSqft: 813, priceAed: 1140000,
  purpose: "sale", status: "available", contact: "Test Owner A", notes: null, extra: [{ label: "View", value: "<b>Pool</b>" }], addedBy: "Kirthi", mine: false, canEdit: false,
  createdAt: "2026-12-28T08:00:00.000Z", updatedAt: "2026-12-28T08:00:00.000Z",
};
const list = (u) => html(InventoryUnits, { units: [u], fileName: () => "list.xlsx", onEdit() {}, onRemove() {} });

test("everyone sees a unit, who added it and its file; only who may change it gets the buttons", () => {
  const seen = list(unit);
  for (const s of ["Samana Hills · Unit 1204", "Arjan", "1 bed", "AED 1,140,000", "For sale", "Available", "Added by Kirthi on 28 Dec 2026", "list.xlsx", "Test Owner A", "&lt;b&gt;Pool"]) assert.ok(seen.includes(s), `missing ${s}`);
  assert.doesNotMatch(seen, />Edit<|>Remove</);
  assert.match(list({ ...unit, canEdit: true }), />Edit<[\s\S]*>Remove</);
});

test("a file can be downloaded by everyone, and removed by whoever may", () => {
  const f = { id: "f1", fileName: "list.xlsx", mime: "application/pdf", sizeBytes: 20480, note: "Ask me first", addedBy: "Kirthi", createdAt: unit.createdAt, units: 3, canEdit: false };
  const seen = html(InventoryFiles, { files: [f], url: (id) => `/x/${id}`, onRemove() {} });
  for (const s of ["list.xlsx", "PDF", "20 KB", "3 units on the list", "Ask me first", 'href="/x/f1"']) assert.ok(seen.includes(s), `missing ${s}`);
  assert.doesNotMatch(seen, />Remove</);
});

test("the search finds words anywhere on a unit, in any order; Added by me is the person's own", () => {
  const units = [unit, { ...unit, id: "u2", building: "Elz", unitNo: "9", bedrooms: 6, purpose: "rent", status: "sold", mine: true, canEdit: true }];
  const ids = (f) => inventoryShown(units, { ...NO_INVENTORY_FILTER, status: "", ...f }).map((u) => u.id);
  assert.deepEqual(ids({ words: "arjan 1204 kirthi" }), ["u1"]);
  assert.deepEqual(ids({ beds: "5" }), ["u2"]);
  assert.deepEqual(ids({ purpose: "rent" }), ["u2"]);
  // An admin may change everything, but added only their own.
  assert.deepEqual(inventoryShown(units.map((u) => ({ ...u, canEdit: true })), { ...NO_INVENTORY_FILTER, status: "", mine: true }).map((u) => u.id), ["u2"]);
  assert.deepEqual(inventoryShown(units, NO_INVENTORY_FILTER).map((u) => u.id), ["u1"], "it opens on what is available");
  assert.match(html(InventorySearch, { filter: NO_INVENTORY_FILTER, onChange() {}, shown: 1, total: 2 }), /<strong>1<\/strong> of 2 units/);
});

test("the form reads numbers as people type them, keeps the extra details, and says what is wrong", () => {
  const d = { building: " Elz ", unitNo: "4", community: "", propertyType: "", bedrooms: "studio", bathrooms: "", sizeSqft: "1,250 sq ft", priceAed: "AED 1,250,000", purpose: "sale", status: "available", contact: "", notes: "" };
  const { fields } = fieldsOf(d, unit.extra);
  assert.deepEqual([fields.building, fields.bedrooms, fields.sizeSqft, fields.priceAed, fields.extra], ["Elz", 0, 1250, 1250000, unit.extra]);
  assert.match(fieldsOf({ ...d, priceAed: "ask" }, []).problem, /price as a number/);
  assert.match(fieldsOf({ ...d, building: "", unitNo: "" }, []).problem, /Give the building/);
  assert.match(html(InventoryEditor, { unit: null, busy: false, message: "", onSave() {}, onCancel() {} }), /List it for everyone/);
});
