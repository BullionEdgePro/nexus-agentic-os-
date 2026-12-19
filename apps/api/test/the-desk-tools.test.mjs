// The AI agent's desk tools (1 Dec 2026): it quotes from the services list,
// opens a client's file on the right business, and tells a client where their
// file is. And the reply checker is shown what those tools returned, so a fee
// read from the services list is not scored as one the agent made up.
//
// Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { scanForPii } from "../../../packages/governance/src/pii.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(join(here, "..", "..", "..", ...p), "utf8");

const ORGS = { "juris-prime-legal": "org-jpl", "juris-prime": "org-jp" };
const NAMES = { "org-jpl": "Juris Prime Legal", "org-jp": "Juris Prime" };

const calls = { listServices: [], openFile: [], fileStatus: [], serving: [] };
let services = [];
let openFileAnswer = null;
let fileStatusAnswer = () => [];

const svc = (over) => ({
  id: "s-1",
  lane: "attestation",
  name: "Degree attestation",
  feeKind: "fixed",
  feeFromAed: 350,
  feeToAed: null,
  documents: ["Original degree", "Passport copy"],
  turnaroundDays: 10,
  nextServiceId: null,
  active: true,
  sort: 0,
  ...over,
});

mock.module("@nexus/db", {
  exports: {
    withServingTenant: async (organizationId, fn) => {
      calls.serving.push(organizationId);
      return fn();
    },
    findOrganizationById: async (id) => (NAMES[id] ? { id, name: NAMES[id], timezone: "Asia/Dubai" } : null),
    organizationIdsForSlugs: async (slugs) =>
      slugs.filter((s) => ORGS[s]).map((slug) => ({ slug, id: ORGS[slug] })),
    listServices: async (organizationId, opts) => {
      calls.listServices.push({ organizationId, opts });
      return services;
    },
    openFile: async (organizationId, by, input) => {
      calls.openFile.push({ organizationId, by, input });
      return openFileAnswer(organizationId, input);
    },
    fileStatusForContact: async (organizationIds, contactId) => {
      calls.fileStatus.push({ organizationIds, contactId });
      return fileStatusAnswer(organizationIds, contactId);
    },
  },
});

mock.module("@nexus/knowledge", {
  exports: {
    searchKnowledge: async () => [],
    searchKnowledgeLexical: async () => [],
  },
});

const { defaultToolRegistry } = await import("../../../packages/agents/src/tools/registry.ts");
const { GROUNDING_TOOLS } = await import("../../../packages/agents/src/tools/desk.ts");
const { QUOTE_EXACTLY } = await import("../../../packages/agents/src/tools/knowledge.ts");

const ctx = (over = {}) => ({
  organizationId: "org-jpl",
  businessSlug: "juris-prime-legal",
  contactWaId: "971500000000",
  contactId: "contact-1",
  conversationId: "conv-1",
  ...over,
});

const newFile = (lane, step) => ({
  file: { id: "f-1", lane, step, otherParty: "Acme LLC", notes: "internal", summary: "s" },
  existing: false,
});

beforeEach(() => {
  for (const k of Object.keys(calls)) calls[k] = [];
  services = [];
  openFileAnswer = (_org, input) => newFile(input.lane, input.lane === "legal" ? "L1" : "A1");
  fileStatusAnswer = () => [];
});

const tool = (name) => {
  const t = defaultToolRegistry.get(name);
  assert.ok(t, `${name} is registered`);
  return t;
};

test("the three desk tools resolve by name, and GROUNDING_TOOLS names what the checker reads", () => {
  const resolved = defaultToolRegistry.resolve(["look_up_service", "open_client_file", "my_file_status"]);
  assert.deepEqual(
    resolved.map((t) => t.name),
    ["look_up_service", "open_client_file", "my_file_status"]
  );
  assert.deepEqual([...GROUNDING_TOOLS], ["search_knowledge", "look_up_service", "my_file_status"]);
  for (const t of resolved) assert.ok(t.description.length > 20);
});

