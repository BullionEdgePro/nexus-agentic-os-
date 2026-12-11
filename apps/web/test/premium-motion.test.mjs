/**
 * Premium motion on the Cream design (11 Dec 2026, spec
 * 2026-12-11-premium-motion-design.md). The owner: "add some best graphics or
 * motion graphics for entire workflow and website like it premium crm".
 *
 * A moved card glides into its new column (the View Transitions API, only while
 * the page is marked nx-glide), and never at the cost of the move itself: with
 * no API, or under reduced motion, the board simply changes. The rest is CSS,
 * inside the no-preference query the motion kit's own test already guards.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { glide } from "@/lib/motion";
import { WorkflowCard } from "@/app/deck/workflow/board/board-card";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

function fakeDocument({ api = true, reduce = false } = {}) {
  const classes = new Set();
  const calls = [];
  let finish;
  const doc = {
    documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } },
    defaultView: { matchMedia: (q) => ({ matches: reduce && /reduce/.test(q) }) },
  };
  if (api) {
    doc.startViewTransition = (update) => {
      calls.push(classes.has("nx-glide"));
      update();
      return { finished: new Promise((resolve) => (finish = resolve)) };
    };
  }
  return { doc, classes, calls, end: () => finish() };
}

test("a glide runs the change inside a view transition, with the page marked only while it runs", async () => {
  const { doc, classes, calls, end } = fakeDocument();
  let ran = 0;
  glide(() => (ran += 1), doc);
  assert.equal(ran, 1, "the change happens once");
  assert.deepEqual(calls, [true], "the cards are named while the transition starts");
  assert.ok(classes.has("nx-glide"));
  end();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(classes.has("nx-glide"), false, "names come off when it ends: 150 cards cost nothing the rest of the time");
});

test("without the API, or under reduced motion, the change simply happens", () => {
  for (const options of [{ api: false }, { reduce: true }]) {
    const { doc, classes, calls } = fakeDocument(options);
    let ran = 0;
    glide(() => (ran += 1), doc);
    assert.equal(ran, 1, JSON.stringify(options));
    assert.deepEqual(calls, []);
    assert.equal(classes.has("nx-glide"), false);
  }
});

test("a change that throws inside a glide still clears the mark", async () => {
  const { doc, classes, end } = fakeDocument();
  assert.throws(() => glide(() => { throw new Error("boom"); }, doc), /boom/);
  end();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(classes.has("nx-glide"), false);
});

test("each board card carries its own glide name", () => {
  const card = {
    kind: "unit", id: "8f3a-11", step: "S6", inStepSince: "2026-12-10T08:00:00Z", reference: "Marina Gate 2", community: null,
    propertyType: null, bedrooms: null, purpose: null, priceAed: null, cheques: null, ejariReady: false, titleDeed: false, ownerDocs: false,
    formASignedOn: null, permitNumber: null, permitExpiresOn: null, liveOn: [], owner: null, agent: null, notes: null, dealIds: [],
    updatedAt: "2026-12-10T08:00:00Z", title: null, description: null, sizeSqft: null, bathrooms: null, furnishing: null, city: "Dubai",
    subCommunity: null, building: null, parking: null, amenities: [], availableFrom: null, photos: [],
    portals: { bayut: { wanted: false }, dubizzle: { wanted: false }, property_finder: { wanted: false } },
    bayutLocation: null, bayutImport: null, pocket: { on: false, since: null, shares: [] },
  };
  const html = renderToStaticMarkup(createElement(WorkflowCard, { card, today: "2026-12-11", now: Date.parse("2026-12-11T08:00:00Z"), timezone: "Asia/Dubai", onOpen: () => {} }));
  assert.match(html, /--vt:c-8f3a-11/);
});

test("the board's move re-reads the board inside a glide", () => {
  const panel = read("../app/deck/workflow/board/board-panel.tsx");
  assert.match(panel, /import \{[^}]*\bglide\b[^}]*\} from "@\/lib\/motion"/);
  assert.match(panel, /await load\(\{ glide: true \}\)/);
});

test("the premium layer: glide names, board cascade, pointer light, live dot, title reveal, progress fill", () => {
  const css = read("../app/motion.css");
  const premium = css.slice(css.indexOf("PREMIUM"));
  assert.ok(premium.length > 100, "a PREMIUM section in motion.css");
  assert.match(premium, /html\.nx-glide [^{]*\[data-card\][^{]*\{[^}]*view-transition-name:\s*var\(--vt\)/);
  assert.match(premium, /\.kit-board > \.kit-col/, "columns arrive in order; a moved card does not fade in twice");
  assert.match(premium, /\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
  assert.match(premium, /--mx/);
  assert.match(premium, /\.wf-board-tile-bayut:not\(\.off\)/);
  assert.match(premium, /\.act-head > h1/);
  assert.match(premium, /\.wf-seg/);
});

test("MotionBoot lights the card under a fine pointer", () => {
  const boot = read("../app/motion-boot.tsx");
  assert.match(boot, /pointer:\s*fine/);
  assert.match(boot, /--mx/);
});

// Seen in the preview: an emptied column left, the others shifted, and their backgrounds jumped
// while the cards glided. Columns are named for the glide too, so they slide and resize with them.
test("each board column carries its own glide name, used only while a glide runs", async () => {
  const { BoardColumn } = await import("@/app/kit/board");
  const html = renderToStaticMarkup(createElement(BoardColumn, { id: "S6", tone: "mustard", title: "Rent units", count: 1 }, "x"));
  assert.match(html, /--vt-col:col-S6/);
  const css = read("../app/motion.css");
  assert.match(css.slice(css.indexOf("PREMIUM")), /html\.nx-glide [^{]*\.kit-col[^{]*\{[^}]*view-transition-name:\s*var\(--vt-col\)/);
});
