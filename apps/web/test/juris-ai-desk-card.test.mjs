/**
 * The AI desk manager's screens (23 Dec 2026), the JurisPrime family only: the
 * dashboard card (Off / Watch / Act, yesterday's brief, "AI needs a person",
 * today's actions with Undo) and the AI's lines in a client file's window.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { AiDeskView, AiDeskSection, createAiDesk } from "@/app/dashboard/ai-desk-card";
import { FileDetail } from "@/app/deck/desk/file-detail";
import { getAiDeskActions } from "@/lib/api";
import { reloadIfStillOpen } from "@/app/deck/desk/desk-panel";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// --- a mocked server: nothing here leaves the machine ----------------------------

const calls = [];
let answers = {};
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace(/^.*\/api\/organizations\//, "");
  const method = init.method ?? "GET";
  calls.push({ path, method, body: init.body ?? null });
  const hit = answers[`${method} ${path}`] ?? {};
  return new Response(JSON.stringify(hit.body ?? {}), { status: hit.status ?? 200, headers: { "content-type": "application/json" } });
};

const action = (over = {}) => ({
  id: "a1", fileId: "f1", action: "move", input: { from: "V1", to: "V2" }, reason: "The documents are all in.",
  confidence: "high", result: "done", refusedWhy: null, model: null, at: "2026-12-23T08:00:00Z", undoneAt: null,
  resolvedAt: null, clientName: "Sara Khan", lane: "visa", ...over,
});
const brief = (over = {}) => ({
  date: "2026-12-22", newLeads: 3, leadsBySource: [{ source: "Google", count: 2 }], moved: 4, closed: 1, conflicts: 0,
  stuck: 2, unpaidQuotes: { count: 2, aed: 4500 }, needsPerson: 1, waiting: [], aiMessages: 5, bestAd: null,
  would: { moved: 0, closed: 0, conflicts: 0, messages: 0, handOffs: 0 }, ...over,
});
const data = (over = {}) => ({ mode: "watch", brief: brief(), items: [], actions: [], ...over });

const view = (over = {}) =>
  renderToStaticMarkup(
    createElement(AiDeskView, {
      slug: "juris-prime", data: data(), errors: {}, busy: null, modeError: "", canSwitch: true, canAct: true,
      onMode() {}, onUndo() {}, onResolve() {}, ...over,
    })
  );
const buttons = (html) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]);

// --- the card ---------------------------------------------------------------------

test("card renders the three mode buttons for an admin and text for staff", () => {
  const admin = view();
  for (const name of ["Off", "Watch", "Act"]) assert.ok(buttons(admin).includes(name), name);
  assert.match(admin, /aria-pressed="true"[^>]*>Watch</);
  assert.match(admin, /Watching: the AI shows what it would do and changes nothing\./);

  const staff = view({ canSwitch: false, data: data({ mode: "act" }) });
  for (const name of ["Off", "Watch", "Act"]) assert.ok(!buttons(staff).includes(name), name);
  assert.match(staff, /Mode: <b>Act<\/b>/);
  assert.match(staff, /Acting: the AI runs the desk\. Every action can be undone\./);
  assert.match(view({ data: data({ mode: "off" }) }), /The AI desk manager is off\./);
});

test("yesterday's brief shows as tiles; the watch line only when something would have happened", () => {
  const html = view();
  assert.match(html, /Yesterday, 22 Dec/);
  for (const label of ["New leads", "Moved", "Closed", "Conflicts", "AI messages", "Stuck", "Unpaid quotes"]) assert.match(html, new RegExp(label));
  assert.match(html, /AED 4\.5K/, "money as the neighbouring cards write it");
  assert.doesNotMatch(html, /would have/);
  const watched = view({ data: data({ brief: brief({ would: { moved: 2, closed: 0, conflicts: 1, messages: 3, handOffs: 0 } }) }) });
  assert.match(watched, /In watch mode the AI would have: moved 2 files · decided 1 conflict · sent 3 messages\./);
});

test('watched actions show "Would do"', () => {
  const html = view({ data: data({ actions: [action({ result: "watched" })] }) });
  assert.match(html, /Would do/);
  assert.match(html, /Move to/);
  assert.match(html, /The documents are all in\./);
  assert.ok(!buttons(html).includes("Undo"), "nothing was done, so nothing to undo");
});

test("a refused action says why; only done, not-undone rows offer Undo", () => {
  const html = view({
    data: data({
      actions: [
        action({ id: "r", result: "refused", refusedWhy: "The client has opted out of messages." }),
        action({ id: "u", undoneAt: "2026-12-23T09:00:00Z" }),
        action({ id: "d" }),
      ],
    }),
  });
  assert.match(html, /The client has opted out of messages\./);
  assert.match(html, /Undone/);
  assert.equal(buttons(html).filter((b) => b === "Undo").length, 1);
});

test("a held quote or notice is never shown as sent", () => {
  const html = view({
    data: data({
      actions: [
        action({ id: "q", action: "send_quote", input: { quoteAed: 3000, sent: false, heldWhy: "The 24-hour WhatsApp window is closed." } }),
        action({ id: "c", action: "close", input: { closeReason: "conflict", heldNotice: { messageKind: "conflict", message: "We cannot act.", heldWhy: "The client has opted out of messages." } } }),
      ],
    }),
  });
  assert.match(html, /Quote of AED 3,000 put on the file/);
  assert.match(html, /Not sent: The 24-hour WhatsApp window is closed\./);
  assert.match(html, /Client not told: The client has opted out of messages\./);
  assert.doesNotMatch(html, /Quote of AED 3,000 sent|Client told/);
});

test("View as staff is read-only: no switch, no Undo, no Resolve", () => {
  const all = { data: data({ items: [action({ id: "h", action: "hand_to_person", result: "handed" })], actions: [action()] }) };
  assert.ok(buttons(view(all)).includes("Resolve"));
  const html = view({ ...all, canSwitch: false, canAct: false });
  for (const name of ["Off", "Watch", "Act", "Undo", "Resolve"]) assert.ok(!buttons(html).includes(name), name);
  assert.match(html, /AI needs a person/);
});

test("undo calls the API and removes the button", async () => {
  calls.length = 0;
  answers = {
    "GET juris-prime/desk/ai/mode": { body: { mode: "act" } },
    "GET juris-prime/desk/ai/brief": { body: { brief: brief() } },
    "GET juris-prime/desk/ai/needs-person": { body: { items: [] } },
    "GET juris-prime/desk/ai/actions": { body: { actions: [action()] } },
    "POST juris-prime/desk/ai/actions/a1/undo": { body: { undone: true } },
  };
  let state;
  const desk = createAiDesk("juris-prime", (s) => (state = s));
  await desk.load();
  assert.ok(buttons(view({ data: state.data })).includes("Undo"));
  await desk.undo("a1");
  assert.ok(calls.some((c) => c.method === "POST" && c.path === "juris-prime/desk/ai/actions/a1/undo"));
  const html = view({ data: state.data, errors: state.errors });
  assert.ok(!buttons(html).includes("Undo"));
  assert.match(html, /Undone/);
});

test("a refused undo (409) shows the server's words beside the row, and no alert", async () => {
  answers["POST juris-prime/desk/ai/actions/a1/undo"] = { status: 409, body: { error: "Only the latest AI action on a file can be undone." } };
  let state;
  const desk = createAiDesk("juris-prime", (s) => (state = s));
  await desk.load();
  await desk.undo("a1");
  assert.equal(state.data.actions[0].undoneAt, null);
  const html = view({ data: state.data, errors: state.errors });
  assert.match(html, /<li[^>]*>(?:(?!<\/li>).)*Only the latest AI action on a file can be undone\./s);
  assert.doesNotMatch(read("app/dashboard/ai-desk-card.tsx"), /alert\(/);
});

test("Resolve takes the item off the list; the switch saves the mode", async () => {
  calls.length = 0;
  answers["GET juris-prime/desk/ai/needs-person"] = { body: { items: [action({ id: "h", action: "hand_to_person", result: "handed" })] } };
  answers["POST juris-prime/desk/ai/needs-person/h/resolve"] = { body: { resolved: true } };
  answers["PUT juris-prime/desk/ai/mode"] = { body: { mode: "off" } };
  let state;
  const desk = createAiDesk("juris-prime", (s) => (state = s));
  await desk.load();
  await desk.resolve("h");
  assert.deepEqual(state.data.items, []);
  await desk.setMode("off");
  assert.equal(state.data.mode, "off");
  assert.equal(calls.find((c) => c.method === "PUT").body, JSON.stringify({ mode: "off" }));
  answers["PUT juris-prime/desk/ai/mode"] = { status: 403, body: { error: "Only an admin can do this." } };
  await desk.setMode("act");
  assert.equal(state.data.mode, "off");
  assert.equal(state.modeError, "Only an admin can do this.");
});

test("a load that fails says so and offers Try again", async () => {
  answers["GET juris-prime/desk/ai/brief"] = { status: 500, body: { error: "Something broke." } };
  let state;
  const desk = createAiDesk("juris-prime", (s) => (state = s));
  await desk.load();
  assert.equal(state.data, null);
  assert.equal(state.problem, "Something broke.");
  const source = read("app/dashboard/ai-desk-card.tsx");
  assert.match(source, /dash-failed[\s\S]*Try again/);
  assert.match(source, /dash-skel card/);
});

test("card is absent for SFS", async () => {
  calls.length = 0;
  for (const slug of ["sfs-international", "abr", "zipicka"]) {
    assert.equal(renderToStaticMarkup(createElement(AiDeskSection, { slug })), "", slug);
    const desk = createAiDesk(slug, () => {});
    await desk.load();
    await desk.setMode("act");
    await desk.undo("a1");
    await desk.resolve("a1");
  }
  assert.equal(calls.length, 0, "no AI calls outside the family");
  assert.match(renderToStaticMarkup(createElement(AiDeskSection, { slug: "juris-prime-legal" })), /Loading the AI desk manager/);
  const dash = read("app/dashboard/desk-dashboard.tsx");
  assert.match(dash, /inJurisPrimeFamily\(slug\) \? <AiDeskSection/);
});

// --- the file window --------------------------------------------------------------

const NOW = Date.parse("2026-12-23T12:00:00Z");
const file = (over = {}) => ({
  id: "f1", contact: { id: "c1", name: "Sara Khan" }, lane: "legal", step: "L2", inStepSince: "2026-12-23T08:00:00Z",
  service: null, assignee: null, summary: "Divorce", quoteAed: null, quoteSentAt: null, paymentLink: null,
  paidAed: null, paidOn: null, documentsIn: [], documentsRequired: [], otherParty: "Al Noor",
  conflictCheckedAt: "2026-12-23T08:00:00Z", conflictCheckedBy: null, conflictDecision: "clear",
  conflictReason: "No past client or other party carries this name.", conflictDecidedByAi: true, engagementSignedOn: null,
  poaIssuedOn: null, dueOn: null, notes: null, openedBy: "staff", closedAt: null, closedReason: null,
  updatedAt: "2026-12-23T08:00:00Z", nextBookingAt: null, ...over,
});
const ai = (over = {}) => ({
  actions: [action({ id: "new", lane: "legal", input: { to: "L2" } }), action({ id: "old", lane: "legal", reason: "Assigned to the least busy." })],
  documents: [
    { id: "d1", fileName: "scan.jpg", clientFileId: "f1", label: "Passport" },
    { id: "d2", fileName: "blur.jpg", clientFileId: "f1" },
    { id: "d3", fileName: "uploaded-by-staff.pdf" },
    { id: "d4", fileName: "other-file.pdf", clientFileId: "f2", label: "Photo" },
  ],
  problem: "", errors: {}, busy: null, onUndo() {}, onRetry() {}, ...over,
});
const detail = (f, over = {}) =>
  renderToStaticMarkup(
    createElement(FileDetail, {
      file: f, services: [], agents: [], history: [], now: NOW, origin: null, message: "", chatHref: null,
      canEdit: true, isAdmin: false, onSave: async () => true, onMove() {}, onClose() {}, onReopen() {}, onCopy() {}, onDismiss() {},
      ...over,
    })
  );

test("the file window: the conflict decision, the AI's lines, its documents with labels, Undo on the latest", () => {
  const html = detail(file(), { ai: ai() });
  assert.match(html, /AI desk manager/);
  assert.match(html, /Conflict check: clear \(decided by the AI\)/);
  assert.match(html, /No past client or other party carries this name\./);
  assert.match(html, /The documents are all in\./);
  assert.match(html, /Assigned to the least busy\./);
  assert.match(html, /Passport[^<]*<\/b>[\s\S]*scan\.jpg/);
  assert.match(html, /Not labelled/);
  assert.doesNotMatch(html, /uploaded-by-staff|other-file\.pdf/);
  assert.equal(buttons(html).filter((b) => b === "Undo").length, 1);
  assert.ok(!buttons(detail(file(), { ai: ai(), canEdit: false })).includes("Undo"), "View as staff looks only");
  assert.match(detail(file(), { ai: ai({ errors: { new: "That action is already undone." } }) }), /That action is already undone\./);
});

test("the file window without the AI (ABR's desk) is as it was; loading and errors show", () => {
  assert.doesNotMatch(detail(file()), /AI desk manager/);
  assert.match(detail(file(), { ai: ai({ actions: null, documents: null }) }), /Loading what the AI did…/);
  const failed = detail(file(), { ai: ai({ actions: null, documents: null, problem: "Could not load." }) });
  assert.match(failed, /Could not load\./);
  assert.ok(buttons(failed).includes("Try again"));
  assert.match(read("app/deck/desk/desk-panel.tsx"), /ai=\{jurisPrime \?/);
});

test("a file's actions are asked for by its id", async () => {
  calls.length = 0;
  await getAiDeskActions("juris-prime", "f1");
  assert.equal(calls[0].path, "juris-prime/desk/ai/actions?fileId=f1");
});

test("a done wait offers no Undo: there is nothing to take back", () => {
  const html = view({ data: data({ actions: [action({ action: "wait", input: {} })] }) });
  assert.match(html, /Wait/);
  assert.ok(!buttons(html).includes("Undo"));
});

test("a change that lands after another file was opened does not reload the first one's lines", async () => {
  const open = { current: "f1" };
  const reloaded = [];
  const reload = (f) => reloaded.push(f.id);
  await reloadIfStillOpen(open, { id: "f1" }, async () => {}, reload);
  await reloadIfStillOpen(open, { id: "f1" }, async () => {
    open.current = "f2";
  }, reload);
  assert.deepEqual(reloaded, ["f1"], "the second finished with f2 on screen");
  const panel = read("app/deck/desk/desk-panel.tsx");
  assert.match(panel, /async function undoAi[\s\S]{0,500}await reloadIfStillOpen\(historyFor, file, load, loadHistory\)/);
  assert.equal((panel.match(/void loadHistory\(current\)/g) ?? []).length, 0);
});

// --- final review fixes (23 Dec 2026) --------------------------------------------

test("finding 1: once the close is undone, the conflict decision under it offers Undo", () => {
  const actions = [
    action({ id: "close", action: "close", lane: "legal", input: { closeReason: "conflict" }, undoneAt: "2026-12-23T09:00:00Z" }),
    action({ id: "decided", action: "conflict_decision", lane: "legal", input: { decision: "conflict" } }),
  ];
  const html = detail(file(), { ai: ai({ actions }) });
  assert.equal(buttons(html).filter((b) => b === "Undo").length, 1, "the decision is now the latest");
  assert.match(html, /Conflict check: conflict[\s\S]*Undo/);
});

test("finding 13: the file window resolves its open hand-off, as the card does", () => {
  const handed = action({ id: "h1", action: "hand_to_person", result: "handed", input: {}, reason: "Check payment: the client sent a receipt." });
  const done = action({ id: "h0", action: "hand_to_person", result: "handed", input: {}, reason: "Old one.", resolvedAt: "2026-12-22T09:00:00Z" });
  const resolved = [];
  const html = detail(file(), { ai: ai({ actions: [handed, done], onResolve: (id) => resolved.push(id) }) });
  assert.equal(buttons(html).filter((b) => b === "Resolve").length, 1, "only the open one");
  assert.ok(!buttons(detail(file(), { ai: ai({ actions: [handed] }), canEdit: false })).includes("Resolve"), "View as staff looks only");
  assert.ok(!buttons(detail(file(), { ai: ai() })).includes("Resolve"), "nothing waiting, nothing to resolve");
  assert.match(detail(file(), { ai: ai({ actions: [handed], errors: { h1: "That hand-off is already resolved." } }) }), /That hand-off is already resolved\./);
  // The desk wires it to the same door as the card, and reloads the file after.
  const panel = read("app/deck/desk/desk-panel.tsx");
  assert.match(panel, /async function resolveAi[\s\S]{0,600}resolveAiNeedsPerson\(slug, id\)[\s\S]{0,400}await reloadIfStillOpen\(historyFor, file, load, loadHistory\)/);
  assert.match(panel, /onResolve: \(id\) => void resolveAi\(current, id\)/);
});
