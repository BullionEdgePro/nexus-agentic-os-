import { env } from "../config/env.js";
import { isolated, recordLineCheck, whatsappSendTokenForNumber } from "@nexus/db";
import { isBusinessScopedUserId } from "@nexus/shared";
import { logger } from "./logger.js";

/**
 * Whom a send is addressed to (6 Nov 2026). A customer with a WhatsApp
 * username may be known only by their business-scoped user id, and Meta takes
 * that in `recipient`, never in `to` (its "Business-scoped user IDs" page).
 */
function addressee(waId: string): { to: string } | { recipient: string } {
  return isBusinessScopedUserId(waId) ? { recipient: waId } : { to: waId };
}

/**
 * The bearer token a send from THIS number must use.
 *
 * A coexistence number lives on a staff member's own WhatsApp Business Account,
 * which the shared system-user token cannot send from — so a reply from it goes
 * out with the token captured when that number was connected. Every other number
 * (the shared company line, dedicated numbers on the platform's own WABA) has no
 * such connection row, resolves to null, and correctly uses the shared token.
 *
 * Resolved here rather than at each call site so no sender can forget it: text
 * replies, twin replies, human replies and the fallback all pass through the two
 * functions below. A lookup failure falls back to the shared token rather than
 * blocking the send — the overwhelming majority of traffic is the shared number,
 * and a genuine coexistence send that ends up on the wrong token simply fails at
 * Meta and surfaces as "reconnect", which is better than refusing every send.
 */
async function ownKey(phoneNumberId: string): Promise<string | null> {
  try {
    // Isolated (final review, 3 Nov 2026): a failed lookup is caught below, and
    // inside a send's transaction it used to leave every later record refused.
    return await isolated(() => whatsappSendTokenForNumber(phoneNumberId));
  } catch (err) {
    logger.warn({ err, phoneNumberId }, "Could not resolve a per-number send token; using the shared token");
    return null;
  }
}

/** What a person reads on their own connection when their line has gone (24 Dec 2026). */
const KEY_REFUSED = "WhatsApp no longer accepts the key this number was connected with. Connect it again.";
const LINE_GONE = "WhatsApp says this number is no longer connected to Nexus. Connect it again.";

/**
 * Ask Meta something about one number, with that number's key.
 *
 * A number's own key dies: after 60 days, or when its owner changes their
 * Facebook password (24 Dec 2026: one had been dead for six days). When Meta
 * says the KEY is no good, and only then, the same thing is asked once more
 * with the platform's, which can send from every number shared with it. Any
 * other refusal is final: a message must never go out twice. That person's
 * connection says so either way, for them to connect it again.
 */
async function askMeta(phoneNumberId: string, url: string, init: RequestInit = {}, givenKey?: string): Promise<Response> {
  const own = givenKey ?? (await ownKey(phoneNumberId));
  const ask = (key: string) => fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${key}` } });
  const first = await ask(own ?? env.metaAccessToken);
  if (!own || first.ok || (await refusal(first)) !== KEY_REFUSED) return first;
  await noteLine(phoneNumberId, KEY_REFUSED);
  const second = await ask(env.metaAccessToken);
  return second.ok ? second : first;
}

/** Whether Meta's answer means the line itself has to be connected again. Null for any other refusal. */
async function refusal(response: Response): Promise<string | null> {
  if (response.status === 401) return KEY_REFUSED;
  const said = (await response.clone().json().catch(() => null)) as { error?: { code?: number; error_subcode?: number } } | null;
  if (said?.error?.code === 190) return KEY_REFUSED;
  // "Object does not exist, or missing permissions": the number was taken back.
  return said?.error?.code === 100 && said.error.error_subcode === 33 ? LINE_GONE : null;
}

async function noteLine(phoneNumberId: string, problem: string | null): Promise<void> {
  // Isolated: a send must not fail over the note about it.
  await isolated(() => recordLineCheck(phoneNumberId, problem)).catch((err) =>
    logger.warn({ err, phoneNumberId }, "Could not note what WhatsApp said about a line")
  );
}

/**
 * Ask whether WhatsApp still lets Nexus use a connected number, and note it on
 * the connection. No answer at all is not an answer: nothing is noted.
 */
export async function checkLine(phoneNumberId: string): Promise<void> {
  const own = await ownKey(phoneNumberId);
  if (!own) return;
  const response = await fetch(`https://graph.facebook.com/${env.metaGraphApiVersion}/${phoneNumberId}?fields=id`, {
    headers: { Authorization: `Bearer ${own}` },
  }).catch(() => null);
  if (!response) return;
  const problem = response.ok ? null : await refusal(response);
  if (response.ok || problem) await noteLine(phoneNumberId, problem);
}

