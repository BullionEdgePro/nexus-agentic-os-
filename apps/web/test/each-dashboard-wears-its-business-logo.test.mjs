/**
 * Each business dashboard wears its business's mark at the head (19 Dec 2026,
 * the owner: "add also logo at the head for each business dashboard so we can
 * see what business is that"). Five marks, one per business; an unknown
 * business gets its initials, never a blank.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildChatDashboard, buildDeskDashboard } from "@nexus/shared";
import { BusinessBrand, BusinessLogo, BRANDS } from "@/app/dashboard/business-brand";
import { ChatDashboardView } from "@/app/dashboard/chat-dashboard";
import { DeskDashboardView } from "@/app/dashboard/desk-dashboard";

const NOW = new Date("2026-12-19T10:00:00Z");

test("five businesses, five different marks, each named for screen readers", () => {
  const slugs = ["zipicka", "juris-prime", "juris-prime-legal", "sfs-international", "abr"];
  const marks = slugs.map((s) => renderToStaticMarkup(createElement(BusinessLogo, { slug: s, size: 48 })));
  for (const [i, s] of slugs.entries()) {
    assert.match(marks[i], /<svg/, s);
    assert.match(marks[i], new RegExp(`aria-label="${BRANDS[s].name} logo"`), s);
  }
  assert.equal(new Set(marks).size, 5, "no two businesses share a mark");
});

test("the brand line says the business and what it does", () => {
  const html = renderToStaticMarkup(createElement(BusinessBrand, { slug: "abr" }));
  assert.match(html, /ABR Advocates/);
  assert.match(html, /Litigation &amp; Criminal Defence/);
});

test("a business without a mark of its own gets its initials", () => {
  const html = renderToStaticMarkup(createElement(BusinessLogo, { slug: "review-demo", size: 40 }));
  assert.match(html, /<svg/);
  assert.match(html, />RD</);
});

test("the chat and desk dashboards carry the logo in their head", () => {
  const chat = buildChatDashboard({
    slug: "zipicka", timezone: "Asia/Dubai", days: 30, now: NOW, firstName: null, chats: [], bookings: [], tasks: [], messages: [], hours: [], team: [],
    reply: { averageSeconds: null, responses: 0, withinTarget: 0, targetMinutes: 15 }, waiting: 0, newWaiting: 0, agenda: [],
  });
  const chatHtml = renderToStaticMarkup(createElement(ChatDashboardView, { data: chat, now: NOW, onPeriod() {}, onRefresh() {} }));
  assert.match(chatHtml, /class="dash-head"[\s\S]*aria-label="Zipicka logo"[\s\S]*Good afternoon/);

  const desk = buildDeskDashboard({
    slug: "juris-prime-legal", timezone: "Asia/Dubai", days: 30, now: NOW, firstName: null, files: [], moves: [], staff: [], replySeconds: null, waiting: 0, agenda: [],
  });
  const deskHtml = renderToStaticMarkup(createElement(DeskDashboardView, { data: desk, now: NOW, onPeriod() {}, onRefresh() {} }));
  assert.match(deskHtml, /aria-label="Juris Prime Legal logo"/);
});

test("SFS's REM dashboard carries its logo when told which business it is", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../app/dashboard/rem-dashboard.tsx", import.meta.url), "utf8");
  assert.match(src, /<BusinessBrand slug=\{props\.slug\} \/>/);
  assert.match(src, /<RemDashboardView\s+slug=\{slug\}/);
});
