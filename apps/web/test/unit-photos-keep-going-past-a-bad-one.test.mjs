/**
 * Adding a unit's photos (19 Dec 2026). The owner: staff "encounter when
 * uploading photo ... some error". One photo the portals would refuse used to
 * stop the whole batch, and every photo after it was silently left out. Now
 * each photo goes in on its own: a bad one is named with its reason and the
 * rest still go in; a dropped connection is tried once more; an upright phone
 * photo is as good as a wide one; and nothing past 30 is tried.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { addPhotosInTurn, photoSummary } from "@/lib/workflow/add-photos";

const file = (name) => ({ name });
const shrunk = (width, height) => ({ blob: { size: 1 }, width, height });

/** A run where each file's shrink answer and upload answers are given by name. */
async function run(files, { room = 30, shrink = {}, uploads = {} } = {}) {
  const sent = [];
  const tries = {};
  const result = await addPhotosInTurn(files.map(file), room, {
    shrink: async (f) => (f.name in shrink ? shrink[f.name] : shrunk(2048, 1536)),
    upload: async (blob, f) => {
      tries[f.name] = (tries[f.name] ?? 0) + 1;
      const answer = (uploads[f.name] ?? [])[tries[f.name] - 1];
      if (answer) throw answer;
      sent.push(f.name);
    },
    explain: (err) => (err instanceof Error ? err.message.replace(/^API \d{3} on \S+: /, "") : String(err)),
  });
  return { result, sent, tries };
}

test("every good photo goes in, in the order chosen", async () => {
  const { result, sent } = await run(["a.jpg", "b.jpg", "c.jpg"]);
  assert.deepEqual(sent, ["a.jpg", "b.jpg", "c.jpg"]);
  assert.deepEqual(result, { added: 3, problems: [], leftOut: [], notTried: [] });
});

test("a photo the browser cannot open is named, and the rest still go in", async () => {
  const { result, sent } = await run(["a.jpg", "b.heic", "c.jpg"], { shrink: { "b.heic": null } });
  assert.deepEqual(sent, ["a.jpg", "c.jpg"]);
  assert.equal(result.added, 2);
  assert.deepEqual(result.problems.map((p) => p.name), ["b.heic"]);
  assert.match(result.problems[0].why, /could not open/i);
});

test("an upright phone photo goes in; one too small either way is named with its size", async () => {
  const { result, sent } = await run(["up.jpg", "tiny.jpg", "wide.jpg"], {
    shrink: { "up.jpg": shrunk(720, 1280), "tiny.jpg": shrunk(640, 480) },
  });
  assert.deepEqual(sent, ["up.jpg", "wide.jpg"]);
  assert.deepEqual(result.problems, [{ name: "tiny.jpg", why: "Too small for the portals (640 × 480). Use a photo at least 800 × 600, or 600 × 800 upright." }]);
});

test("a dropped connection is tried once more before the photo is named", async () => {
  const offline = new TypeError("Failed to fetch");
  const { result, sent, tries } = await run(["a.jpg", "b.jpg", "c.jpg"], {
    uploads: { "a.jpg": [offline], "b.jpg": [offline, offline] },
  });
  assert.deepEqual(tries, { "a.jpg": 2, "b.jpg": 2, "c.jpg": 1 });
  assert.deepEqual(sent, ["a.jpg", "c.jpg"]);
  assert.deepEqual(result.problems.map((p) => p.name), ["b.jpg"]);
});

test("a server busy restarting (502, 503, 504) is tried once more too", async () => {
  const busy = new Error("API 502 on /photos: ");
  const { sent, tries } = await run(["a.jpg"], { uploads: { "a.jpg": [busy] } });
  assert.deepEqual(tries, { "a.jpg": 2 });
  assert.deepEqual(sent, ["a.jpg"]);
});

test("a refusal from the server is not retried, it is named in the server's words", async () => {
  const refused = new Error('API 422 on /photos: {"error":"Photos must be JPEG."}');
  const { result, tries } = await run(["a.jpg", "b.jpg"], { uploads: { "a.jpg": [refused] } });
  assert.deepEqual(tries, { "a.jpg": 1, "b.jpg": 1 });
  assert.deepEqual(result.problems, [{ name: "a.jpg", why: '{"error":"Photos must be JPEG."}' }]);
});

test("a signed-out session stops the batch: every later photo would fail the same way", async () => {
  const signedOut = new Error("API 401 on /photos: Unauthorized");
  const { result, tries } = await run(["a.jpg", "b.jpg", "c.jpg"], { uploads: { "b.jpg": [signedOut] } });
  assert.deepEqual(tries, { "a.jpg": 1, "b.jpg": 1 });
  assert.equal(result.added, 1);
  assert.deepEqual(result.problems.map((p) => p.name), ["b.jpg"]);
  assert.deepEqual(result.notTried, ["c.jpg"]);
});

test("only as many as fit under 30 are tried; the others are listed as left out", async () => {
  const { result, sent } = await run(["a.jpg", "b.jpg", "c.jpg"], { room: 2 });
  assert.deepEqual(sent, ["a.jpg", "b.jpg"]);
  assert.deepEqual(result.leftOut, ["c.jpg"]);
});

test("the summary says what went in and names what did not, and why", () => {
  assert.equal(photoSummary({ added: 1, problems: [], leftOut: [], notTried: [] }, 1), "Photo added.");
  assert.equal(photoSummary({ added: 4, problems: [], leftOut: [], notTried: [] }, 4), "4 photos added.");
  assert.equal(
    photoSummary({ added: 2, problems: [{ name: "b.heic", why: "This browser could not open it." }], leftOut: ["z.jpg"], notTried: ["y.jpg"] }, 5),
    "2 of 5 photos added. Not added: b.heic: This browser could not open it. Not tried: y.jpg. Left out (a unit has at most 30 photos): z.jpg."
  );
  assert.equal(
    photoSummary({ added: 0, problems: [{ name: "a.jpg", why: "Too small." }], leftOut: [], notTried: [] }, 1),
    "No photo was added. Not added: a.jpg: Too small."
  );
});