/**
 * Meta's id for a message we sent — the `wamid` — or null if it did not give one.
 *
 * This is the only handle that exists on a sent message. Delivery is reported
 * asynchronously on the inbound webhook as `value.statuses[]`, and a status
 * carries the wamid and nothing else that identifies what it refers to. Both
 * senders returned `void` until 2026-08-17, so every outbound row in this
 * database was written with a null `wa_message_id` and the literal status
 * 'sent' — a claim about a message nobody could look up afterwards.
 *
 * Nullable rather than thrown on, because a missing id is not a failed send:
 * Meta accepted it. Losing the receipt is worth recording and is not worth
 * refusing to save the message over.
 */
export type SentMessageId = string | null;

function readWamid(payload: unknown): SentMessageId {
  const messages = (payload as { messages?: Array<{ id?: unknown }> } | null)?.messages;
  const id = Array.isArray(messages) ? messages[0]?.id : undefined;
  return typeof id === "string" && id.length > 0 ? id : null;
}

export async function sendWhatsAppText(
  phoneNumberId: string,
  toWaId: string,
  body: string
): Promise<SentMessageId> {
  const url = `https://graph.facebook.com/${env.metaGraphApiVersion}/${phoneNumberId}/messages`;
  const response = await askMeta(phoneNumberId, url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      ...addressee(toWaId),
      type: "text",
      text: { body },
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`WhatsApp send failed (${response.status}): ${errorBody}`);
  }

  // A 200 means ACCEPTED, not delivered. That distinction is the whole reason
  // this function stopped returning void: without the id there is no way to
  // learn, later, which of the two it turned out to be.
  return readWamid(await response.json().catch(() => null));
}

/** Sends a pre-approved Meta message template — the only message type allowed outside a 24h session window. */
export async function sendWhatsAppTemplate(
  phoneNumberId: string,
  toWaId: string,
  templateName: string,
  language: string,
  bodyParams: string[] = []
): Promise<SentMessageId> {
  const url = `https://graph.facebook.com/${env.metaGraphApiVersion}/${phoneNumberId}/messages`;
  const response = await askMeta(phoneNumberId, url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      ...addressee(toWaId),
      type: "template",
      template: {
        name: templateName,
        language: { code: language },
        // Meta rejects a send whose parameter count does not match the approved
        // template exactly, so an empty list must omit the components key
        // rather than send an empty one.
        ...(bodyParams.length
          ? {
              components: [
                {
                  type: "body",
                  parameters: bodyParams.map((text) => ({ type: "text", text })),
                },
              ],
            }
          : {}),
      },
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`WhatsApp template send failed (${response.status}): ${errorBody}`);
  }

  // Templates go to people who have NOT messaged in 24 hours, which is the case
  // most likely to be accepted and then rejected downstream — a stale number, a
  // recipient who never opted in. The receipt matters more here, not less.
  return readWamid(await response.json().catch(() => null));
}

// ============================================================
// Message templates
//
// A template is the only thing WhatsApp lets a business send to someone who
// has not messaged them in the last 24 hours, and Meta — not this platform —
// decides whether one may be used. So templates are read from Meta rather than
// declared locally: our table is a mirror, and `is_approved` is Meta's answer,
// never ours.
// ============================================================

export interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  category: string | null;
  status: string;
  /** Number of {{n}} placeholders in the body, so a send can supply exactly that many. */
  bodyParamCount: number;
}

