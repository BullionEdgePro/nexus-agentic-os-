// 28 Dec 2026, owner: "both juris prime and sfs international make the ai agent
// work". Every business still pointed at one shared line, switched off on 6 Oct,
// and the AI is held out of staff members' own numbers on purpose, so no
// customer could reach it. A business now has an AI number of its own.
//
// Runs the real job against the throwaway Postgres. Only the wire is stood in:
// WhatsApp, the model, Redis.
import { test, before, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const id = (n) => `14700000-0000-4000-8000-0000000000${n}`;
const [ONE, TWO, SAM] = [id("a1"), id("a2"), id("e1")];
const [SHARED, AI, AI2, SAMS] = ["914700000", "914700001", "914700002", "914700003"];
const CUSTOMER = "971500000471";

const src = (p) => new URL(`../src/${p}`, import.meta.url).href;
mock.module(src("queue/conversation-lock.ts"), { namedExports: { withConversationLock: async (_a, _b, fn) => fn(), ConversationBusyError: class extends Error {} } });
const answered = new Map();
mock.module(src("queue/person-answered.ts"), {
  namedExports: { notePersonAnswered: async (l, c) => void answered.set(l + c, Date.now()), personAnsweredSince: async (l, c, at) => (answered.get(l + c) ?? 0) >= at },
});
mock.module(src("lib/pubsub.ts"), { namedExports: { publishInboxEvent: async () => undefined, subscribeToInboxEvents: () => () => undefined } });
const onboarding = { granted: { wabaId: "814700001", phoneNumberId: AI }, subscribed: [] };
mock.module(src("lib/whatsapp-onboarding.ts"), {
  namedExports: {
    exchangeEmbeddedSignupCode: async () => "key-of-the-line",
    discoverWabaAndNumber: async () => ({ ...onboarding.granted, displayNumber: null, verifiedName: null }),
    subscribeAppToWaba: async (waba) => void onboarding.subscribed.push(waba),
    fetchCoexistenceNumber: async () => ({ displayNumber: "+971 50 470 0001", verifiedName: "One LLC" }),
    whatsappCoexistenceConfigured: () => true,
    whatsappEmbeddedConfig: () => ({ configured: true, appId: "a", configId: "c", graphVersion: "v21.0" }),
  },
});

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const to = String(url?.url ?? url);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (to.includes("graph.facebook.com")) {
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body.type === "text") sent.push({ line: to.split("/").at(-2), key: init.headers.Authorization, to: body.to, text: body.text.body });
    return json({ messages: [{ id: `wamid.out-${sent.length}-${Date.now()}` }] });
  }
  return json({ error: { message: "not in this test" } }, 500);
};

// The model's client keeps its own fetch, so it gets a server to talk to.
const ANSWER = "Hello, and welcome. How can we help you today?";
let whileComposing = null;
const model = createServer((req, res) => {
  let asked = "";
  req.on("data", (part) => (asked += part));
  req.on("end", async () => {
    const hook = whileComposing;
    whileComposing = null;
    await hook?.();
    // The safety check that reads every answer before it goes, content with this one.
    const content = asked.includes('"tool_choice"') && asked.includes("report_risk") ? [{ type: "tool_use", id: "t", name: "report_risk", input: { risk: "low", notes: "A greeting." } }] : [{ type: "text", text: ANSWER }];
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude", stop_reason: "end_turn", stop_sequence: null, content, usage: { input_tokens: 1, output_tokens: 1 } }));
  });
});

let owner, nx, processor, connect, channels;
let n = 0;
const now = () => String(Math.floor(Date.now() / 1000));
const deliver = (line, value) =>
  processor.processInboundWebhookJob({
    data: { phoneNumberId: line, payload: { object: "whatsapp_business_account", entry: [{ id: "w", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: line, phone_number_id: line }, ...value } }] }] } },
  });
const write = (line, body = "Hi, I would like some information please", from = CUSTOMER) =>
  deliver(line, { contacts: [{ wa_id: from, profile: { name: "Test Customer" } }], messages: [{ from, id: `wamid.in-${++n}`, timestamp: now(), type: "text", text: { body } }] });
