/**
 * REM's pipeline columns (16 Dec 2026): each column shows its card count, its
 * AED total, and — when an admin set one — its limit ("6 / 5"), turning red
 * when it holds more than the limit. An admin can change the limit in place.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardColumn } from "@/app/kit/board";

const render = (props) => renderToStaticMarkup(createElement(BoardColumn, { id: "D3", tone: "sky", title: "Viewing", children: "", ...props }));

test("a column shows its AED total under the name, short as REM writes it", () => {
  const html = render({ count: 3, aed: 4650000 });
  assert.match(html, /class="kit-col-aed"[^>]*>4\.65M AED</);
  assert.doesNotMatch(render({ count: 0, aed: 0 }), /kit-col-aed/);
});

test("with a limit the count reads N / limit, and over it the column is marked and says so", () => {
  const within = render({ count: 5, limit: 5 });
  assert.match(within, />5 \/ 5</);
  assert.doesNotMatch(within, /over-limit/);
  const over = render({ count: 6, limit: 5 });
  assert.match(over, /class="kit-col[^"]* over-limit/);
  assert.match(over, /aria-label="Viewing, 6 of a limit of 5, over the limit"/);
  assert.match(over, /1 over the limit/);
});

test("an admin gets a limit button; others never do", () => {
  assert.match(render({ count: 2, limit: null, onLimit() {} }), /aria-label="Set a limit for Viewing"/);
  assert.doesNotMatch(render({ count: 2, limit: 4 }), /Set a limit/);
});

test("the over-limit look is REM's rose, kept in the kit", () => {
  const css = readFileSync(new URL("../app/kit/kit.css", import.meta.url), "utf8");
  assert.match(css, /\.kit-col\.over-limit/);
  assert.match(css, /\.kit-col-aed/);
});

import { StageLimitForm } from "@/app/deck/workflow/board/stage-limit-form";

test("the limit form names the column, shows how many it holds, and offers No limit", () => {
  const html = renderToStaticMarkup(createElement(StageLimitForm, { step: { id: "D3", name: "Viewing", count: 6, limit: 5 }, onSave() {}, onCancel() {} }));
  assert.match(html, /Viewing holds 6 cards now/);
  assert.match(html, /type="number"[^>]*min="1"[^>]*max="500"/);
  assert.match(html, /value="5"/);
  assert.match(html, />No limit</);
  assert.match(html, />Save limit</);
});

test("the board view gives each column its AED and limit, and the limit button only to admins", () => {
  const src = readFileSync(new URL("../app/deck/workflow/board/board-view.tsx", import.meta.url), "utf8");
  assert.match(src, /aed=\{columnAed\(here\)\}/);
  assert.match(src, /limit=\{board\.stageLimits\?\.\[step\.id\] \?\? null\}/);
  assert.match(src, /onLimit=\{onLimit \? \(\) => onLimit/);
  const panel = readFileSync(new URL("../app/deck/workflow/board/board-panel.tsx", import.meta.url), "utf8");
  assert.match(panel, /onLimit=\{isAdmin && canEdit \?/);
});

test("folded empty steps stay plain chips, with no limit button", () => {
  const css = readFileSync(new URL("../app/deck/workflow/workflow.css", import.meta.url), "utf8");
  assert.match(css, /\.wf-board-empty-steps \.kit-col-limit/);
});

test("a search or My cards shows fewer cards, but the limit still counts the whole column (REM polish, 17 Dec 2026)", () => {
  const html = render({ count: 2, held: 6, limit: 5 });
  assert.match(html, />6 \/ 5</);
  assert.match(html, /over-limit/);
  const src = readFileSync(new URL("../app/deck/workflow/board/board-view.tsx", import.meta.url), "utf8");
  assert.match(src, /held=\{/);
});