test("look_up_service: a fee a lawyer sets is never a figure; a fixed fee is quoted as listed", async () => {
  services = [
    svc({ id: "s-legal", lane: "legal", name: "Legal consultation", feeKind: "lawyer_sets", feeFromAed: null }),
    svc({ id: "s-att", name: "Degree attestation", feeKind: "fixed", feeFromAed: 350 }),
    svc({ id: "s-visa", lane: "visa", name: "Golden visa", feeKind: "staff_confirms", feeFromAed: null }),
  ];
  const t = tool("look_up_service");

  const legal = await t.handler({ query: "legal consultation" }, ctx());
  assert.equal(legal.found, true);
  assert.equal(legal.services[0].name, "Legal consultation");
  assert.equal(legal.services[0].fee, null);
  assert.equal(legal.services[0].feeNote, "A lawyer sets this fee after reviewing the matter. Never give a figure.");
  assert.equal(legal.constraints, QUOTE_EXACTLY);

  const att = await t.handler({ query: "how much is degree attestation?" }, ctx());
  assert.equal(att.services[0].name, "Degree attestation");
  assert.equal(att.services[0].fee, "AED 350");
  assert.equal(att.services[0].feeNote, null);
  assert.deepEqual(att.services[0].documents, ["Original degree", "Passport copy"]);
  assert.equal(att.services[0].turnaroundDays, 10);
  assert.equal(att.services[0].lane, "attestation");
  // Only what the customer may be told: no ids, no internal fields.
  assert.deepEqual(Object.keys(att.services[0]).sort(), ["documents", "fee", "feeNote", "lane", "name", "turnaroundDays"]);

  const visa = await t.handler({ query: "golden visa" }, ctx());
  assert.equal(visa.services[0].feeNote, "A colleague confirms this fee. Never give a figure.");

  // Own business's active services only.
  assert.deepEqual(calls.listServices[0], { organizationId: "org-jpl", opts: { activeOnly: true } });

  const none = await t.handler({ query: "car rental" }, ctx());
  assert.equal(none.found, false);
  assert.deepEqual(none.services, []);

  const laned = await t.handler({ query: "attestation consultation visa", lane: "visa" }, ctx());
  assert.deepEqual(laned.services.map((s) => s.name), ["Golden visa"]);
});

test("look_up_service returns at most five", async () => {
  services = Array.from({ length: 8 }, (_, i) => svc({ id: `s-${i}`, name: `Document attestation ${i}` }));
  const out = await tool("look_up_service").handler({ query: "attestation" }, ctx());
  assert.equal(out.services.length, 5);
});

test("open_client_file: an attestation enquiry on Juris Prime Legal opens on Juris Prime", async () => {
  const out = await tool("open_client_file").handler({ lane: "attestation", summary: "Degree attestation" }, ctx());
  assert.equal(calls.openFile.length, 1);
  assert.equal(calls.openFile[0].organizationId, "org-jp");
  assert.ok(calls.serving.includes("org-jp"), "opened inside the sister business's scope");
  assert.deepEqual(calls.openFile[0].by, { ai: true });
  assert.equal(calls.openFile[0].input.contactId, "contact-1");
  assert.equal(calls.openFile[0].input.lane, "attestation");
  assert.equal(out.opened, true);
  assert.equal(out.existing, false);
  assert.equal(out.step, "Enquiry");
});

test("open_client_file passes {ai:true}, stores the other party, and never hands it back", async () => {
  const out = await tool("open_client_file").handler(
    { lane: "legal", summary: "Unpaid rent dispute", other_party: "Acme LLC" },
    ctx()
  );
  assert.equal(calls.openFile[0].organizationId, "org-jpl");
  assert.deepEqual(calls.openFile[0].by, { ai: true });
  assert.equal(calls.openFile[0].input.otherParty, "Acme LLC");
  assert.equal(calls.openFile[0].input.summary, "Unpaid rent dispute");
  assert.equal(out.opened, true);
  const text = JSON.stringify(out);
  assert.doesNotMatch(text, /Acme/);
  assert.doesNotMatch(text, /other_?party/i);
  assert.doesNotMatch(text, /internal/);
  assert.deepEqual(Object.keys(out).sort(), ["existing", "opened", "step"]);
});

test("open_client_file from a business with no desk opens nothing", async () => {
  const out = await tool("open_client_file").handler(
    { lane: "legal", summary: "x" },
    ctx({ organizationId: "org-zip", businessSlug: "zipicka" })
  );
  assert.deepEqual(out, { opened: false, note: "This business does not handle that." });
  assert.equal(calls.openFile.length, 0);
});

test("open_client_file with no customer on the conversation opens nothing", async () => {
  const out = await tool("open_client_file").handler({ lane: "legal", summary: "x" }, ctx({ contactId: null }));
  assert.deepEqual(out, { opened: false, note: "No customer on this conversation." });
  assert.equal(calls.openFile.length, 0);
});

test("open_client_file: a sister business that does not serve the client hands over to a colleague", async () => {
  openFileAnswer = () => ({ refused: "That client is not one this business serves." });
  const out = await tool("open_client_file").handler({ lane: "attestation", summary: "x" }, ctx());
  assert.equal(out.opened, false);
  assert.equal(
    out.note,
    "Hand this to a colleague: the client needs Attestation & true copy, which Juris Prime handles."
  );
});