const fromThePhone = (line, body) => deliver(line, { message_echoes: [{ from: line, to: CUSTOMER, id: `wamid.echo-${++n}`, timestamp: now(), type: "text", text: { body } }] });
const chats = async () => (await owner.query(`select id, organization_id, phone_number_id, is_human_handoff from conversations where organization_id = any($1) order by opened_at`, [[ONE, TWO]])).rows;
const link = (input = {}) => connect.connectBusinessAiLine({ id: ONE, slug: "ai-one" }, { code: "c", ...input });
const cleanUp = async () => {
  await owner.query(`delete from retired_whatsapp_numbers where phone_number_id = $1`, [SHARED]);
  await owner.query(`delete from organizations where id = any($1)`, [[ONE, TWO]]);
};

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  await new Promise((up) => model.listen(0, "127.0.0.1", up));
  Object.assign(process.env, { ANTHROPIC_BASE_URL: `http://127.0.0.1:${model.address().port}`, DATABASE_URL: APP_URL, META_ACCESS_TOKEN: "platform-key", ANTHROPIC_API_KEY: "test", NEXUS_SESSION_SECRET: process.env.NEXUS_SESSION_SECRET ?? "a-test-secret-of-no-value-0123456789" });
  nx = await import("@nexus/db");
  processor = await import("../src/queue/processor.ts");
  connect = await import("../src/services/whatsapp-connect.ts");
  ({ channelsRoute: channels } = await import("../src/routes/channels.ts"));
});
beforeEach(async () => {
  if (db.skip) return;
  sent.length = 0;
  answered.clear();
  onboarding.subscribed.length = 0;
  onboarding.granted = { wabaId: "814700001", phoneNumberId: AI };
  await cleanUp();
  for (const [org, slug] of [[ONE, "ai-one"], [TWO, "ai-two"]]) {
    await owner.query(
      `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, routing_keywords, accepts_shared_number, whatsapp_display_number) values ($1, $2, $2, $3, '814700000', 'Asia/Dubai', '{visa}', true, '971504700000')`,
      [org, slug, SHARED]
    );
    await owner.query(`insert into agent_configs (organization_id, name, system_prompt, is_active) values ($1, 'Desk', 'You help customers.', true)`, [org]);
  }
  await owner.query(`insert into retired_whatsapp_numbers (phone_number_id, display_number, reason) values ($1, '+971 50 470 0000', 'test: switched off')`, [SHARED]);
  await owner.query(`insert into employees (id, organization_id, employee_code, full_name, is_active, whatsapp_phone_number_id) values ($1, $2, 'S1', 'Sam Agent', true, $3)`, [SAM, ONE, SAMS]);
});
// Every message that goes out in this file is the AI's own answer, never the
// "somebody will come back to you" that a failed reply sends instead.
afterEach(() => sent.forEach((m) => assert.equal(m.text, ANSWER)));
after(async () => {
  globalThis.fetch = realFetch;
  model.close();
  if (db.skip) return;
  await cleanUp();
  await owner.end();
  await nx.getPool().end();
});

test("a customer who writes to a business's AI number is answered, from that number, with its own key", db, async () => {
  assert.deepEqual(await link(), { ok: true, number: "+971 50 470 0001" });
  assert.deepEqual(onboarding.subscribed, ["814700001"]);
  await write(AI);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { line: AI, to: CUSTOMER, key: "Bearer key-of-the-line", text: ANSWER });
  const [chat, ...others] = await chats();
  assert.equal(others.length, 0);
  assert.deepEqual([chat.organization_id, chat.phone_number_id], [ONE, AI], "filed in that business, on that number");
});

test("the other business on the old shared line is never asked about, and never hears of it", db, async () => {
  await link();
  await write(AI, "I need a visa");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, ANSWER, "not a menu of businesses");
  assert.ok((await chats()).every((c) => c.organization_id === ONE));
  const org = await nx.findOrganizationById(ONE);
  assert.equal(org.whatsappPhoneNumberId, SHARED, "the old chats still hang on the old line");
});

test("a chat already open on a staff member's own number stays theirs", db, async () => {
  await link();
  await write(SAMS);
  assert.equal(sent.length, 0, "the AI stays out of a person's own number");
  await write(AI);
  assert.equal(sent.length, 1);
  assert.deepEqual((await chats()).map((c) => c.phone_number_id).sort(), [AI, SAMS].sort());
});

