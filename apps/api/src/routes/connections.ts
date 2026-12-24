import { Hono } from "hono";
import type { Context } from "hono";
import { appBaseUrl } from "../lib/public-urls.js";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  findOrganizationById,
  organizationForConnectedPage,
  listConnections,
  saveConnection,
  removeConnection,
  connectionSecret,
  recordSync,
  clientEmailAddresses,
  assignEmployeeWhatsAppNumber,
  findEmployeeById,
  findOrganizationBySlug,
  listOrganizations,
  findAdminById,
  findAdminSeat,
  ensureAdminSeat,
  releaseEmptySeats,
  withTenant,
  isolated,
  withRecovery,
  pastChatsByNumber,
  findEmployeeByPhoneNumberId,
  findFormerEmployeeByPhoneNumberId,
  findOrganizationByPhoneNumberId,
} from "@nexus/db";
import { pastChats, readHistoryStatus, requestChatHistory, type HistoryStatus } from "../lib/whatsapp-history.js";
import { mailboxProblem } from "../lib/mailbox-walk.js";
import { unheldNumbersNow } from "../lib/unheld-numbers.js";
import { connectWhatsAppNumber } from "../services/whatsapp-connect.js";
import { getMainBusiness } from "../lib/main-business.js";
import {
  fetchCoexistenceNumber,
  whatsappCoexistenceConfigured,
  whatsappEmbeddedConfig,
} from "../lib/whatsapp-onboarding.js";
import {
  tiktokConfigured,
  tiktokScopes,
  tiktokRedirectUri,
  tiktokAuthorizeUrl,
  makeVerifier,
  exchangeTikTokCode,
  fetchTikTokProfile,
  fetchTikTokVideos,
} from "../lib/tiktok.js";
import {
  gmailConfigured,
  gmailScopes,
  gmailRedirectUri,
  gmailAuthorizeUrl,
  exchangeGoogleCode,
  fetchGmailProfile,
  fetchClientMail,
  sendGmail,
} from "../lib/gmail.js";
import {
  facebookConfigured,
  facebookScopes,
  instagramScopes,
  facebookRedirectUri,
  facebookAuthorizeUrl,
  exchangeFacebookCode,
  fetchFacebookPages,
  subscribePageToWebhook,
} from "../lib/facebook-onboarding.js";
// gmailToken and runEmailSync live in the service so the background sweep and
// this route's manual "sync now" share one definition of "resolve a token,
// then read a person's client mail into the inbox" — see services/email-sync.ts.
import { gmailToken, runEmailSync } from "../services/email-sync.js";
import { imapConfigured, verifyImapLogin } from "../lib/imap-email.js";
import type { SessionScope } from "../lib/session.js";
import { env } from "../config/env.js";
import { clientKey, loginBlocked, recordLoginFailure, clearLoginFailures } from "../lib/login-throttle.js";
import { logger } from "../lib/logger.js";
import { chooseFacebookPage } from "../lib/facebook-page-choice.js";

/**
 * Connecting a social account.
 *
 * ============================================================
 * WHAT IS HONESTLY ON OFFER
 * ============================================================
 *
 * TikTok has no direct-message API. This connection reads identity and
 * audience: who the account is, how many followers, and how the recent videos
 * did. It exists to answer one question the platform could not previously
 * answer — the referral link is in that bio, so is the bio reaching anybody?
 *
 * The screen says that in those words. A "Connections" page that implies an
 * inbox is arriving is the same defect as a menu of closed doors, at feature
 * scale.
 *
 * ============================================================
 * THE STATE COOKIE CARRIES THE PKCE VERIFIER
 * ============================================================
 *
 * TikTok requires PKCE, so the callback needs the verifier that started the
 * flow. Holding it in a module-level map works perfectly on one process and
 * fails intermittently behind two — the callback can land on a different
 * container than the redirect did.
 *
 * So it travels in a signed, short-lived, httpOnly cookie. Signed because the
 * cookie also carries WHO is connecting: unsigned, somebody could rewrite it
 * and attach a TikTok account to a colleague's record.
 */
export const connectionsRoute = new Hono();

const STATE_COOKIE = "nexus_oauth_state";
const STATE_TTL_MS = 10 * 60 * 1000;