test("my_file_status reads the family's files for this customer", async () => {
  const status = {
    business: "juris-prime",
    lane: "attestation",
    laneName: "Attestation & true copy",
    step: "quoted",
    stepPlain: "We have sent you a quote.",
    serviceName: "Degree attestation",
    missingDocuments: ["Passport copy"],
    quote: { amountAed: 350, link: "https://pay.example.test/l/97150123456" },
    paid: false,
    note: null,
  };
  fileStatusAnswer = () => [status];
  const out = await tool("my_file_status").handler({}, ctx());
  assert.equal(calls.fileStatus.length, 1);
  assert.deepEqual([...calls.fileStatus[0].organizationIds].sort(), ["org-jp", "org-jpl"]);
  assert.equal(calls.fileStatus[0].contactId, "contact-1");
  assert.deepEqual(out, { files: [status] });

  // The payment link is the business's own: once this output is the checker's
  // evidence, quoting the link back must not read as leaking personal data.
  const draft = "Here is your payment link: https://pay.example.test/l/97150123456";
  assert.ok(scanForPii(draft).length > 0, "the link's digits look like a phone number on their own");
  assert.deepEqual(scanForPii(draft, { publishedContext: JSON.stringify(out) }), []);
});

test("my_file_status: no customer, no files, and a failed read never break the reply", async () => {
  assert.deepEqual(await tool("my_file_status").handler({}, ctx({ contactId: null })), {
    files: [],
    note: "No customer on this conversation.",
  });

  assert.deepEqual(await tool("my_file_status").handler({}, ctx()), {
    files: [],
    note: "No open file for this customer.",
  });

  // The family read throws (a sister business not on this number): fall back to
  // this business's own files.
  const own = { business: "juris-prime-legal", lane: "visa", quote: null };
  fileStatusAnswer = (ids) => {
    if (ids.length > 1) throw new Error("not serving");
    return [own];
  };
  calls.fileStatus = [];
  assert.deepEqual(await tool("my_file_status").handler({}, ctx()), { files: [own] });
  assert.deepEqual(calls.fileStatus[1].organizationIds, ["org-jpl"]);

  fileStatusAnswer = () => {
    throw new Error("down");
  };
  assert.deepEqual(await tool("my_file_status").handler({}, ctx()), {
    files: [],
    note: "Could not check the file just now.",
  });
});

test("look_up_service never gives a figure for a legal service, whatever its row says (final review 4)", async () => {
  // A legal row with a fee should never exist (serviceProblem refuses it); if one
  // did, the tool still gives no figure.
  services = [svc({ id: "s-legal", lane: "legal", name: "Legal opinion", feeKind: "fixed", feeFromAed: 900 })];
  const legal = await tool("look_up_service").handler({ query: "legal opinion" }, ctx());
  assert.equal(legal.services[0].name, "Legal opinion");
  assert.equal(legal.services[0].fee, null);
  assert.equal(legal.services[0].feeNote, "A lawyer sets this fee after reviewing the matter. Never give a figure.");
  assert.doesNotMatch(JSON.stringify(legal), /900/);
});

test("look_up_service asks for the service in English, the list's own language (final review 4)", () => {
  const query = tool("look_up_service").inputSchema.properties.query.description;
  assert.match(query, /in English/);
  assert.doesNotMatch(query, /in their words/);
});

test("a legal file's status carries no fee: the data layer's rule, pinned", () => {
  const DB = read("packages", "db", "src", "client-desk.ts");
  // A lawyer's lane (legal; litigation, ABR, 20 Dec 2026) never tells a quote.
  assert.match(DB, /quote: !isLawyerLane\(lane\) && /);
  const statusSelect = DB.slice(DB.indexOf("export async function fileStatusForContact"), DB.indexOf("export async function organizationIdsForSlugs"));
  assert.doesNotMatch(statusSelect, /other_party|notes/);
});

test("the reply checker reads every grounding tool; retrieval health stays search_knowledge's", () => {
  const PROCESSOR = read("apps", "api", "src", "queue", "processor.ts");
  assert.match(PROCESSOR, /\.filter\(\(call\) => GROUNDING_TOOLS\.includes\(call\.name\)\)/);
  assert.match(
    PROCESSOR,
    /const retrievalCalls = result\.toolCalls\.filter\(\(call\) => call\.name === "search_knowledge"\);/
  );
  assert.match(PROCESSOR, /GROUNDING_TOOLS,?\s[\s\S]*?\} from "@nexus\/agents";/);
});
