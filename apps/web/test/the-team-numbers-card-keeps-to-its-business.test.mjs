/**
 * The WhatsApp numbers card keeps to the business on screen (21 Dec 2026).
 *
 * Team opens on Zipicka, then a link (?business=juris-prime-legal) or a click
 * switches it. The card asked for Zipicka first, and whichever answer came back
 * last won: Zipicka's "Organization not found" (or Zipicka's numbers, when that
 * answer was the slow one) stayed on the Juris Prime Legal tab. The roster
 * beside it already drops late answers (audit 19 Dec, B5); the card did not.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../app/deck/team/whatsapp-setup.tsx", import.meta.url), "utf8");
const load = src.slice(src.indexOf("const load = useCallback"), src.indexOf("}, [business]);", src.indexOf("const load = useCallback")));

test("the card remembers which business it is showing", () => {
  assert.match(src, /const shown = useRef/);
  assert.match(src, /shown\.current = business;/);
});

test("an answer for a business no longer on screen is dropped, success or failure", () => {
  const guards = load.match(/if \(shown\.current !== business\) return;/g) ?? [];
  assert.equal(guards.length, 2, "both the answer and the error must check the business on screen");
  assert.ok(load.indexOf("if (shown.current !== business) return;") < load.indexOf("setSetup(data)"));
  assert.ok(load.lastIndexOf("if (shown.current !== business) return;") < load.indexOf("setError(readableError("));
});