function countBodyParams(components: unknown): number {
  if (!Array.isArray(components)) return 0;
  const body = components.find(
    (component) => (component as { type?: string })?.type?.toUpperCase() === "BODY"
  ) as { text?: string } | undefined;
  if (!body?.text) return 0;
  // Distinct placeholders, not occurrences: "{{1}} ... {{1}}" is one parameter,
  // and counting it twice would make every send fail on a count mismatch.
  return new Set(body.text.match(/\{\{\s*\d+\s*\}\}/g) ?? []).size;
}

export async function listMetaTemplates(wabaId: string, accessToken: string = env.metaAccessToken): Promise<MetaTemplate[]> {
  const templates: MetaTemplate[] = [];
  // A staff number's own account is read with that number's own token: the
  // platform's system user has no access to a WhatsApp account another
  // business portfolio owns (Coexistence, 12 Oct 2026).
  let url =
    `https://graph.facebook.com/${env.metaGraphApiVersion}/${wabaId}/message_templates` +
    `?limit=100&access_token=${encodeURIComponent(accessToken)}`;

  // Paged deliberately. Reading only the first page would silently drop
  // templates once the account has more than a hundred, and the symptom would
  // be a template that exists at Meta but never appears in the picker.
  for (let page = 0; page < 20 && url; page++) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Listing templates failed (${response.status}): ${await response.text()}`);
    }
    const payload = (await response.json()) as {
      data?: Array<Record<string, unknown>>;
      paging?: { next?: string };
    };

    for (const row of payload.data ?? []) {
      templates.push({
        id: String(row.id ?? ""),
        name: String(row.name ?? ""),
        language: String(row.language ?? "en"),
        category: row.category ? String(row.category) : null,
        status: String(row.status ?? "UNKNOWN"),
        bodyParamCount: countBodyParams(row.components),
      });
    }

    url = payload.paging?.next ?? "";
  }

  return templates;
}

/** What WhatsApp decided about one template, with its reason when it refused. */
export interface TemplateReview {
  name: string;
  language: string;
  status: string;
  /** Meta's code ("PROMOTIONAL", "INVALID_FORMAT", …); null when none was given. */
  rejectedReason: string | null;
}

/**
 * Every template's review on an account, reasons included (30 Oct 2026).
 *
 * The listing above asks for Meta's default fields, which do not carry
 * `rejected_reason`; Bulk messaging needs it to say WHY a new approved message
 * was refused. Paged the same way, for the same reason.
 */
export async function readTemplateReviews(
  wabaId: string,
  accessToken: string = env.metaAccessToken
): Promise<TemplateReview[]> {
  const reviews: TemplateReview[] = [];
  let url =
    `https://graph.facebook.com/${env.metaGraphApiVersion}/${wabaId}/message_templates` +
    `?fields=name,language,status,rejected_reason&limit=100&access_token=${encodeURIComponent(accessToken)}`;
  for (let page = 0; page < 20 && url; page++) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Reading template reviews failed (${response.status}): ${await response.text()}`);
    }
    const payload = (await response.json()) as {
      data?: Array<Record<string, unknown>>;
      paging?: { next?: string };
    };
    for (const row of payload.data ?? []) {
      const reason = row.rejected_reason ? String(row.rejected_reason) : null;
      reviews.push({
        name: String(row.name ?? ""),
        language: String(row.language ?? "en"),
        status: String(row.status ?? "UNKNOWN"),
        rejectedReason: reason && reason !== "NONE" ? reason : null,
      });
    }
    url = payload.paging?.next ?? "";
  }
  return reviews;
}

export interface TemplateSpec {
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING";
  body: string;
  /** One sample value per placeholder — Meta rejects a parameterised template without them. */
  example: string[];
  /**
   * Quick-reply buttons, by label.
   *
   * Added for one reason: a MARKETING template needs a way to stop it. Meta's
   * policy expects marketing messages to honour opt-out, and on this
   * deployment the quality rating a spam report damages belongs to ONE number
   * that six businesses answer on. A button sends its own label back as an
   * ordinary inbound message, which is what `looksLikeAnOptOut` matches.
   */
  buttons?: string[];
}

export interface CreateTemplateResult {
  name: string;
  ok: boolean;
  id?: string;
  status?: string;
  error?: string;
}

export async function createMetaTemplate(
  wabaId: string,
  spec: TemplateSpec,
  // A staff member's own account is written with that number's own token, for
  // the reason listMetaTemplates reads it with one.
  accessToken: string = env.metaAccessToken
): Promise<CreateTemplateResult> {
  const response = await fetch(
    `https://graph.facebook.com/${env.metaGraphApiVersion}/${wabaId}/message_templates`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: spec.name,
        language: spec.language,
        category: spec.category,
        components: [
          {
            type: "BODY",
            text: spec.body,
            ...(spec.example.length ? { example: { body_text: [spec.example] } } : {}),
          },
          // Omitted entirely when there are none. An empty BUTTONS component is
          // a validation error at Meta rather than a no-op, so the five utility
          // templates already on the account must keep submitting exactly what
          // they submitted before.
          ...(spec.buttons?.length
            ? [
                {
                  type: "BUTTONS",
                  buttons: spec.buttons.map((text) => ({ type: "QUICK_REPLY", text })),
                },
              ]
            : []),
        ],
      }),
    }
  );

  const payload = (await response.json().catch(() => ({}))) as {
    id?: string;
    status?: string;
    error?: { message?: string; error_user_msg?: string };
  };

  if (!response.ok) {
    return {
      name: spec.name,
      ok: false,
      error: payload.error?.error_user_msg ?? payload.error?.message ?? `HTTP ${response.status}`,
    };
  }

  return { name: spec.name, ok: true, id: payload.id, status: payload.status };
}

