/**
 * Ctrl+F finds a listing (19 Dec 2026). The owner: staff "can search the
 * listing there ... use ctrl_f". On the board and the listings pages Ctrl+F
 * (Cmd+F on a Mac) puts the cursor in the page's own search box, with what is
 * there already selected, so typing replaces it. Pressed again while already in
 * the box, it is the browser's own Find, as before. "/" does the same when the
 * person is not typing somewhere else.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { takesFind } from "@/lib/find-shortcut";

const key = (over) => ({ key: "f", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over });
const outside = { inBox: false, typing: false };

test("Ctrl+F and Cmd+F go to the search box", () => {
  assert.equal(takesFind(key({ ctrlKey: true }), outside), true);
  assert.equal(takesFind(key({ metaKey: true }), outside), true);
  assert.equal(takesFind(key({ ctrlKey: true, key: "F" }), outside), true);
});

test("Ctrl+F pressed again inside the box is the browser's own Find", () => {
  assert.equal(takesFind(key({ ctrlKey: true }), { inBox: true, typing: true }), false);
});

test("Ctrl+F works even from another field on the page", () => {
  assert.equal(takesFind(key({ ctrlKey: true }), { inBox: false, typing: true }), true);
});

test("Ctrl+Shift+F, Alt+F and a plain f are left alone", () => {
  assert.equal(takesFind(key({ ctrlKey: true, shiftKey: true }), outside), false);
  assert.equal(takesFind(key({ ctrlKey: true, altKey: true }), outside), false);
  assert.equal(takesFind(key({}), outside), false);
});

test('"/" goes to the box only when the person is not typing somewhere', () => {
  assert.equal(takesFind(key({ key: "/" }), outside), true);
  assert.equal(takesFind(key({ key: "/" }), { inBox: false, typing: true }), false);
  assert.equal(takesFind(key({ key: "/", ctrlKey: true }), outside), false);
});