function scopeOf(c: { get: (k: string) => unknown }): SessionScope {
  return (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" };
}

type Owner = { organizationId: string; employeeId: string | null };
type OwnerRefusal = { error: string; status: 400 | 403 | 404 };

const NO_PERSONAL_ACCOUNT =
  "Connections belong to a staff member's own accounts. An owner has no personal account here — a staff member connects theirs from their own sign-in.";

/**
 * Whose connections these are.
 *
 * A staff member: their own. An admin: their SEAT in the business named by
 * `?business=<slug>` (migration 108, 3 Nov 2026) — an ordinary staff record
 * linked to the admin account, so every connection below works for them
 * exactly as it does for staff. Starting or finishing a connection makes the
 * seat (`create: true`); reading or removing never does, so looking at a
 * business does not put an admin on its team. A missing seat is "nothing
 * connected", never `employeeId: null` — null is the business's own
 * Facebook/Instagram here.
 *
 * An operator session without an admin account (the retired shared password)
 * has nobody to file a connection under, and is refused as before.
 *
 * `businessLevel`: the account is the BUSINESS's (Facebook Page, Instagram), so
 * an admin needs no seat for it — the owner is the business itself.
 */
export async function ownerFor(
  c: { get: (k: string) => unknown; req: { query: (k: string) => string | undefined } },
  opts: { create: boolean; businessLevel?: boolean }
): Promise<Owner | OwnerRefusal> {
  const scope = scopeOf(c);
  if (scope.role === "employee") {
    if (!scope.organizationId || !scope.employeeId) {
      return { error: "Your sign-in is incomplete — sign out and sign in again.", status: 403 };
    }
    return { organizationId: scope.organizationId, employeeId: scope.employeeId };
  }
  if (!scope.adminId) return { error: NO_PERSONAL_ACCOUNT, status: 403 };

  const slug = c.req.query("business");
  if (!slug) return { error: "Choose which business to connect for.", status: 400 };
  const organization = slug === "review-demo" ? null : await findOrganizationBySlug(slug);
  // The review sandbox (Meta's App Reviewer) is no business to connect for.
  if (!organization) return { error: "Business not found.", status: 404 };
  if (opts.businessLevel) return { organizationId: organization.id, employeeId: null };

  if (opts.create) {
    const admin = await findAdminById(scope.adminId);
    if (!admin) return { error: NO_PERSONAL_ACCOUNT, status: 403 };
    const seat = await ensureAdminSeat(
      { id: admin.id, fullName: admin.fullName, email: admin.email },
      organization.id
    );
    return { organizationId: organization.id, employeeId: seat.id };
  }
  const seat = await findAdminSeat(scope.adminId, organization.id);
  if (!seat) return { error: "Nothing is connected for this business yet.", status: 404 };
  return { organizationId: organization.id, employeeId: seat.id };
}

function isRefusal(owner: Owner | OwnerRefusal): owner is OwnerRefusal {
  return "error" in owner;
}

/**
 * Where a sign-in comes back to: the page its person can open. Staff go to My
 * clients, as always; an admin comes back to Connections, which is the only one
 * of the two an admin can open. The callback runs with the person's own session
 * (requireAuth), so the role is known — whether or not the sign-in made a seat
 * (a Facebook Page or Instagram for an admin makes none).
 */
export function returnPageFor(scope: SessionScope): "/deck/connections" | "/deck/my-clients" {
  return scope.role === "operator" ? "/deck/connections" : "/deck/my-clients";
}

async function returnPage(c: Context): Promise<string> {
  return returnPageFor(scopeOf(c));
}

interface StatePayload {
  organizationId: string;
  employeeId: string | null;
  verifier: string;
  provider: string;
  /**
   * Which channel this Facebook-Login flow is connecting. Facebook and Instagram
   * are separate connects that share one redirect_uri and callback, so the
   * callback reads this to know which row to write. Absent on the tiktok/gmail
   * flows and, for backward compatibility, treated as "facebook" if missing.
   */
  target?: "facebook" | "instagram";
  issuedAt: number;
  nonce: string;
}

function signState(payload: StatePayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = createHmac("sha256", env.sessionSecret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

function readState(raw: string | undefined): StatePayload | null {
  if (!raw) return null;
  const [body, mac] = raw.split(".");
  if (!body || !mac) return null;

  const expected = createHmac("sha256", env.sessionSecret).update(body).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  // Constant time, because this is an authentication tag and a length-leaking
  // comparison on one is a habit worth not having.
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as StatePayload;
    if (Date.now() - payload.issuedAt > STATE_TTL_MS) return null;
    return payload;
  } catch {
    return null;
  }
}

// ============================================================
// What is connected, and what could be
// ============================================================

connectionsRoute.get("/", async (c) => {
  const scope = scopeOf(c);

  // An admin chooses which business they are connecting for: the listing names
  // every business and the one chosen. A stale choice (a business that is gone)
  // reads as no choice, so the screen shows the picker rather than an error.
  let adminView: { businesses: Array<{ slug: string; name: string }>; business: string | null } | null = null;
  let owner: Owner | OwnerRefusal | null = null;
  if (scope.role === "operator" && scope.adminId) {
    // Live businesses only (listOrganizations reads active ones) — and not the
    // review sandbox, which belongs to Meta's App Reviewer.
    const organizations = (await listOrganizations()).filter((o) => o.slug !== "review-demo");
    const chosen = organizations.find((o) => o.slug === c.req.query("business")) ?? null;
    adminView = {
      businesses: organizations.map((o) => ({ slug: o.slug, name: o.name })),
      business: chosen?.slug ?? null,
    };
    if (chosen) {
      // A seat a cancelled or abandoned sign-in left empty goes first — in its
      // own savepoint, so a failure cannot take the listing down with it.
      await isolated(() => releaseEmptySeats(chosen.id)).catch(() => 0);
      // No seat there yet is simply nothing of theirs connected: employeeId
      // stays null and is never read as "theirs" below.
      const seat = await findAdminSeat(scope.adminId, chosen.id);
      owner = { organizationId: chosen.id, employeeId: seat?.id ?? null };
    }
  } else {
    owner = await ownerFor(c, { create: false });
  }

  if (owner && isRefusal(owner)) {
    // The owner has no employee record, so there is no personal account to
    // connect. Said plainly rather than returning an empty list, which reads
    // as "you have connected nothing".
    return c.json({ error: owner.error }, owner.status);
  }

  const connections =
    owner && owner.employeeId
      ? await withTenant(owner.organizationId, () => listConnections(owner.organizationId, owner.employeeId))
      : [];

  // Facebook and Instagram are connected at the BUSINESS level (employee_id null),
  // so a staff member's own list above never contains them — which is why the
  // panel could not show whether the Page/IG was connected. Fetch the business's
  // own connections too and surface just those two, so each card can display
  // "Connected — <account>" the same way Gmail and WhatsApp already do.
  const pageConnections =
    owner && owner.organizationId
      ? (await withTenant(owner.organizationId, () => listConnections(owner.organizationId, null))).filter(
          (conn) => conn.provider === "facebook" || conn.provider === "instagram"
        )
      : [];

  return c.json({
    ...(adminView ?? {}),
    connections: [...connections, ...pageConnections],
    providers: [
      {
        id: "tiktok",
        name: "TikTok",
        configured: tiktokConfigured(),
        // Stated on the API rather than in the component, so there is one place
        // this is true and it cannot drift into marketing.
        offers: "Your profile, follower count and recent video performance.",
        cannot: "TikTok provides no way for any app to read or send direct messages.",
        // The exact thing an owner must do, named. "Not configured" without
        // this is a dead end.
        needs: tiktokConfigured()
          ? null
          : `Set TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET on the server, and add ${tiktokRedirectUri()} as a redirect URI in the TikTok developer app.`,
        scopes: tiktokScopes(),
      },
      {
        id: "gmail",
        name: "Gmail",
        configured: gmailConfigured(),
        // Untrue from 30 September, when mail from anybody started coming in, to
        // 24 December 2026: this said only mail from the client book was read.
        offers:
          "Your work email in your conversations: every new email a person sends you, and your answers to customers, also the ones you write in Gmail itself. Your old mail (180 days) comes in too, but only with customers already on file.",
        cannot:
          "Newsletters, receipts and no-reply mail are left out, and nothing in your mailbox is changed or deleted. Your admin can read what comes in, as with WhatsApp, so connect a work mailbox, not a private one.",
        needs: gmailConfigured()
          ? null
          : `Create a Google Cloud OAuth client, set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server, and add ${gmailRedirectUri()} as an authorised redirect URI. Use an INTERNAL consent screen on your own Workspace — that skips Google's verification entirely.`,
        scopes: gmailScopes(),
      },
      {
        id: "imap",
        name: "Business email",
        configured: imapConfigured(),
        offers:
          "Your Hostinger (or any IMAP) business mailbox: every email a person sends you becomes a chat in your conversations, with the answers you sent, and you reply from it. The last 180 days come in as well, as old chats.",
        cannot:
          "Newsletters, receipts and no-reply mail are left out. It reads your inbox and sent mail and changes nothing in them. Your admin can read what comes in, as with WhatsApp, so connect a work mailbox, not a private one. It signs in with your email password, sealed at rest; use a dedicated app password if your host offers one.",
        // Always available: the host defaults to Hostinger, no server setup.
        needs: null,
        scopes: [],
      },
      {
        id: "whatsapp",
        name: "WhatsApp Business",
        // Coexistence: the staff member's EXISTING WhatsApp Business app number,
        // kept on their phone and connected here too. (Brand-new dedicated numbers
        // are registered by the owner on the Team screen instead.)
        offers:
          "Your WhatsApp Business app number, connected here as well — keep using the app on your phone, and the same chats appear in your conversations so you can reply from either.",
        cannot:
          "It must be the green WhatsApp Business app (not personal WhatsApp), and you need to open the app at least every 13 days. Connecting unlinks WhatsApp Web and other linked devices; link them again after. Answer from the phone, WhatsApp Web or a Mac: WhatsApp for Windows is not supported, and what you send from it does not reach Nexus. Group chats do not come in, and past chats are copied once, within 24 hours of connecting.",
        needs: whatsappCoexistenceConfigured()
          ? null
          : "Not enabled on this server yet. It needs the WhatsApp app's Embedded Signup configuration (set META_APP_ID and META_WHATSAPP_ESU_CONFIG_ID), and — for staff beyond the app's own testers — Meta App Review of whatsapp_business_messaging.",
        scopes: [],
        // Public values the browser hands to Meta's Embedded Signup popup. Empty
        // until configured, and the UI only opens the popup when configured is true.
        ...whatsappEmbeddedConfig(),
      },
      {
        id: "facebook",
        name: "Facebook Page",
        // Whether the shared Meta app is set up on this server — the flag the UI
        // reads to decide whether to offer the "Connect" button at all.
        configured: facebookConfigured(),
        offers:
          "Your Facebook Page's Messenger, answered here in the same inbox as WhatsApp — a message to the Page lands in your conversations and you reply as the Page. Its old chats and the replies typed in Messenger itself come in too: Meta gives the newest 20 messages of each chat.",
        cannot:
          "It answers people who message the Page first, within Meta's standard window — it is not for cold outreach.",
        needs: facebookConfigured()
          ? "Answering Page messages needs Meta App Review of pages_messaging. Until that clears you can connect your own Page as an app admin to test it, no further."
          : `Not enabled on this server yet. It needs the shared Meta app (set META_APP_ID and META_APP_SECRET) and ${facebookRedirectUri()} added as a Valid OAuth Redirect URI, plus Meta App Review for the messaging permissions.`,
        scopes: facebookScopes(),
      },
      {
        id: "instagram",
        name: "Instagram",
        configured: facebookConfigured(),
        offers:
          "Your Instagram DMs, answered here in the same inbox as WhatsApp — a message to your professional account lands in your conversations and you reply as the account. Its old chats and the replies typed in Instagram itself come in too: Meta gives the newest 20 messages of each chat.",
        cannot:
          "Instagram must be a Business account linked to a Facebook Page you manage. It answers people who message you first, within Meta's standard window.",
        needs: facebookConfigured()
          ? "Answering Instagram DMs needs Meta App Review of instagram_manage_messages, and an Instagram Business account linked to your Page. Until that clears you can connect your own account as an app admin to test it, no further."
          : `Not enabled on this server yet. It needs the shared Meta app (set META_APP_ID and META_APP_SECRET) and ${facebookRedirectUri()} added as a Valid OAuth Redirect URI, plus Meta App Review for the messaging permissions.`,
        scopes: instagramScopes(),
      },
    ],
  });
});

// ============================================================
// Starting the flow
// ============================================================

connectionsRoute.get("/tiktok/start", async (c) => {
  // Said before an admin's seat is made: nothing can be connected anyway.
  if (!tiktokConfigured()) {
    return c.json(
      {
        error:
          "TikTok is not set up on this server yet. The owner needs to add the app's key and secret before anybody can connect.",
      },
      503
    );
  }
  const owner = await ownerFor(c, { create: true });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);

  const verifier = makeVerifier();
  const state = signState({
    organizationId: owner.organizationId,
    employeeId: owner.employeeId,
    verifier,
    provider: "tiktok",
    issuedAt: Date.now(),
    nonce: randomBytes(12).toString("base64url"),
  });

  // httpOnly and SameSite=Lax: the callback is a top-level GET redirect back
  // from tiktok.com, which Lax permits and Strict would silently drop.
  c.header(
    "set-cookie",
    `${STATE_COOKIE}=${encodeURIComponent(state)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`
  );

  return c.json({ url: tiktokAuthorizeUrl(state, verifier) });
});

// ============================================================
// Coming back
// ============================================================

connectionsRoute.get("/tiktok/callback", async (c) => {
  const app = appBaseUrl();
  const page = await returnPage(c);
  const back = (message: string) =>
    c.redirect(`${app}${page}?connected=${encodeURIComponent(message)}`, 302);

  // TikTok reports a refusal by redirecting here with an error, not by failing.
  const refused = c.req.query("error");
  if (refused) {
    logger.info({ refused }, "TikTok sign-in was refused or cancelled");
    return back(
      refused === "access_denied" ? "TikTok was not connected — you cancelled." : `TikTok said: ${refused}`
    );
  }

  // THROTTLED, because this route verifies a signature over caller-supplied
  // input. Forging the HMAC is not realistic, but an endpoint that does
  // cryptography on whatever arrives and writes a row on success is exactly the
  // shape the login limiter exists for — and the gate that found this was right
  // to refuse to let me decide otherwise by hand.
  const source = clientKey(c.req.raw.headers);
  if (await loginBlocked(source)) {
    return c.json(
      { error: "Too many attempts from here. Wait a few minutes and try connecting again." },
      429
    );
  }

  const code = c.req.query("code");
  const returnedState = c.req.query("state");
  const cookie = c.req.header("cookie") ?? "";
  const stored = /(?:^|;\s*)nexus_oauth_state=([^;]+)/.exec(cookie)?.[1];

  // The state must match BOTH what TikTok returned and what we signed. Checking
  // only the cookie would accept a code from a flow somebody else started.
  if (!code || !returnedState || !stored || decodeURIComponent(stored) !== returnedState) {
    await recordLoginFailure(source, "tiktok-callback");
    return back("That sign-in could not be verified. Please try connecting again.");
  }

  const state = readState(returnedState);
  if (!state) {
    await recordLoginFailure(source, "tiktok-callback");
    return back("That sign-in link had expired. Please try again.");
  }

  // A verified state clears the counter, so somebody who mistyped their way
  // into a couple of failures is not locked out of a flow that then worked.
  await clearLoginFailures(source);

  // Cleared whatever happens next — it is single use by construction.
  c.header("set-cookie", `${STATE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);

  try {
    const token = await exchangeTikTokCode(code, state.verifier);
    const profile = await fetchTikTokProfile(token.accessToken, token.scopes);

    await withTenant(state.organizationId, () =>
      saveConnection({
        organizationId: state.organizationId,
        employeeId: state.employeeId,
        provider: "tiktok",
        externalId: profile.openId || token.openId,
        displayName: profile.username ? `@${profile.username}` : profile.displayName,
        avatarUrl: profile.avatarUrl,
        accessToken: token.accessToken,
        refreshToken: token.refreshToken,
        expiresAt: token.expiresAt,
        scopes: token.scopes,
      })
    );

    logger.info(
      { employeeId: state.employeeId, scopes: token.scopes },
      "TikTok account connected"
    );
    return back(`TikTok connected${profile.username ? ` as @${profile.username}` : ""}.`);
  } catch (err) {
    // The person is mid-redirect, so the only place to say anything is the
    // screen they land on. The message is theirs to read, not a stack trace.
    logger.error({ err }, "TikTok connection failed");
    return back(
      `TikTok could not be connected: ${err instanceof Error ? err.message.slice(0, 140) : "unknown error"}`
    );
  }
});

// ============================================================
// Facebook Page + Instagram — the connect that lights up the channels
// ============================================================

// Facebook and Instagram are TWO separate connects that share one Facebook-Login
// redirect_uri and callback. Each asks only for its own channel's scopes; the
// signed state carries `target` so the callback knows which row to write.
async function startFacebookLogin(
  c: Context,
  target: "facebook" | "instagram",
  scopes: string[]
) {
  // The Page and the Instagram account are the business's: an admin needs no seat.
  const owner = await ownerFor(c, { create: false, businessLevel: true });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);

  if (!facebookConfigured()) {
    return c.json(
      {
        error:
          "Facebook is not set up on this server yet. The owner needs the shared Meta app's id and secret before an account can be connected.",
      },
      503
    );
  }

  // No PKCE (Facebook Login does not require it for the server-side code flow with
  // an app secret); the signed state cookie is the CSRF protection, and it also
  // carries WHICH business and WHICH channel is being connected.
  const state = signState({
    organizationId: owner.organizationId,
    employeeId: owner.employeeId,
    verifier: "",
    provider: "facebook",
    target,
    issuedAt: Date.now(),
    nonce: randomBytes(12).toString("base64url"),
  });

  c.header(
    "set-cookie",
    `${STATE_COOKIE}=${encodeURIComponent(state)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`
  );
  return c.json({ url: facebookAuthorizeUrl(state, scopes) });
}

connectionsRoute.get("/facebook/start", (c) => startFacebookLogin(c, "facebook", facebookScopes()));
connectionsRoute.get("/instagram/start", (c) => startFacebookLogin(c, "instagram", instagramScopes()));

connectionsRoute.get("/facebook/callback", async (c) => {
  const app = appBaseUrl();
  // Back to the connections panel, NOT the Channels screen. Facebook/Instagram are
  // connected by a STAFF member from /deck/my-clients, and /deck/channels is
  // operator-only — sending staff there dropped them on "You don't have access to
  // that business" instead of the success message. The panel reads ?connected=.
  const page = await returnPage(c);
  const back = (message: string) =>
    c.redirect(`${app}${page}?connected=${encodeURIComponent(message)}`, 302);

  const refused = c.req.query("error");
  if (refused) {
    logger.info({ refused }, "Facebook sign-in was refused or cancelled");
    return back(
      refused === "access_denied"
        ? "The Facebook Page was not connected — you cancelled."
        : `Facebook said: ${refused}`
    );
  }

  // Same throttle as the TikTok callback: this verifies a signature over
  // caller-supplied input and writes rows on success.
  const source = clientKey(c.req.raw.headers);
  if (await loginBlocked(source)) {
    return c.json({ error: "Too many attempts from here. Wait a few minutes and try again." }, 429);
  }

  const code = c.req.query("code");
  const returnedState = c.req.query("state");
  const cookie = c.req.header("cookie") ?? "";
  const stored = /(?:^|;\s*)nexus_oauth_state=([^;]+)/.exec(cookie)?.[1];
  if (!code || !returnedState || !stored || decodeURIComponent(stored) !== returnedState) {
    await recordLoginFailure(source, "facebook-callback");
    return back("That sign-in could not be verified. Please try connecting again.");
  }

  const state = readState(returnedState);
  if (!state) {
    await recordLoginFailure(source, "facebook-callback");
    return back("That sign-in link had expired. Please try again.");
  }
  await clearLoginFailures(source);
  c.header("set-cookie", `${STATE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);

  try {
    const userToken = await exchangeFacebookCode(code);
    const pages = await fetchFacebookPages(userToken);
    if (pages.length === 0) {
      return back("No Facebook Page was found on that account. Connect an account that manages a Page.");
    }

    // ONE PAGE PER BUSINESS. saveConnection is keyed on (org, employee, provider),
    // so a business has one Facebook connection and one Instagram connection —
    // storing several Pages would collapse to the last one written. One Page is
    // connected; choosing one of several on screen is a later refinement.
    //
    // NOT WHICHEVER META LISTED FIRST (audit, 4 Nov 2026): an account managing
    // several businesses' Pages could connect one business's Page as another's
    // channel. The only Page that fits, or the one named for the business, or a
    // refusal that names them.
    //
    // Absent target means an older flow — treat it as the Facebook connect.
    const target = state.target ?? "facebook";
    const business = await findOrganizationById(state.organizationId);
    const page = chooseFacebookPage(pages, business?.name ?? "", target);
    if (!page) {
      return back(
        `That Facebook account manages ${pages.length} Pages (${pages.map((p) => p.name).join(", ")}), and Nexus cannot tell which is ` +
          `${business?.name ?? "this business"}'s. Connect from an account that manages only that Page, or rename the Page to include the business's name.`
      );
    }
    // Never a Page or Instagram account another business already has (review,
    // 4 Nov 2026): inbound is routed by that id, so the two would share one
    // inbox and one agent would answer the other's customers.
    const connectedTo = await organizationForConnectedPage(
      target === "instagram" && page.instagram ? page.instagram.id : page.pageId
    );
    if (connectedTo && connectedTo !== state.organizationId) {
      return back(`${page.name} is already connected to another business in Nexus. Disconnect it there first.`);
    }

    // Instagram is connected THROUGH the Page it is linked to. No linked IG means
    // there is nothing to connect — say so plainly rather than storing a Page row
    // the person did not ask for.
    if (target === "instagram" && !page.instagram) {
      return back(
        `${page.name} has no Instagram Business account linked to it. Link one in Meta Business settings, then connect Instagram again.`
      );
    }

    // Stored at the BUSINESS level (employeeId null), because a Page/IG belongs to
    // the business, not the person who happened to click connect — which is
    // exactly what pageConnectionForOutbound and organizationForConnectedPage read.
    // Only the channel being connected is written: the two connects are separate.
    await withTenant(state.organizationId, async () => {
      if (target === "facebook") {
        await saveConnection({
          organizationId: state.organizationId,
          employeeId: null,
          provider: "facebook",
          externalId: page.pageId,
          displayName: page.name,
          avatarUrl: null,
          accessToken: page.pageAccessToken,
          refreshToken: null,
          // A page access token derived from a long-lived user token does not expire.
          expiresAt: null,
          scopes: facebookScopes(),
        });
      } else {
        // The linked Instagram business account, keyed by ITS OWN id — the inbound
        // parser resolves an IG delivery by entry.id, which is the IG account id,
        // not the Page id. Same page token: Instagram messaging is addressed through
        // the Page it is linked to.
        await saveConnection({
          organizationId: state.organizationId,
          employeeId: null,
          provider: "instagram",
          externalId: page.instagram!.id,
          displayName: page.instagram!.username ? `@${page.instagram!.username}` : page.name,
          avatarUrl: null,
          accessToken: page.pageAccessToken,
          refreshToken: null,
          expiresAt: null,
          scopes: instagramScopes(),
        });
      }
    });

    // Without a webhook subscription Meta accepts the connection and delivers
    // nothing — the same page subscription carries both Messenger and Instagram.
    // Best-effort: a stored connection can still SEND, so a failed subscription is
    // logged, not fatal — the person is told it may need a retry.
    let subscribed = true;
    try {
      await subscribePageToWebhook(page.pageId, page.pageAccessToken);
    } catch (err) {
      subscribed = false;
      logger.error({ err, pageId: page.pageId, target }, "Connected but webhook subscription failed");
    }

    const label =
      target === "instagram"
        ? `Instagram${page.instagram!.username ? ` (@${page.instagram!.username})` : ""}`
        : page.name;
    logger.info(
      { organizationId: state.organizationId, pageId: page.pageId, target, subscribed },
      target === "instagram" ? "Instagram connected" : "Facebook Page connected"
    );
    return back(
      subscribed
        ? `Connected ${label}. Messages will now appear in the inbox.`
        : `Connected ${label}, but message delivery could not be switched on — try reconnecting.`
    );
  } catch (err) {
    logger.error({ err }, "Facebook/Instagram connection failed");
    return back(
      `That account could not be connected: ${err instanceof Error ? err.message.slice(0, 140) : "unknown error"}`
    );
  }
});

// ============================================================
// What the account is doing
// ============================================================

connectionsRoute.get("/tiktok/insights", async (c) => {
  const owner = await ownerFor(c, { create: false });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);

  const secret = await withTenant(owner.organizationId, () =>
    connectionSecret(owner.organizationId, owner.employeeId, "tiktok")
  );
  if (!secret) {
    return c.json(
      { error: "TikTok is not connected, or the stored sign-in can no longer be read. Connect it again." },
      404
    );
  }

  try {
    const [profile, videos] = await Promise.all([
      fetchTikTokProfile(secret.accessToken, secret.scopes),
      fetchTikTokVideos(secret.accessToken, secret.scopes),
    ]);

    // Isolated (caught-error audit, 3 Nov 2026): failing here must not leave the request's transaction refusing everything after it.
    await isolated(() =>
      withTenant(owner.organizationId, () =>
        recordSync(owner.organizationId, owner.employeeId, "tiktok", null)
      )
    );

    return c.json({
      profile,
      videos,
      // Named so the screen can explain an empty list rather than implying the
      // person has posted nothing.
      canReadVideos: secret.scopes.includes("video.list"),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 200) : "unknown error";
    await withTenant(owner.organizationId, () =>
      recordSync(owner.organizationId, owner.employeeId, "tiktok", message)
    );
    logger.warn({ err, employeeId: owner.employeeId }, "Could not read TikTok");

    return c.json(
      {
        error: /access_token|token|expired|invalid/i.test(message)
          ? "TikTok has signed this connection out. Connect it again."
          : `TikTok could not be read: ${message}`,
      },
      502
    );
  }
});

connectionsRoute.delete("/tiktok", async (c) => {
  const owner = await ownerFor(c, { create: false });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);

  const removed = await withTenant(owner.organizationId, () =>
    removeConnection(owner.organizationId, owner.employeeId, "tiktok")
  );
  return c.json({ ok: removed });
});

// ============================================================
// Gmail
// ============================================================

connectionsRoute.get("/gmail/start", async (c) => {
  // Said before an admin's seat is made: nothing can be connected anyway.
  if (!gmailConfigured()) {
    return c.json(
      {
        error:
          "Gmail is not set up on this server yet. The owner needs to create a Google OAuth client before anybody can connect.",
      },
      503
    );
  }
  const owner = await ownerFor(c, { create: true });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);

  const state = signState({
    organizationId: owner.organizationId,
    employeeId: owner.employeeId,
    // Google does not use PKCE for a confidential client, so there is no
    // verifier to carry. The field stays in the payload rather than becoming
    // optional: one state shape for both providers is one thing to verify.
    verifier: "",
    provider: "gmail",
    issuedAt: Date.now(),
    nonce: randomBytes(12).toString("base64url"),
  });

  c.header(
    "set-cookie",
    `${STATE_COOKIE}=${encodeURIComponent(state)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`
  );
  return c.json({ url: gmailAuthorizeUrl(state) });
});

connectionsRoute.get("/gmail/callback", async (c) => {
  const app = appBaseUrl();
  const page = await returnPage(c);
  const back = (message: string) =>
    c.redirect(`${app}${page}?connected=${encodeURIComponent(message)}`, 302);

  const refused = c.req.query("error");
  if (refused) {
    return back(
      refused === "access_denied" ? "Gmail was not connected — you cancelled." : `Google said: ${refused}`
    );
  }

  const source = clientKey(c.req.raw.headers);
  if (await loginBlocked(source)) {
    return back("Too many attempts from here. Wait a few minutes and try again.");
  }

  const code = c.req.query("code");
  const returnedState = c.req.query("state");
  const cookie = c.req.header("cookie") ?? "";
  const stored = /(?:^|;\s*)nexus_oauth_state=([^;]+)/.exec(cookie)?.[1];

  if (!code || !returnedState || !stored || decodeURIComponent(stored) !== returnedState) {
    await recordLoginFailure(source, "gmail-callback");
    return back("That sign-in could not be verified. Please try connecting again.");
  }

  const state = readState(returnedState);
  if (!state) {
    await recordLoginFailure(source, "gmail-callback");
    return back("That sign-in link had expired. Please try again.");
  }
  await clearLoginFailures(source);

  c.header("set-cookie", `${STATE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);

  try {
    const token = await exchangeGoogleCode(code);
    const profile = await fetchGmailProfile(token.accessToken);

    // NO REFRESH TOKEN IS A BROKEN CONNECTION, and it is worth refusing rather
    // than storing. Google withholds one when consent has been given before
    // without being forced; the result works for an hour and then fails in a
    // way nobody connects to this moment.
    if (!token.refreshToken) {
      logger.warn({ employeeId: state.employeeId }, "Google returned no refresh token");
      return back(
        "Google did not return a renewable sign-in. Remove this app at myaccount.google.com/permissions and connect again."
      );
    }

    await withTenant(state.organizationId, () =>
      saveConnection({
        organizationId: state.organizationId,
        employeeId: state.employeeId,
        provider: "gmail",
        externalId: profile.emailAddress,
        displayName: profile.emailAddress,
        avatarUrl: null,
        accessToken: token.accessToken,
        refreshToken: token.refreshToken,
        expiresAt: token.expiresAt,
        scopes: token.scopes,
      })
    );

    logger.info({ employeeId: state.employeeId }, "Gmail connected");
    return back(`Gmail connected as ${profile.emailAddress}.`);
  } catch (err) {
    logger.error({ err }, "Gmail connection failed");
    return back(
      `Gmail could not be connected: ${err instanceof Error ? err.message.slice(0, 140) : "unknown error"}`
    );
  }
});

/**
 * Mail involving this person's own clients.
 *
 * The address list comes from their client book and nothing else, and an empty
 * book fetches nothing — see `fetchClientMail`, where an empty query would
 * otherwise mean every message in the mailbox.
 */
connectionsRoute.get("/gmail/mail", async (c) => {
  const owner = await ownerFor(c, { create: false });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);

  const token = await gmailToken(owner);
  if ("error" in token) return c.json({ error: token.error }, token.status);

  const addresses = await withTenant(owner.organizationId, () =>
    clientEmailAddresses(owner.organizationId, owner.employeeId as string)
  );

  if (addresses.length === 0) {
    return c.json({
      messages: [],
      addressesSearched: 0,
      // Said explicitly, because an empty list otherwise reads as "no mail" when
      // it means "nobody to search for".
      note: "None of your clients has an email address on file yet, so there is nothing to search for. Add one when you add a client.",
    });
  }

  try {
    const messages = await fetchClientMail(token.accessToken, addresses);
    // Isolated (caught-error audit, 3 Nov 2026): failing here must not leave the request's transaction refusing everything after it.
    await isolated(() =>
      withTenant(owner.organizationId, () =>
        recordSync(owner.organizationId, owner.employeeId, "gmail", null)
      )
    );
    return c.json({ messages, addressesSearched: addresses.length, note: null });
  } catch (err) {
    const message = mailboxProblem(err);
    await withTenant(owner.organizationId, () =>
      recordSync(owner.organizationId, owner.employeeId, "gmail", message)
    );
    logger.warn({ err, employeeId: owner.employeeId }, "Could not read Gmail");
    return c.json({ error: message }, 502);
  }
});

/**
 * Send an email to a client.
 *
 * The recipient must already be in this person's client book. An endpoint that
 * sends to any address supplied by the caller is an open relay wearing a CRM's
 * clothes — and it would send as that person, from their real mailbox.
 */
connectionsRoute.post("/gmail/send", async (c) => {
  const owner = await ownerFor(c, { create: false });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);

  const body = await c.req.json().catch(() => ({}));
  const to = typeof body.to === "string" ? body.to.trim().toLowerCase() : "";
  const subject = typeof body.subject === "string" ? body.subject.trim().slice(0, 200) : "";
  const text = typeof body.body === "string" ? body.body.slice(0, 20_000) : "";

  if (!to || !subject || !text) {
    return c.json({ error: "A recipient, a subject and a message are all needed." }, 400);
  }

  const addresses = await withTenant(owner.organizationId, () =>
    clientEmailAddresses(owner.organizationId, owner.employeeId as string)
  );
  if (!addresses.includes(to)) {
    return c.json(
      {
        error:
          "That address is not one of your clients. Add them to your client book first — this only sends to people already there.",
      },
      403
    );
  }

  const token = await gmailToken(owner);
  if ("error" in token) return c.json({ error: token.error }, token.status);

  try {
    const id = await sendGmail(token.accessToken, { to, subject, body: text });
    logger.info({ employeeId: owner.employeeId, id }, "Sent an email from a connected mailbox");
    return c.json({ id });
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 200) : "unknown error";
    logger.warn({ err }, "Gmail send failed");
    return c.json({ error: `It did not send: ${message}` }, 502);
  }
});

/**
 * Sync this staff member's client email into the inbox, on demand.
 *
 * Called when the inbox opens (best-effort, non-blocking there): it is idempotent
 * — dedup means a second run in the same minute stores nothing new — so it is
 * safe to call often. Returns how many messages were newly stored.
 */
connectionsRoute.post("/gmail/sync", async (c) => {
  const owner = await ownerFor(c, { create: false });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);

  const token = await gmailToken(owner);
  if ("error" in token) return c.json({ error: token.error }, token.status);

  try {
    // Rolled back only if the sync broke the transaction, so mail already
    // stored survives a Gmail failure and the catch can still record why.
    // New mail only, and a few seconds of it: somebody is waiting. The sweep
    // brings in the rest, and the old mail.
    const result = await withRecovery(() => runEmailSync(owner, token.accessToken, { newMailMs: 8_000, oldMailMs: 0 }));
    // Isolated (caught-error audit, 3 Nov 2026): failing here must not leave the request's transaction refusing everything after it.
    await isolated(() =>
      withTenant(owner.organizationId, () =>
        recordSync(owner.organizationId, owner.employeeId, "gmail", null)
      )
    );
    return c.json(result);
  } catch (err) {
    const message = mailboxProblem(err);
    await withTenant(owner.organizationId, () =>
      recordSync(owner.organizationId, owner.employeeId, "gmail", message)
    );
    logger.warn({ err, employeeId: owner.employeeId }, "Email sync failed");
    return c.json({ error: message }, 502);
  }
});

connectionsRoute.delete("/gmail", async (c) => {
  const owner = await ownerFor(c, { create: false });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);

  const removed = await withTenant(owner.organizationId, () =>
    removeConnection(owner.organizationId, owner.employeeId, "gmail")
  );
  return c.json({ ok: removed });
});

// ============================================================
// Business email (IMAP/SMTP)
// ============================================================

/**
 * Connect a business mailbox by address + password (Hostinger and any IMAP host).
 *
 * NOT an OAuth redirect like Gmail — an IMAP mailbox has no OAuth, so the staff
 * member hands over the address and password directly. The password is PROVEN
 * against the IMAP server before anything is stored, so a typo is refused at the
 * door rather than saved as a connection that silently never syncs. It is then
 * sealed at rest by saveConnection like every other credential; the plaintext is
 * never persisted and never logged.
 */
connectionsRoute.post("/imap/connect", async (c) => {
  const owner = await ownerFor(c, { create: true });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);
  if (!owner.employeeId) {
    return c.json({ error: "Only a staff member can connect their own mailbox." }, 403);
  }

  const body = await c.req.json<{ email?: string; password?: string }>().catch(() => null);
  const email = body?.email?.trim().toLowerCase();
  const password = body?.password;
  if (!email || !password) {
    return c.json({ error: "An email address and password are both needed." }, 400);
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return c.json({ error: "That does not look like an email address." }, 400);
  }

  try {
    await verifyImapLogin(email, password);
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 140) : "unknown error";
    // The commonest cause is a wrong password or a host that wants an app
    // password — say so rather than leaking the raw IMAP error.
    logger.warn({ err, employeeId: owner.employeeId }, "IMAP verify failed");
    return c.json(
      {
        error: `That mailbox did not sign in (${message}). Check the password — some hosts require a dedicated app password.`,
      },
      401
    );
  }

  await withTenant(owner.organizationId, () =>
    saveConnection({
      organizationId: owner.organizationId,
      employeeId: owner.employeeId,
      provider: "imap",
      externalId: email,
      displayName: email,
      avatarUrl: null,
      accessToken: password,
      refreshToken: null,
      expiresAt: null,
      scopes: [],
    })
  );

  logger.info({ employeeId: owner.employeeId, email }, "Business mailbox connected (IMAP)");
  return c.json({ ok: true, email });
});

connectionsRoute.delete("/imap", async (c) => {
  const owner = await ownerFor(c, { create: false });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);

  const removed = await withTenant(owner.organizationId, () =>
    removeConnection(owner.organizationId, owner.employeeId, "imap")
  );
  return c.json({ ok: removed });
});

// ============================================================
// WhatsApp Business (Coexistence)
// ============================================================

/** The staff member's own connected number, or why there is none. */
async function ownWhatsAppNumber(c: Context) {
  const owner = await ownerFor(c, { create: false });
  if (isRefusal(owner)) return { error: owner.error } as const;
  if (!owner.employeeId) return { error: "Only a staff member has a WhatsApp history here." } as const;
  const employeeId = owner.employeeId;
  const employee = await withTenant(owner.organizationId, () => findEmployeeById(employeeId));
  if (!employee?.whatsappPhoneNumberId) return { error: "Connect your WhatsApp Business number first." } as const;
  return { phoneNumberId: employee.whatsappPhoneNumberId, organizationId: owner.organizationId } as const;
}

/** How the import went, with the chats that are really here (lib/whatsapp-history.ts). */
async function pastChatsOn(own: { phoneNumberId: string; organizationId: string }, note: HistoryStatus | null) {
  const held = await withTenant(own.organizationId, () => pastChatsByNumber(own.organizationId));
  return pastChats(note, held.get(own.phoneNumberId));
}

/** Which Meta business to choose when connecting, so the company card pays (30 Oct 2026). */
connectionsRoute.get("/whatsapp/main-business", async (c) => {
  const main = await getMainBusiness();
  return c.json({ main: main ? { id: main.id, name: main.name } : null });
});

/**
 * WhatsApp numbers that reach Nexus while nobody holds them (5 Nov 2026), for
 * admins on Connections: a connect that finished at Meta without Nexus hearing
 * leaves its customers' messages going to nobody (lib/unheld-numbers.ts).
 * Admins only — the list spans every business.
 */
connectionsRoute.get("/whatsapp/unheld", async (c) => {
  if (scopeOf(c).role !== "operator") return c.json({ error: "Only an admin can see this." }, 403);
  const numbers = await unheldNumbersNow({
    // Whoever the processor would file it under now: a person, a business, or
    // someone who left (their customers' messages are filed for them too).
    isHeld: async (id) =>
      Boolean(
        (await findEmployeeByPhoneNumberId(id)) ??
          (await findOrganizationByPhoneNumberId(id)) ??
          (await findFormerEmployeeByPhoneNumberId(id))
      ),
    describe: async (id) => fetchCoexistenceNumber(id, env.metaAccessToken),
  });
  return c.json({ numbers });
});

/** How the import of this person's past WhatsApp chats is going. */
connectionsRoute.get("/whatsapp/history", async (c) => {
  const own = await ownWhatsAppNumber(c);
  if ("error" in own) return c.json({ status: null, reason: own.error });
  const note = await readHistoryStatus(own.phoneNumberId).catch(() => null);
  return c.json({ status: await pastChatsOn(own, note) });
});

/**
 * Ask again. Meta allows it within 24 hours of connecting and once; after that
 * it refuses, and the answer on screen is how to disconnect and connect again.
 */
connectionsRoute.post("/whatsapp/history", async (c) => {
  const own = await ownWhatsAppNumber(c);
  if ("error" in own) return c.json({ error: own.error }, 409);
  const note = await requestChatHistory(own.phoneNumberId);
  return c.json({ status: await pastChatsOn(own, note) });
});


/**
 * Finish the Embedded Signup a staff member ran on their phone.
 *
 * NOT a redirect callback like TikTok and Gmail. Coexistence runs entirely in
 * Meta's own popup, which the browser opens with the SDK and which hands back —
 * client-side — a one-time `code` and the ids of the WABA and phone number it
 * created. The browser posts those three here; there is no round-trip through a
 * redirect URI to protect, so the guard that matters is the session (only a
 * staff member connects, only for themselves) rather than a state cookie.
 *
 * Everything is best-effort-to-a-point: the code exchange and the number link
 * must succeed or the connection is refused rather than half-stored, but reading
 * the number's display form is allowed to fail — a connection that works with an
 * unknown label beats refusing one over a cosmetic lookup.
 */
connectionsRoute.post("/whatsapp/connect", async (c) => {
  const owner = await ownerFor(c, { create: true });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);
  if (!owner.employeeId) {
    return c.json({ error: "Only a staff member can connect their own WhatsApp." }, 403);
  }
  if (!whatsappCoexistenceConfigured()) {
    return c.json(
      { error: "WhatsApp connecting is not enabled on this server yet." },
      503
    );
  }

  const body = await c.req.json<{ code?: string; wabaId?: string; phoneNumberId?: string }>().catch(() => null);
  const code = body?.code?.trim();
  // The ids are OPTIONAL now. Meta's popup sends them in a window message on the
  // full flow, but the "Continue with previous settings" path returns only the
  // code and fires no message — so the browser has nothing to post. The code
  // alone is enough: the server derives the WABA and number from the token it
  // exchanges (see discoverWabaAndNumber). When the popup did send them, they are
  // used as-is and save a round-trip.
  const wabaId = body?.wabaId?.trim();
  const phoneNumberId = body?.phoneNumberId?.trim();
  if (!code) {
    return c.json({ error: "That WhatsApp sign-in did not complete — please try again." }, 400);
  }

  // One function for both doors: the owner connects for a staff member from
  // Team with the same steps (services/whatsapp-connect.ts).
  const result = await connectWhatsAppNumber({ organizationId: owner.organizationId, employeeId: owner.employeeId }, { code, wabaId, phoneNumberId });
  if ("error" in result) return c.json({ error: result.error }, 502);
  return c.json(result);
});

connectionsRoute.delete("/whatsapp", async (c) => {
  const owner = await ownerFor(c, { create: false });
  if (isRefusal(owner)) return c.json({ error: owner.error }, owner.status);
  if (!owner.employeeId) {
    return c.json({ error: "Only a staff member can disconnect their own WhatsApp." }, 403);
  }
  const employeeId = owner.employeeId;

  await withTenant(owner.organizationId, async () => {
    await removeConnection(owner.organizationId, employeeId, "whatsapp");
    // Unlink the number too, or inbound would keep routing to a desk whose
    // credential is gone. Clearing it hands the number back to nobody — a new
    // connect reclaims it.
    await assignEmployeeWhatsAppNumber(employeeId, {
      phoneNumberId: null,
      displayNumber: null,
      verifiedName: null,
    });
  });
  return c.json({ ok: true });
});