test("a person who answers from the phone quiets the AI for that customer, then it comes back", db, async () => {
  await link();
  await write(AI);
  await fromThePhone(AI, "Hello, Sam here");
  const kept = (await owner.query(`select body, sender_type, conversation_id from messages where wa_message_id = $1`, [`wamid.echo-${n}`])).rows[0];
  assert.deepEqual([kept.body, kept.sender_type, kept.conversation_id], ["Hello, Sam here", "human_agent", (await chats())[0].id]);
  await write(AI, "Thanks Sam");
  assert.equal(sent.length, 1, "nobody talks over the person");
  await write(AI, "Hi", "971500000472");
  assert.equal(sent.length, 2, "another customer is still answered");
  await owner.query(`update contacts set ai_paused_until = now() - interval '1 minute' where organization_id = $1`, [ONE]);
  await write(AI, "Anyone there?");
  assert.equal(sent.length, 3);
});

test("paused, the AI keeps the messages and answers nobody; resumed, it answers", db, async () => {
  await link();
  await nx.setBusinessAiLinePaused(ONE, true);
  await write(AI);
  assert.equal(sent.length, 0);
  assert.equal((await owner.query(`select count(*)::int n from messages where organization_id = $1 and direction = 'inbound'`, [ONE])).rows[0].n, 1);
  assert.equal((await owner.query(`select reply_outcome from conversation_metrics where organization_id = $1`, [ONE])).rows[0].reply_outcome, "skipped_handover");
  await nx.setBusinessAiLinePaused(ONE, false);
  await write(AI, "Hello again");
  assert.equal(sent.length, 1);
});

test("a number somebody or another business already has is refused before Meta is told", db, async () => {
  for (const [phoneNumberId, said] of [[SAMS, /Sam Agent/], [SHARED, /old shared/i]]) {
    onboarding.granted = { wabaId: "814700009", phoneNumberId };
    assert.match((await link()).error, said);
  }
  onboarding.granted = { wabaId: "814700002", phoneNumberId: AI2 };
  assert.ok((await connect.connectBusinessAiLine({ id: TWO, slug: "ai-two" }, { code: "c" })).ok);
  onboarding.subscribed.length = 0;
  assert.match((await link()).error, /ai-two/);
  assert.deepEqual(onboarding.subscribed, []);
  assert.match(await connect.sharedLineRefusal(AI2), /shared company number/, "nor can a person be given it");
});

test("an older chat, sent on to another business or by email, is never joined by the AI number", db, async () => {
  const contact = (await owner.query(`insert into contacts (organization_id, wa_id) values ($1, $2) returning id`, [ONE, CUSTOMER])).rows[0].id;
  await owner.query(`insert into conversations (organization_id, contact_id, routed_organization_id, is_human_handoff) values ($1, $2, $3, true)`, [ONE, contact, TWO]);
  await owner.query(`insert into conversations (organization_id, contact_id, channel, status) values ($1, $2, 'email', 'resolved')`, [ONE, contact]);
  await link();
  await write(AI);
  assert.equal(sent.length, 1);
  const { rows } = await owner.query(`select c.phone_number_id as line, c.routed_organization_id as routed, count(m.id)::int as n from conversations c left join messages m on m.conversation_id = c.id where c.contact_id = $1 group by c.id having count(m.id) > 0`, [contact]);
  assert.deepEqual(rows, [{ line: AI, routed: null, n: 2 }], "a chat of its own, question and answer");
  await fromThePhone(AI, "Hello from the phone");
  assert.equal((await owner.query(`select phone_number_id as line from conversations c join messages m on m.conversation_id = c.id where m.wa_message_id = $1`, [`wamid.echo-${n}`])).rows[0].line, AI);
});