export interface WabaNumber {
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string;
  qualityRating: string | null;
  /**
   * Meta's registration state: "CONNECTED" once the number can send, otherwise
   * e.g. "PENDING" for one added but not yet code-verified and registered.
   * Optional so older callers that build rows by hand still type-check.
   */
  status?: string | null;
}

/**
 * Every number registered on a WhatsApp Business Account.
 *
 * ============================================================
 * THE ONLY HONEST WAY TO SAY "CONNECTED"
 * ============================================================
 *
 * A staff member typing their mobile number into a settings box has connected
 * nothing. Sending is `POST /{phone_number_id}/messages` against one access
 * token, so a number can only ever send if Meta already holds it on this
 * account — and that is a question with a real answer, asked here rather than
 * assumed.
 *
 * The alternative, storing whatever was typed and finding out at send time, is
 * how a campaign reports "queued" to five hundred people and delivers to none.
 *
 * NOT cached. This is asked when somebody is setting a number up and when a
 * campaign is about to go out; both are rare, and a stale yes is worse than a
 * slow no.
 */
export async function listWabaNumbers(wabaId: string): Promise<WabaNumber[]> {
  const url =
    `https://graph.facebook.com/${env.metaGraphApiVersion}/${wabaId}/phone_numbers` +
    `?fields=id,display_phone_number,verified_name,quality_rating,status&limit=100` +
    `&access_token=${encodeURIComponent(env.metaAccessToken)}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Listing WhatsApp numbers failed (${response.status}): ${await response.text()}`);
  }
  const payload = (await response.json()) as { data?: Array<Record<string, unknown>> };
  return (payload.data ?? []).map((row) => ({
    phoneNumberId: String(row.id ?? ""),
    displayPhoneNumber: String(row.display_phone_number ?? ""),
    verifiedName: String(row.verified_name ?? ""),
    qualityRating: row.quality_rating ? String(row.quality_rating) : null,
    status: row.status ? String(row.status) : null,
  }));
}

// ============================================================
// REGISTERING A DEDICATED NUMBER ON THE COMPANY ACCOUNT
// ============================================================
//
// Four Graph calls take a spare phone line to a number that can send:
// add it to the WABA, have Meta send a code to that phone, check the code, and
// register it for the Cloud API. All four run on the shared system-user token,
// which already manages this WABA — so this path needs NO Tech Provider
// registration and NO Embedded Signup. Those exist to onboard *other*
// businesses' accounts; a number on the platform's own account is just an
// account admin adding a line.

