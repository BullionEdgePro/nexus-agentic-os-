/**
 * Connecting somebody's real social account.
 *
 * ============================================================
 * TWO THINGS THAT FAIL WITHOUT ANYBODY NOTICING
 * ============================================================
 *
 * A stored OAuth token is a bearer credential for a person's actual TikTok. In
 * plain text it works exactly as well as encrypted — until a database dump
 * lands on a laptop, at which point it is five live logins and nobody can tell
 * it happened.
 *
 * And a "Connect TikTok" button reads, to almost everybody, as "then I will see
 * my TikTok messages here". TikTok publishes no direct-message API to anybody.
 * That expectation ends in somebody hunting for an inbox that cannot exist and
 * concluding the connection is broken.
 *
 * Neither shows up as an error. Both are pinned here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { sealToken, openToken } from "../../../packages/db/src/token-crypto.ts";
import { tiktokScopes, challengeFor, makeVerifier } from "../src/lib/tiktok.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const read = (...p) => readFileSync(join(root, ...p), "utf8");

const ROUTE = read("apps", "api", "src", "routes", "connections.ts");
const STORE = read("packages", "db", "src", "social-connections.ts");
const PANEL = read("apps", "web", "app", "deck", "my-clients", "connections.tsx");
const MIGRATION = read("packages", "db", "migrations", "076-a-channel-somebody-owns.sql");

// ============================================================
// The credential
// ============================================================

test("a token round-trips through encryption", () => {
  process.env.NEXUS_TOKEN_KEY ??= "a-test-key-that-is-long-enough-to-use";
  const secret = "act.example-tiktok-access-token-value";
  const sealed = sealToken(secret);

  assert.notEqual(sealed, secret, "the token was stored in the clear");
  assert.equal(openToken(sealed), secret);
});

test("the stored form carries its own iv and tag", () => {
  process.env.NEXUS_TOKEN_KEY ??= "a-test-key-that-is-long-enough-to-use";
  const sealed = sealToken("something");
  assert.equal(sealed.split(":").length, 3, "not iv:tag:ciphertext");
});

test("a tampered ciphertext fails rather than decrypting to something else", () => {
  // The reason for GCM over CBC. With CBC a flipped bit is a silently
  // different token, which fails later, elsewhere, as a platform auth error.
  process.env.NEXUS_TOKEN_KEY ??= "a-test-key-that-is-long-enough-to-use";
  const sealed = sealToken("original-token");
  const [iv, tag, body] = sealed.split(":");
  const flipped = Buffer.from(body, "base64");
  flipped[0] ^= 0xff;

  assert.equal(openToken([iv, tag, flipped.toString("base64")].join(":")), null);
});

test("garbage decrypts to null instead of throwing", () => {
  // A row encrypted under a rotated key must degrade to "reconnect this", not
  // take out whatever screen was listing connections.
  assert.equal(openToken("not-even-close"), null);
  assert.equal(openToken(""), null);
  assert.equal(openToken(null), null);
});

test("the listing query never selects the ciphertext", () => {
  // Not "selects and strips" — does not ask. A field that is never fetched
  // cannot be spread into a JSON response, and spreading a row into a response
  // is how credentials leak in practice.
  const fn = STORE.slice(STORE.indexOf("export async function listConnections"));
  const sql = fn.slice(0, fn.indexOf("\n}"));
  assert.ok(!/select[\s\S]*access_token_enc,/.test(sql), "the listing selects the token");
  assert.match(sql, /\(access_token_enc is not null\) as has_token/);
});

test("exactly one function returns a usable token, and it is named for it", () => {
  assert.match(STORE, /export async function connectionSecret/);
  // The secret path is a small, auditable set of named functions that decrypt a
  // credential to use it: connectionSecret, whatsappSendTokenForNumber, and now
  // pageConnectionForOutbound (the FB/IG reply send, slice 4). A bump here is a
  // deliberate decision — token decryption sprinkled anywhere else is the leak
  // this guards against.
  assert.match(STORE, /export async function pageConnectionForOutbound/);
  const others = STORE.match(/openToken\(/g) ?? [];
  assert.ok(others.length <= 4, `openToken is called in ${others.length} places; keep it to the secret path`);
});

test("the migration says the token is encrypted", () => {
  assert.match(MIGRATION, /access_token_enc/);
  assert.ok(!/access_token text/.test(MIGRATION), "a plaintext token column is back");
});

// ============================================================
// The honesty
// ============================================================

test("the API states what TikTok cannot do, not just what it can", () => {
  assert.match(ROUTE, /no way for any app to read or send direct messages/i);
  assert.match(ROUTE, /offers:/);
  assert.match(ROUTE, /cannot:/);
});

test("TikTok was removed from the connections panel", () => {
  // The TikTok card was taken out of the staff UI (Facebook Page + Instagram
  // messaging channels replace it). Its backend is left dormant, so the server
  // and lib checks below still stand — but the panel must no longer offer it.
  assert.ok(!/tiktok\./.test(PANEL), "the connections panel still references TikTok");
  assert.ok(!/Connect TikTok/.test(PANEL), "the panel still offers Connect TikTok");
});

test("an unconfigured provider names the exact thing the owner must do", () => {
  // "Not configured" with no next step is a dead end. (Server-side copy; the
  // dormant TikTok provider still carries it.)
  assert.match(ROUTE, /TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET/);
  assert.match(ROUTE, /redirect URI/i);
});

// ============================================================
// The flow
// ============================================================

test("PKCE is real, not decorative", () => {
  // TikTok requires it. A challenge that is not the hash of the verifier fails
  // the exchange with a message about the code, not about the challenge.
  const verifier = makeVerifier();
  assert.ok(verifier.length >= 40);
  const challenge = challengeFor(verifier);
  assert.match(challenge, /^[0-9a-f]{64}$/, "the challenge is not a sha256 hex digest");
  assert.equal(challengeFor(verifier), challenge, "the challenge is not deterministic");
});

test("the verifier travels in the signed cookie, not in memory", () => {
  // A module-level map works on one process and fails intermittently behind
  // two: the callback can land on a different container than the redirect.
  assert.match(ROUTE, /verifier,/);
  assert.match(ROUTE, /signState\(/);
  assert.ok(
    !/const pending = new Map|pendingVerifiers/.test(ROUTE),
    "the verifier is being held in process memory again"
  );
});

test("the state is verified in constant time and expires", () => {
  assert.match(ROUTE, /timingSafeEqual/);
  assert.match(ROUTE, /issuedAt > STATE_TTL_MS/);
});

test("the returned state must match the cookie as well as the signature", () => {
  // Checking only the cookie would accept a code from a flow somebody else
  // started.
  assert.match(ROUTE, /decodeURIComponent\(stored\) !== returnedState/);
});

test("the callback is throttled", () => {
  // It does cryptography on caller-supplied input and writes a row on success.
  assert.match(ROUTE, /loginBlocked\(source\)/);
  assert.match(ROUTE, /recordLoginFailure\(source/);
  assert.match(ROUTE, /clearLoginFailures\(source\)/);
});

// ============================================================
// Scopes
// ============================================================

test("the scope list is never empty", () => {
  // An authorize URL with no scope fails exactly as hard as one asking for
  // something ungranted, with a much more confusing message.
  const before = process.env.TIKTOK_SCOPES;
  process.env.TIKTOK_SCOPES = "   ";
  assert.ok(tiktokScopes().length > 0);
  process.env.TIKTOK_SCOPES = ",,,";
  assert.ok(tiktokScopes().length > 0);
  if (before === undefined) delete process.env.TIKTOK_SCOPES;
  else process.env.TIKTOK_SCOPES = before;
});

test("fields are derived from granted scopes, not from a fixed list", () => {
  // TikTok fails an ENTIRE request with scope_not_authorized when asked for one
  // field the token does not carry — it does not return the rest.
  const TIKTOK = read("apps", "api", "src", "lib", "tiktok.ts");
  assert.match(TIKTOK, /function fieldsFor\(scopes: string\[\]\)/);
  assert.match(TIKTOK, /scope_not_authorized/);
  assert.match(TIKTOK, /user\.info\.stats/);
});

test("a missing video scope returns nothing rather than an error", () => {
  // A connection without it is still a working connection.
  const TIKTOK = read("apps", "api", "src", "lib", "tiktok.ts");
  const fn = TIKTOK.slice(TIKTOK.indexOf("export async function fetchTikTokVideos"));
  assert.match(fn, /if \(!scopes\.includes\("video\.list"\)\) return \[\]/);
});

// ============================================================
// Gmail: the mailbox this platform must never list
// ============================================================

test("an empty address list fetches nothing, rather than everything", () => {
  // THE SINGLE MOST IMPORTANT LINE IN THE GMAIL INTEGRATION. The restriction is
  // a search query built from the client book. Built from no addresses, that
  // query is empty — and an empty Gmail query matches EVERY MESSAGE in the
  // mailbox. One guard is the difference between a client view and somebody's
  // whole life.
  const GMAIL = read("apps", "api", "src", "lib", "gmail.ts");
  const fn = GMAIL.slice(GMAIL.indexOf("export async function fetchClientMail"));
  assert.match(fn, /if \(clean\.length === 0\) return \[\]/);
  // And the guard must come BEFORE the query is built.
  assert.ok(
    fn.indexOf("clean.length === 0") < fn.indexOf("const query"),
    "the query is built before the empty-list guard"
  );
});

test("the query is an OR over client addresses and nothing else", () => {
  const GMAIL = read("apps", "api", "src", "lib", "gmail.ts");
  assert.match(GMAIL, /from:\$\{a\} to:\$\{a\}/);
  // No path that lists the mailbox.
  assert.ok(
    !/\/messages\?maxResults=\d+`/.test(GMAIL),
    "there is a message list call with no query on it"
  );
});

test("the addresses come from the caller's own client book", () => {
  // Both predicates, like every other read of a book. A missing ownership
  // clause here would search a COLLEAGUE'S clients through this person's
  // mailbox.
  const BOOK = read("packages", "db", "src", "client-book.ts");
  const fn = BOOK.slice(BOOK.indexOf("export async function clientEmailAddresses"));
  assert.match(fn, /contactServedBy\("\$1"\)/);
  assert.match(fn, /contactOwnedBy\("\$2"\)/);
});

test("the read-only mail VIEW requests only metadata, never the body", () => {
  // The read-only connections view shows headers and Gmail's own snippet. It
  // must never pull the body: that would drag entire private correspondence
  // through the server for a screen that shows none of it. The email CHANNEL is
  // the deliberate exception (next test) — this guards the view specifically, by
  // slicing out fetchClientMail's own body rather than scanning the whole file.
  const GMAIL = read("apps", "api", "src", "lib", "gmail.ts");
  const start = GMAIL.indexOf("export async function fetchClientMail(");
  const fn = GMAIL.slice(start, GMAIL.indexOf("export ", start + 10));
  assert.match(fn, /format=metadata/, "the view must request metadata");
  assert.ok(!/format=full/.test(fn), "the read-only view must not fetch the body");
});

test("the email CHANNEL may read the body — but only of a client's own thread", () => {
  // The owner chose to let email be a real inbox channel, which means the reply's
  // text, not just its snippet. The widening is deliberate and bounded: the SAME
  // client-book query still scopes it (an empty book fetches nothing), so a body
  // is only ever read for a thread already in the book. See the dedicated guard
  // in email-channel-never-lists-the-mailbox.test.mjs.
  const GMAIL = read("apps", "api", "src", "lib", "gmail.ts");
  const start = GMAIL.indexOf("export async function fetchClientMailFull(");
  assert.ok(start !== -1, "fetchClientMailFull must exist");
  const fn = GMAIL.slice(start, GMAIL.indexOf("\nexport ", start + 10));
  assert.match(fn, /format=full/, "the channel fetch reads the body");
  assert.match(fn, /clean\.length === 0/, "and is still guarded by the empty-book check");
  assert.match(fn, /from:.*to:/, "and still scoped by the client-book address query");
});

test("sending is restricted to people already in the book", () => {
  // An endpoint that sends to any address the caller supplies is an open relay
  // wearing a CRM's clothes — and it sends from that person's real mailbox.
  assert.match(ROUTE, /if \(!addresses\.includes\(to\)\)/);
  assert.match(ROUTE, /not one of your clients/);
});

test("gmail.modify is not requested", () => {
  // readonly plus send covers everything this does. modify would also permit
  // DELETING somebody's mail, which nothing here does and no consent screen
  // should have to explain.
  const GMAIL = read("apps", "api", "src", "lib", "gmail.ts");
  assert.match(GMAIL, /gmail\.readonly/);
  assert.match(GMAIL, /gmail\.send/);
  assert.ok(!/gmail\.modify/.test(GMAIL.replace(/\/\*[\s\S]*?\*\//g, "")), "gmail.modify is being requested");
});

test("consent asks for offline access, or the connection dies in an hour", () => {
  // Google returns a refresh token ONLY with access_type=offline and a forced
  // prompt. Without it the connection works, then fails a week later in a way
  // nobody connects to the moment it was set up.
  const GMAIL = read("apps", "api", "src", "lib", "gmail.ts");
  assert.match(GMAIL, /access_type", "offline/);
  assert.match(GMAIL, /prompt", "consent/);
});

test("a connection with no refresh token is refused, not stored", () => {
  assert.match(ROUTE, /if \(!token\.refreshToken\)/);
  assert.match(ROUTE, /myaccount\.google\.com\/permissions/);
});

test("refreshing never writes null over the refresh token", () => {
  // A Google refresh response carries no new refresh token. Round-tripping
  // through saveConnection would erase the working one.
  const STORE_SRC = read("packages", "db", "src", "social-connections.ts");
  assert.match(STORE_SRC, /export async function refreshStoredAccessToken/);
  const fn = STORE_SRC.slice(STORE_SRC.indexOf("export async function refreshStoredAccessToken"));
  assert.ok(!/refresh_token_enc/.test(fn.slice(0, fn.indexOf("\n}"))), "the refresh token is being rewritten");
});

test("the panel says what Gmail brings in, what it leaves, and who can read it", () => {
  // "Connect Gmail" is handing over a mailbox. What comes of it has to be said
  // before somebody clicks, not after. Until 24 Dec 2026 this said only mail from
  // customers on file was read, which had not been so since 30 September.
  const gmail = ROUTE.slice(ROUTE.indexOf('id: "gmail"'), ROUTE.indexOf('id: "imap"'));
  assert.match(gmail, /every new email a person sends you/);
  assert.match(gmail, /only with customers already on file/);
  assert.match(gmail, /admin can read what comes in/);
  assert.doesNotMatch(ROUTE, /never lists your inbox|only for addresses already in your client book/i);
  assert.match(PANEL, /gmail\.cannot/);
});

// ============================================================
// Two hosts that are not the same host
// ============================================================

test("the OAuth redirect_uri is the API host, the return is the app host", async () => {
  // The redirect_uri Google sends the browser BACK to is an API endpoint, and
  // must resolve to the API container. The page the person lands on AFTER is a
  // console page, and must resolve to the web container. Crossing them returns
  // redirect_uri_mismatch, or worse a 404 with the auth code still in the URL.
  const prev = { ...process.env };
  process.env.API_DOMAIN = "api.example.test";
  process.env.WEB_DOMAIN = "app.example.test";
  delete process.env.PUBLIC_API_URL;
  delete process.env.PUBLIC_APP_URL;
  delete process.env.GOOGLE_REDIRECT_URI;

  const { apiBaseUrl, appBaseUrl } = await import(
    "../src/lib/public-urls.ts?two-host-" + process.hrtime.bigint()
  );
  assert.equal(apiBaseUrl(), "https://api.example.test");
  assert.equal(appBaseUrl(), "https://app.example.test");
  assert.notEqual(apiBaseUrl(), appBaseUrl(), "the two hosts collapsed into one");

  process.env = prev;
});

test("the callback redirect points at the console, not the API", () => {
  // back() sends the browser to a /deck page. If it used the API host the person
  // would land on JSON or a 404 after consenting.
  assert.match(ROUTE, /const app = appBaseUrl\(\);/);
  // Which /deck page depends on who signed in (3 Nov 2026): My clients for
  // staff, Connections for an admin. A console page either way.
  assert.match(ROUTE, /\$\{app\}\$\{page\}\?connected=/);
  assert.match(ROUTE, /scope\.role === "operator" \? "\/deck\/connections" : "\/deck\/my-clients"/);
});

test("the gmail redirect_uri is built from the API base, not the app base", () => {
  const GMAIL = read("apps", "api", "src", "lib", "gmail.ts");
  assert.match(GMAIL, /apiBaseUrl\(\)\}\/api\/connections\/gmail\/callback/);
  assert.ok(
    !/PUBLIC_APP_URL[^\n]*gmail\/callback/.test(GMAIL),
    "the Gmail redirect_uri is still built from the app URL"
  );
});
