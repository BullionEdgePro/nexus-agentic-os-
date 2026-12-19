/**
 * Each business dashboard wears its business's REAL logo (20 Dec 2026).
 *
 * 19 Dec the owner asked for a logo at the head of each dashboard, and got a
 * drawn emblem per business. 20 Dec: "put the real logo of each business on
 * their dashboard be creative on that". The logos are each business's own,
 * from its own website (the address Business HQ records), kept in
 * public/brands so a dashboard never waits on, or breaks with, another site:
 *   Zipicka            zipicka.com            blue swoosh wordmark
 *   Juris Prime        truecopyattestions.com True Copy Attestation
 *   Juris Prime Legal  jurisprimelegal.ae     the gold shield
 *   SFS International  sfsintrealestate.com   the gold house-and-key
 *   ABR Advocates      abshlaw.com            the green and gold badge
 * The dashboard's head is a brand banner: the full logo on a white plate in a
 * glow of the logo's own colours, the name, what it does, and its website.
 * The switch's chips carry the square mark. An unknown business keeps initials.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildChatDashboard, buildDeskDashboard } from "@nexus/shared";
import { BusinessBrand, BusinessLogo, BRANDS } from "@/app/dashboard/business-brand";
import { ChatDashboardView } from "@/app/dashboard/chat-dashboard";
import { DeskDashboardView } from "@/app/dashboard/desk-dashboard";

const NOW = new Date("2026-12-19T10:00:00Z");
const SLUGS = ["zipicka", "juris-prime", "juris-prime-legal", "sfs-international", "abr"];
const SITES = {
  zipicka: "https://zipicka.com",
  "juris-prime": "https://truecopyattestions.com",
  "juris-prime-legal": "https://jurisprimelegal.ae",
  "sfs-international": "https://sfsintrealestate.com",
  abr: "https://www.abshlaw.com",
};
const publicFile = (src) => new URL(`../public${src}`, import.meta.url);

test("every business has its real logo and square mark, kept in Nexus", () => {
  for (const slug of SLUGS) {
    const brand = BRANDS[slug];
    assert.ok(brand, slug);
    assert.match(brand.logo, new RegExp(`^/brands/${slug}-logo\\.(png|svg)$`), slug);
    assert.match(brand.mark, new RegExp(`^/brands/${slug}-mark\\.(png|svg)$`), slug);
    assert.ok(existsSync(publicFile(brand.logo)), `${brand.logo} is in public/`);
    assert.ok(existsSync(publicFile(brand.mark)), `${brand.mark} is in public/`);
    assert.equal(brand.site, SITES[slug], slug);
  }
});

test("the chip mark is the real one, named for screen readers", () => {
  const marks = SLUGS.map((s) => renderToStaticMarkup(createElement(BusinessLogo, { slug: s, size: 18 })));
  for (const [i, s] of SLUGS.entries()) {
    assert.match(marks[i], new RegExp(`<img[^>]*src="${BRANDS[s].mark}"`), s);
    assert.match(marks[i], new RegExp(`alt="${BRANDS[s].name} logo"`), s);
  }
  assert.equal(new Set(marks).size, 5, "no two businesses share a mark");
});

test("the brand banner: the full logo, the name, what it does, and its website", () => {
  const html = renderToStaticMarkup(createElement(BusinessBrand, { slug: "abr" }));
  assert.match(html, /class="dash-brand"/);
  assert.match(html, /<img[^>]*class="dash-brand-logo"[^>]*src="\/brands\/abr-logo\.png"|<img[^>]*src="\/brands\/abr-logo\.png"[^>]*class="dash-brand-logo"/);
  assert.match(html, /ABR Advocates/);
  assert.match(html, /Litigation &amp; Criminal Defence/);
  assert.match(html, /<a[^>]*href="https:\/\/www\.abshlaw\.com"[^>]*rel="noreferrer noopener"[^>]*>[^<]*abshlaw\.com/);
  // The glow is in the logo's own colours.
  assert.match(html, /--brand-a:#[0-9A-Fa-f]{6}/);
  assert.match(html, /--brand-b:#[0-9A-Fa-f]{6}/);
});

test("SFS's gold logo sits on its own dark ground, as on its website", () => {
  assert.match(renderToStaticMarkup(createElement(BusinessBrand, { slug: "sfs-international" })), /data-plate="dark"/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(BusinessBrand, { slug: "zipicka" })), /data-plate=/);
});

test("a business without a logo of its own gets its initials", () => {
  const html = renderToStaticMarkup(createElement(BusinessLogo, { slug: "review-demo", size: 40 }));
  assert.match(html, /<svg/);
  assert.match(html, />RD</);
  const banner = renderToStaticMarkup(createElement(BusinessBrand, { slug: "review-demo" }));
  assert.match(banner, />RD</);
  assert.doesNotMatch(banner, /<a /, "no website to link");
});

test("the chat and desk dashboards carry the real logo in their head", () => {
  const chat = buildChatDashboard({
    slug: "zipicka", timezone: "Asia/Dubai", days: 30, now: NOW, firstName: null, chats: [], bookings: [], tasks: [], messages: [], hours: [], team: [],
    reply: { averageSeconds: null, responses: 0, withinTarget: 0, targetMinutes: 15 }, waiting: 0, newWaiting: 0, agenda: [],
  });
  const chatHtml = renderToStaticMarkup(createElement(ChatDashboardView, { data: chat, now: NOW, onPeriod() {}, onRefresh() {} }));
  assert.match(chatHtml, /class="dash-head"[\s\S]*src="\/brands\/zipicka-logo\.png"[\s\S]*Good afternoon/);

  const desk = buildDeskDashboard({
    slug: "juris-prime", timezone: "Asia/Dubai", days: 30, now: NOW, firstName: null, files: [], moves: [], staff: [], replySeconds: null, waiting: 0, agenda: [],
  });
  const deskHtml = renderToStaticMarkup(createElement(DeskDashboardView, { data: desk, now: NOW, onPeriod() {}, onRefresh() {} }));
  assert.match(deskHtml, /src="\/brands\/juris-prime-logo\.png"/);
  assert.match(deskHtml, /alt="Juris Prime logo"/);
});

test("SFS's REM dashboard carries its logo when told which business it is", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../app/dashboard/rem-dashboard.tsx", import.meta.url), "utf8");
  assert.match(src, /<BusinessBrand slug=\{props\.slug\} \/>/);
  assert.match(src, /<RemDashboardView\s+slug=\{slug\}/);
});