/** The sentence Meta wrote about a failed Graph call, for an owner to act on. */
async function graphFailure(response: Response): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as {
    error?: { message?: string; error_user_msg?: string; error_user_title?: string };
  };
  return (
    data.error?.error_user_msg ||
    data.error?.message ||
    `Meta answered HTTP ${response.status}`
  );
}

async function graphPost(path: string, body: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(`https://graph.facebook.com/${env.metaGraphApiVersion}/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.metaAccessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await graphFailure(response));
  return response.json().catch(() => ({}));
}

/**
 * Add a phone line to the WABA. Returns its new phone_number_id.
 *
 * `verifiedName` is the display name customers see; reusing the business's
 * already-approved name keeps Meta's name review trivial.
 */
export async function addWabaNumber(
  wabaId: string,
  input: { countryCode: string; phoneNumber: string; verifiedName: string }
): Promise<string> {
  const data = (await graphPost(`${wabaId}/phone_numbers`, {
    cc: input.countryCode,
    phone_number: input.phoneNumber,
    verified_name: input.verifiedName,
  })) as { id?: string };
  if (!data.id) throw new Error("Meta added the number but did not return its id.");
  return String(data.id);
}

/** Have Meta send a 6-digit code to the phone itself, by SMS or voice call. */
export async function requestNumberCode(
  phoneNumberId: string,
  method: "SMS" | "VOICE"
): Promise<void> {
  await graphPost(`${phoneNumberId}/request_code`, { code_method: method, language: "en_US" });
}

/** Check the code the owner read off the phone. */
export async function verifyNumberCode(phoneNumberId: string, code: string): Promise<void> {
  await graphPost(`${phoneNumberId}/verify_code`, { code });
}

/**
 * Register the verified number for the Cloud API so it can send and receive.
 *
 * `pin` becomes the number's two-step verification PIN. It is not a secret the
 * platform needs later: the system-user token can set a new one at any time
 * (POST /{phone_number_id} { pin }), so the caller generates it and discards it.
 */
export async function registerNumber(phoneNumberId: string, pin: string): Promise<void> {
  await graphPost(`${phoneNumberId}/register`, { messaging_product: "whatsapp", pin });
}

export interface AccountStanding {
  /** Meta's business verification: "verified", "not_verified", "rejected", "pending". */
  businessVerification: string | null;
  /** Review state of the WhatsApp account itself. */
  accountReview: string | null;
  displayNumber: string;
  /** GREEN / YELLOW / RED — how recipients have been reacting. */
  quality: string | null;
  /** TIER_250, TIER_1K, TIER_10K, TIER_100K, TIER_UNLIMITED. */
  tier: string | null;
  /** How many unique customers this number may start conversations with per day. */
  dailyCustomerLimit: number | null;
}

const TIER_LIMITS: Record<string, number> = {
  TIER_50: 50,
  TIER_250: 250,
  TIER_1K: 1_000,
  TIER_10K: 10_000,
  TIER_100K: 100_000,
};

/** The number in a tier string, or null for unlimited and for anything unrecognised. */
export function tierToDailyLimit(tier: string | null | undefined): number | null {
  if (!tier) return null;
  return TIER_LIMITS[tier.toUpperCase()] ?? null;
}

/**
 * One number's own messaging tier and quality, read with that number's token.
 *
 * readAccountStanding reports the FIRST number on an account; a staff member's
 * own number sits on its own account and has its own tier (22 Oct 2026), so
 * the daily limit and the RED gate ask about the number the campaign actually
 * goes out from. null when Meta does not answer — never read as a pass.
 */
export async function readNumberStanding(
  phoneNumberId: string
): Promise<{ tier: string | null; dailyLimit: number | null; quality: string | null } | null> {
  try {
    const response = await askMeta(
      phoneNumberId,
      `https://graph.facebook.com/${env.metaGraphApiVersion}/${phoneNumberId}?fields=quality_rating,messaging_limit_tier`
    );
    if (!response.ok) return null;
    const json = (await response.json()) as { quality_rating?: string; messaging_limit_tier?: string };
    const tier = json.messaging_limit_tier ? String(json.messaging_limit_tier) : null;
    return { tier, dailyLimit: tierToDailyLimit(tier), quality: json.quality_rating ? String(json.quality_rating) : null };
  } catch {
    return null;
  }
}

