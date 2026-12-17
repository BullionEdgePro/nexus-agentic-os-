/**
 * REM polish (17 Dec 2026): a lead typed with a local UAE number (050 123 4567,
 * or 50 123 4567) still gets a working Call and WhatsApp link, with +971.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dialDigits, telLink, whatsappLink } from "@nexus/shared";

test("local UAE mobiles and landlines gain 971; international numbers stay as typed", () => {
  assert.equal(dialDigits("050 123 4567"), "971501234567");
  assert.equal(dialDigits("501234567"), "971501234567");
  assert.equal(dialDigits("04 123 4567"), "97141234567");
  assert.equal(dialDigits("+971 50 123 4567"), "971501234567");
  assert.equal(dialDigits("00971501234567"), "971501234567");
  assert.equal(dialDigits("+44 7700 900123"), "447700900123");
  assert.equal(dialDigits("971501234567"), "971501234567");
  assert.equal(dialDigits("12"), null);
  assert.equal(dialDigits("call me"), null);
  assert.equal(dialDigits(null), null);
});

test("the Call and WhatsApp links use the full number", () => {
  assert.equal(telLink("050 123 4567"), "tel:+971501234567");
  assert.equal(telLink(null), null);
  assert.equal(whatsappLink("0501234567", "Hi"), "https://wa.me/971501234567?text=Hi");
});