test("a number somebody who left once used sends with its new key, and does not go back to them", db, async () => {
  await owner.query(`update employees set is_active = false, whatsapp_phone_number_id = $2, whatsapp_number = '971504700001' where id = $1`, [SAM, AI]);
  await nx.withTenant(ONE, () =>
    nx.saveConnection({ organizationId: ONE, employeeId: SAM, provider: "whatsapp", externalId: AI, displayName: "x", avatarUrl: null, accessToken: "old-key", refreshToken: null, expiresAt: null, scopes: [] })
  );
  assert.ok((await link()).ok);
  await write(AI);
  assert.equal(sent[0].key, "Bearer key-of-the-line");
  await owner.query(`update employees set is_active = true where id = $1`, [SAM]);
  await write(AI, "And one more thing");
  assert.equal(sent.length, 2, "still the AI's number");
});

test("an answer sent from the phone while the AI is composing stops the AI's", db, async () => {
  await link();
  whileComposing = () => void answered.set(AI + CUSTOMER, Date.now());
  await write(AI);
  assert.equal(sent.length, 0);
  assert.equal((await owner.query(`select reply_outcome from conversation_metrics where organization_id = $1`, [ONE])).rows[0].reply_outcome, "skipped_handover");
  await fromThePhone(AI, "I have this one");
  assert.ok(answered.has(AI + CUSTOMER), "the phone's answer leaves the note");
});

test("a customer added by hand is the one who then writes to the AI number", db, async () => {
  const add = (waId) => nx.ensureContactForServingBusiness({ servingOrganizationId: TWO, waId, displayName: "By hand" });
  const known = await add("971500000473");
  assert.equal(known.ownerOrganizationId, ONE, "before it has a number, the old shared line's business keeps them");
  onboarding.granted = { wabaId: "814700002", phoneNumberId: AI2 };
  assert.ok((await connect.connectBusinessAiLine({ id: TWO, slug: "ai-two" }, { code: "c" })).ok);
  assert.equal((await add("971500000473")).contactId, known.contactId, "somebody already known is not added twice");
  const added = await add(CUSTOMER);
  assert.equal(added.ownerOrganizationId, TWO);
  await write(AI2);
  const { rows } = await owner.query(`select contact_id, conversation_id from messages where wa_message_id = $1`, [`wamid.in-${n}`]);
  assert.deepEqual(rows[0], { contact_id: added.contactId, conversation_id: added.conversationId });
});

test("a business whose agent is switched off does not say the AI is answering", db, async () => {
  await link();
  assert.equal((await nx.listBusinessAiLines()).find((l) => l.business === "ai-one").agentOn, true);
  await owner.query(`update agent_configs set is_active = false where organization_id = $1`, [ONE]);
  assert.equal((await nx.listBusinessAiLines()).find((l) => l.business === "ai-one").agentOn, false);
});

test("customer links and the AI team page follow the AI number", db, async () => {
  assert.equal((await nx.getDisplayNumbers()).get(ONE), undefined);
  await link();
  assert.equal((await nx.getDisplayNumbers()).get(ONE), "971504700001");
  assert.equal((await nx.getDisplayNumbers()).get(TWO), undefined);
});

test("an admin sees, pauses and disconnects it on Channels", db, async () => {
  const call = async (method, path, body) => {
    const res = await channels.request(path, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });
    return { status: res.status, ...(await res.json()) };
  };
  assert.equal((await call("POST", "/ai-numbers", { business: "ai-one" })).status, 400);
  assert.equal((await call("POST", "/ai-numbers", { business: "ai-one", code: "c" })).ok, true);
  const mine = async () => (await call("GET", "/ai-numbers")).numbers.find((x) => x.business === "ai-one");
  assert.deepEqual([(await mine()).number, (await mine()).paused, (await mine()).problem], ["971504700001", false, null]);
  assert.equal((await call("PATCH", "/ai-numbers/ai-one", { paused: "yes" })).status, 400);
  assert.equal((await call("PATCH", "/ai-numbers/ai-one", { paused: true })).ok, true);
  assert.equal((await mine()).paused, true);
  assert.ok((await nx.withAllTenants("test", () => nx.linesToCheck())).includes(AI), "Meta is asked whether it still works");
  assert.equal((await call("DELETE", "/ai-numbers/ai-one")).ok, true);
  assert.equal(await mine(), undefined);
  assert.equal(await nx.findOrganizationByPhoneNumberId(AI), null);
  assert.equal(await nx.whatsappSendTokenForNumber(AI), null, "its key is gone too");
});