/**
 * How this WhatsApp account is actually doing, as Meta sees it.
 *
 * ============================================================
 * NOBODY WAS WATCHING THE THING EVERYTHING DEPENDS ON
 * ============================================================
 *
 * Twenty-three operators watch conversations, knowledge, staff, bookings and
 * jobs. Not one watched whether the NUMBER carrying all six businesses is in
 * good standing — its quality rating, its daily ceiling, or whether the
 * business behind it is verified.
 *
 * Those are the facts that decide whether any of the rest reaches anybody. A
 * number that has slipped to RED is rate-limited by Meta, so the symptom is
 * replies arriving late or not at all, which looks exactly like a platform
 * fault and is not one. And an unverified business is capped at 250 unique
 * customers a day across every business on the number — a ceiling nobody would
 * discover until a campaign quietly stopped delivering partway through.
 *
 * Read from Meta each time rather than cached. It is asked once per sweep.
 */
export async function readAccountStanding(wabaId: string): Promise<AccountStanding | null> {
  const account = await fetch(
    `https://graph.facebook.com/${env.metaGraphApiVersion}/${wabaId}` +
      `?fields=account_review_status,business_verification_status` +
      `&access_token=${encodeURIComponent(env.metaAccessToken)}`
  );
  if (!account.ok) {
    throw new Error(`Reading account standing failed (${account.status}): ${await account.text()}`);
  }
  const accountJson = (await account.json()) as Record<string, unknown>;

  const numbers = await fetch(
    `https://graph.facebook.com/${env.metaGraphApiVersion}/${wabaId}/phone_numbers` +
      `?fields=display_phone_number,quality_rating,messaging_limit_tier` +
      `&access_token=${encodeURIComponent(env.metaAccessToken)}`
  );
  if (!numbers.ok) {
    throw new Error(`Reading number standing failed (${numbers.status}): ${await numbers.text()}`);
  }
  const numbersJson = (await numbers.json()) as { data?: Array<Record<string, unknown>> };
  const first = numbersJson.data?.[0];
  if (!first) return null;

  const tier = first.messaging_limit_tier ? String(first.messaging_limit_tier) : null;
  return {
    businessVerification: accountJson.business_verification_status
      ? String(accountJson.business_verification_status)
      : null,
    accountReview: accountJson.account_review_status ? String(accountJson.account_review_status) : null,
    displayNumber: String(first.display_phone_number ?? ""),
    quality: first.quality_rating ? String(first.quality_rating) : null,
    tier,
    dailyCustomerLimit: tierToDailyLimit(tier),
  };
}

/**
 * Download a file a customer sent, using the token of the number it came in on.
 *
 * Two hops, both authenticated: the media id resolves to a short-lived URL,
 * and that URL only serves the bytes to a request carrying the same token. The
 * id stays valid for about 30 days, after which Meta deletes the file, so an
 * old attachment returns null rather than an error page.
 */
export async function downloadWhatsAppMedia(
  phoneNumberId: string,
  mediaId: string
): Promise<{ bytes: ArrayBuffer; mimeType: string } | null> {
  const meta = await askMeta(phoneNumberId, `https://graph.facebook.com/${env.metaGraphApiVersion}/${mediaId}`);
  if (!meta.ok) {
    logger.warn({ mediaId, status: meta.status }, "Could not resolve a customer's attachment on Meta");
    return null;
  }
  const info = (await meta.json()) as { url?: string; mime_type?: string };
  if (!info.url) return null;
  const file = await askMeta(phoneNumberId, info.url);
  if (!file.ok) {
    logger.warn({ mediaId, status: file.status }, "Could not download a customer's attachment from Meta");
    return null;
  }
  return {
    bytes: await file.arrayBuffer(),
    mimeType: info.mime_type ?? file.headers.get("content-type") ?? "application/octet-stream",
  };
}

