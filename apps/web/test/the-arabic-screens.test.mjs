/**
 * Arabic screens (16 Dec 2026, like REM's English / العربية switch): a
 * language switch beside the light / dark switch; in Arabic the console runs
 * right to left with the Arabic font, and the menu, the shell and the Leads
 * and Off-plan pages speak Arabic. Customer text keeps dir="auto". Anything
 * not yet translated stays in English rather than showing a blank.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LEAD_STATUSES, OFFPLAN_STATUSES } from "@nexus/shared";
import { AR, LANG_BOOT, LANG_KEY, translate } from "@/lib/lang";
import { NAV, NAV_GROUPS, MORE_GROUPS } from "@/lib/nav";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

test("translate: Arabic where there is a word for it, the English otherwise, never blank", () => {
  assert.equal(translate("Leads", "ar"), "العملاء المحتملون");
  assert.equal(translate("Leads", "en"), "Leads");
  assert.equal(translate("Something new", "ar"), "Something new");
  for (const [en, ar] of Object.entries(AR)) {
    assert.ok(ar.trim().length > 0, `blank Arabic for ${en}`);
    assert.match(ar, /[؀-ۿ]/, `"${en}" is not Arabic: ${ar}`);
  }
});

test("every menu item, menu heading, lead status and project status has Arabic", () => {
  const words = [
    ...NAV.flatMap((n) => [n.label, n.staffLabel].filter(Boolean)),
    ...NAV_GROUPS.map((g) => g.title),
    ...MORE_GROUPS,
    ...LEAD_STATUSES.map((s) => s.label),
    ...OFFPLAN_STATUSES.map((s) => s.label),
  ];
  const missing = [...new Set(words)].filter((w) => !(w in AR));
  assert.deepEqual(missing, []);
});

test("the choice is applied before the page draws: lang and dir on <html>, Arabic only when chosen", () => {
  const run = (saved) => {
    const attrs = {};
    const doc = { documentElement: { setAttribute: (k, v) => (attrs[k] = v) } };
    const storage = { getItem: (k) => (k === LANG_KEY ? saved : null) };
    new Function("document", "localStorage", LANG_BOOT)(doc, storage);
    return attrs;
  };
  assert.deepEqual(run("ar"), { lang: "ar", dir: "rtl" });
  assert.deepEqual(run("en"), {});
  assert.deepEqual(run(null), {});
  assert.deepEqual(run("<script>"), {}, "only the two known values");
  const layout = read("../app/layout.tsx");
  assert.match(layout, /LANG_BOOT/);
});

test("the switch sits beside the light / dark switch, and the shell's words go through translate", () => {
  const shell = read("../app/console-shell.tsx");
  assert.match(shell, /<LangToggle/);
  assert.match(shell, /tr\(labelFor\(item\)\)|tr\(\(role === "employee"/);
  assert.match(shell, /tr\(s\.title\)/);
  const toggle = read("../app/lang-toggle.tsx");
  assert.match(toggle, /العربية/);
  assert.match(toggle, /English/);
  assert.match(toggle, /lang="ar"/, "the Arabic word is marked as Arabic");
});

test("right to left: the dock moves to the right and its text lines up on the right", () => {
  const css = read("../app/console-shell.css");
  assert.match(css, /html\[dir="rtl"\] \.deck-root\.shell \.rail-search-label \{[^}]*text-align: right/);
  assert.match(css, /html\[dir="rtl"\] \.deck-root \.rail-foot-controls > a \{[^}]*margin-right: auto/);
});

test("the Leads and Off-plan pages speak Arabic too", () => {
  for (const f of ["../app/deck/leads/page.tsx", "../app/deck/off-plan/page.tsx", "../app/deck/off-plan/offplan-view.tsx", "../app/deck/leads/leads-view.tsx"]) {
    assert.match(read(f), /useLang\(\)/, `${f} reads the language`);
  }
  for (const w of ["New leads first", "Leads reports", "Lead forms", "Search leads by name, phone, email or listing", "Take it", "Contacted", "Give to", "Add a project", "Send on WhatsApp", "Any plan", "Post-handover plan", "10% booking or less", "Hide sold out", "From", "Bedrooms", "Brochure", "Edit", "Delete", "Every area", "Any handover"]) {
    assert.ok(w in AR, `no Arabic for "${w}"`);
  }
});

test("in Arabic the payment plan reads in Arabic, and typed-in text keeps its own direction", async () => {
  const { planWordsAr } = await import("@/app/deck/off-plan/offplan-view");
  assert.equal(
    planWordsAr({ booking: 10, construction: 50, handover: 0, postHandover: 40, postHandoverMonths: 24 }),
    "10% عند الحجز · 50% أثناء البناء · 40% بعد التسليم على 24 شهرًا"
  );
  assert.equal(planWordsAr({ booking: 20, construction: 40, handover: 40, postHandover: 0, postHandoverMonths: 0 }), "20% عند الحجز · 40% أثناء البناء · 40% عند التسليم");
  const view = read("../app/deck/off-plan/offplan-view.tsx");
  assert.match(view, /<strong dir="auto">\{p\.bedrooms\}<\/strong>/);
});

test("the switch is short in the dock, and the Ask button moves to the left in Arabic", () => {
  const toggle = read("../app/lang-toggle.tsx");
  assert.match(toggle, /<span lang="ar">ع<\/span>/);
  assert.match(toggle, /<span lang="en">EN<\/span>/);
  const css = read("../app/assistant.css");
  assert.match(css, /html\[dir="rtl"\]/);
});
