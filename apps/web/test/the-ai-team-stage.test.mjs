/**
 * The AI team page's stage (24 Dec 2026): one column of light per agent around
 * the business's logo. The picture carries facts, so its geometry is tested: a
 * taller light is more work and nothing else, an agent with none has no light,
 * and no two agents, names or figures land on top of each other on any of the
 * widths people open it at.
 * Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BADGE, HEAD, layoutStage, ROW, riseOf, SCENERY } from "@/app/deck/ai-team/stage-layout";

const agent = (key, crew, recent, kind = "ai") => ({ key, crew, kind, recent });
/** The agents each business really has, with the work each had done on 24 Dec 2026. */
const TEAMS = {
  "juris-prime": [
    agent("chat", "customers", 0), agent("judge", "customers", 0), agent("memory", "customers", 0),
    agent("scorer", "work", 13), agent("desk", "work", 0), agent("reader", "work", 0), agent("followups", "work", 0),
    agent("knowledge", "watch", 17), agent("learning", "watch", 0), agent("watchtower", "watch", 13), agent("guard", "watch", 210), agent("forecaster", "watch", 180),
    agent("replies", "staff", null), agent("writer", "staff", null), agent("analyst", "staff", null), agent("guide", "staff", null),
  ],
  sfs: [
    agent("chat", "customers", 0), agent("judge", "customers", 0), agent("memory", "customers", 0),
    agent("scorer", "work", 1873), agent("assigner", "work", 177), agent("bayut", "work", 48),
    agent("knowledge", "watch", 3), agent("learning", "watch", 0), agent("watchtower", "watch", 155), agent("guard", "watch", 210), agent("forecaster", "watch", 180),
    agent("replies", "staff", 4), agent("writer", "staff", 1), agent("lister", "staff", 12), agent("analyst", "staff", 0), agent("guide", "staff", 2),
  ],
  abr: [
    agent("chat", "customers", 0), agent("judge", "customers", 0), agent("memory", "customers", 0), agent("scorer", "work", 0),
    agent("knowledge", "watch", 11), agent("learning", "watch", 0), agent("watchtower", "watch", 1), agent("guard", "watch", 210), agent("forecaster", "watch", 0),
    agent("replies", "staff", 0), agent("writer", "staff", 0), agent("analyst", "staff", 0), agent("guide", "staff", 0),
  ],
  "everything at its busiest": [
    ...["chat", "judge", "memory"].map((k) => agent(k, "customers", 900)),
    ...["scorer", "assigner", "desk", "reader", "followups", "bayut"].map((k) => agent(k, "work", 900)),
    ...["knowledge", "learning", "watchtower", "guard", "forecaster"].map((k) => agent(k, "watch", 900)),
    ...["replies", "writer", "lister", "analyst", "guide"].map((k) => agent(k, "staff", 900)),
  ],
};
/** Phone, tablet, laptop, the usual window, a wide screen: the width inside the page. */
const WIDTHS = [328, 430, 720, 900, 1010, 1140, 1360, 1620];

for (const [who, team] of Object.entries(TEAMS)) {
  test(`${who}: every agent stands on the stage, clear of the others, at every width`, () => {
    for (const w of WIDTHS) {
      const s = layoutStage(team, w);
      assert.equal(s.nodes.length, team.length);
      for (const n of s.nodes) {
        // A phone draws no icons: there the tip of the light is the highest thing.
        const tip = s.badges ? n.top - BADGE / 2 : n.y - n.rise;
        assert.ok(n.x > 0 && n.x < w && n.y > 0 && n.y < s.h && tip > 0, `${w}: ${n.key} left the stage`);
      }
      if (!s.badges) continue;
      for (const [i, a] of s.nodes.entries()) {
        for (const b of s.nodes.slice(i + 1)) {
          const gap = Math.hypot(a.x - b.x, a.top - b.top);
          assert.ok(gap >= BADGE, `${w}: ${a.key} and ${b.key} are ${gap.toFixed(1)} px apart`);
        }
      }
    }
  });

  test(`${who}: the names beside it never touch, and stay inside`, () => {
    for (const w of WIDTHS.filter((x) => x >= 900)) {
      const s = layoutStage(team, w);
      assert.ok(s.columns, `${w} px has room for names`);
      assert.deepEqual(s.rows.map((r) => r.key).sort(), team.map((a) => a.key).sort());
      for (const side of ["left", "right"]) {
        const blocks = [
          ...s.rows.filter((r) => r.side === side).map((r) => [r.y - ROW / 2, r.y + ROW / 2]),
          ...s.heads.filter((h) => h.side === side).map((h) => [h.y - HEAD / 2, h.y + HEAD / 2]),
        ].sort((a, b) => a[0] - b[0]);
        assert.ok(blocks[0][0] >= 0 && blocks.at(-1)[1] <= s.h, `${w} ${side}`);
        for (let i = 1; i < blocks.length; i++) assert.ok(blocks[i][0] >= blocks[i - 1][1], `${w} ${side}: names overlap`);
      }
      // The lights keep clear of the names.
      for (const n of s.nodes) assert.ok(n.x - BADGE / 2 > s.side && n.x + BADGE / 2 < w - s.side, `${w}: ${n.key} is under the names`);
    }
  });
}

test("the picture starts right under the headline: no empty band over it, on a short screen most of all", () => {
  for (const [who, team] of Object.entries(TEAMS)) {
    for (const w of WIDTHS) {
      const s = layoutStage(team, w);
      const highest = Math.min(
        s.cy - SCENERY * s.r,
        ...s.nodes.map((n) => (s.badges ? n.top - BADGE / 2 : n.y - n.rise)),
        ...s.heads.map((d) => d.y - HEAD / 2)
      );
      assert.ok(highest >= 7 && highest <= 9, `${who} at ${w}: ${highest.toFixed(1)} px of nothing over the picture`);
    }
  }
});

test("below 900 px the picture stands alone: the names are the cards under it", () => {
  const s = layoutStage(TEAMS.sfs, 720);
  assert.equal(s.columns, false);
  assert.deepEqual([s.rows, s.heads], [[], []]);
  assert.equal(layoutStage(TEAMS.sfs, 328).badges, false, "on a phone sixteen icons would not fit");
});

test("no work is no light, uncounted work is no light, and more work is never a shorter one", () => {
  assert.equal(riseOf(0, 500, 170), 0);
  assert.equal(riseOf(null, 500, 170), 0);
  let before = 0;
  for (const n of [1, 2, 5, 13, 48, 177, 210, 1873]) {
    const now = riseOf(n, 1873, 170);
    assert.ok(now > before, `${n}: ${now} after ${before}`);
    before = now;
  }
  assert.equal(before, 170, "the busiest one is the tallest");
  assert.ok(riseOf(3, 3, 170) < 90, "three pieces of work do not fill the stage because nobody did more");
});

test("the back row is drawn before the front row, so nearer lights pass in front", () => {
  const s = layoutStage(TEAMS["juris-prime"], 1140);
  const backs = s.nodes.map((n) => n.back);
  assert.ok(backs.lastIndexOf(true) < backs.indexOf(false));
  for (const n of s.nodes) assert.equal(n.back, n.y < s.cy, n.key);
});

test("the logo's place in the middle stays clear", () => {
  for (const team of Object.values(TEAMS)) {
    for (const w of [900, 1140, 1620]) {
      const s = layoutStage(team, w);
      // The logo's plate is at most two thirds of the floor's half-width across.
      for (const n of s.nodes) assert.ok(Math.abs(n.x - s.cx) - BADGE / 2 > s.r * 0.33, `${w}: ${n.key} stands in front of the logo`);
    }
  }
});