/**
 * Ask Meta to send a Coexistence number's app data: its contact book
 * ("smb_app_state_sync") or up to 180 days of its chats ("history").
 *
 * Only possible within 24 hours of connecting, and only once per connection;
 * after that Meta's answer is that the business must disconnect and connect
 * again. Success means the request was accepted, not that history was shared —
 * that arrives, or is refused, by webhook.
 */
export async function requestSmbAppData(
  phoneNumberId: string,
  syncType: "smb_app_state_sync" | "history",
  accessToken?: string
): Promise<{ ok: true; requestId: string | null } | { ok: false; error: string }> {
  try {
    const response = await askMeta(
      phoneNumberId,
      `https://graph.facebook.com/${env.metaGraphApiVersion}/${phoneNumberId}/smb_app_data`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", sync_type: syncType }),
      },
      accessToken
    );
    const payload = (await response.json().catch(() => ({}))) as {
      request_id?: string;
      error?: { message?: string; error_user_msg?: string; code?: number };
    };
    if (!response.ok) {
      const e = payload.error;
      return { ok: false, error: `${e?.code ?? response.status}: ${e?.error_user_msg ?? e?.message ?? "refused"}` };
    }
    return { ok: true, requestId: payload.request_id ?? null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface SendingHealth {
  /** Meta's overall answer: AVAILABLE, LIMITED or BLOCKED. */
  canSend: string;
  /** The first reason a node is BLOCKED, in Meta's words, when it is. */
  problem: { code: number | null; description: string; solution: string | null } | null;
  /**
   * The business portfolio the number's WhatsApp account belongs to — whose
   * card pays for its campaigns (30 Oct 2026). Absent when Meta did not say.
   */
  businessId?: string | null;
  /** The WhatsApp Business Account the number sits on. */
  wabaId?: string | null;
}

/**
 * Whether WhatsApp will let this number send at all, and why not.
 *
 * Asked before a campaign (28 Oct 2026) because Meta ACCEPTS a send from an
 * account it will not bill and refuses it afterwards — 30 of 30 came back
 * 131042, "payment issue", minutes after being queued. `health_status` covers
 * the number, its WhatsApp account, the business and the app, and names the
 * blocking reason, so the refusal can be said before anybody presses send.
 * Separate from readNumberStanding so a field Meta rejects here can never cost
 * the quality rating. null when Meta does not answer.
 */
export async function readSendingHealth(phoneNumberId: string): Promise<SendingHealth | null> {
  try {
    const response = await askMeta(
      phoneNumberId,
      `https://graph.facebook.com/${env.metaGraphApiVersion}/${phoneNumberId}?fields=health_status`
    );
    if (!response.ok) return null;
    const json = (await response.json()) as {
      health_status?: {
        can_send_message?: string;
        entities?: Array<{
          entity_type?: string;
          id?: string;
          can_send_message?: string;
          errors?: Array<{ error_code?: number; error_description?: string; possible_solution?: string }>;
        }>;
      };
    };
    return healthFrom(json.health_status);
  } catch {
    return null;
  }
}

/** Meta's health_status, reduced to what a sender needs. Exported for its test. */
export function healthFrom(
  health:
    | {
        can_send_message?: string;
        entities?: Array<{
          entity_type?: string;
          id?: string;
          can_send_message?: string;
          errors?: Array<{ error_code?: number; error_description?: string; possible_solution?: string }>;
        }>;
      }
    | undefined
): SendingHealth | null {
  if (!health?.can_send_message) return null;
  const blocked = (health.entities ?? []).find((entity) => entity.can_send_message === "BLOCKED" && entity.errors?.length);
  const error = blocked?.errors?.[0];
  const idOf = (type: string) => (health.entities ?? []).find((entity) => entity.entity_type === type)?.id ?? null;
  return {
    canSend: health.can_send_message,
    businessId: idOf("BUSINESS"),
    wabaId: idOf("WABA"),
    problem:
      health.can_send_message === "BLOCKED"
        ? {
            code: typeof error?.error_code === "number" ? error.error_code : null,
            description: error?.error_description?.trim() || "WhatsApp is not letting this number send messages.",
            solution: error?.possible_solution?.trim() || null,
          }
        : null,
  };
}
