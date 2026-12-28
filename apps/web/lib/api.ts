import type {
  Agreement,
  AgreementTemplate,
  AttentionList,
  CustomerDocument,
  DocumentKind,
  TemplateField,
  AuditDays,
  Board,
  BoardDeal,
  BoardUnit,
  LiveListing,
  BusinessSlug,
  CardMove,
  CustomerFilter,
  CustomersPage,
  DeskBoard,
  DeskConflicts,
  DeskFile,
  DeskService,
  LaneId,
  PocketShare,
  DealProposal,
  CapturedLead,
  LeadReport,
  LeadBoard,
  LeadBoardFilter,
  LeadNote,
  LeadStatusChange,
  LeadStatusKey,
  SalesDashboard,
  CalendarEntry,
  CalendarView,
  Label,
  TaskPlan,
  LeadFormFields,
  LeadFormView,
  ProposalOptions,
  Portal,
  PropertyType,
  Purpose,
  ConversationNote,
  ConversationSummary,
  InboxSettings,
  MessageDto,
  Organization,
  OverviewMetrics,
  ScheduledMessageStatus,
  TimelineItem,
  WorkflowAudit,
  LeadSequenceFields,
  PermissionSetFields,
  TeamFields,
  InventoryFields,
  InventoryFile,
  InventoryRaw,
  InventoryRowProblem,
  InventoryUnit,
  OffPlanFields,
  OffPlanProject,
  OffPlanRowProblem,
  OffPlanSheetRaw,
} from "@nexus/shared";
import { leadBoardQuery } from "@nexus/shared";

export type { ConversationNote, InboxSettings, TimelineItem } from "@nexus/shared";
import type { SignedOutReason } from "./return-path";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

/**
 * The business an operator is previewing as staff, if any.
 *
 * Kept in sessionStorage rather than localStorage on purpose: a preview is a
 * thing you are doing right now, not a setting. Closing the tab ends it, so
 * nobody returns tomorrow to a console quietly showing one business and reads it
 * as the whole platform.
 *
 * Read on every request rather than captured once, so exiting the preview takes
 * effect immediately instead of on the next reload.
 */
export const VIEW_AS_KEY = "nexus.viewAs";

export function viewingAs(): string | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage.getItem(VIEW_AS_KEY);
  } catch {
    // Private windows and blocked site data throw on access. No preview is the
    // right answer there -- it fails towards the operator's own view, which is
    // the one they are entitled to.
    return null;
  }
}

export function setViewingAs(slug: string | null): void {
  try {
    if (slug) window.sessionStorage.setItem(VIEW_AS_KEY, slug);
    else window.sessionStorage.removeItem(VIEW_AS_KEY);
  } catch {
    /* nothing to do: the preview simply will not start */
  }
}

/**
 * Where the browser loads a file a customer sent. A plain URL, not a fetch: an
 * <img> or <audio> element requests it itself and carries the session cookie,
 * because the app and the API share a site.
 */
export function attachmentUrl(conversationId: string, messageId: string): string {
  return API_URL + `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/media`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const preview = viewingAs();
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    // The API authenticates browser traffic with the operator session cookie,
    // which a cross-origin fetch omits unless credentials are requested.
    credentials: "include",
    // FormData sets its own Content-Type, and it has to: the header carries a
    // generated multipart boundary the body is split on. Forcing
    // application/json over it produces a request the server parses as an
    // empty form and reports as "attach a file", with the file attached.
    headers: {
      ...(init?.body instanceof FormData
        ? { ...init?.headers }
        : { "Content-Type": "application/json", ...init?.headers }),
      // Sent on EVERY request, including writes. A preview that narrowed reads
      // and left writes at full access would let the owner do something as
      // staff that staff could not do -- and then believe staff could.
      ...(preview ? { "x-nexus-view-as": preview } : {}),
    },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    const ended = sessionEnded(response.status, body);
    if (ended) leaveForSignIn(ended);
    throw new Error(`API ${response.status} on ${path}: ${body}`);
  }
  return response.json() as Promise<T>;
}

/**
 * Whether a refusal means this tab's sign-in has ended (5 Nov 2026): only the
 * API guard's own 401, which says so in `signedOut`. Other routes answer 401
 * for other reasons, and those must not send anybody anywhere.
 */
export function sessionEnded(status: number, body: string): SignedOutReason | null {
  if (status !== 401) return null;
  try {
    const said = (JSON.parse(body) as { signedOut?: unknown }).signedOut;
    return said === "ended" || said === "removed" ? said : null;
  } catch {
    return null;
  }
}

let leaving = false;

/**
 * Take this tab to sign in, and back to this screen afterwards (5 Nov 2026).
 *
 * Agents' tabs sat for hours on "Live updates paused — reconnecting" once their
 * sign-in ran out, polling and being refused, and they read it as WhatsApp
 * disconnecting. By way of sign-out, which clears the cookie: a removed
 * person's is still validly signed, and the front page would render the
 * console from it again. Once per tab, and never from the sign-in itself.
 */
function leaveForSignIn(why: SignedOutReason): void {
  if (leaving || typeof window === "undefined") return;
  const { pathname, search } = window.location;
  if (new URLSearchParams(search).has("signed-out")) return;
  leaving = true;
  // Still here after 10 seconds — a "Leave site?" prompt was cancelled — and
  // the next refusal may try again (review, 5 Nov 2026).
  setTimeout(() => {
    leaving = false;
  }, 10_000);
  const params = new URLSearchParams({ next: pathname + search, "signed-out": why });
  window.location.assign(`/api/auth/logout?${params.toString()}`);
}

let lastAsked = 0;

/**
 * A live feed dropped: does this tab's sign-in still hold? A browser hides why
 * a WebSocket was refused, so the feed asks over HTTP instead — at most every 30
 * seconds — and a refusal there sends the tab to sign in (request, above).
 */
export async function confirmStillSignedIn(): Promise<void> {
  const now = Date.now();
  if (now - lastAsked < 30_000) return;
  lastAsked = now;
  await request("/api/me").catch(() => undefined);
}

/**
 * Turn an API failure into something the operator can act on.
 *
 * `request` throws `API 400 on /path: {"error":"..."}`, which carries the
 * status for a developer and buries the one part written for a person. Several
 * routes go to real trouble over that sentence — "another procedure for this
 * kind of enquiry is already active" is a thing someone can fix in one click —
 * and showing it wrapped in transport detail wastes the effort.
 *
 * Lives here rather than on a page because it was already written twice over on
 * the way to being written a third time. This codebase has paid for two copies
 * of one fact before: the nav rail and the API's operator-only list drifted
 * apart precisely because nothing connected them.
 */
export function readableError(err: unknown, whenUnreachable?: string): string {
  const raw = err instanceof Error ? err.message : String(err);

  // 401 IS DECIDED BEFORE THE SERVER'S OWN WORDS, and it is the only status
  // that is. Auth middleware answers "Unauthorized" -- correct, terse, and
  // useless to the person reading it, who needs to know their session lapsed
  // and that signing in again fixes it. Every other status carries a message
  // somebody wrote about the actual request, so there the server wins.
  //
  // FOUND BY DRIVING THE SCREEN, not by the unit test above it. That test
  // passed an EMPTY body with the 401, so the branch order never came up, and
  // the deck went on showing a bare "Unauthorized" while the suite was green.
  if (/API 401 on /.test(raw)) return "Your session expired. Sign in again.";

  // The API's own sentence, when it wrote one. Several routes go to real
  // trouble over these and they are the best answer available.
  //
  // Read as JSON, not by pattern (audit, 4 Nov 2026): when the sentence carried
  // Meta's reason nested inside it, the pattern stopped at the first escaped
  // quote and the person read "the platform had a problem" instead of why.
  // Plain JavaScript on purpose, with balanced braces: a test lifts this body
  // out by counting braces and runs it through new Function.
  let said = "";
  try {
    const body = /\{[\s\S]*\}$/.exec(raw);
    const error = body ? JSON.parse(body[0]).error : null;
    if (typeof error === "string") said = error.trim();
  } catch {
    said = "";
  }
  if (said) {
    // Meta's reason nested in the sentence ("Instagram send failed (400): {…}").
    const nested = /^(.*?)\s*\(\d{3}\):\s*(\{[\s\S]*\})\s*$/.exec(said);
    if (nested) {
      try {
        const inner = JSON.parse(nested[2]).error;
        const reason = inner && (inner.error_user_msg || inner.message);
        if (typeof reason === "string" && reason.trim()) return `${nested[1]}: ${reason.trim()}`;
      } catch {
        // Not JSON after all: the sentence as written is still the best answer.
      }
    }
    return said;
  }
  const match = /\{"error":"([^"]+)"\}/.exec(raw);
  if (match) return match[1];

  // A STATUS WE REACHED IS NOT A CONNECTION PROBLEM. Falling through to "check
  // the connection" for a 403 sends somebody to reboot their router over a
  // permissions error. The status is the one part of `request`'s message that
  // always carries meaning, so it is read before anything is guessed.
  const status = /API (\d{3}) on /.exec(raw);
  if (status) {
    const code = Number(status[1]);
    // 401 is handled above, before the server's own wording, because the
    // server's wording for it is always "Unauthorized".
    if (code === 403) return "Your account cannot see this. Ask an admin to give you access.";
    if (code === 404) return "That is not there any more. It may have been removed while this page was open.";
    if (code === 409) return "Something changed while you were looking at it. Reload and try again.";
    if (code === 429) return "Too many requests just now. Wait a moment and try again.";
    if (code >= 500) return "The platform had a problem with that. It has been logged — try again shortly.";
    return "The platform refused that request.";
  }

  // fetch() rejects with a bare TypeError when it cannot reach the host at all:
  // no status, no body, and a message ("Failed to fetch", "NetworkError when
  // attempting to fetch resource") that differs per browser and means nothing
  // to the person reading it. This is the only branch where the connection is
  // genuinely the thing to check.
  //
  // `whenUnreachable` OVERRIDES ONLY HERE, and that placement is the whole
  // point. A caller knows which action it was attempting; it does not know
  // better than the server why the server refused, so a caller-supplied
  // sentence must never outrank the API's own or a status we actually reached.
  //
  // It earns its place where one error slot serves several actions. The
  // follow-ups pane has a save and a close sharing one line, and "could not
  // reach the platform" leaves the reader guessing which of the two they have
  // just lost. Where a screen has one action, positional context already says
  // it and this argument should be left off.
  return whenUnreachable ?? "Could not reach the platform. Check the connection and try again.";
}

export function getOrganizations(): Promise<{ organizations: Organization[] }> {
  return request("/api/organizations");
}

export function getOverview(): Promise<{ metrics: OverviewMetrics }> {
  return request("/api/metrics/overview");
}

/**
 * Whether the background half of the platform is alive — the sweeps that answer
 * waiting customers, the sends, the daily jobs. `/health/jobs` sits at the API
 * root (not under /api) and needs no session; `request` still prefixes the API
 * origin, which is all this needs. The shape mirrors the endpoint in index.ts:
 * `ok` already folds in stalled jobs, failing/backed-up queues, and an
 * unreadable queue layer, so the strip trusts it rather than recomputing.
 */
export interface JobsHealth {
  ok: boolean;
  stalled: string[];
  failing: string[];
  backedUp: string[];
  queuesUnreadable: boolean;
  jobs: { job: string; lastRunFailed: boolean; stalled: boolean; runs: number; failures: number }[];
  queues: { queue: string; waiting: number; active: number; failed: number; failing: boolean; backedUp: boolean }[];
}

export function getJobsHealth(): Promise<JobsHealth> {
  return request("/health/jobs");
}

/** A business's saved replies — the composer's canned-response library. */
export interface QuickReply {
  id: string;
  title: string;
  body: string;
  createdBy: string | null;
  createdAt: string;
}

export function getQuickReplies(orgSlug: BusinessSlug): Promise<{ quickReplies: QuickReply[] }> {
  return request(`/api/organizations/${orgSlug}/quick-replies`);
}

export function createQuickReply(
  orgSlug: BusinessSlug,
  title: string,
  body: string
): Promise<{ quickReply: QuickReply }> {
  return request(`/api/organizations/${orgSlug}/quick-replies`, {
    method: "POST",
    body: JSON.stringify({ title, body }),
  });
}

export function deleteQuickReply(orgSlug: BusinessSlug, id: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${orgSlug}/quick-replies/${id}`, { method: "DELETE" });
}

/**
 * The business's chats. `include` is a chat to list even when it is empty —
 * the one a link points at, so a brand-new customer's chat still opens.
 */
export function getConversations(
  orgSlug: BusinessSlug,
  include?: string | null,
  /** How many of the newest to list; `more` says whether the business has others. */
  limit = 500
): Promise<{ conversations: ConversationSummary[]; more?: boolean }> {
  // Both addresses written out whole, so the reachability check reads the path.
  return include
    ? request(`/api/organizations/${orgSlug}/conversations?with=${encodeURIComponent(include)}&limit=${limit}`)
    : request(`/api/organizations/${orgSlug}/conversations?limit=${limit}`);
}

/** Where a messaging channel stands — mirrors the API's ChannelStatus. */
export type ChannelState = "live" | "needs-setup" | "awaiting-approval";
export interface ChannelStatus {
  channel: string;
  label: string;
  state: ChannelState;
  summary: string;
  requirements: string[];
  canSend: boolean;
}

/** Every channel's standing; for one business (its staff's WhatsApp) when given (20 Dec 2026). */
export function getChannels(business?: string | null): Promise<{ channels: ChannelStatus[] }> {
  return request(`/api/channels${business ? `?business=${encodeURIComponent(business)}` : ""}`);
}

/** The WhatsApp number a business's own AI answers on (28 Dec 2026). */
export interface AiNumber {
  business: string;
  number: string | null;
  connectedAt: string | null;
  paused: boolean;
  problem: string | null;
  agentOn: boolean;
}

export function getAiNumbers(): Promise<{
  signup: { configured: boolean; appId: string; configId: string; graphVersion: string };
  numbers: AiNumber[];
}> {
  return request(`/api/channels/ai-numbers`);
}

export function connectAiNumber(
  business: string,
  signup: { code: string; wabaId?: string; phoneNumberId?: string }
): Promise<{ ok: true; number: string }> {
  return request(`/api/channels/ai-numbers`, { method: "POST", body: JSON.stringify({ business, ...signup }) });
}

export function pauseAiNumber(business: string, paused: boolean): Promise<{ ok: true }> {
  return request(`/api/channels/ai-numbers/${encodeURIComponent(business)}`, { method: "PATCH", body: JSON.stringify({ paused }) });
}

export function disconnectAiNumber(business: string): Promise<{ ok: true }> {
  return request(`/api/channels/ai-numbers/${encodeURIComponent(business)}`, { method: "DELETE" });
}

/** A mailbox connected for a whole business (not a staff member's own). */
export interface BusinessMailbox {
  business: string;
  email: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  connectedAt: string;
  broughtIn: SocialConnection["broughtIn"];
}

export function getBusinessMailboxes(): Promise<{ mailboxes: BusinessMailbox[] }> {
  return request(`/api/channels/mailboxes`);
}

export function connectBusinessMailbox(input: {
  business: string;
  email: string;
  password: string;
}): Promise<{ ok: true; business: string; email: string }> {
  return request(`/api/channels/mailboxes`, { method: "POST", body: JSON.stringify(input) });
}

export function disconnectBusinessMailbox(business: string): Promise<{ ok: boolean }> {
  return request(`/api/channels/mailboxes/${encodeURIComponent(business)}`, { method: "DELETE" });
}

/**
 * A thread: its latest messages, plus what HAPPENED to it (assignments,
 * resolves, handoffs, logged calls) as one-line timeline items to merge in by time.
 * With `before`, the page just before that message; `older` says there is more.
 */
export function getMessages(
  conversationId: string,
  before?: string | null
): Promise<{ messages: MessageDto[]; timeline?: TimelineItem[]; older?: boolean }> {
  return before
    ? request(`/api/conversations/${conversationId}/messages?before=${encodeURIComponent(before)}`)
    : request(`/api/conversations/${conversationId}/messages`);
}

/** "I have seen this thread" — clears its unread count for the current person. */
export function markConversationRead(conversationId: string): Promise<{ ok: true }> {
  return request(`/api/conversations/${conversationId}/read`, { method: "POST" });
}

/** Mark this chat's sender as not a customer (a platform, a pitch) and close it. */
export function markNotACustomer(conversationId: string): Promise<{ ok: true }> {
  return request(`/api/conversations/${conversationId}/not-a-customer`, { method: "POST" });
}

/** The undo: the sender counts as a customer again. */
export function unmarkNotACustomer(conversationId: string): Promise<{ ok: true }> {
  return request(`/api/conversations/${conversationId}/not-a-customer`, { method: "DELETE" });
}

/** Put a chat aside until a time (Focus workspace, 24 Oct 2026). */
export function snoozeConversation(conversationId: string, until: string): Promise<{ ok: true; snoozedUntil: string }> {
  return request(`/api/conversations/${conversationId}/snooze`, { method: "POST", body: JSON.stringify({ until }) });
}

/** Bring a snoozed chat back now. */
export function wakeConversation(conversationId: string): Promise<{ ok: true }> {
  return request(`/api/conversations/${conversationId}/snooze`, { method: "DELETE" });
}

/** Resolve a conversation, or open it again. */
export function setConversationStatus(
  conversationId: string,
  status: "resolved" | "open"
): Promise<{ status: "resolved" | "open" }> {
  return request(`/api/conversations/${conversationId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

/** The internal notes on a conversation, newest first. Never sent to the customer. */
export function getConversationNotes(conversationId: string): Promise<{ notes: ConversationNote[] }> {
  return request(`/api/conversations/${conversationId}/notes`);
}

export function addConversationNote(conversationId: string, body: string): Promise<{ note: ConversationNote }> {
  return request(`/api/conversations/${conversationId}/notes`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
}

export function deleteConversationNote(conversationId: string, noteId: string): Promise<{ ok: true }> {
  return request(`/api/conversations/${conversationId}/notes/${noteId}`, { method: "DELETE" });
}

/** A business's pipeline stages and reply-time target. */
export function getInboxSettings(orgSlug: BusinessSlug): Promise<{ settings: InboxSettings }> {
  return request(`/api/organizations/${orgSlug}/inbox-settings`);
}

/** Owner only. null resets a setting to its default. */
export function updateInboxSettings(
  orgSlug: BusinessSlug,
  patch: { stages?: string[] | null; slaMinutes?: number | null; autoAssign?: boolean }
): Promise<{ settings: InboxSettings }> {
  return request(`/api/organizations/${orgSlug}/inbox-settings`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

/** How a conversation has changed hands between the agent and a person. */
export interface CustodyEvent {
  /** true = a person took it; false = it went back to the agent. */
  held: boolean;
  reason:
    | "agent_escalated"
    | "human_replied"
    | "taken_by_employee"
    | "manual_toggle"
    | "stale_release";
  /** Session subject or employee id. Null when the platform acted on its own. */
  actor: string | null;
  createdAt: string;
}

/**
 * Fetched on demand, not with the messages.
 *
 * `predatesRecording` distinguishes "this conversation has never changed hands"
 * from "it changed hands before anything was recording", which are opposite
 * news. Migration 062 deliberately backfills nothing, so for older
 * conversations the honest answer is that nobody knows.
 */
export function getCustody(
  conversationId: string
): Promise<{ events: CustodyEvent[]; predatesRecording: boolean }> {
  return request(`/api/conversations/${conversationId}/custody`);
}

export function sendMessage(conversationId: string, text: string): Promise<{ message: MessageDto }> {
  return request(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

// ============================================================
// Team
// ============================================================

export interface TeamMember {
  id: string;
  employeeCode: string;
  fullName: string;
  /** Their business's admin (migration 119, 8 Dec 2026); on the owner's Team list only. */
  businessAdmin?: boolean;
  /** On a business admin's Team list only: this person has never had a sign-in code, and theirs is the admin's to give. */
  canGiveFirstCode?: boolean;
  /** Set when this record is an admin's seat (migration 108). */
  adminId?: string | null;
  email?: string | null;
  jobTitle?: string | null;
  whatsappNumber?: string | null;
  /** The Meta phone_number_id of this person's own dedicated number, if any. */
  whatsappPhoneNumberId?: string | null;
  twinEnabled: boolean;
  isActive: boolean;
  whatsappReady: boolean;
  presence: { status: string; source: string; shouldTwinRespond: boolean };
  timezone: string;
  /**
   * When they last SIGNED IN, and what from. Both null means never.
   *
   * Separate from presence, which is about right now. This answers "is this
   * account being used, and was it them" -- the question an owner asks when a
   * person has left or an access code may have been shared.
   */
  lastLoginAt: string | null;
  lastLoginDevice: string | null;
  workingHours: WeeklySchedule;
  breakSchedule: WeeklySchedule;
  /**
   * Hours a week the rota covers, computed server-side.
   *
   * Zero means the person is NOT bookable and will not be offered for
   * escalation. That is deliberate behaviour, not a bug — but it was invisible
   * on this screen for the whole life of the employee layer, so it is now a
   * value the UI can show rather than a consequence somebody discovers later.
   */
  weeklyHours: number;
  /** What this person self-reported on their own deck — read-only to the owner. */
  socialAccounts: SocialAccount[];
}

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export interface TimeWindow {
  start: string;
  end: string;
}
export type WeeklySchedule = Partial<Record<Weekday, TimeWindow[]>>;

/**
 * Save an employee's rota.
 *
 * Rejects with the day and window named when a time is malformed, rather than
 * storing jsonb that reads back as "never working". Returns the recomputed
 * weekly hours so the caller can show what was actually stored.
 */
export function saveSchedule(
  orgSlug: BusinessSlug,
  employeeId: string,
  input: { workingHours?: WeeklySchedule; breakSchedule?: WeeklySchedule; timezone?: string }
): Promise<{ employee: TeamMember; weeklyHours: number; presence: TeamMember["presence"] }> {
  return request(`/api/organizations/${orgSlug}/employees/${employeeId}/schedule`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export interface MySchedule {
  workingHours: WeeklySchedule;
  weeklyHours: number;
  timezone: string;
}

/** The signed-in staff member's OWN rota. Keyed off the session, not an id. */
export function getMySchedule(): Promise<MySchedule> {
  return request("/api/my/schedule");
}

/**
 * Set your own working hours. The server validates and returns the recomputed
 * weekly total, so the panel can say "0 hours — you are off-shift" the moment
 * that becomes true rather than leaving it to be discovered later.
 */
export function saveMySchedule(
  workingHours: WeeklySchedule
): Promise<{ workingHours: WeeklySchedule; weeklyHours: number }> {
  return request("/api/my/schedule", {
    method: "PATCH",
    body: JSON.stringify({ workingHours }),
  });
}

export interface SocialAccount {
  platform: string;
  label: string;
  url: string;
}

/** The signed-in staff member's OWN self-reported social accounts. */
export function getMySocialAccounts(): Promise<{ accounts: SocialAccount[] }> {
  return request("/api/my/social-accounts");
}

export function saveMySocialAccounts(
  accounts: SocialAccount[]
): Promise<{ accounts: SocialAccount[] }> {
  return request("/api/my/social-accounts", {
    method: "PATCH",
    body: JSON.stringify({ accounts }),
  });
}

export interface WabaNumberRow {
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string;
  qualityRating: string | null;
  /** Registered and able to send; false for one added but not yet code-verified. */
  ready: boolean;
  isShared: boolean;
  assignedTo: { id: string; name: string } | null;
}

/**
 * Add a spare phone line to the business's WhatsApp account; Meta then sends a
 * 6-digit code to that phone (owner-only). Finish with verifyWhatsAppNumber.
 */
export function addWhatsAppNumber(
  slug: BusinessSlug,
  input: { countryCode: string; number: string; displayName?: string; method: "SMS" | "VOICE" }
): Promise<{ phoneNumberId: string; displayPhoneNumber: string; method: "SMS" | "VOICE" }> {
  return request(`/api/organizations/${slug}/whatsapp-numbers`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Ask Meta to send the code again, by SMS or voice call. */
export function resendWhatsAppNumberCode(
  slug: BusinessSlug,
  phoneNumberId: string,
  method: "SMS" | "VOICE"
): Promise<{ ok: true; method: "SMS" | "VOICE" }> {
  return request(`/api/organizations/${slug}/whatsapp-numbers/${phoneNumberId}/code`, {
    method: "POST",
    body: JSON.stringify({ method }),
  });
}

/** Check the code, register the number, and (with employeeId) hand it to that person. */
export function verifyWhatsAppNumber(
  slug: BusinessSlug,
  phoneNumberId: string,
  code: string,
  employeeId?: string
): Promise<{ ok: true; phoneNumberId: string; employee?: TeamMember }> {
  return request(`/api/organizations/${slug}/whatsapp-numbers/${phoneNumberId}/verify`, {
    method: "POST",
    body: JSON.stringify({ code, employeeId }),
  });
}

/** The numbers on a business's WhatsApp account, and whose each one is (owner-only). */
export function getWhatsAppNumbers(slug: BusinessSlug): Promise<{ numbers: WabaNumberRow[] }> {
  return request(`/api/organizations/${slug}/whatsapp-numbers`);
}

/** Give a staff member one of the account's numbers, or clear it (phoneNumberId null). */
export function assignWhatsAppNumber(
  slug: BusinessSlug,
  employeeId: string,
  phoneNumberId: string | null
): Promise<{ employee: TeamMember }> {
  return request(`/api/organizations/${slug}/employees/${employeeId}/whatsapp-number`, {
    method: "PATCH",
    body: JSON.stringify({ phoneNumberId }),
  });
}

/** A business's own social accounts. Read by anyone in the business; set by the owner. */
export function getBusinessSocialAccounts(slug: BusinessSlug): Promise<{ accounts: SocialAccount[] }> {
  return request(`/api/organizations/${slug}/social-accounts`);
}

export function saveBusinessSocialAccounts(
  slug: BusinessSlug,
  accounts: SocialAccount[]
): Promise<{ accounts: SocialAccount[] }> {
  return request(`/api/organizations/${slug}/social-accounts`, {
    method: "PATCH",
    body: JSON.stringify({ accounts }),
  });
}

export interface DirectContact {
  url: string;
  message: string;
  sendingAs: string | null;
}

export interface AssignedConversation {
  conversationId: string;
  contactWaId: string;
  contactName: string | null;
  lastMessagePreview: string | null;
  lastMessageAt: string | null;
  isHumanHandoff: boolean;
  businessName: string;
  businessSlug: string;
  /** whatsapp, email, instagram or facebook — what "reach them" means. */
  channel: string;
  directContact: DirectContact | null;
}

export function getTeam(orgSlug: BusinessSlug): Promise<{ employees: TeamMember[] }> {
  return request(`/api/organizations/${orgSlug}/employees`);
}

export function addTeamMember(
  orgSlug: BusinessSlug,
  input: { fullName: string; jobTitle?: string; email?: string; whatsappNumber?: string }
): Promise<{ employee: TeamMember }> {
  return request(`/api/organizations/${orgSlug}/employees`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function removeTeamMember(orgSlug: BusinessSlug, employeeId: string): Promise<{ deactivated: boolean }> {
  return request(`/api/organizations/${orgSlug}/employees/${employeeId}`, { method: "DELETE" });
}

/** Someone taken off the rota — nothing of theirs was deleted (29 Oct 2026). */
export interface RemovedTeamMember {
  id: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  removedAt: string;
  /** Who clicked Remove, when it was recorded (from 30 Oct 2026). */
  removedBy?: string | null;
}

export function getRemovedTeamMembers(orgSlug: BusinessSlug): Promise<{ employees: RemovedTeamMember[] }> {
  return request(`/api/organizations/${orgSlug}/employees-removed`);
}

export function restoreTeamMember(orgSlug: BusinessSlug, employeeId: string): Promise<{ restored: boolean }> {
  return request(`/api/organizations/${orgSlug}/employees/${employeeId}/restore`, { method: "POST" });
}

/**
 * Issue a sign-in code for an employee.
 *
 * The code comes back exactly once and is never readable again — reissuing is
 * the whole recovery story, and it invalidates the previous code in the same
 * write.
 */
export function issueAccessCode(
  orgSlug: BusinessSlug,
  employeeId: string
): Promise<{ accessCode: string; signInAs: string; employee: { fullName: string } }> {
  return request(`/api/organizations/${orgSlug}/employees/${employeeId}/access-code`, {
    method: "POST",
  });
}

export interface EmployeeLead {
  assessmentId: string;
  contactWaId: string;
  contactName: string | null;
  note: string | null;
  score: number;
  priority: string;
  category: string;
  createdAt: string;
  employeeName: string | null;
  /** What a person said it turned out to be. Null until somebody says. */
  label: { worthAttention: boolean; outcome: string | null; labelledBy: string } | null;
}

/**
 * How the lead scorer has actually been doing.
 *
 * Two numbers rather than one, because the scorer fails in two directions
 * that are not equally bad: a false alarm costs somebody a minute, a miss
 * costs the business the lead. Either is null until enough leads have been
 * marked for it to mean anything, and `blockedBecause` says which and how many
 * short.
 */
export interface ScorerAccuracy {
  labelled: number;
  falseAlarmRate: number | null;
  missRate: number | null;
  loudCount: number;
  quietCount: number;
  blockedBecause: string | null;
}

export function labelLead(
  orgSlug: BusinessSlug,
  assessmentId: string,
  input: { worthAttention: boolean; outcome?: string | null; note?: string }
): Promise<{ accuracy: ScorerAccuracy }> {
  return request(`/api/organizations/${orgSlug}/leads/${assessmentId}/label`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

/**
 * Log a lead won on an employee's own WhatsApp.
 *
 * Follow-up happens on personal phones, so without this the pipeline only ever
 * showed what arrived on the shared number.
 */
export function captureLead(
  orgSlug: BusinessSlug,
  input: { employeeId: string; whatsappNumber: string; contactName?: string; note: string }
): Promise<{ lead: EmployeeLead & { isNewContact: boolean } }> {
  return request(`/api/organizations/${orgSlug}/leads`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getEmployeeLeads(
  orgSlug: BusinessSlug,
  employeeId?: string
): Promise<{ leads: EmployeeLead[]; accuracy: ScorerAccuracy }> {
  const q = employeeId ? `?employeeId=${encodeURIComponent(employeeId)}` : "";
  return request(`/api/organizations/${orgSlug}/leads${q}`);
}

export function getAssignedConversations(
  orgSlug: BusinessSlug,
  employeeId: string
): Promise<{ conversations: AssignedConversation[] }> {
  return request(`/api/organizations/${orgSlug}/employees/${employeeId}/conversations`);
}

export function assignConversation(
  conversationId: string,
  employeeId: string | null
): Promise<{ conversationId: string; employeeId: string | null }> {
  return request(`/api/conversations/${conversationId}/assign`, {
    method: "POST",
    body: JSON.stringify({ employeeId }),
  });
}

/**
 * Hand a customer to an employee's personal WhatsApp.
 *
 * Returns the link AND pauses the AI on the platform number — the pause is the
 * reason this is a request rather than a URL the browser could assemble itself.
 */
export interface HandoverBrief {
  summary: string | null;
  unavailableReason: string | null;
  turnsConsidered: number;
  /**
   * What was promised and is still outstanding — structured, never passed
   * through the summariser. A model asked to summarise turns "call back
   * Tuesday 4pm, owed by Ivan" into "we said we'd get back to them", losing
   * the two parts anyone can act on. Present even when the summary failed.
   */
  openFollowUps: Array<{
    title: string;
    dueAt: string | null;
    isOverdue: boolean;
    owner: string | null;
  }>;
  /**
   * The follow-up lookup FAILED, as distinct from finding nothing.
   *
   * An empty list and a failed query used to be the same value, and the panel
   * below simply rendered nothing for both — so a colleague read "no
   * commitments" off a query that never answered.
   */
  followUpsUnavailable: boolean;
}

export function takeToOwnWhatsApp(
  conversationId: string,
  employeeId: string
): Promise<DirectContact & { aiPaused: boolean; brief?: HandoverBrief }> {
  return request(`/api/conversations/${conversationId}/direct-contact`, {
    method: "POST",
    body: JSON.stringify({ employeeId }),
  });
}

export function setHandoff(
  conversationId: string,
  isHumanHandoff: boolean
): Promise<{ isHumanHandoff: boolean }> {
  return request(`/api/conversations/${conversationId}/handoff`, {
    method: "PATCH",
    body: JSON.stringify({ isHumanHandoff }),
  });
}

/** Replace the labels on a conversation. Returns the normalised set the server kept. */
export function setConversationTags(
  conversationId: string,
  tags: string[]
): Promise<{ tags: string[] }> {
  return request(`/api/conversations/${conversationId}/tags`, {
    method: "PATCH",
    body: JSON.stringify({ tags }),
  });
}

/** Everything the contact/details panel shows for one conversation. */
export interface ConversationDetails {
  conversationId: string;
  contactId: string;
  contactName: string | null;
  /** Null for a contact reached on a channel with no phone (Messenger, Instagram, email). */
  contactWaId: string | null;
  firstSeenAt: string | null;
  assignedEmployeeId: string | null;
  assignedEmployeeName: string | null;
  optedOut: boolean;
  leadStage: string | null;
  leadPriority: string | null;
  leadScore: number | null;
  notes: string | null;
  customFields: Record<string, string>;
  leadSource: string | null;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  channel: string;
  status: "open" | "pending" | "resolved" | "closed";
}

/** A staff member referenced by the panel — id plus a display name. */
export interface StaffRef {
  id: string;
  name: string;
}

export function getConversationDetails(
  conversationId: string
): Promise<{
  details: ConversationDetails;
  collaborators: StaffRef[];
  team: StaffRef[];
  /** The staff this thread can be ASSIGNED to — the serving business's active
   *  team, which is the exact set POST /assign accepts (see the details route). */
  assignableTeam: StaffRef[];
  /** The business serving this chat, so a link that names only the chat opens in it. */
  servingSlug: string | null;
}> {
  return request(`/api/conversations/${conversationId}/details`);
}

/** Replace the extra staff on a thread. Returns the resolved collaborators. */
export function setConversationCollaborators(
  conversationId: string,
  employeeIds: string[]
): Promise<{ collaborators: StaffRef[] }> {
  return request(`/api/conversations/${conversationId}/collaborators`, {
    method: "PATCH",
    body: JSON.stringify({ employeeIds }),
  });
}

/** Ask the AI to draft the next reply from the conversation so far. Never sends. */
export type DraftStyle = "shorter" | "friendlier" | "formal" | "arabic";

export function suggestReply(conversationId: string, style?: DraftStyle): Promise<{ suggestion: string }> {
  return request(`/api/conversations/${conversationId}/suggest`, {
    method: "POST",
    body: JSON.stringify(style ? { style } : {}),
  });
}

/** Fix the spelling and grammar of a draft without changing what it says. */
export function polishText(conversationId: string, text: string): Promise<{ text: string }> {
  return request(`/api/conversations/${conversationId}/polish`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

/** The thread in five bullet lines, for whoever picks it up next. Never stored. */
export function summarizeConversation(
  conversationId: string
): Promise<{ summary: string; messageCount: number }> {
  return request(`/api/conversations/${conversationId}/summary`, { method: "POST" });
}

/** A reply written now to send later. */
export interface ScheduledMessage {
  id: string;
  conversationId: string;
  body: string;
  sendAt: string;
  status: ScheduledMessageStatus;
  createdBy: string | null;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}

export function getScheduledMessages(
  conversationId: string
): Promise<{ scheduled: ScheduledMessage[]; failed?: ScheduledMessage[]; timeZone?: string }> {
  return request(`/api/conversations/${conversationId}/scheduled`);
}

export function scheduleMessage(
  conversationId: string,
  body: string,
  sendAt: string
): Promise<{ scheduled: ScheduledMessage }> {
  return request(`/api/conversations/${conversationId}/scheduled`, {
    method: "POST",
    body: JSON.stringify({ body, sendAt }),
  });
}

export function cancelScheduledMessage(
  conversationId: string,
  scheduledId: string
): Promise<{ ok: boolean }> {
  return request(`/api/conversations/${conversationId}/scheduled/${scheduledId}`, {
    method: "DELETE",
  });
}

/** A logged phone call — a fact about a call that happened, not a message. */
export type CallDirection = "inbound" | "outbound";
export type CallOutcome = "answered" | "no-answer" | "voicemail" | "busy" | "failed";

export interface CallLog {
  id: string;
  conversationId: string | null;
  contactId: string | null;
  direction: CallDirection;
  outcome: CallOutcome;
  durationSeconds: number | null;
  notes: string | null;
  loggedBy: string | null;
  occurredAt: string;
  createdAt: string;
}

export function getCallLogs(conversationId: string): Promise<{ calls: CallLog[] }> {
  return request(`/api/conversations/${conversationId}/calls`);
}

export function logCall(
  conversationId: string,
  input: {
    direction: CallDirection;
    outcome: CallOutcome;
    durationSeconds?: number | null;
    notes?: string | null;
    occurredAt?: string;
  }
): Promise<{ call: CallLog }> {
  return request(`/api/conversations/${conversationId}/calls`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function deleteCallLog(
  conversationId: string,
  callId: string
): Promise<{ ok: boolean }> {
  return request(`/api/conversations/${conversationId}/calls/${callId}`, {
    method: "DELETE",
  });
}

export function updateConversationDetails(
  conversationId: string,
  patch: {
    leadStage?: string | null;
    notes?: string | null;
    customFields?: Record<string, string>;
    leadSource?: string | null;
  }
): Promise<{ details: ConversationDetails }> {
  return request(`/api/conversations/${conversationId}/details`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export interface EmployeeActivity {
  employeeId: string;
  fullName: string;
  jobTitle: string | null;
  organizationSlug: string;
  organizationName: string;
  isActive: boolean;
  hasSignIn: boolean;
  lastLoginAt: string | null;
  assignedConversations: number;
  handoffs: number;
  leadsLogged: number;
  bestLeadScore: number | null;
  lastLeadAt: string | null;
  lastActiveAt: string | null;
}

export interface ActivityEvent {
  at: string;
  employeeName: string | null;
  organizationSlug: string;
  kind: "lead" | "handoff";
  detail: string;
  score: number | null;
}

/** Operator-only: what every employee across every business has been doing. */
/** Staff work (admin only): each staff member's chats, replies and activity. */
export interface StaffWorkPerson {
  employeeId: string;
  fullName: string;
  jobTitle: string | null;
  businessSlug: BusinessSlug;
  businessName: string;
  whatsappNumber: string | null;
  whatsappQuality: string | null;
  connections: string[];
  chats: number;
  chatsByChannel: Record<string, number>;
  waiting: number;
  oldestWaitingAt: string | null;
  repliesToday: number;
  repliesWeek: number;
  openTasks: number;
  overdueTasks: number;
  upcomingBookings: number;
  campaigns30d: number;
  pausedCampaigns: number;
  lastActiveAt: string | null;
  status: "online" | "away" | "never-signed-in";
}

export interface StaffWorkAttention {
  waitingLong: Array<{ conversationId: string; contactName: string | null; employeeName: string; businessSlug: BusinessSlug; since: string }>;
  waitingLongTotal: number;
  /** The six longest waits of any length, oldest first; and how many wait in all. */
  oldestWaiting: Array<{ conversationId: string; contactName: string | null; employeeName: string | null; businessSlug: BusinessSlug; businessName: string; since: string }>;
  waitingTotal: number;
  unowned: Array<{ businessSlug: BusinessSlug; businessName: string; count: number }>;
  staffWithoutNumber: number;
  pausedCampaigns: number;
}

export function getStaffWork(business?: BusinessSlug | ""): Promise<{ people: StaffWorkPerson[]; attention: StaffWorkAttention }> {
  return request(`/api/activity/staff-work${business ? `?business=${business}` : ""}`);
}

export interface StaffConversation {
  id: string;
  businessSlug: BusinessSlug;
  contactName: string | null;
  contactWaId: string | null;
  channel: string;
  status: string;
  lastDirection: string | null;
  lastAt: string | null;
  lastBody: string | null;
  waiting: boolean;
  /** Somebody selling to us: labelled, never counted as a customer waiting. */
  pitch: boolean;
}

export interface StaffTimelineItem {
  kind: "reply" | "note" | "event" | "task" | "booking" | "campaign" | "connected";
  what: string;
  at: string;
  conversationId: string | null;
}

export function getStaffMemberWork(
  employeeId: string
): Promise<{ conversations: StaffConversation[]; timeline: StaffTimelineItem[] }> {
  return request(`/api/activity/staff-work/${employeeId}`);
}

export function getActivity(
  orgSlug?: BusinessSlug
): Promise<{ employees: EmployeeActivity[]; events: ActivityEvent[] }> {
  return request(`/api/activity${orgSlug ? `?business=${orgSlug}` : ""}`);
}

/** How fast each person answers a waiting customer. See packages/db/src/response-times.ts. */
export interface StaffResponseTime {
  staffId: string | null;
  name: string;
  organizationName: string | null;
  repliesSent: number;
  responses: number;
  medianSeconds: number | null;
  averageSeconds: number | null;
  withinTarget: number;
  slowestSeconds: number | null;
}

export function getResponseTimes(
  days: 7 | 30 | 90,
  orgSlug?: BusinessSlug
): Promise<{ staff: StaffResponseTime[]; days: number; targetMinutes: number }> {
  const qs = new URLSearchParams({ days: String(days) });
  if (orgSlug) qs.set("business", orgSlug);
  return request(`/api/activity/response-times?${qs.toString()}`);
}

/**
 * `attribution` is decided by the server, never by reading the name here.
 *
 * Templates live on the WhatsApp Business Account and five businesses share
 * one, so every business's sync pulls back all of them. "own" and
 * "unattributed" may be sent; "other-business" is refused by both the create
 * and the send route, and is carried so the picker can say why rather than
 * offering a choice that 422s.
 */
export type TemplateAttribution = "own" | "other-business" | "unattributed";

export interface BroadcastTemplate {
  id: string;
  attribution: TemplateAttribution;
  metaTemplateName: string;
  language: string;
  category: string | null;
  isApproved: boolean;
  status: string | null;
  bodyParamCount: number;
  syncedAt: string | null;
  createdAt: string;
}

export type CampaignStatus = "draft" | "scheduled" | "sending" | "completed" | "failed" | "paused" | "stopped";

export interface BroadcastSummary {
  id: string;
  /** Null for an email campaign, which has no Meta template. */
  templateName: string | null;
  status: CampaignStatus;
  /** Which door it left by (26 Oct 2026). */
  channel: "whatsapp" | "email";
  emailSubject: string | null;
  fromMailbox: string | null;
  /** Never tried: stopped or paused before reaching them. */
  notSent: number;
  recipients: number;
  /** Accepted by Meta. A 2xx means it took the message, not that anybody got it. */
  sent: number;
  /** Confirmed delivered by a receipt. Unknown rather than zero before migration 051. */
  delivered: number;
  failed: number;
  /**
   * Distinct reasons recipients failed, capped at three.
   *
   * "3 failed" sends somebody to read logs they do not have. "3 failed --
   * recipient not in allowed list" is a thing they can act on. Capped because
   * one rate limit fails hundreds of people with the same sentence, and
   * repeating it would bury the second, different reason underneath it.
   */
  failureReasons: string[];
  scheduledAt: string | null;
  createdAt: string;
}

/** How an email campaign would go out — said before anything is sent. */
export interface EmailCampaignSide {
  /** People who can be emailed: an address, not unsubscribed, not bounced. */
  reachable: number;
  /** The mailbox it would leave from, or null with fromError saying why. */
  from: string | null;
  fromError: string | null;
  /** People per day, today first: [61], or [300, 120]. */
  plan: number[];
}

export function getBroadcasts(orgSlug: BusinessSlug): Promise<{
  templates: BroadcastTemplate[];
  broadcasts: BroadcastSummary[];
  reachable: number;
  canSend: boolean;
  email: EmailCampaignSide;
}> {
  return request(`/api/broadcasts/${orgSlug}`);
}

/** Re-reads templates from Meta for one business. */
export function syncTemplates(orgSlug: BusinessSlug): Promise<{
  organizationSlug: string;
  synced: number;
  approved: number;
  retired: number;
}> {
  return request(`/api/broadcasts/${orgSlug}/sync`, { method: "POST" });
}

export function createBroadcast(input: {
  organizationSlug: BusinessSlug;
  templateId: string;
  scheduledAt?: string;
  /** Aim at a saved customer list — evaluated when it is sent, not now. */
  segmentId?: string;
}): Promise<{ broadcast: { id: string } }> {
  return request("/api/broadcasts", { method: "POST", body: JSON.stringify(input) });
}

export function sendBroadcast(id: string): Promise<{ broadcastId: string; enqueued: number }> {
  // The API derives the organization and template from the broadcast row, so
  // the body carries only an optional audience filter. Sent as `{}` rather than
  // omitted because the route parses JSON from it.
  return request(`/api/broadcasts/${id}/send`, { method: "POST", body: "{}" });
}

/** An email campaign to everyone the business can email, from the business mailbox. */
export function sendBusinessEmailCampaign(
  orgSlug: BusinessSlug,
  input: { subject: string; body: string }
): Promise<{ broadcastId: string; enqueued: number; plan: number[]; from: string }> {
  return request(`/api/broadcasts/${orgSlug}/email`, { method: "POST", body: JSON.stringify(input) });
}

/** An owner's Resume / Stop on any campaign. Two literal paths, so each is checkable. */
export function controlBroadcast(id: string, action: "resume" | "stop"): Promise<{ ok: true; requeued?: number }> {
  return action === "resume"
    ? request(`/api/broadcasts/${id}/resume`, { method: "POST", body: "{}" })
    : request(`/api/broadcasts/${id}/stop`, { method: "POST", body: "{}" });
}

// ============================================================
// Customer lists — saved filters, evaluated fresh (migration 093)
// ============================================================

export interface SegmentFilter {
  tags?: string[];
  stages?: string[];
  activeWithinDays?: number;
  quietForDays?: number;
  leadSource?: string;
  field?: { key: string; value: string };
  minScore?: number;
}

export interface CustomerList {
  id: string;
  name: string;
  filter: SegmentFilter;
  /** Who it reaches right now. */
  count: number;
  createdAt: string;
  updatedAt: string;
}

export function listCustomerLists(orgSlug: BusinessSlug): Promise<{ segments: CustomerList[] }> {
  return request(`/api/organizations/${orgSlug}/segments`);
}

export function previewCustomerList(
  orgSlug: BusinessSlug,
  filter: SegmentFilter
): Promise<{ count: number; sample: string[] }> {
  return request(`/api/organizations/${orgSlug}/segments/preview`, {
    method: "POST",
    body: JSON.stringify({ filter }),
  });
}

export function createCustomerList(
  orgSlug: BusinessSlug,
  name: string,
  filter: SegmentFilter
): Promise<{ segment: CustomerList }> {
  return request(`/api/organizations/${orgSlug}/segments`, {
    method: "POST",
    body: JSON.stringify({ name, filter }),
  });
}

export function deleteCustomerList(orgSlug: BusinessSlug, segmentId: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${orgSlug}/segments/${segmentId}`, { method: "DELETE" });
}

export interface QualityDay {
  day: string;
  conversations: number;
  inboundMessages: number;
  aiMessages: number;
  humanMessages: number;
  aiAnswered: number;
  escalated: number;
  aiOnly: number;
  corrections: number;
  inputTokens: number;
  outputTokens: number;
  isComplete: boolean;
}

export interface QualitySummary {
  days: number;
  conversations: number;
  aiAnswered: number;
  escalated: number;
  corrections: number;
  outputTokens: number;
  escalationRate: number | null;
  containmentRate: number | null;
}

export interface EscalationHotspot {
  intent: string;
  conversations: number;
  escalated: number;
  escalationRate: number;
}

/**
 * The questions the copilot can actually answer.
 *
 * Derived on the server from the same list the router matches against, so the
 * screen cannot advertise something the answerer would then decline. Shown
 * because a free-text box with no stated repertoire is a guessing game -- and
 * this one deliberately refuses anything it cannot answer from real data, which
 * reads as broken if you never knew what to ask.
 */
export function getCopilotCapabilities(orgSlug: BusinessSlug): Promise<{ capabilities: string[] }> {
  return request(`/api/quality/${orgSlug}/capabilities`);
}

export function getQuality(
  orgSlug: BusinessSlug,
  days = 30
): Promise<{ trend: QualityDay[]; summary: QualitySummary; hotspots: EscalationHotspot[] }> {
  return request(`/api/quality/${orgSlug}?days=${days}`);
}

export function refreshQuality(): Promise<{ dayRows: number }> {
  return request("/api/quality/refresh", { method: "POST" });
}

export interface CopilotAnswer {
  understood: string;
  answer: string;
  rows: Array<Record<string, string | number | null>>;
  matched: boolean;
}

export function askCopilot(orgSlug: BusinessSlug, question: string): Promise<CopilotAnswer> {
  return request(`/api/quality/${orgSlug}/ask`, {
    method: "POST",
    body: JSON.stringify({ question }),
  });
}

export interface KnowledgeSource {
  id: string;
  kind: string;
  title: string;
  uri: string | null;
  status: string;
  version: number;
  chunks: number;
  lastIndexedAt: string | null;
  lastCheckedAt: string | null;
  error: string | null;
}

export function getKnowledge(orgSlug: BusinessSlug): Promise<{ sources: KnowledgeSource[] }> {
  return request(`/api/organizations/${orgSlug}/knowledge`);
}

export function addKnowledge(
  orgSlug: BusinessSlug,
  input: { url?: string; title?: string; content?: string }
): Promise<{ sourceId: string; chunks: number; unchanged: boolean }> {
  return request(`/api/organizations/${orgSlug}/knowledge`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * Index an uploaded document.
 *
 * Separate from `addKnowledge` because the body is bytes rather than JSON, and
 * the server parses the two differently before anything else can happen.
 * `chunks` comes back the same way, so the screen reports both the same.
 */
export function uploadKnowledgeFile(
  orgSlug: BusinessSlug,
  file: File,
  title?: string
): Promise<{
  sourceId: string;
  chunks: number;
  unchanged: boolean;
  format: string;
  characters: number;
}> {
  const form = new FormData();
  form.append("file", file);
  if (title) form.append("title", title);
  return request(`/api/organizations/${orgSlug}/knowledge/file`, { method: "POST", body: form });
}

/**
 * A connected calendar, as the screen is allowed to see it.
 *
 * NO ics URL, and that is the point rather than an omission: a published iCal
 * link is bearer access to somebody's diary, so the server returns the host and
 * keeps the address. The same rule the alert webhook holds.
 */
export interface CalendarRecord {
  employeeId: string;
  employeeName: string;
  /** "calendar.google.com" — enough to recognise which link was pasted. */
  host: string;
  isActive: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  /** Events whose repeat rule is not expanded. Those times are NOT blocked. */
  unsupportedCount: number;
  busyBlocks: number;
  createdBy: string;
}

export function getCalendars(orgSlug: BusinessSlug): Promise<{ calendars: CalendarRecord[] }> {
  return request(`/api/organizations/${orgSlug}/calendars`);
}

export function connectCalendar(
  orgSlug: BusinessSlug,
  employeeId: string,
  icsUrl: string
): Promise<{ calendar: CalendarRecord }> {
  return request(`/api/organizations/${orgSlug}/employees/${employeeId}/calendar`, {
    method: "PUT",
    body: JSON.stringify({ icsUrl }),
  });
}

export function disconnectCalendar(
  orgSlug: BusinessSlug,
  employeeId: string
): Promise<{ ok: true }> {
  return request(`/api/organizations/${orgSlug}/employees/${employeeId}/calendar`, {
    method: "DELETE",
  });
}

export function removeKnowledge(orgSlug: BusinessSlug, id: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${orgSlug}/knowledge/${id}`, { method: "DELETE" });
}

// ============================================================
// Procedures (F10)
// ============================================================

export interface ProcedureStep {
  text: string;
}

export interface ProcedureRecord {
  id: string;
  businessName: string;
  intentCategory: string;
  language: string;
  steps: ProcedureStep[];
  /** A newer inference waiting on a person. Null when there is nothing to weigh. */
  proposedSteps: ProcedureStep[] | null;
  proposedAt: string | null;
  source: "operator" | "inferred" | "catalog";
  derivedFromCount: number;
  timesApplied: number;
  timesSucceeded: number;
  isActive: boolean;
  lastInferredAt: string | null;
  dismissedAt: string | null;
  dismissedEvidence: number | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  updatedAt: string;
}

/**
 * Why there is nothing to review yet.
 *
 * Carried alongside the list rather than inferred from its length, because
 * "empty" has several causes and only some of them are worth waiting out.
 */
export interface InferenceReadiness {
  windowDays: number;
  minConversations: number;
  conversations: number;
  wellHandled: number;
  perIntent: { intent: string; wellHandled: number; enough: boolean }[];
  blockedBecause: string | null;
  canRun: boolean;
}

export interface ProcedureCounts {
  active: number;
  drafts: number;
  proposals: number;
}

export function getProcedures(orgSlug: BusinessSlug): Promise<{
  procedures: ProcedureRecord[];
  counts: ProcedureCounts;
  readiness: InferenceReadiness;
  intents: string[];
}> {
  return request(`/api/organizations/${orgSlug}/procedures`);
}

export interface InferenceRunSummary {
  considered: number;
  written: number;
  proposed: number;
  skipped: number;
}

export interface InferenceRun {
  intents: {
    intent: string;
    wellHandled: number;
    write?: { outcome: string; note?: string };
    skipped?: { reason: string; detail?: string };
  }[];
}

export function inferProcedures(
  orgSlug: BusinessSlug
): Promise<{ run: InferenceRun; summary: InferenceRunSummary }> {
  return request(`/api/organizations/${orgSlug}/procedures/infer`, { method: "POST" });
}

export function createProcedure(
  orgSlug: BusinessSlug,
  input: { intentCategory: string; steps: string[]; activate?: boolean }
): Promise<{ procedure: ProcedureRecord }> {
  return request(`/api/organizations/${orgSlug}/procedures`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * One endpoint for the four review decisions — activate, edit, accept, dismiss.
 * They share every guard, and the question being answered is always the same
 * one: what should this procedure look like now.
 */
export function updateProcedure(
  orgSlug: BusinessSlug,
  id: string,
  input: { isActive?: boolean; steps?: string[]; accept?: boolean; dismiss?: boolean }
): Promise<{ procedure: ProcedureRecord }> {
  return request(`/api/organizations/${orgSlug}/procedures/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

// ============================================================
// What we say — authored agent wording (045)
// ============================================================

export type PhraseMoment = "handing_over" | "no_one_available";

export interface AgentPhrase {
  id: string;
  moment: PhraseMoment;
  language: string;
  /** Sent to the customer verbatim. Not a prompt hint. */
  body: string;
  source: "operator" | "catalog";
  catalogInstallId: string | null;
  isActive: boolean;
  reviewedAt: string | null;
  reviewedBy: string | null;
  updatedAt: string;
}

export interface PhraseMomentInfo {
  moment: PhraseMoment;
  label: string;
  blurb: string;
}

/**
 * The vocabulary comes back with the list.
 *
 * The page never holds its own copy of which moments exist — a form offering
 * one the server would refuse is the same drift that put a dead tab in the nav
 * rail.
 */
export function getPhrases(
  orgSlug: BusinessSlug
): Promise<{ phrases: AgentPhrase[]; moments: PhraseMomentInfo[] }> {
  return request(`/api/organizations/${orgSlug}/phrases`);
}

export function createPhrase(
  orgSlug: BusinessSlug,
  input: { moment: PhraseMoment; body: string }
): Promise<{ phrase: AgentPhrase }> {
  return request(`/api/organizations/${orgSlug}/phrases`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * Edit the wording, switch it on, or both.
 *
 * Switching on is refused while the body still holds an unfilled
 * `{{placeholder}}` — that text reaches the customer exactly as written.
 */
export function updatePhrase(
  orgSlug: BusinessSlug,
  id: string,
  input: { body?: string; isActive?: boolean }
): Promise<{ phrase: AgentPhrase }> {
  return request(`/api/organizations/${orgSlug}/phrases/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/** Mirrors `unfilledPlaceholders` in @nexus/shared — shown before the server refuses. */
export function unfilledPlaceholders(body: string): string[] {
  const found = body.match(/\{\{\s*[^}]+\s*\}\}/g) ?? [];
  return [...new Set(found.map((match) => match.trim()))];
}

// ============================================================
// The shared brain (F5)
// ============================================================

export interface SharedPattern {
  intentCategory: string;
  language: string;
  sampleCount: number;
  escalatedCount: number;
  escalationRate: number;
  avgResolutionSeconds: number | null;
  contributingTenants: number;
}

/**
 * How much of the platform's traffic F5 can actually read.
 *
 * `neverClassified` is the one to watch: nothing in the reply path writes a
 * NULL intent any more, so a rising count means classification stopped — a
 * defect, not a quiet week. The `intent-unclassified` operator raises it; this
 * screen is where somebody can see the shape of it.
 */
export interface IntentCoverage {
  conversations: number;
  classified: number;
  nonPatternOnly: number;
  neverClassified: number;
  rate: number;
}

export interface BrainStatus {
  patternsStored: number;
  patternsShareable: number;
  contributingTenants: number;
  /** Why the brain has nothing to offer, or null when it does. */
  blockedBecause: string | null;
  coverage: IntentCoverage;
}

/**
 * Pooled outcomes across every business.
 *
 * Operator-only by mount — `/api/quality` is, and this genuinely spans
 * businesses, so there is no per-tenant form of it to show an employee.
 */
export function getSharedBrain(): Promise<{ patterns: SharedPattern[]; status: BrainStatus }> {
  return request("/api/quality/shared");
}

export interface BusinessLink {
  slug: string;
  name: string;
  number: string | null;
  url: string | null;
  unavailableReason: string | null;
}

export function getLinks(): Promise<{ links: BusinessLink[] }> {
  return request("/api/links");
}

// ============================================================
// Marketplace (F13)
// ============================================================

export type CatalogItemKind = "template" | "procedure" | "knowledge_pack";

export interface CatalogItem {
  id: string;
  slug: string;
  kind: CatalogItemKind;
  title: string;
  summary: string;
  /** Shape depends on `kind`. Rendered generically — see the page. */
  payload: Record<string, unknown>;
  suitsIndustry: string | null;
  language: string;
  version: number;
  publishedAt: string | null;
}

export interface CatalogInstall {
  id: string;
  organizationId: string;
  businessName: string;
  businessSlug: string;
  catalogItemId: string;
  itemSlug: string;
  itemTitle: string;
  itemKind: CatalogItemKind;
  /** What this business is running. May trail `availableVersion`. */
  installedVersion: number;
  availableVersion: number;
  isActive: boolean;
  installedAt: string;
  removedAt: string | null;
}

export interface CatalogCounts {
  published: number;
  installs: number;
  businesses: number;
  outdated: number;
  /** Installs whose material has actually been added to the business. */
  activated: number;
}

/**
 * What activating one did.
 *
 * A procedure lands switched off; a knowledge pack is live the moment it is
 * indexed, because a chunk has no off state. The `note` is the server's own
 * sentence about which of those just happened, shown rather than re-derived
 * here — the two applications must not hold separate opinions about what a
 * button did.
 */
export type ActivationOutcome =
  | {
      kind: "procedure";
      procedureId: string;
      created: boolean;
      /** Set when something else is already live for that situation. */
      blockedBySource: string | null;
      note: string;
    }
  | { kind: "knowledge_pack"; sourceId: string; chunks: number; skipped: boolean; note: string };

/**
 * The shelf, the installs and the totals in one call.
 *
 * `activationWired` is the honest one. An install currently records a decision
 * and nothing more — no catalogue payload has been connected to the live agent
 * yet — so the page reads this rather than implying that installing something
 * changed what customers hear.
 */
export function getCatalog(): Promise<{
  items: CatalogItem[];
  installs: CatalogInstall[];
  counts: CatalogCounts;
  /** Kinds the server will actually activate. `template` is deliberately absent. */
  activatableKinds: CatalogItemKind[];
}> {
  return request("/api/catalog");
}

/**
 * Put an installed pack's material into the business.
 *
 * Materialises; does not switch on. A procedure arrives in How we answer
 * switched off and a person turns it on there, where they can see what else is
 * active for the same situation. There is no counterpart to this call — taking
 * material back out belongs to the screens that own it, because by then it is
 * the business's own and may have been changed since.
 */
export function activateCatalogInstall(
  organizationSlug: string,
  installId: string
): Promise<{ outcome: ActivationOutcome }> {
  return request(
    `/api/catalog/installs/${installId}/activate?business=${encodeURIComponent(organizationSlug)}`,
    { method: "POST" }
  );
}

export function installCatalogItem(
  organizationSlug: string,
  itemSlug: string
): Promise<{ install: CatalogInstall }> {
  return request("/api/catalog/installs", {
    method: "POST",
    body: JSON.stringify({ organizationSlug, itemSlug }),
  });
}

/**
 * The business is named as well as the install id.
 *
 * /api/catalog is cross-tenant, so the id alone would be enough to remove any
 * business's install — the route checks the two against each other rather than
 * trusting whichever id arrived.
 */
/**
 * What taking a catalogue update did.
 *
 * `kind` is null when the pack was installed but never added to the business —
 * there was no copy to reconcile, so only the recorded version moved.
 */
export interface CatalogUpdateOutcome {
  kind: CatalogItemKind | null;
  from: number;
  to: number;
  note: string;
}

/**
 * Move a business from the version it installed to the current one.
 *
 * Only ever from a button. A catalogue that upgraded itself inside a live agent
 * would change what customers are told with nobody deciding to, which is the
 * rule the whole install-version design exists to keep.
 */
export function takeCatalogUpdate(
  organizationSlug: string,
  installId: string
): Promise<{ outcome: CatalogUpdateOutcome }> {
  return request(
    `/api/catalog/installs/${installId}/update?business=${encodeURIComponent(organizationSlug)}`,
    { method: "POST" }
  );
}

export function removeCatalogInstall(
  organizationSlug: string,
  installId: string
): Promise<{ install: CatalogInstall }> {
  return request(`/api/catalog/installs/${installId}?business=${encodeURIComponent(organizationSlug)}`, {
    method: "DELETE",
  });
}

// ============================================================
// Operators
// ============================================================

export type FindingSeverity = "info" | "warn" | "urgent";

export interface OperatorFinding {
  id: string;
  organizationId: string;
  businessName: string;
  businessSlug: string;
  operator: string;
  severity: FindingSeverity;
  title: string;
  detail: string | null;
  subjectKind: string | null;
  subjectId: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  /**
   * When somebody accepted this finding. Null for everything nobody has
   * looked at, which is almost everything.
   *
   * An accepted finding is still TRUE and still reconciled — it is not
   * resolved and not deleted. It lapses back to unaccepted if the condition
   * goes away and returns, because that is a new occurrence.
   */
  dismissedAt: string | null;
  dismissedBy: string | null;
  dismissedReason: string | null;
  /** When the acceptance runs out and the finding comes back if still true. */
  dismissedUntil: string | null;
}

export interface OperatorInfo {
  slug: string;
  title: string;
  description: string;
  /** Null means this operator has never found anything — not that it is broken. */
  lastSeenAt: string | null;
}

export function getFindings(business?: BusinessSlug | ""): Promise<{
  findings: OperatorFinding[];
  /**
   * The three severities EXCLUDE accepted findings; `dismissed` counts them.
   *
   * A badge that still reads "1 urgent" after somebody accepted the only urgent
   * finding can never be cleared, and an unclearable badge is ignored inside a
   * week. Counted separately rather than dropped, because a page that silently
   * knows about four problems it is not mentioning is exactly what this screen
   * exists not to be.
   */
  counts: { urgent: number; warn: number; info: number; dismissed: number };
  operators: OperatorInfo[];
  /**
   * When the sweep last completed, and whether it is overdue (migration 050).
   *
   * Null means it has not completed since the worker started. The page must not
   * treat that as "recently" — an empty findings list from a sweep that stopped
   * looks exactly like an empty list from a healthy one, which is the whole
   * reason this field exists.
   */
  lastSweptAt: string | null;
  sweepStalled: boolean;
  alertsConfigured: boolean;
  alertsIncludeWarnings: boolean;
}> {
  return request(`/api/operators${business ? `?business=${business}` : ""}`);
}

/**
 * Accept a finding, or take the acceptance back.
 *
 * Not a delete. The row stays and stays reconciled, so a finding that stops
 * being true is still retracted normally, and one that comes back arrives
 * un-accepted because it is a new occurrence.
 */
export function dismissFinding(
  id: string,
  forHow: string,
  reason?: string
): Promise<{ ok: true }> {
  return request(`/api/operators/findings/${encodeURIComponent(id)}/dismiss`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // The length is always sent. The server has a default, and relying on it
    // from here would mean the screen does not know how long it just silenced
    // something for -- which is the thing this whole change is about.
    body: JSON.stringify(reason ? { for: forHow, reason } : { for: forHow }),
  });
}

export interface DismissalHorizonOption {
  key: string;
  label: string;
  hours: number;
  describes: string;
}

/**
 * The lengths on offer.
 *
 * Fetched rather than written here, for the same reason the automation menu is:
 * the server refuses a length it does not know, so a screen offering one from
 * memory is a screen that can be told no.
 */
/**
 * An unanswered conversation the checks chose not to report.
 *
 * Shown, rather than merely applied, because "nobody is waiting" and "two
 * people are waiting and we judged them salesmen" must not look the same.
 */
export interface NotReportedConversation {
  conversationId: string;
  businessSlug: string;
  who: string;
  waitedHours: number;
  /** Their own words. The evidence for the judgement, without which it is unreviewable. */
  excerpt: string;
  /** true = a stored classification; false = the scorer re-read it just now. */
  classified: boolean;
  /**
   * Which rule silenced it, and they are not the same kind of claim.
   *
   * "pitch" is a judgement the scorer made and can be wrong about -- the whole
   * reason this list is shown rather than merely applied. "colleague" is a fact
   * about the number: it is on one of the five businesses' own rotas. A reader
   * chasing a customer who never got an answer needs to know which of those
   * they are auditing.
   */
  reason: "pitch" | "colleague";
}

export interface ContactSummary {
  id: string;
  waId: string;
  displayName: string | null;
  leadScore: number | null;
  leadPriority: string | null;
  leadCategory: string | null;
  lastMessageAt: string | null;
  conversations: number;
  /** This platform holds a remembered summary about them. */
  remembered: boolean;
  optedOut: boolean;
}

export interface ContactDetail extends ContactSummary {
  servedBy: string[];
  leadHistory: Array<{ id: string; score: number; priority: string; category: string; createdAt: string }>;
  conversationList: Array<{
    id: string;
    status: string;
    openedAt: string;
    lastMessageAt: string | null;
    messages: number;
  }>;
  openFollowUps: number;
  bookings: number;
}

/** What this platform has remembered about somebody, in its own words. */
export interface ContactMemoryView {
  summary: string;
  sourceMessages: number;
  lastSeenAt: string | null;
  updatedAt: string;
}

export interface AgentConfigView {
  id: string;
  name: string;
  systemPrompt: string;
  model: string;
  tools: string[];
  isActive: boolean;
  /** Null means it is still exactly as onboarding left it. */
  promptUpdatedBy: string | null;
  promptUpdatedAt: string | null;
}

export interface PromptVersion {
  id: string;
  systemPrompt: string;
  replacedBy: string | null;
  note: string | null;
  createdAt: string;
}

export interface OrganizationSettings {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  websiteUrl: string | null;
  whatsappDisplayNumber: string | null;
  /** How customers reach this business on a shared number. */
  routingKeywords: string[];
  isActive: boolean;
  acceptsSharedNumber: boolean;
  isNumberOwner: boolean;
}

/** A word two businesses on one number both claim. Reported, never prevented. */
export interface KeywordCollision {
  keyword: string;
  withSlug: string;
  withName: string;
}

export function updateOrganizationSettings(
  orgSlug: BusinessSlug,
  input: Partial<{
    name: string;
    timezone: string;
    websiteUrl: string;
    whatsappDisplayNumber: string;
    routingKeywords: string[];
  }>
): Promise<{ settings: OrganizationSettings; collisions: KeywordCollision[] }> {
  return request(`/api/organizations/${orgSlug}/settings`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function getAgentConfig(orgSlug: BusinessSlug): Promise<{
  config: AgentConfigView;
  settings: OrganizationSettings | null;
  collisions: KeywordCollision[];
  history: PromptVersion[];
  /** From the server, so the counter and the rule that refuses agree. */
  limits: { min: number; max: number };
}> {
  return request(`/api/organizations/${orgSlug}/agent`);
}

export function setSystemPrompt(
  orgSlug: BusinessSlug,
  systemPrompt: string,
  note?: string
): Promise<{ config: AgentConfigView; history: PromptVersion[] }> {
  return request(`/api/organizations/${orgSlug}/agent/prompt`, {
    method: "PUT",
    body: JSON.stringify({ systemPrompt, note }),
  });
}

export function getContacts(
  orgSlug: BusinessSlug,
  search?: string
): Promise<{ contacts: ContactSummary[] }> {
  const q = search ? `?q=${encodeURIComponent(search)}` : "";
  return request(`/api/organizations/${orgSlug}/contacts${q}`);
}

/**
 * The Customers tab (7 Dec 2026): real outside customers, by where they came
 * from, a page at a time, with counts over everything the viewer may see.
 */
export function getCustomers(
  orgSlug: BusinessSlug,
  options: { filter?: CustomerFilter; search?: string; offset?: number } = {}
): Promise<CustomersPage> {
  const params = new URLSearchParams();
  if (options.filter && options.filter !== "all") params.set("filter", options.filter);
  if (options.search?.trim()) params.set("q", options.search.trim());
  if (options.offset) params.set("offset", String(options.offset));
  // "?" always: an empty query is harmless, and the path stays one literal.
  return request(`/api/organizations/${orgSlug}/customers?${params.toString()}`);
}

/** Needs attention for staff (piece 2): the signed-in staff member's own list. */
export function getAttention(orgSlug: BusinessSlug): Promise<AttentionList> {
  // "?" ends the path, as getCustomers does, so the route audit reads one literal.
  return request(`/api/organizations/${orgSlug}/attention?`);
}

/** "Customer": a chat on your own number that was waiting is a customer. */
export function confirmCustomer(orgSlug: BusinessSlug, contactId: string): Promise<{ confirmed: number }> {
  return request(`/api/organizations/${orgSlug}/customers/${encodeURIComponent(contactId)}/confirm`, { method: "POST" });
}

/** "Not a customer", from the Customers tab. */
export function markNotCustomer(orgSlug: BusinessSlug, contactId: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${orgSlug}/customers/${encodeURIComponent(contactId)}/not-a-customer`, { method: "POST" });
}

/**
 * Add somebody who has never messaged.
 *
 * The row does not land under `orgSlug` — it lands under the owner of the
 * shared WhatsApp number, which is where an inbound message would have put it,
 * and this business sees them through a conversation routed to it. Getting that
 * backwards makes a second identity for one person.
 *
 * `created` is false when they were already on file. That is not an error and
 * must not be shown as one: somebody typing in a customer who turns out to be
 * known has not made a mistake.
 */
export function addContact(
  orgSlug: BusinessSlug,
  input: { waId: string; displayName?: string | null }
): Promise<{ contactId: string; conversationId: string; created: boolean }> {
  return request(`/api/organizations/${orgSlug}/contacts`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** What happened to one row of an imported file. */
export interface ImportedContact {
  /** Which line of the file it came from, so a refusal can be pointed at. */
  line: number | null;
  waId: string;
  outcome: "added" | "already-known" | "refused";
  reason?: string;
}

/**
 * Import a customer list.
 *
 * Returns a result PER ROW, not a count. "Imported 40" is the failure mode an
 * importer has: a file with seven unusable rows brings in thirty-three, says
 * nothing, and the seven surface weeks later as customers nobody contacted.
 *
 * Safe to run twice — every row upserts on the same identity, so fixing two
 * lines and re-importing the whole file duplicates nobody.
 */
export function importContacts(
  orgSlug: BusinessSlug,
  rows: Array<{ waId: string; displayName?: string | null; line?: number }>,
  /** A staff member's id: put the imported customers in that person's book. */
  assignTo?: string | null
): Promise<{
  results: ImportedContact[];
  added: number;
  alreadyKnown: number;
  refused: number;
}> {
  return request(`/api/organizations/${orgSlug}/contacts/import`, {
    method: "POST",
    body: JSON.stringify(assignTo ? { rows, assignTo } : { rows }),
  });
}

export function getContact(
  orgSlug: BusinessSlug,
  contactId: string
): Promise<{ contact: ContactDetail; memory: ContactMemoryView | null }> {
  return request(`/api/organizations/${orgSlug}/contacts/${contactId}`);
}

/**
 * Erase what is held about somebody.
 *
 * The memory, not the person: their conversations are the business's own
 * record of what was said. `hadMemory: false` means there was nothing to
 * erase, which is the state the caller asked for and not a failure.
 */
/**
 * Download an export.
 *
 * Fetched rather than linked, and the reason is the session: the API
 * authenticates browser traffic with a cookie that a cross-origin <a href>
 * does not send, so a plain link would download a 401 page named
 * customers.csv. It is fetched with credentials and handed to the browser as
 * a blob.
 *
 * The blob URL is revoked on a timer rather than immediately: revoking
 * synchronously can invalidate it before the browser has begun fetching, and
 * in Firefox and Safari the download silently does nothing. The links page
 * learned that the same way.
 */
export async function downloadExport(path: string, fallbackName: string): Promise<void> {
  const response = await fetch(`${API_URL}${path}`, { credentials: "include" });
  if (!response.ok) {
    throw new Error(`API ${response.status} on ${path}: ${await response.text().catch(() => "")}`);
  }

  // The server names the file -- it knows the business and the date. This
  // reads that rather than rebuilding it, so the two cannot disagree.
  const disposition = response.headers.get("content-disposition") ?? "";
  const named = /filename="([^"]+)"/.exec(disposition);

  // SAID OUT LOUD. A file missing its last thousand rows that looks complete
  // is worse than no file.
  const truncated = response.headers.get("x-export-truncated") === "true";

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchorEl = document.createElement("a");
  anchorEl.href = url;
  anchorEl.download = named?.[1] ?? fallbackName;
  document.body.appendChild(anchorEl);
  anchorEl.click();
  anchorEl.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);

  if (truncated) {
    throw new TruncatedExport(
      "That export hit its size limit, so the file is incomplete. It downloaded anyway — " +
        "treat it as a partial record."
    );
  }
}

/** Thrown AFTER the file has been handed over, so the caller can say so. */
export class TruncatedExport extends Error {}

export function forgetContactMemory(
  orgSlug: BusinessSlug,
  contactId: string
): Promise<{ ok: true; hadMemory: boolean }> {
  return request(`/api/organizations/${orgSlug}/contacts/${contactId}/memory`, {
    method: "DELETE",
  });
}

export function getNotReported(): Promise<{ conversations: NotReportedConversation[] }> {
  return request("/api/operators/not-reported");
}

export function getDismissalHorizons(): Promise<{ horizons: DismissalHorizonOption[] }> {
  return request("/api/operators/dismissal-horizons");
}

export function restoreFinding(id: string): Promise<{ ok: true }> {
  return request(`/api/operators/findings/${encodeURIComponent(id)}/restore`, {
    method: "POST",
  });
}

// ============================================================
// Follow-ups
// ============================================================

export type TaskStatus = "open" | "done" | "cancelled";

export interface TaskRecord {
  id: string;
  organizationId: string;
  businessName: string;
  businessSlug: string;
  conversationId: string | null;
  contactId: string | null;
  contactName: string | null;
  contactWaId: string | null;
  employeeId: string | null;
  employeeName: string | null;
  title: string;
  notes: string | null;
  dueAt: string | null;
  status: TaskStatus;
  /** Decided by the database clock — do not recompute from dueAt in the browser. */
  isOverdue: boolean;
  completedAt: string | null;
  completedByName: string | null;
  createdAt: string;
}

export interface TaskCounts {
  open: number;
  overdue: number;
  unassigned: number;
}

export function getTasks(options: {
  business?: BusinessSlug | "";
  status?: TaskStatus | "all";
  /**
   * Only what is assigned to the caller.
   *
   * Ignored for an operator, who has no employee row -- the server drops it
   * rather than filtering to nothing, so this is safe to send from a header
   * that does not know which kind of session it is on.
   */
  mine?: boolean;
} = {}): Promise<{ tasks: TaskRecord[]; counts: TaskCounts }> {
  const query = new URLSearchParams();
  if (options.business) query.set("business", options.business);
  if (options.status) query.set("status", options.status);
  if (options.mine) query.set("mine", "1");
  const suffix = query.toString();
  return request(`/api/tasks${suffix ? `?${suffix}` : ""}`);
}

export function createTask(input: {
  business?: BusinessSlug | "";
  conversationId?: string | null;
  employeeId?: string | null;
  title: string;
  notes?: string | null;
  dueAt?: string | null;
}): Promise<{ task: TaskRecord }> {
  return request("/api/tasks", { method: "POST", body: JSON.stringify(input) });
}

export function updateTask(
  taskId: string,
  /**
   * `dueAt` moves a follow-up; `null` clears the date. The board sends this
   * when a card is dragged between its when-columns.
   */
  change: { status?: TaskStatus; employeeId?: string | null; dueAt?: string | null }
): Promise<{ task: TaskRecord }> {
  return request(`/api/tasks/${taskId}`, { method: "PATCH", body: JSON.stringify(change) });
}

/**
 * Follow-ups raised from inside a conversation.
 *
 * Separate from createTask on purpose: these carry no business, because the
 * server takes it from the conversation's routed organization. On a shared
 * number the client cannot know that — the inbox knows which business it is
 * FILTERED to, which is not the same thing — so it must not be asked to say.
 */
export function getConversationTasks(conversationId: string): Promise<{ tasks: TaskRecord[] }> {
  return request(`/api/conversations/${conversationId}/tasks`);
}

export function createConversationTask(
  conversationId: string,
  input: { title: string; dueAt?: string | null }
): Promise<{ task: TaskRecord }> {
  return request(`/api/conversations/${conversationId}/tasks`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * "Call him back Thursday 3pm about the quote" → a title and a due time, read
 * in the serving business's timezone. Reads only: the follow-up is created by
 * createConversationTask once the person has seen what was understood.
 */
export function understandFollowUp(
  conversationId: string,
  text: string
): Promise<{ title: string; dueAt: string | null; timeZone: string; dateDropped: boolean }> {
  return request(`/api/conversations/${conversationId}/tasks/understand`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

// ============================================================
// Appointments
// ============================================================

export type BookingStatus = "confirmed" | "cancelled" | "completed" | "no_show";

export interface BookingRecord {
  id: string;
  organizationId: string;
  businessName: string;
  businessSlug: string;
  /** Render appointment times in THIS zone, not the reader's. See the page. */
  businessTimezone: string;
  contactId: string;
  contactName: string | null;
  contactWaId: string | null;
  employeeId: string | null;
  employeeName: string | null;
  conversationId: string | null;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  subject: string | null;
  notes: string | null;
  /** Decided by the database clock — do not recompute from startsAt in the browser. */
  isPast: boolean;
  createdAt: string;
}

export interface BookingCounts {
  upcoming: number;
  today: number;
  unassigned: number;
}

export function getBookings(
  options: {
    business?: BusinessSlug | "";
    status?: BookingStatus | "all";
    upcoming?: boolean;
  } = {}
): Promise<{ bookings: BookingRecord[]; counts: BookingCounts }> {
  const query = new URLSearchParams();
  if (options.business) query.set("business", options.business);
  if (options.status) query.set("status", options.status);
  if (options.upcoming) query.set("upcoming", "1");
  const suffix = query.toString();
  return request(`/api/bookings${suffix ? `?${suffix}` : ""}`);
}

export function updateBooking(
  bookingId: string,
  change: { status?: BookingStatus; employeeId?: string | null }
): Promise<{ booking: BookingRecord }> {
  return request(`/api/bookings/${bookingId}`, { method: "PATCH", body: JSON.stringify(change) });
}

/**
 * Put an appointment in the diary from the console.
 *
 * `startsAt` and `endsAt` are absolute instants — full ISO strings with an
 * offset, never a wall clock. The caller converts from the BUSINESS's timezone,
 * because that is the zone the customer will physically arrive in, and a form
 * that posted the operator's own clock would produce a real appointment at the
 * wrong hour with nothing anywhere reporting a fault.
 *
 * Refusals worth handling at the call site: 409 when the slot went while the
 * form was open, and 400 carrying the reason from the database — no contact, a
 * staff member who works somewhere else, an end before its start.
 */
export function createBooking(input: {
  business: BusinessSlug;
  contactId: string;
  startsAt: string;
  endsAt: string;
  employeeId?: string | null;
  subject?: string | null;
  notes?: string | null;
}): Promise<{ booking: BookingRecord }> {
  return request(`/api/bookings`, { method: "POST", body: JSON.stringify(input) });
}

/** Appointments that came out of one conversation, cancellations included. */
export function getConversationBookings(
  conversationId: string
): Promise<{ bookings: BookingRecord[] }> {
  return request(`/api/conversations/${conversationId}/bookings`);
}

// ============================================================
// Forecasts (F11 Predictive BI)
// ============================================================

export type ForecastMetric = "conversations" | "escalated";

/**
 * Why a metric cannot be forecast, and what the method scored when it could.
 *
 * `blockedBecause` is the field this screen was designed around rather than a
 * fallback. Most businesses here have no customers, so a refusal is the normal
 * response and needs to read as an answer.
 */
export interface MetricReadiness {
  metric: ForecastMetric;
  label: string;
  historyDays: number;
  activeDays: number;
  blockedBecause: string | null;
  /** The method marked against this business's own past. Null when blocked. */
  backtest: {
    days: number;
    methodMae: number;
    baselineMae: number;
    beatsBaseline: boolean;
  } | null;
}

export interface ForecastStatus {
  lastCompleteDay: string | null;
  horizonDays: number;
  metrics: MetricReadiness[];
}

export interface StoredForecast {
  metric: ForecastMetric;
  targetDay: string;
  horizonDays: number;
  predicted: number;
  intervalLow: number;
  intervalHigh: number;
  /** What "the same weekday last week" said at the same moment. */
  baseline: number;
  historyDays: number;
  madeAt: string;
}

export interface ScoredForecast extends StoredForecast {
  actual: number;
  error: number;
  baselineError: number;
}

/**
 * How the claims actually committed to in advance have turned out.
 *
 * Never totalled across horizons — a claim made overnight and one made six days
 * out are different claims, and averaging them produces a figure that improves
 * whenever the job runs late.
 */
export interface ForecastAccuracy {
  metric: ForecastMetric;
  horizonDays: number;
  scored: number;
  methodMae: number;
  baselineMae: number;
  beatsBaseline: boolean;
  insideInterval: number;
  publishable: boolean;
}

export function getForecast(orgSlug: BusinessSlug): Promise<{
  status: ForecastStatus;
  upcoming: StoredForecast[];
  accuracy: ForecastAccuracy[];
  recent: ScoredForecast[];
}> {
  return request(`/api/organizations/${orgSlug}/forecast`);
}

/**
 * The workflow audit (2 Nov 2026): what the business's own data shows of the
 * workflow its owner drew, for the last 7, 30 or 90 of its days. An admin may
 * ask for any business; staff only for their own (the server refuses others).
 */
export function getWorkflowAudit(slug: BusinessSlug, days: AuditDays): Promise<WorkflowAudit> {
  return request(`/api/organizations/${slug}/workflow-audit?days=${days}`);
}

/**
 * The workflow board (3 Nov 2026): units and deals that staff move through the
 * workflow's steps. A move names the step it sets out from; a 409 means
 * someone moved the card first, a 422 carries the rule's own words.
 */
export type UnitInput = Partial<{
  reference: string;
  community: string | null;
  propertyType: PropertyType | null;
  bedrooms: number | null;
  priceAed: number | null;
  cheques: number | null;
  ejariReady: boolean;
  titleDeed: boolean;
  ownerDocs: boolean;
  formASignedOn: string | null;
  permitNumber: string | null;
  permitExpiresOn: string | null;
  liveOn: Portal[];
  ownerContactId: string | null;
  agentEmployeeId: string | null;
  notes: string | null;
  // The listing (portal listings, 7 Nov 2026).
  title: string | null;
  description: string | null;
  titleAr: string | null;
  descriptionAr: string | null;
  sizeSqft: number | null;
  bathrooms: number | null;
  furnishing: "furnished" | "semi_furnished" | "unfurnished" | null;
  city: string | null;
  subCommunity: string | null;
  building: string | null;
  parking: number | null;
  amenities: string[];
  availableFrom: string | null;
  // The Bayut location (Bayut connection, 23 Nov 2026): both or neither.
  bayutLocationId: number | null;
  bayutLocationName: string | null;
}>;
export type DealInput = Partial<{
  budgetAed: number | null;
  offerAed: number | null;
  ejariNumber: string | null;
  kycDone: boolean;
  formFSignedOn: string | null;
  dldTransferOn: string | null;
  dealValueAed: number | null;
  commissionAed: number | null;
  agentEmployeeId: string | null;
  notes: string | null;
  // What they want (matchmaking, 16 Dec 2026).
  budgetMinAed: number | null;
  wantCommunities: string[];
  wantPropertyTypes: string[];
  wantBedroomsMin: number | null;
  wantBedroomsMax: number | null;
}>;
export type CardKind = "units" | "deals";

export function getWorkflowBoard(slug: BusinessSlug): Promise<Board> {
  return request(`/api/organizations/${slug}/workflow-board`);
}

/** REM's stage limits (16 Dec 2026): an admin sets (or, with null, clears) a column's limit. */
export function setStageLimit(slug: BusinessSlug, step: string, limit: number | null): Promise<{ stageLimits: Record<string, number> }> {
  return request(`/api/organizations/${slug}/workflow-board/stage-limits`, { method: "PUT", body: JSON.stringify({ step, limit }) });
}

export function createBoardUnit(slug: BusinessSlug, input: UnitInput & { reference: string }): Promise<BoardUnit> {
  return request(`/api/organizations/${slug}/workflow-board/units`, { method: "POST", body: JSON.stringify(input) });
}

export function updateBoardUnit(slug: BusinessSlug, id: string, input: UnitInput): Promise<BoardUnit> {
  return request(`/api/organizations/${slug}/workflow-board/units/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function createBoardDeal(
  slug: BusinessSlug,
  input: DealInput & { contactId: string; purpose: Purpose; step?: "D3" | "D4" }
): Promise<BoardDeal> {
  return request(`/api/organizations/${slug}/workflow-board/deals`, { method: "POST", body: JSON.stringify(input) });
}

export function updateBoardDeal(slug: BusinessSlug, id: string, input: DealInput): Promise<BoardDeal> {
  return request(`/api/organizations/${slug}/workflow-board/deals/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

// Each path spelled out per kind, so the server's routes can be matched to
// the screens that reach them (nothing-the-server-can-do-is-unreachable).
export function moveBoardCard(slug: BusinessSlug, kind: CardKind, id: string, from: string, to: string): Promise<BoardUnit | BoardDeal> {
  const init = { method: "POST", body: JSON.stringify({ from, to }) };
  return kind === "units"
    ? request(`/api/organizations/${slug}/workflow-board/units/${id}/move`, init)
    : request(`/api/organizations/${slug}/workflow-board/deals/${id}/move`, init);
}

export function closeBoardCard(slug: BusinessSlug, kind: CardKind, id: string, reason: string, note: string | null): Promise<{ ok: true }> {
  const init = { method: "POST", body: JSON.stringify({ reason, note }) };
  return kind === "units"
    ? request(`/api/organizations/${slug}/workflow-board/units/${id}/close`, init)
    : request(`/api/organizations/${slug}/workflow-board/deals/${id}/close`, init);
}

export function linkBoardUnit(slug: BusinessSlug, dealId: string, unitId: string): Promise<BoardDeal> {
  return request(`/api/organizations/${slug}/workflow-board/deals/${dealId}/units`, { method: "POST", body: JSON.stringify({ unitId }) });
}

export function unlinkBoardUnit(slug: BusinessSlug, dealId: string, unitId: string): Promise<BoardDeal> {
  return request(`/api/organizations/${slug}/workflow-board/deals/${dealId}/units/${unitId}`, { method: "DELETE" });
}

export function getCardHistory(slug: BusinessSlug, kind: CardKind, id: string): Promise<{ moves: CardMove[] }> {
  return request(`/api/organizations/${slug}/workflow-board/${kind}/${id}/history`);
}

/**
 * The client desk (1 Dec 2026): JurisPrime's client files on a lane's steps,
 * and the services the AI quotes from. A move refused by the rules is a 422
 * with the rule's own words; a 409 means someone moved the file first and says
 * where it is now. "View as staff" is answered 403 on every write.
 */
export type DeskFileFields = Partial<{
  serviceId: string | null;
  assignedEmployeeId: string | null;
  summary: string | null;
  quoteAed: number | null;
  paymentLink: string | null;
  paidAed: number | null;
  paidOn: string | null;
  documentsIn: string[];
  otherParty: string | null;
  conflictChecked: boolean;
  engagementSignedOn: string | null;
  poaIssuedOn: string | null;
  dueOn: string | null;
  notes: string | null;
}>;
export type DeskServiceFields = Partial<Omit<DeskService, "id" | "lane">>;
/** `toldAt`: when "Tell the client" sent this move's sentence (22 Dec 2026); absent on older answers. */
export type DeskMove = { kind: string; from: string | null; to: string | null; reason: string | null; by: string; at: string; toldAt?: string | null };

export function getDesk(slug: BusinessSlug): Promise<DeskBoard> {
  return request(`/api/organizations/${slug}/desk`);
}

export function listDeskServices(slug: BusinessSlug): Promise<DeskService[]> {
  return request(`/api/organizations/${slug}/desk/services`);
}

export function createDeskService(slug: BusinessSlug, input: DeskServiceFields & { lane: LaneId; name: string }): Promise<DeskService> {
  return request(`/api/organizations/${slug}/desk/services`, { method: "POST", body: JSON.stringify(input) });
}

export function updateDeskService(slug: BusinessSlug, id: string, input: DeskServiceFields): Promise<DeskService> {
  return request(`/api/organizations/${slug}/desk/services/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deskFilesForContact(slug: BusinessSlug, contactId: string): Promise<DeskFile[]> {
  return request(`/api/organizations/${slug}/desk/contacts/${contactId}/files`);
}

/** A client already open on the lane gets that file back (`existing`), not a second one. */
export function openDeskFile(
  slug: BusinessSlug,
  input: { contactId: string; lane: LaneId; serviceId?: string | null; summary?: string | null }
): Promise<{ file: DeskFile; existing: boolean }> {
  return request(`/api/organizations/${slug}/desk/files`, { method: "POST", body: JSON.stringify(input) });
}

export function updateDeskFile(slug: BusinessSlug, id: string, fields: DeskFileFields): Promise<DeskFile> {
  return request(`/api/organizations/${slug}/desk/files/${id}`, { method: "PATCH", body: JSON.stringify(fields) });
}

export function moveDeskFile(slug: BusinessSlug, id: string, move: { from: string; to: string }): Promise<DeskFile> {
  return request(`/api/organizations/${slug}/desk/files/${id}/move`, { method: "POST", body: JSON.stringify(move) });
}

export function closeDeskFile(slug: BusinessSlug, id: string, reason: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/desk/files/${id}/close`, { method: "POST", body: JSON.stringify({ reason }) });
}

/** An admin's only. */
export function reopenDeskFile(slug: BusinessSlug, id: string): Promise<DeskFile> {
  return request(`/api/organizations/${slug}/desk/files/${id}/reopen`, { method: "POST" });
}

/** A plain list, oldest first. */
export function deskFileHistory(slug: BusinessSlug, id: string): Promise<DeskMove[]> {
  return request(`/api/organizations/${slug}/desk/files/${id}/history`);
}

/**
 * JurisPrime only (22 Dec 2026): who in the family carries a legal file's other
 * party's name — its saved one, or `name` typed but not saved yet.
 */
export function deskConflicts(slug: BusinessSlug, id: string, name?: string): Promise<DeskConflicts> {
  if (name === undefined) return request(`/api/organizations/${slug}/desk/files/${id}/conflicts`);
  return request(`/api/organizations/${slug}/desk/files/${id}/conflicts?name=${encodeURIComponent(name)}`);
}

/** JurisPrime only (22 Dec 2026): sends the words in the client's chat, inside WhatsApp's 24 hours. */
export function tellDeskClient(slug: BusinessSlug, id: string, text: string): Promise<{ sent: true }> {
  return request(`/api/organizations/${slug}/desk/files/${id}/tell-client`, { method: "POST", body: JSON.stringify({ text }) });
}

/**
 * Portal listings (7 Nov 2026): a unit's photos, its publish switches, the
 * business's portal settings and each agent's BRN. A 422 carries the rule's
 * own words ("Before it can go on the portals: …").
 */
export type PortalTargetName = "bayut" | "dubizzle" | "property_finder";
export type PortalSettingsData = {
  orn: string | null;
  feedUrl: string | null;
  lastReadAt: string | null;
  lastReadBy: string | null;
  /** The business's active staff and their broker licences. */
  agents: { id: string; name: string; brn: string | null }[];
  /** Property Finder's key (7 Nov 2026): whether one is saved, its last four characters, the last check — never the key. */
  propertyFinder: {
    saved: boolean;
    environment: PfEnvironment | null;
    keyEnding: string | null;
    checkedAt: string | null;
    checkError: string | null;
    listingCallsReady: boolean;
  };
  /** Bayut's token (23 Nov 2026): whether one is saved, its last four characters, the account the last check read — never the token. */
  bayut: BayutSettings;
  /** Bayut listings brought onto the board (5 Dec 2026): the switch, the last run, how many cards. */
  bayutImport: { on: boolean; ranAt: string | null; cards: number };
};
export type PfEnvironment = "sandbox" | "live";

/**
 * Bayut and dubizzle (23 Nov 2026): what Portal settings may know of the
 * business's Bayut API token, the Bayut users the last good check read, and
 * which staff member is linked to which of them. The token never comes back.
 * Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §4, §5, §12
 */
export type BayutSettings = {
  saved: boolean;
  agencyName: string | null;
  tokenEnding: string | null;
  checkedAt: string | null;
  checkError: string | null;
  users: { id: number; name: string; email: string | null }[];
  links: { employeeId: string; bayutUserId: number }[];
  /** Staff who asked from "Connect my Bayut" to be linked to a profile (17 Dec 2026). */
  requests?: BayutLinkRequest[];
};
export type BayutLinkRequest = { employeeId: string; employeeName: string; bayutUserId: number; bayutUserName: string | null; requestedAt: string };
/** A save or a check: the settings, and whether the token is another account's (every Bayut and dubizzle switch was then turned off). */
export type BayutCheckAnswer = PortalSettingsData & { accountChanged: boolean };
/** A deep Bayut location, named by its breadcrumb ("UAE › Dubai › Business Bay › …"). */
export type BayutLocation = { id: number; name: string };

/** Where an <img> loads a unit's photo; it carries the session cookie itself. */
export function unitPhotoUrl(slug: BusinessSlug, unitId: string, photoId: string): string {
  return `${API_URL}/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/photos/${encodeURIComponent(photoId)}`;
}

export function uploadUnitPhoto(slug: BusinessSlug, unitId: string, photo: Blob): Promise<{ id: string; width: number; height: number }> {
  const form = new FormData();
  form.set("photo", photo, "photo.jpg");
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/photos`, { method: "POST", body: form });
}

export function orderUnitPhotos(slug: BusinessSlug, unitId: string, ids: string[]): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/photos/order`, { method: "POST", body: JSON.stringify({ ids }) });
}

export function removeUnitPhoto(slug: BusinessSlug, unitId: string, photoId: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/photos/${encodeURIComponent(photoId)}`, { method: "DELETE" });
}

export function setUnitPortalWanted(slug: BusinessSlug, unitId: string, portal: PortalTargetName, wanted: boolean): Promise<BoardUnit> {
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/portals/${portal}`, { method: "POST", body: JSON.stringify({ wanted }) });
}

// SFS staff CRM piece 3 (7 Dec 2026): the two-step add form, the Clients tab and tags on a person.
export type OwnerMatch = { contactId: string; name: string; phone: string; inBook: boolean };
export type NewOwner = { name: string; phone: string; email?: string; notes?: string };
export type AddFormContext = {
  today: string;
  orn: string | null;
  agentBrn: string | null;
  agentActive: boolean;
  bayutConnected: boolean;
  agentOnBayut: boolean;
};
export type AddUnitPayload = {
  addKey: string;
  owner: { contactId: string } | NewOwner;
  unit: UnitInput & {
    reference: string;
    purpose: "rent" | "sale" | null;
    bayutLocationId?: number;
    bayutLocationName?: string;
  };
};
export type AddUnitAnswer = { unit: BoardUnit; repeated: boolean; ownerNote: string | null; missing: string[] };
export type UnitChip = "Draft" | "Sending to Bayut" | "Live on Bayut" | "Refused" | "Let" | "Sold" | "Withdrawn";
export type OwnerClient = {
  contactId: string;
  name: string;
  phone: string;
  email: string | null;
  tags: string[];
  lastContactAt: string | null;
  units: { id: string; reference: string; community: string | null; chip: UnitChip }[];
};

export function findOwners(slug: BusinessSlug, q: string): Promise<{ owners: OwnerMatch[] }> {
  return request(`/api/organizations/${slug}/workflow-board/owners?q=${encodeURIComponent(q)}`);
}

export function getAddFormContext(slug: BusinessSlug, agentId: string | null): Promise<AddFormContext> {
  return request(`/api/organizations/${slug}/workflow-board/add-context?agent=${encodeURIComponent(agentId ?? "")}`);
}

export function addUnitWithOwner(slug: BusinessSlug, payload: AddUnitPayload): Promise<AddUnitAnswer> {
  return request(`/api/organizations/${slug}/workflow-board/add-unit`, { method: "POST", body: JSON.stringify(payload) });
}

export function listUnitOnBayut(slug: BusinessSlug, unitId: string): Promise<BoardUnit> {
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/list`, { method: "POST" });
}

export function getUnitListingCheck(slug: BusinessSlug, unitId: string): Promise<{ missing: string[] }> {
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/listing-check`);
}

export function getOwnerClients(slug: BusinessSlug): Promise<{ clients: OwnerClient[] }> {
  return request(`/api/organizations/${slug}/workflow-board/clients`);
}

export function setPersonTags(slug: BusinessSlug, contactId: string, tags: string[]): Promise<{ tags: string[] }> {
  return request(`/api/organizations/${slug}/workflow-board/people/${encodeURIComponent(contactId)}/tags`, { method: "PUT", body: JSON.stringify({ tags }) });
}

// SFS staff CRM piece 4 (7 Dec 2026): "Write it for me" and the price check.
export type ListingFacts = {
  purpose: "rent" | "sale" | null;
  propertyType: PropertyType | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sizeSqft: number | null;
  furnishing: string | null;
  community: string | null;
  building: string | null;
  priceAed: number | null;
};

export function writeListingText(
  slug: BusinessSlug,
  facts: ListingFacts
): Promise<{ title: string; description: string; titleAr?: string | null; descriptionAr?: string | null }> {
  return request(`/api/organizations/${slug}/workflow-board/write-listing`, { method: "POST", body: JSON.stringify(facts) });
}

export function getPriceCheck(slug: BusinessSlug, facts: ListingFacts): Promise<{ line: string | null }> {
  const q = new URLSearchParams();
  if (facts.purpose) q.set("purpose", facts.purpose);
  if (facts.propertyType) q.set("propertyType", facts.propertyType);
  if (facts.community) q.set("community", facts.community);
  if (facts.bedrooms !== null) q.set("bedrooms", String(facts.bedrooms));
  if (facts.priceAed !== null) q.set("price", String(facts.priceAed));
  return request(`/api/organizations/${slug}/workflow-board/price-check?${q.toString()}`);
}

export function getPortalSettings(slug: BusinessSlug): Promise<PortalSettingsData> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings`);
}

export function savePortalOrn(slug: BusinessSlug, orn: string | null): Promise<PortalSettingsData> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings`, { method: "PATCH", body: JSON.stringify({ orn }) });
}

/** The XML feed's address: left in code, hidden from screens since the Bayut connection (23 Nov 2026, spec §16.13). */
export function makeNewPortalFeed(slug: BusinessSlug): Promise<PortalSettingsData> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/feed`, { method: "POST" });
}

/** Saves Property Finder's key and secret and checks them; the answer never carries them back. */
export function savePfKey(
  slug: BusinessSlug,
  input: { apiKey: string; apiSecret: string; environment: PfEnvironment }
): Promise<PortalSettingsData> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/property-finder`, { method: "PUT", body: JSON.stringify(input) });
}

export function checkPfKey(slug: BusinessSlug): Promise<PortalSettingsData> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/property-finder/check`, { method: "POST" });
}

export function disconnectPf(slug: BusinessSlug): Promise<PortalSettingsData> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/property-finder`, { method: "DELETE" });
}

/** Saves the Bayut API token and checks it (admins); the answer never carries it back. */
export function saveBayutToken(slug: BusinessSlug, token: string): Promise<BayutCheckAnswer> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/bayut`, { method: "PUT", body: JSON.stringify({ token }) });
}

export function checkBayutToken(slug: BusinessSlug): Promise<BayutCheckAnswer> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/bayut/check`, { method: "POST" });
}

/** Disconnect: the token and the agent links go; listings already on Bayut stay until removed in Profolio. */
export function removeBayutToken(slug: BusinessSlug): Promise<PortalSettingsData> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/bayut`, { method: "DELETE" });
}

/** An agent's Bayut user, one of those the last check read; null unlinks them. */
export function linkBayutAgent(slug: BusinessSlug, employeeId: string, bayutUserId: number | null): Promise<PortalSettingsData> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/bayut/agents/${encodeURIComponent(employeeId)}`, {
    method: "PUT",
    body: JSON.stringify({ bayutUserId }),
  });
}

/** "Bring our Bayut listings onto the board" (5 Dec 2026); on runs a check at once. */
export function setBayutImportOn(slug: BusinessSlug, on: boolean): Promise<PortalSettingsData> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/bayut/import`, { method: "PUT", body: JSON.stringify({ on }) });
}

/** "Check Bayut now": one sync run, queued. */
export function checkBayutNow(slug: BusinessSlug): Promise<{ queued: true }> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/bayut/sync`, { method: "POST" });
}

/** "Put back on Bayut" (10 Dec 2026): Bayut publishes the brought-in listing again; the card comes back. A 409 carries Bayut's words. */
export function putBackOnBayut(slug: BusinessSlug, unitId: string): Promise<BoardUnit> {
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/bayut-import/put-back`, { method: "POST" });
}

/** "Take off Bayut" on a card brought in from Bayut: Bayut's soft delete; the card comes back. A 409 carries Bayut's words. */
export function takeOffBayut(slug: BusinessSlug, unitId: string): Promise<BoardUnit> {
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/bayut-import/take-off`, { method: "POST" });
}

/** What everyone at the business sees on the Bayut page (5 Dec 2026): never the token; its ending only for an admin. */
export type BayutStatusData = {
  bayut: { saved: boolean; agencyName: string | null; tokenEnding: string | null; checkedAt: string | null; checkError: string | null };
  bayutImport: PortalSettingsData["bayutImport"];
};

export function getBayutStatus(slug: BusinessSlug): Promise<BayutStatusData> {
  return request(`/api/organizations/${slug}/workflow-board/bayut`);
}

/** Every listing of the business live on Bayut or dubizzle, for everyone there (8 Dec 2026). */
export function getLiveListings(slug: BusinessSlug): Promise<{ listings: LiveListing[] }> {
  return request(`/api/organizations/${slug}/workflow-board/bayut/live`);
}

/** Bayut's deep locations matching `q` (3+ characters) in the unit's city (blank is Dubai), for a card's Bayut location. */
export function searchBayutLocations(slug: BusinessSlug, q: string, city: string): Promise<BayutLocation[]> {
  return request(`/api/organizations/${slug}/workflow-board/bayut/locations?q=${encodeURIComponent(q)}&city=${encodeURIComponent(city)}`);
}

/** Pocket listings (7 Nov 2026): keep a unit off-market, or bring it back. */
export function setUnitPocket(slug: BusinessSlug, unitId: string, pocket: boolean): Promise<BoardUnit> {
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/pocket`, { method: "POST", body: JSON.stringify({ pocket }) });
}

/** A private link for one buyer on the board, with the message to send. */
export function sharePocket(
  slug: BusinessSlug,
  unitId: string,
  dealId: string
): Promise<{ share: PocketShare; url: string; message: string; whatsappUrl: string | null }> {
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/pocket/shares`, {
    method: "POST",
    body: JSON.stringify({ dealId }),
  });
}

/** The calendar (16 Dec 2026): tasks and appointments by day, week or month. */
export type CalendarData = { view: CalendarView; date: string; today: string; days: string[]; timezone: string; entries: CalendarEntry[] };
export function getCalendar(slug: BusinessSlug, view: CalendarView, date: string | null): Promise<CalendarData> {
  const q = new URLSearchParams({ view });
  if (date) q.set("date", date);
  return request(`/api/organizations/${slug}/calendar?${q.toString()}`);
}
export function setTaskPlan(slug: BusinessSlug, taskId: string, plan: TaskPlan): Promise<{ entry: CalendarEntry }> {
  return request(`/api/organizations/${slug}/calendar/tasks/${encodeURIComponent(taskId)}`, { method: "PATCH", body: JSON.stringify(plan) });
}
export function moveAppointment(slug: BusinessSlug, bookingId: string, move: { startsAt: string; endsAt: string }): Promise<{ entry: CalendarEntry }> {
  return request(`/api/organizations/${slug}/calendar/appointments/${encodeURIComponent(bookingId)}/move`, { method: "POST", body: JSON.stringify(move) });
}
export function setAppointmentLabel(slug: BusinessSlug, bookingId: string, label: Label | null): Promise<{ entry: CalendarEntry }> {
  return request(`/api/organizations/${slug}/calendar/appointments/${encodeURIComponent(bookingId)}`, { method: "PATCH", body: JSON.stringify({ label }) });
}

/** Leads (16 Dec 2026): the leads lead forms brought in. */
/** REM-style off-plan projects (16 Dec 2026): everyone reads, an admin keeps the list. */
export function getOffPlanProjects(slug: BusinessSlug): Promise<{ projects: OffPlanProject[]; canEdit: boolean }> {
  return request(`/api/organizations/${slug}/offplan-projects`);
}
export function saveOffPlanProject(slug: BusinessSlug, id: string | null, fields: OffPlanFields): Promise<{ project: OffPlanProject }> {
  return request(id ? `/api/organizations/${slug}/offplan-projects/${encodeURIComponent(id)}` : `/api/organizations/${slug}/offplan-projects`, {
    method: id ? "PUT" : "POST",
    body: JSON.stringify(fields),
  });
}
/** Many projects from a spreadsheet at once, and which ones the website shows (26 Dec 2026, admins). */
export type OffPlanLoadResult = { added: number; updated: number; skipped: number; problems: OffPlanRowProblem[] };
export function loadOffPlanProjects(slug: BusinessSlug, rows: OffPlanSheetRaw[]): Promise<OffPlanLoadResult> {
  return request(`/api/organizations/${slug}/offplan-projects/import`, { method: "POST", body: JSON.stringify({ rows }) });
}
export function setOffPlanOnWebsite(slug: BusinessSlug, id: string, on: boolean): Promise<{ project: OffPlanProject }> {
  return request(`/api/organizations/${slug}/offplan-projects/${encodeURIComponent(id)}/website`, { method: "PUT", body: JSON.stringify({ on }) });
}
export function deleteOffPlanProject(slug: BusinessSlug, id: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/offplan-projects/${encodeURIComponent(id)}`, { method: "DELETE" });
}
/** The agency website (16 Dec 2026): its switch, headline and public link. */
export type WebsiteView = {
  settings: { enabled: boolean; headline: string | null; about: string | null; leadFormId: string | null };
  path: string;
  canEdit: boolean;
};
export function getWebsite(slug: BusinessSlug): Promise<WebsiteView> {
  return request(`/api/organizations/${slug}/website`);
}
export function saveWebsite(slug: BusinessSlug, fields: { enabled: boolean; headline: string; about: string }): Promise<WebsiteView> {
  return request(`/api/organizations/${slug}/website`, { method: "PUT", body: JSON.stringify(fields) });
}
/** REM's teams and permission sets (16 Dec 2026): the owner or a business admin keeps them on Team. */
export type StaffTeamView = TeamFields & { id: string };
export type PermissionSetView = PermissionSetFields & { id: string; staffIds: string[] };
export function getStaffTeams(slug: BusinessSlug): Promise<{ teams: StaffTeamView[] }> {
  return request(`/api/organizations/${slug}/staff-teams`);
}
export function saveStaffTeam(slug: BusinessSlug, id: string | null, fields: TeamFields): Promise<{ team: StaffTeamView }> {
  return request(id ? `/api/organizations/${slug}/staff-teams/${encodeURIComponent(id)}` : `/api/organizations/${slug}/staff-teams`, {
    method: id ? "PUT" : "POST",
    body: JSON.stringify(fields),
  });
}
export function deleteStaffTeam(slug: BusinessSlug, id: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/staff-teams/${encodeURIComponent(id)}`, { method: "DELETE" });
}
export function getPermissionSets(slug: BusinessSlug): Promise<{ sets: PermissionSetView[] }> {
  return request(`/api/organizations/${slug}/permission-sets`);
}
export function savePermissionSet(slug: BusinessSlug, id: string | null, fields: PermissionSetFields): Promise<{ set: PermissionSetView }> {
  return request(id ? `/api/organizations/${slug}/permission-sets/${encodeURIComponent(id)}` : `/api/organizations/${slug}/permission-sets`, {
    method: id ? "PUT" : "POST",
    body: JSON.stringify(fields),
  });
}
export function deletePermissionSet(slug: BusinessSlug, id: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/permission-sets/${encodeURIComponent(id)}`, { method: "DELETE" });
}
export function giveStaffPermissionSet(slug: BusinessSlug, employeeId: string, setId: string | null): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/staff/${encodeURIComponent(employeeId)}/permission-set`, { method: "PUT", body: JSON.stringify({ setId }) });
}
/** rights: REM teams and permission sets (16 Dec 2026) — what this viewer may do beyond their own leads. */
export type LeadRights = { assign: boolean; settings: boolean; team: boolean };
/** totals: REM's tiles over every lead the viewer sees, not only the 200 listed (REM polish, 17 Dec 2026). */
export type LeadTotals = { all: { count: number; amountAed: number }; byStatus: Record<string, { count: number; amountAed: number }> };
/** view: REM's Pool leads (nobody has them yet) and Data leads (past Bayut enquiries); live by default (17 Dec 2026). */
export function getLeads(slug: BusinessSlug, view?: "live" | "pool" | "data"): Promise<{ leads: CapturedLead[]; totals?: LeadTotals; admin: boolean; rights?: LeadRights }> {
  return request(`/api/organizations/${slug}/captured-leads?view=${view ?? "live"}`);
}
export function takeLead(slug: BusinessSlug, leadId: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/captured-leads/${encodeURIComponent(leadId)}/take`, { method: "POST" });
}
export function markLeadContacted(slug: BusinessSlug, leadId: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/captured-leads/${encodeURIComponent(leadId)}/contacted`, { method: "POST" });
}
/** REM statuses (16 Dec 2026): move a lead, mark it hot / warm / cold, or set its AED amount. */
export function setLeadStatus(slug: BusinessSlug, leadId: string, change: LeadStatusChange): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/captured-leads/${encodeURIComponent(leadId)}/status`, { method: "POST", body: JSON.stringify(change) });
}
/** One Leads screen (26 Dec 2026), real estate only: the board or list, one lead with its history, comments, adding one. */
export type LeadDetail = {
  lead: CapturedLead;
  notes: LeadNote[];
  conversationId: string | null;
  others: { id: string; title: string; status: LeadStatusKey; at: string }[];
  canChange: boolean;
};
export function getLeadBoard(
  slug: BusinessSlug,
  filter: LeadBoardFilter,
  opts: { per?: number; list?: boolean; limit?: number } = {}
): Promise<{ board: LeadBoard; me: string | null; admin: boolean; rights: LeadRights }> {
  const q = leadBoardQuery(filter);
  if (opts.list) q.set("mode", "list");
  if (opts.per) q.set("per", String(opts.per));
  if (opts.limit) q.set("limit", String(opts.limit));
  return request(`/api/organizations/${slug}/lead-board?${q}`);
}
export function getLeadDetail(slug: BusinessSlug, leadId: string): Promise<LeadDetail> {
  return request(`/api/organizations/${slug}/lead-board/${encodeURIComponent(leadId)}`);
}
export function addLeadComment(slug: BusinessSlug, leadId: string, body: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/lead-board/${encodeURIComponent(leadId)}/comments`, { method: "POST", body: JSON.stringify({ body }) });
}
export function addLead(slug: BusinessSlug, lead: { name: string; phone: string; email: string; comment: string; employeeId: string }): Promise<{ leadId: string } | { already: string }> {
  return request(`/api/organizations/${slug}/lead-board`, { method: "POST", body: JSON.stringify(lead) });
}
/** The simple dashboard (26 Dec 2026): scoped like Leads. */
export function getSalesDashboard(slug: BusinessSlug): Promise<{ dashboard: SalesDashboard; canSetGoals: boolean }> {
  return request(`/api/organizations/${slug}/sales-dashboard`);
}
/** REM's lead reports (16 Dec 2026). */
/** REM's scheduled email report (16 Dec 2026): admins only. */
export type LeadReportSchedule = { frequency: "off" | "daily" | "weekly"; recipients: string[]; lastSentAt: string | null; lastError: string | null };
export function getLeadReportSchedule(slug: BusinessSlug): Promise<{ schedule: LeadReportSchedule }> {
  return request(`/api/organizations/${slug}/lead-report-schedule`);
}
export function saveLeadReportSchedule(slug: BusinessSlug, frequency: LeadReportSchedule["frequency"], recipients: string): Promise<{ schedule: LeadReportSchedule }> {
  return request(`/api/organizations/${slug}/lead-report-schedule`, { method: "PUT", body: JSON.stringify({ frequency, recipients }) });
}
export function sendLeadReportNow(slug: BusinessSlug): Promise<{ sentTo: string[] }> {
  return request(`/api/organizations/${slug}/lead-report-schedule/send-now`, { method: "POST" });
}
/** REM's email follow-up sequences (16 Dec 2026): admins only. */
export type LeadFollowUp = LeadSequenceFields & { id: string; activeSince: string | null; sent: number; failed: number };
export function getLeadSequences(slug: BusinessSlug): Promise<{ sequences: LeadFollowUp[]; businessMailbox?: boolean }> {
  return request(`/api/organizations/${slug}/lead-sequences`);
}
export function saveLeadSequence(slug: BusinessSlug, id: string | null, fields: LeadSequenceFields): Promise<{ sequence: LeadFollowUp }> {
  return request(id ? `/api/organizations/${slug}/lead-sequences/${encodeURIComponent(id)}` : `/api/organizations/${slug}/lead-sequences`, {
    method: id ? "PUT" : "POST",
    body: JSON.stringify(fields),
  });
}
export function deleteLeadSequence(slug: BusinessSlug, id: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/lead-sequences/${encodeURIComponent(id)}`, { method: "DELETE" });
}
export function getLeadReport(slug: BusinessSlug, days = 30): Promise<{ report: LeadReport; admin: boolean }> {
  return request(`/api/organizations/${slug}/lead-report?days=${days}`);
}
export function assignLead(slug: BusinessSlug, leadId: string, employeeId: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/captured-leads/${encodeURIComponent(leadId)}/assign`, { method: "POST", body: JSON.stringify({ employeeId }) });
}
export type LeadFormWithLinks = LeadFormView & { url: string; webhookUrl: string };
export function getLeadForms(slug: BusinessSlug): Promise<{ forms: LeadFormWithLinks[] }> {
  return request(`/api/organizations/${slug}/lead-forms`);
}
export function saveLeadForm(slug: BusinessSlug, formId: string | null, fields: LeadFormFields): Promise<{ form: LeadFormWithLinks }> {
  return formId
    ? request(`/api/organizations/${slug}/lead-forms/${encodeURIComponent(formId)}`, { method: "PATCH", body: JSON.stringify(fields) })
    : request(`/api/organizations/${slug}/lead-forms`, { method: "POST", body: JSON.stringify(fields) });
}

/** Proposals (16 Dec 2026): a deal's sent links. */
export function getDealProposals(slug: BusinessSlug, dealId: string): Promise<{ proposals: DealProposal[] }> {
  return request(`/api/organizations/${slug}/workflow-board/deals/${encodeURIComponent(dealId)}/proposals`);
}

/** One private link of the units offered to a deal, with the message to send and the units left out. */
export function sendProposal(
  slug: BusinessSlug,
  dealId: string,
  options: ProposalOptions
): Promise<{ proposal: DealProposal; leftOut: { unitId: string; title: string; reason: string }[]; url: string; message: string; whatsappUrl: string | null }> {
  return request(`/api/organizations/${slug}/workflow-board/deals/${encodeURIComponent(dealId)}/proposals`, {
    method: "POST",
    body: JSON.stringify(options),
  });
}

export function stopProposal(slug: BusinessSlug, dealId: string, proposalId: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/workflow-board/deals/${encodeURIComponent(dealId)}/proposals/${encodeURIComponent(proposalId)}`, {
    method: "DELETE",
  });
}

export function revokePocketShare(slug: BusinessSlug, unitId: string, shareId: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/workflow-board/units/${encodeURIComponent(unitId)}/pocket/shares/${encodeURIComponent(shareId)}`, {
    method: "DELETE",
  });
}

export function saveAgentBrn(slug: BusinessSlug, employeeId: string, brn: string | null): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/workflow-board/agents/${encodeURIComponent(employeeId)}/brn`, { method: "PATCH", body: JSON.stringify({ brn }) });
}

export function refreshForecast(orgSlug: BusinessSlug): Promise<{
  scored: number;
  written: number;
  refusedAsBackdated: number;
  blocked: number;
}> {
  return request(`/api/organizations/${orgSlug}/forecast/refresh`, { method: "POST" });
}

// ============================================================
// Header: search, and the signed-in account
// ============================================================

export interface SearchHit {
  kind: "contact" | "task";
  id: string;
  title: string;
  detail: string | null;
  businessName: string;
  businessSlug: string;
  href: string;
}

export function searchAll(term: string): Promise<{ hits: SearchHit[]; term: string }> {
  return request(`/api/search?q=${encodeURIComponent(term)}`);
}

export interface Me {
  email: string;
  role: "operator" | "employee";
  fullName: string | null;
  /** The signed-in staff member's own id. Absent for operators, who are not staff. */
  employeeId?: string;
  employeeCode?: string;
  businessName: string | null;
  businessSlug: string | null;
  whatsappNumber: string | null;
  avatarUrl: string | null;
  jobTitle: string | null;
  /** The zone this person's working hours and presence are read in. */
  timezone?: string | null;
  /** Their business's admin (migration 119): the screens show the whole of their business. */
  businessAdmin?: boolean;
  /**
   * Your own last sign-in, and what from.
   *
   * On your own record because you are the only person who can say whether it
   * was you. A shared or leaked access code looks like ordinary use from every
   * other angle, and like an unfamiliar device from this one.
   */
  lastLoginAt: string | null;
  lastLoginDevice: string | null;
  /** False for operators — there is no operator profile to change. */
  editable: boolean;
}

export function getMe(): Promise<Me> {
  return request("/api/me");
}

/** Make a staff member their business's admin, or not (owner only, migration 119). */
export function setBusinessAdmin(
  slug: BusinessSlug,
  employeeId: string,
  on: boolean
): Promise<{ employeeId: string; businessAdmin: boolean }> {
  return request(`/api/organizations/${slug}/employees/${employeeId}/business-admin`, {
    method: "PATCH",
    body: JSON.stringify({ on }),
  });
}

// ============================================================
// Phone alerts (phone push, 4 Nov 2026) — the signed-in person's own devices.
// ============================================================

export type PushMode = "mine" | "all" | "paused";

export interface PushDevice {
  id: string;
  label: string | null;
  previews: boolean;
  mode: PushMode;
  lastSuccessAt: string | null;
  failureCount: number;
}

export function getPushDevices(): Promise<{ configured: boolean; publicKey: string | null; devices: PushDevice[] }> {
  return request("/api/me/push");
}

export function registerPushDevice(subscription: PushSubscriptionJSON, label?: string): Promise<{ device: PushDevice }> {
  return request("/api/me/push", {
    method: "POST",
    body: JSON.stringify({ endpoint: subscription.endpoint, keys: subscription.keys, label }),
  });
}

export function updatePushDevice(id: string, patch: { previews?: boolean; mode?: PushMode }): Promise<{ device: PushDevice }> {
  return request(`/api/me/push/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function removePushDevice(id: string): Promise<{ ok: true }> {
  return request(`/api/me/push/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function testPushDevice(id: string): Promise<{ outcome: "ok" | "gone" | "failed" }> {
  return request(`/api/me/push/${encodeURIComponent(id)}/test`, { method: "POST" });
}

/** Signing out: the server forgets the phone at this push address (lib/sign-out.ts). */
export function forgetPushDevice(endpoint: string): Promise<{ ok: true }> {
  return request(`/api/me/push/forget`, { method: "POST", body: JSON.stringify({ endpoint }) });
}

export function updateMe(input: {
  fullName?: string;
  whatsappNumber?: string | null;
  avatarUrl?: string | null;
  jobTitle?: string | null;
}): Promise<{ ok: true }> {
  return request("/api/me", { method: "PATCH", body: JSON.stringify(input) });
}

/* ---------------------------------------------------------------- automations */

export interface AutomationRecord {
  id: string;
  organizationId: string;
  businessName: string;
  triggerOperator: string;
  action: string;
  assigneeId: string | null;
  assigneeName: string | null;
  isActive: boolean;
  createdBy: string;
  createdAt: string;
  /** How many times it has acted. The only number that says whether it earns its keep. */
  timesRun: number;
  lastRanAt: string | null;
}

export interface AutomationOption {
  action: string;
  describes: string;
  operators: string[];
  needsAssignee: boolean;
}

/**
 * What may be automated, from the rules themselves.
 *
 * Fetched rather than hardcoded in the form: the server derives this from the
 * same allow-list that refuses a bad pair, so a menu cannot offer something the
 * create call would then reject. A form that lets you choose an option and then
 * says no is a form that was written from memory.
 */
export function getAutomationOptions(): Promise<{ actions: AutomationOption[] }> {
  return request("/api/automations/options");
}

export function getAutomations(business?: BusinessSlug | ""): Promise<{ automations: AutomationRecord[] }> {
  const query = business ? `?business=${encodeURIComponent(business)}` : "";
  return request(`/api/automations${query}`);
}

export function createAutomation(input: {
  business?: BusinessSlug | "";
  triggerOperator: string;
  action: string;
  assigneeId?: string | null;
}): Promise<{ automation: AutomationRecord }> {
  return request("/api/automations", { method: "POST", body: JSON.stringify(input) });
}

/** One thing a rule actually did, or failed to do. */
export interface AutomationRun {
  id: string;
  automationId: string;
  action: string;
  subjectKind: string | null;
  subjectId: string | null;
  /** Non-null means the rule fired and the action was refused. */
  failedReason: string | null;
  ranAt: string;
}

/**
 * What the rules have been doing.
 *
 * Without this a rule is a promise nobody can check. "Assign every urgent
 * finding to Sara" either has been assigning them or has been failing on every
 * one -- and from the rules list those look identical, because both show an
 * active rule and neither shows a result.
 *
 * `failedReason` is the whole reason this is worth a screen: a rule that fires
 * and is refused is the case that costs somebody real work.
 */
export function getAutomationRuns(business?: BusinessSlug | ""): Promise<{ runs: AutomationRun[] }> {
  const query = business ? `?business=${encodeURIComponent(business)}` : "";
  return request(`/api/automations/runs${query}`);
}

export function setAutomationActive(
  id: string,
  isActive: boolean
): Promise<{ automation: AutomationRecord }> {
  return request(`/api/automations/${id}`, { method: "PATCH", body: JSON.stringify({ isActive }) });
}

/**
 * Remove a rule.
 *
 * Needed rather than nice: one rule per business, operator and action is a
 * unique index that an INACTIVE rule still occupies, so switching one off does
 * not free the slot. Without this, a rule pointed at the wrong person could
 * never be corrected.
 */
export function deleteAutomation(id: string): Promise<{ ok: true }> {
  return request(`/api/automations/${id}`, { method: "DELETE" });
}

// ============================================================
// A staff member's own desk
// ============================================================

export interface MyClient {
  id: string;
  waId: string;
  displayName: string | null;
  company: string | null;
  note: string | null;
  email: string | null;
  lastMessageAt: string | null;
  optedOut: boolean;
  hasSpoken: boolean;
}

export interface MyChannel {
  /**
   * Three states, kept distinct because two of them send and only one is
   * private. Collapsing them into a boolean is how a staff member concludes
   * they have their own line when every message leaves from the company's.
   */
  state: "own-number" | "claimed-but-not-on-the-account" | "shared" | "no-number";
  ownNumber: { phoneNumberId: string; displayNumber: string; verifiedName: string; quality: string | null } | null;
  sharedNumber: { displayNumber: string; verifiedName: string; quality: string | null } | null;
  personalNumberOnFile: string | null;
  canBroadcast: boolean;
  allowance: { used: number; cap: number | null; remaining: number | null };
  lookupFailed: string | null;
}

export function getMyClients(search?: string): Promise<{ clients: MyClient[] }> {
  const query = search?.trim() ? `?q=${encodeURIComponent(search.trim())}` : "";
  return request(`/api/my/clients${query}`);
}

export function addMyClient(input: {
  waId: string;
  displayName: string;
  company?: string;
  note?: string;
  email?: string;
}): Promise<{ client: MyClient }> {
  return request("/api/my/clients", { method: "POST", body: JSON.stringify(input) });
}

export function updateMyClient(
  id: string,
  patch: { displayName?: string; company?: string | null; note?: string | null }
): Promise<{ client: MyClient }> {
  return request(`/api/my/clients/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function releaseMyClient(id: string): Promise<{ ok: true }> {
  return request(`/api/my/clients/${id}/release`, { method: "POST" });
}

export function claimMyClient(id: string): Promise<{ ok: true }> {
  return request(`/api/my/clients/${id}/claim`, { method: "POST" });
}

export function getMyChannel(): Promise<MyChannel> {
  return request("/api/my/channel");
}

export function getAvailableNumbers(): Promise<{
  numbers: Array<{
    phoneNumberId: string;
    displayNumber: string;
    verifiedName: string;
    quality: string | null;
    isShared: boolean;
  }>;
}> {
  return request("/api/my/channel/available");
}

export interface MyCampaign {
  id: string;
  status: string;
  createdAt: string;
  templateName: string | null;
  channel: "whatsapp" | "email";
  emailSubject: string | null;
  /** Never tried: stopped or paused before reaching them. */
  notSent: number;
  sent: number;
  /** Of `sent`, confirmed on the phone by WhatsApp (a read counts). */
  delivered: number;
  failed: number;
  total: number;
  /** The commonest reasons, already in plain words. */
  topFailures: Array<{ reason: string; count: number }>;
}

/** One of the four things a campaign needs (services/campaign-readiness.ts). ok:null = could not check. */
export interface ReadinessCheck {
  key: "allowed" | "number" | "message" | "clients";
  ok: boolean | null;
  detail: string;
  fix: string | null;
}

export interface MyCampaignsView {
  campaigns: MyCampaign[];
  readiness: ReadinessCheck[];
  canBroadcast: boolean;
  /** cap and remaining are null when no ceiling is set here — not the same as unlimited. */
  allowance: { used: number; cap: number | null; remaining: number | null };
  /** Present only when the campaign is larger than the number can start today. */
  dailyCeiling: { tier: string | null; limit: number; usedToday: number; remainingToday: number } | null;
  /** WhatsApp's quality rating of the sending number, in words, when it is not green. */
  healthWarning: string | null;
  sendsFrom: string;
  /** id and lastInboundAt since 30 Oct 2026, for the Clients tab; optional for an older API. */
  audience: Array<{ id?: string; displayName: string | null; waId: string; lastInboundAt?: string | null }>;
  templates: Array<{ id: string; name: string; language: string; bodyParamCount: number }>;
  /** Messages this person wrote, in every state Meta has them in (28 Oct 2026). */
  myTemplates: MyTemplate[];
  /** Where an uploaded client list goes: this person's own book. */
  book: { businessSlug: BusinessSlug; employeeId: string };
  /**
   * Who a free-text quick message can reach now (29 Oct 2026): clients who wrote
   * to this person's own number in the last 24 hours. Optional so an older API
   * that does not send it leaves the panel hidden rather than broken.
   */
  quick?: {
    ownNumber: boolean;
    people: Array<{ displayName: string | null; waId: string; lastInboundAt: string }>;
  };
  /** The email side of the same book (26 Oct 2026). */
  email: EmailCampaignSide & {
    /** True when it leaves from their own mailbox, false for the business one. */
    fromOwn: boolean;
    audience: Array<{ displayName: string | null; email: string }>;
    senderName: string;
  };
}

export function getMyCampaigns(): Promise<MyCampaignsView> {
  return request("/api/my/campaigns");
}

export function sendMyCampaign(
  templateId: string,
  /** Only these clients, when some were chosen in the Clients tab (30 Oct 2026). */
  contactIds?: string[]
): Promise<{ broadcastId: string; enqueued: number }> {
  return request("/api/my/campaigns", {
    method: "POST",
    body: JSON.stringify(contactIds ? { templateId, contactIds } : { templateId }),
  });
}

/** The owner's view: every active person's four checks. */
export function getCampaignReadiness(
  business: string
): Promise<{ people: Array<{ employeeId: string; fullName: string; checks: ReadinessCheck[] }> }> {
  return request(`/api/organizations/${business}/campaign-readiness`);
}

/** One copy of a message to one number, through the campaign's own send. Leaves no campaign behind. */
export function sendMyCampaignTest(templateId: string, to: string): Promise<{ ok: true; messageId: string | null }> {
  return request("/api/my/campaigns/test", { method: "POST", body: JSON.stringify({ templateId, to }) });
}

/** What WhatsApp did with a test once it has said; "accepted" until then. */
export interface CampaignTestStatus {
  state: "accepted" | "sent" | "delivered" | "read" | "failed";
  reason: string | null;
  at: string;
}

export function getMyCampaignTestStatus(messageId: string): Promise<CampaignTestStatus> {
  return request(`/api/my/campaigns/test/${encodeURIComponent(messageId)}`);
}

export interface MyTemplate {
  id: string;
  name: string;
  label: string;
  language: string;
  /** Meta's word: APPROVED, PENDING, REJECTED, PAUSED, DISABLED… */
  status: string;
  isApproved: boolean;
}

/** Write a message of your own and send it to WhatsApp for approval. */
export function createMyTemplate(input: {
  label: string;
  language: "en" | "ar";
  text: string;
}): Promise<{ ok: true; name: string; status: string }> {
  return request("/api/my/templates", { method: "POST", body: JSON.stringify(input) });
}

/** Ask WhatsApp again what it decided about your messages. */
export function refreshMyTemplates(): Promise<{ ok: true }> {
  return request("/api/my/templates/refresh", { method: "POST" });
}

/** The words of an approved message, as the customer reads them (29 Oct 2026). */
export interface TemplateWording {
  text: { header: string | null; body: string; footer: string | null; buttons: string[] };
  bodyParamCount: number;
}

export function getMyTemplateText(templateId: string): Promise<TemplateWording> {
  return request(`/api/my/templates/${encodeURIComponent(templateId)}/text`);
}

export function getBusinessTemplateText(orgSlug: BusinessSlug, templateId: string): Promise<TemplateWording> {
  return request(`/api/broadcasts/${orgSlug}/templates/${encodeURIComponent(templateId)}/text`);
}

/** Free text, now, to everyone who wrote in the last 24 hours (29 Oct 2026). */
export function sendQuickMessage(
  text: string,
  /** Only these clients, when some were chosen in the Clients tab (30 Oct 2026). */
  contactIds?: string[]
): Promise<{ sent: number; failed: Array<{ name: string; reason: string }>; notRecorded?: string[] }> {
  return request("/api/my/quick-message", {
    method: "POST",
    body: JSON.stringify(contactIds ? { text, contactIds } : { text }),
  });
}

// ============================================================
// Bulk messaging, admins only (30 Oct 2026)
// ============================================================

export interface BulkNumber {
  phoneNumberId: string;
  label: string;
  isStaffNumber: boolean;
}

export function getBulkOverview(
  orgSlug: BusinessSlug
): Promise<{ numbers: BulkNumber[]; campaigns: BroadcastSummary[] }> {
  return request(`/api/bulk/${orgSlug}`);
}

/**
 * What WhatsApp itself counted for the newest campaigns, by campaign id (13 Nov
 * 2026). A campaign WhatsApp gave no answer for is simply not in the list.
 */
export function getBulkWhatsAppCounts(
  orgSlug: BusinessSlug
): Promise<{ counts: Record<string, import("./whatsapp-count").WhatsAppCount> }> {
  return request(`/api/bulk/${orgSlug}/whatsapp-counts`);
}

export interface BulkNumberView {
  templates: Array<{ id: string; name: string; language: string; bodyParamCount: number }>;
  customers: Array<{ id: string; displayName: string | null; waId: string; lastInboundAt: string | null }>;
  canSend: boolean;
  blocked: string | null;
  dailyLimit: number | null;
  /** At least this many new conversations started today (a floor: campaigns only). */
  usedToday: number | null;
  /** The admin's new approved messages still waiting for WhatsApp (30 Oct 2026). */
  pending: BulkPendingMessage[];
}

export interface BulkPendingMessage {
  id: string;
  name: string;
  label: string;
  language: string;
  status: string;
  /** WhatsApp's reason in a sentence, once Check again has read it. */
  reason: string | null;
  createdAt: string;
}

export function getBulkNumber(orgSlug: BusinessSlug, phoneNumberId: string): Promise<BulkNumberView> {
  return request(`/api/bulk/${orgSlug}/number/${encodeURIComponent(phoneNumberId)}`);
}

export function getBulkTemplateText(orgSlug: BusinessSlug, phoneNumberId: string, templateId: string): Promise<TemplateWording> {
  return request(
    `/api/bulk/${orgSlug}/number/${encodeURIComponent(phoneNumberId)}/templates/${encodeURIComponent(templateId)}/text`
  );
}

export function sendBulk(
  orgSlug: BusinessSlug,
  input: { phoneNumberId: string; templateId: string; contactIds: string[] }
): Promise<{ broadcastId: string; enqueued: number }> {
  return request(`/api/bulk/${orgSlug}/send`, { method: "POST", body: JSON.stringify(input) });
}

export function sendBulkQuick(
  orgSlug: BusinessSlug,
  input: { phoneNumberId: string; text: string; contactIds: string[] }
): Promise<{ sent: number; failed: Array<{ name: string; reason: string }>; notRecorded?: string[] }> {
  return request(`/api/bulk/${orgSlug}/quick`, { method: "POST", body: JSON.stringify(input) });
}

export function sendBulkTest(
  orgSlug: BusinessSlug,
  input: { phoneNumberId: string; templateId: string; to: string }
): Promise<{ ok: true; messageId: string | null }> {
  return request(`/api/bulk/${orgSlug}/test`, { method: "POST", body: JSON.stringify(input) });
}

export function getBulkTestStatus(messageId: string): Promise<CampaignTestStatus> {
  return request(`/api/bulk/test/${encodeURIComponent(messageId)}`);
}

// Adding numbers, AI writing and new approved messages (30 Oct 2026)

export interface BulkCustomerResult {
  line: number | null;
  waId: string;
  outcome: "added" | "already-known" | "refused";
  reason?: string;
  contactId?: string;
}

/** Numbers the page has already read into international form; refused whole without consent. */
export function addBulkCustomers(
  orgSlug: BusinessSlug,
  input: { phoneNumberId: string; consent: true; rows: Array<{ waId: string; displayName?: string | null; line?: number }> }
): Promise<{ results: BulkCustomerResult[]; added: number; alreadyKnown: number; refused: number }> {
  return request(`/api/bulk/${orgSlug}/customers`, { method: "POST", body: JSON.stringify(input) });
}

export type BulkMessageKind = "quick" | "approved";

export interface BulkWriterBrief {
  kind: BulkMessageKind;
  brief: string;
  tone?: "friendly" | "professional";
  length?: "short" | "detailed";
  language?: "en" | "ar";
}

/** `note`: the AI declined the brief and said why (3 Nov 2026); there are no drafts then. */
export function writeBulkDrafts(orgSlug: BusinessSlug, input: BulkWriterBrief): Promise<{ drafts: string[]; note?: string | null }> {
  return request(`/api/bulk/${orgSlug}/write`, { method: "POST", body: JSON.stringify(input) });
}

export function rewriteBulkDraft(
  orgSlug: BusinessSlug,
  input: { kind: BulkMessageKind; text: string; change: "shorter" | "formal" | "arabic" | "fix"; reason?: string }
): Promise<{ text: string }> {
  return request(`/api/bulk/${orgSlug}/rewrite`, { method: "POST", body: JSON.stringify(input) });
}

export function submitBulkTemplate(
  orgSlug: BusinessSlug,
  phoneNumberId: string,
  /** `sendTo`: the customers to send it to once WhatsApp approves it (3 Nov 2026). */
  input: { label: string; language: "en" | "ar"; text: string; sendTo?: string[] }
): Promise<{ name: string; status: string; waiting?: { broadcastId: string; recipients: number } | null }> {
  return request(`/api/bulk/${orgSlug}/number/${encodeURIComponent(phoneNumberId)}/templates`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function refreshBulkTemplates(
  orgSlug: BusinessSlug,
  phoneNumberId: string
): Promise<{
  pending: BulkPendingMessage[];
  templates: BulkNumberView["templates"];
  /** Campaigns this check sent on, now that WhatsApp approved their message (3 Nov 2026). */
  released?: Array<{ broadcastId: string; templateId: string; recipients: number }>;
  /** Approved, but kept waiting: WhatsApp would refuse the number right now. */
  held?: Array<{ broadcastId: string; templateId: string; reason: string }>;
}> {
  return request(`/api/bulk/${orgSlug}/number/${encodeURIComponent(phoneNumberId)}/templates/refresh`, { method: "POST" });
}

/** Which Meta business staff should choose when connecting WhatsApp (30 Oct 2026). */
export function getMainBusinessForStaff(): Promise<{ main: { id: string; name: string } | null }> {
  return request(connectionsPath("/api/connections/whatsapp/main-business"));
}

/** One staff member's WhatsApp, as the owner's setup checklist shows it. */
export interface WhatsAppSetupPerson {
  employeeId: string;
  fullName: string;
  jobTitle: string | null;
  connected: boolean;
  number: string | null;
  businessId: string | null;
  wabaId: string | null;
  canSend: string | null;
  problem: string | null;
  paymentRefusedAt: string | null;
  history: WhatsAppHistoryStatus | null;
  /** Why the number has to be connected again, in words. Null while it works. */
  lineProblem: string | null;
  onMainBusiness: boolean | null;
}

export interface WhatsAppSetup {
  main: { id: string; name: string; setBy: string | null; at: string } | null;
  suggestedBusinessId: string | null;
  businesses: string[];
  people: WhatsAppSetupPerson[];
  /** Meta's public Embedded Signup settings, for connecting someone from Team (30 Oct 2026). */
  signup: { configured: boolean; appId: string; configId: string; graphVersion: string };
}

/** Connect a staff member's WhatsApp Business app number from Team, as the owner (30 Oct 2026). */
export function connectStaffWhatsApp(
  orgSlug: BusinessSlug,
  employeeId: string,
  input: { code: string; wabaId?: string; phoneNumberId?: string }
): Promise<{ ok: true; number: string; history: string; businessWarning: string | null }> {
  return request(`/api/organizations/${orgSlug}/employees/${encodeURIComponent(employeeId)}/whatsapp-connect`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getWhatsAppSetup(orgSlug: BusinessSlug): Promise<WhatsAppSetup> {
  return request(`/api/organizations/${orgSlug}/whatsapp-setup`);
}

export function setMainBusiness(orgSlug: BusinessSlug, businessId: string, name: string): Promise<{ main: WhatsAppSetup["main"] }> {
  return request(`/api/organizations/${orgSlug}/whatsapp-setup/main-business`, {
    method: "POST",
    body: JSON.stringify({ businessId, name }),
  });
}

/** Send an email campaign to everyone in your book who can be emailed. */
export function sendMyEmailCampaign(input: {
  subject: string;
  body: string;
}): Promise<{ broadcastId: string; enqueued: number; plan: number[]; from: string }> {
  return request("/api/my/campaigns/email", { method: "POST", body: JSON.stringify(input) });
}

/** The same email, to one address you type. Leaves no campaign behind. */
export function sendMyEmailCampaignTest(input: {
  subject: string;
  body: string;
  to: string;
}): Promise<{ ok: true; from: string }> {
  return request("/api/my/campaigns/email/test", { method: "POST", body: JSON.stringify(input) });
}

/** Tidy a campaign email's wording; {name} is kept as written. */
export function polishCampaignText(text: string): Promise<{ text: string }> {
  return request("/api/my/campaigns/polish", { method: "POST", body: JSON.stringify({ text }) });
}

/** Resume or stop one of your own campaigns. */
export function controlMyCampaign(id: string, action: "resume" | "stop"): Promise<{ ok: true; requeued?: number }> {
  return action === "resume"
    ? request(`/api/my/campaigns/${id}/resume`, { method: "POST", body: "{}" })
    : request(`/api/my/campaigns/${id}/stop`, { method: "POST", body: "{}" });
}

export function claimMyNumber(phoneNumberId: string): Promise<{ ok: true }> {
  return request("/api/my/channel/claim", { method: "POST", body: JSON.stringify({ phoneNumberId }) });
}

export function releaseMyNumber(): Promise<{ ok: true }> {
  return request("/api/my/channel/release", { method: "POST" });
}

export interface MyLink {
  url: string | null;
  unavailableReason: string | null;
  handoverPossible: boolean;
  personalNumber: string | null;
  performance: { conversations: number; clients: number; firstAt: string | null };
}

export function getMyLink(): Promise<MyLink> {
  return request("/api/my/link");
}

export interface MyDay {
  who: {
    fullName: string;
    firstName: string;
    jobTitle: string | null;
    businessName: string;
    whatsappNumber: string | null;
  };
  waiting: Array<{
    conversationId: string;
    contactName: string | null;
    waId: string;
    waitingHours: number;
  }>;
  tasks: Array<{
    id: string;
    title: string;
    dueAt: string | null;
    isOverdue: boolean;
    contactName: string | null;
    conversationId: string | null;
  }>;
  appointments: Array<{
    id: string;
    subject: string | null;
    startsAt: string;
    timezone: string;
    contactName: string | null;
  }>;
  counts: {
    waiting: number;
    openTasks: number;
    overdue: number;
    appointments: number;
    clients: number;
    neverSpoken: number;
    referredConversations: number;
  };
  nudges: Array<{ kind: string; severity: "urgent" | "warn" | "info"; text: string; href?: string }>;
}

export function getMyDay(): Promise<MyDay> {
  return request("/api/my/day");
}

export interface AssistantFile {
  name: string;
  mediaType: string;
  /** base64 without the data: prefix. */
  data: string;
}

export function askAssistant(
  question: string,
  history: Array<{ role: "user" | "assistant"; text: string }>,
  attachments: AssistantFile[] = []
): Promise<{ answer: string }> {
  return request("/api/assistant", {
    method: "POST",
    // Only the last few turns are sent. The server bounds it too — a history
    // the caller supplies is a history the caller can forge, so it is used for
    // continuity of wording and never for access.
    body: JSON.stringify({ question, history: history.slice(-6), attachments }),
  });
}

/**
 * A file the browser has read, ready to send.
 *
 * Reads as a data URI and splits off the prefix rather than using
 * `arrayBuffer` and encoding by hand: FileReader is what every browser here
 * has, and the base64 it produces is the format the API wants.
 */
export function readFileForAssistant(file: File): Promise<AssistantFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`${file.name} could not be read.`));
    reader.onload = () => {
      const raw = String(reader.result);
      const comma = raw.indexOf(",");
      resolve({
        name: file.name,
        // The browser's type, falling back to the extension where it gives
        // none — an empty type would be refused as unreadable, which is a
        // confusing answer for an ordinary .txt.
        mediaType: file.type || guessType(file.name),
        data: comma === -1 ? raw : raw.slice(comma + 1),
      });
    };
    reader.readAsDataURL(file);
  });
}

function guessType(name: string): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const known: Record<string, string> = {
    txt: "text/plain",
    csv: "text/csv",
    md: "text/markdown",
    json: "application/json",
    html: "text/html",
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
  };
  return known[ext] ?? "application/octet-stream";
}

export interface SocialConnection {
  id: string;
  provider: string;
  displayName: string | null;
  avatarUrl: string | null;
  scopes: string[];
  connectedAt: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  /** What came in from before it was connected (24 Dec 2026). Null until read. */
  broughtIn: { messages: number; oldest: string | null; done: boolean } | null;
  usable: boolean;
}

export interface ConnectionProvider {
  id: string;
  name: string;
  configured: boolean;
  offers: string;
  cannot: string;
  needs: string | null;
  scopes: string[];
  /**
   * WhatsApp only: the public values the browser hands to Meta's Embedded Signup
   * popup. Present (and non-empty) only when that provider is configured; absent
   * on TikTok/Gmail, which redirect instead of opening an in-page popup.
   */
  appId?: string;
  configId?: string;
  graphVersion?: string;
}

/**
 * The business an admin is connecting for (3 Nov 2026). An admin's connections
 * live in their seat in one business at a time, so every connections call names
 * it; staff never set it, and their calls are unchanged.
 */
let connectionsBusiness: string | null = null;

export function setConnectionsBusiness(slug: string | null): void {
  connectionsBusiness = slug;
}

/** A connections path, naming the chosen business when an admin has chosen one. */
export function connectionsPath(path: string): string {
  if (!connectionsBusiness) return path;
  return `${path}${path.includes("?") ? "&" : "?"}business=${encodeURIComponent(connectionsBusiness)}`;
}

export function getConnections(): Promise<{
  connections: SocialConnection[];
  providers: ConnectionProvider[];
  /** An admin only: every business, and the one chosen (null when none is). */
  businesses?: Array<{ slug: string; name: string }>;
  business?: string | null;
}> {
  return request(connectionsPath("/api/connections"));
}

/** A WhatsApp number reaching Nexus that nobody holds (admins only; 5 Nov 2026). */
export interface UnheldWhatsAppNumber {
  phoneNumberId: string;
  displayNumber: string | null;
  verifiedName: string | null;
  firstSeen: string;
  lastSeen: string;
  messages: number;
  receipts: number;
}

export function getUnheldWhatsAppNumbers(): Promise<{ numbers: UnheldWhatsAppNumber[] }> {
  return request(connectionsPath("/api/connections/whatsapp/unheld"));
}

export function startTikTokConnect(): Promise<{ url: string }> {
  return request(connectionsPath("/api/connections/tiktok/start"));
}

export interface TikTokInsights {
  profile: {
    displayName: string | null;
    username: string | null;
    avatarUrl: string | null;
    followerCount: number | null;
  };
  videos: Array<{
    id: string;
    title: string | null;
    viewCount: number | null;
    likeCount: number | null;
    createdAt: string | null;
    shareUrl: string | null;
  }>;
  canReadVideos: boolean;
}

export function getTikTokInsights(): Promise<TikTokInsights> {
  return request(connectionsPath("/api/connections/tiktok/insights"));
}

export function disconnectTikTok(): Promise<{ ok: boolean }> {
  return request(connectionsPath("/api/connections/tiktok"), { method: "DELETE" });
}

export interface ClientMail {
  id: string;
  threadId: string;
  from: string | null;
  to: string | null;
  subject: string | null;
  snippet: string | null;
  receivedAt: string | null;
  unread: boolean;
}

export function startGmailConnect(): Promise<{ url: string }> {
  return request(connectionsPath("/api/connections/gmail/start"));
}

export function startFacebookConnect(): Promise<{ url: string }> {
  return request(connectionsPath("/api/connections/facebook/start"));
}

export function startInstagramConnect(): Promise<{ url: string }> {
  return request(connectionsPath("/api/connections/instagram/start"));
}

/** How the import of a staff member's past WhatsApp chats is going (28 Oct 2026). */
export interface WhatsAppHistoryStatus {
  state: "requested" | "importing" | "done" | "declined" | "refused";
  requestedAt: string | null;
  progress: number;
  /** Counted from the chats themselves (24 Dec 2026), and the oldest of them. */
  imported: number;
  chats: number;
  oldest: string | null;
  /** Asked for, or half in, and then nothing for a day. */
  stalled: boolean;
  error: string | null;
  updatedAt: string;
}

export function getWhatsAppHistory(): Promise<{ status: WhatsAppHistoryStatus | null; reason?: string }> {
  return request(connectionsPath("/api/connections/whatsapp/history"));
}

/** Ask WhatsApp for the history again — it only agrees within 24 hours of connecting. */
export function requestWhatsAppHistory(): Promise<{ status: WhatsAppHistoryStatus }> {
  return request(connectionsPath("/api/connections/whatsapp/history"), { method: "POST" });
}

export function getClientMail(): Promise<{
  messages: ClientMail[];
  addressesSearched: number;
  note: string | null;
}> {
  return request(connectionsPath("/api/connections/gmail/mail"));
}

export function sendClientEmail(input: {
  to: string;
  subject: string;
  body: string;
}): Promise<{ id: string }> {
  return request(connectionsPath("/api/connections/gmail/send"), { method: "POST", body: JSON.stringify(input) });
}

export function disconnectGmail(): Promise<{ ok: boolean }> {
  return request(connectionsPath("/api/connections/gmail"), { method: "DELETE" });
}

/**
 * Pull the staff member's client email into the inbox as email conversations.
 * Idempotent (deduped server-side), so the inbox can call it on open without
 * fear of doubling anything; returns how many messages were newly stored.
 */
export function syncGmailInbox(): Promise<{ newMessages: number; threads: number }> {
  return request(connectionsPath("/api/connections/gmail/sync"), { method: "POST" });
}

/**
 * Finish a WhatsApp Business coexistence connect.
 *
 * The three values come from Meta's Embedded Signup popup (see the connections
 * panel): a one-time code and the ids of the WABA and phone number it created.
 * The server exchanges the code and links the number to this staff member.
 */
export function connectWhatsAppCoexistence(input: {
  code: string;
  wabaId?: string;
  phoneNumberId?: string;
}): Promise<{ ok: true; number: string; businessWarning?: string | null }> {
  return request(connectionsPath("/api/connections/whatsapp/connect"), {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function disconnectWhatsApp(): Promise<{ ok: boolean }> {
  return request(connectionsPath("/api/connections/whatsapp"), { method: "DELETE" });
}

/**
 * Connect a business mailbox (Hostinger / any IMAP) by address + password.
 *
 * The server verifies the login before storing, so a wrong password comes back
 * as an error here rather than as a connection that silently never syncs.
 */
export function connectBusinessEmail(input: {
  email: string;
  password: string;
}): Promise<{ ok: true; email: string }> {
  return request(connectionsPath("/api/connections/imap/connect"), {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function disconnectBusinessEmail(): Promise<{ ok: boolean }> {
  return request(connectionsPath("/api/connections/imap"), { method: "DELETE" });
}

// ============================================================
// Business HQ (admins only; spec 2026-10-14-business-hq-design.md)
// ============================================================

export type HqSeverity = "critical" | "warning" | "notice";
export interface HqIssue { code: string; severity: HqSeverity; title: string; fix: string }
export interface HqCard { slug: string; name: string; logoUrl: string | null; websiteUrl: string | null; score: number; topIssues: HqIssue[]; issueCount: number }
export interface HqCheck { kind: string; ranAt: string; ok: boolean | null; data: Record<string, unknown>; error: string | null }
export interface HqProfile {
  domain: string | null; registrarNote: string | null; hostingNote: string | null; platformNote: string | null;
  gbpUrl: string | null; gbpRating: number | null; gbpReviewCount: number | null; gbpUnansweredReviews: number | null;
  gbpLastPostAt: string | null; gbpLastPhotoAt: string | null; notes: string | null; updatedAt: string; updatedBy: string | null;
}
export interface HqKeyword { id: string; keyword: string; position: number | null; checkedAt: string | null }
export interface HqSocial {
  id: string; platform: string; handle: string | null; url: string | null; followers: number | null; lastPostAt: string | null;
  twoFactor: boolean | null; recoveryContact: string | null; vaultEntryId: string | null; updatedAt: string; source: "recorded" | "connected";
}
export interface HqVaultEntry {
  id: string; section: "website" | "social" | "other"; service: string; label: string | null; username: string | null;
  url: string | null; notes: string | null; hasSecret: boolean; secretChangedAt: string | null; updatedAt: string; updatedBy: string | null;
}
export interface HqReveal { id: string; entryId: string; service: string; adminId: string; adminName: string | null; revealedAt: string; ip: string | null; userAgent: string | null }
export interface HqBusinessDetail {
  business: { slug: string; name: string; logoUrl: string | null; websiteUrl: string | null };
  orgChart: HqOrgChart;
  profile: HqProfile | null;
  checks: Partial<Record<string, HqCheck>>;
  issues: HqIssue[];
  score: number;
  keywords: HqKeyword[];
  socials: HqSocial[];
  vault: HqVaultEntry[];
  reveals: HqReveal[];
  vaultConfigured: boolean;
  unlockedSeconds: number;
}

export function getHqOverview(): Promise<{ businesses: HqCard[] }> {
  return request("/api/hq");
}
export function getHqBusiness(slug: string): Promise<HqBusinessDetail> {
  return request(`/api/hq/${slug}`);
}
export function saveHqProfile(slug: string, patch: Partial<HqProfile>): Promise<{ profile: HqProfile }> {
  return request(`/api/hq/${slug}/profile`, { method: "PUT", body: JSON.stringify(patch) });
}
export function saveHqKeyword(slug: string, input: { id?: string; keyword: string; position: number | null; checkedAt: string | null }): Promise<{ keyword: HqKeyword }> {
  return input.id
    ? request(`/api/hq/${slug}/keywords/${input.id}`, { method: "PUT", body: JSON.stringify(input) })
    : request(`/api/hq/${slug}/keywords`, { method: "POST", body: JSON.stringify(input) });
}
export function deleteHqKeyword(slug: string, id: string): Promise<{ ok: boolean }> {
  return request(`/api/hq/${slug}/keywords/${id}`, { method: "DELETE" });
}
export function saveHqSocial(slug: string, input: Partial<HqSocial> & { platform: string }): Promise<{ social: HqSocial }> {
  return input.id && !input.id.startsWith("connected-")
    ? request(`/api/hq/${slug}/socials/${input.id}`, { method: "PUT", body: JSON.stringify(input) })
    : request(`/api/hq/${slug}/socials`, { method: "POST", body: JSON.stringify({ ...input, id: undefined }) });
}
export function deleteHqSocial(slug: string, id: string): Promise<{ ok: boolean }> {
  return request(`/api/hq/${slug}/socials/${id}`, { method: "DELETE" });
}
export function saveHqVaultEntry(slug: string, input: Partial<HqVaultEntry> & { service: string; secret?: string }): Promise<{ entry: HqVaultEntry }> {
  return input.id
    ? request(`/api/hq/${slug}/vault/${input.id}`, { method: "PUT", body: JSON.stringify(input) })
    : request(`/api/hq/${slug}/vault`, { method: "POST", body: JSON.stringify(input) });
}
export function deleteHqVaultEntry(slug: string, id: string): Promise<{ ok: boolean }> {
  return request(`/api/hq/${slug}/vault/${id}`, { method: "DELETE" });
}
export function unlockHqVault(password: string): Promise<{ ok: true; expiresInSeconds: number }> {
  return request("/api/hq/unlock", { method: "POST", body: JSON.stringify({ password }) });
}
export function lockHqVault(): Promise<{ ok: boolean }> {
  return request("/api/hq/lock", { method: "POST" });
}
export function revealHqSecret(slug: string, id: string): Promise<{ secret: string }> {
  return request(`/api/hq/${slug}/vault/${id}/reveal`, { method: "POST" });
}
export function checkHqNow(slug: string): Promise<{ queued: boolean }> {
  return request(`/api/hq/${slug}/check`, { method: "POST" });
}

// ---------- Business HQ org charts ----------

export interface HqOrgNode {
  id: string;
  kind: "owner" | "staff" | "manual" | "vacancy";
  name: string;
  title: string | null;
  department: string | null;
  avatarUrl: string | null;
  onShift: boolean | null;
  whatsappConnected: boolean | null;
  onNexus: boolean;
  memberId: string | null;
  children: HqOrgNode[];
}
export interface HqOrgChart { root: HqOrgNode; headcount: number; vacancies: number; departments: string[] }
export interface HqGroupView {
  owner: { name: string; title: string | null };
  companies: { slug: string; name: string; logoUrl: string | null; headcount: number; vacancies: number; departments: string[] }[];
}

export function getHqGroup(): Promise<HqGroupView> {
  return request("/api/hq/group");
}
export function addHqOrgMember(slug: string, input: { kind: "manual" | "vacancy"; fullName?: string; jobTitle?: string; department?: string; reportsTo: string }): Promise<{ member: unknown }> {
  return request(`/api/hq/${slug}/org`, { method: "POST", body: JSON.stringify(input) });
}
export function saveHqOrgNode(slug: string, nodeId: string, input: { reportsTo: string; department?: string | null; fullName?: string; jobTitle?: string }): Promise<{ member: unknown }> {
  return request(`/api/hq/${slug}/org/${encodeURIComponent(nodeId)}`, { method: "PUT", body: JSON.stringify(input) });
}
export function removeHqOrgMember(slug: string, nodeId: string): Promise<{ ok: boolean }> {
  return request(`/api/hq/${slug}/org/${encodeURIComponent(nodeId)}`, { method: "DELETE" });
}

// ============================================================
// Team chat — staff of one business talking to each other (24 Oct 2026)
// ============================================================

export interface TeamThreadSummary {
  id: string;
  organizationId: string;
  kind: "room" | "direct";
  memberA: string | null;
  memberB: string | null;
  memberAName: string | null;
  memberBName: string | null;
  lastMessage: { authorName: string; body: string; createdAt: string; removed: boolean } | null;
  unread: number;
  mentioned: number;
}

export interface TeamColleague {
  id: string;
  fullName: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  onShift: boolean;
}

/** A voice note, photo or file in team chat (2 Nov 2026): its description, never its bytes. */
export interface TeamChatFile {
  id: string;
  kind: "voice" | "photo" | "file";
  name: string;
  size: number;
  mime: string;
  durationMs: number | null;
  waveform: number[] | null;
  width: number | null;
  height: number | null;
}

/** One emoji on a message and who used it; `key` is an employee id or admin:<id>. */
export interface TeamReaction {
  emoji: string;
  by: Array<{ key: string; name: string }>;
}

export interface TeamChatMessage {
  id: string;
  threadId: string;
  authorEmployeeId: string | null;
  authorName: string;
  authorIsAdmin: boolean;
  body: string;
  clientId: string;
  mentions: string[];
  sharedConversationId: string | null;
  fileId: string | null;
  replyToId: string | null;
  createdAt: string;
  deletedAt: string | null;
  share: { conversationId: string; name: string; channel: string } | null;
  file: TeamChatFile | null;
  replyTo: { id: string; authorName: string; snippet: string; removed: boolean } | null;
  reactions: TeamReaction[];
}

export interface TeamThreadsResponse {
  business: { slug: string; name: string };
  /** `key` is how this viewer appears in reactions and reads: an employee id, or admin:<id>. */
  me: { employeeId: string | null; isAdmin: boolean; name: string; key: string };
  threads: TeamThreadSummary[];
  colleagues: TeamColleague[];
}

export function getTeamThreads(business?: string): Promise<TeamThreadsResponse> {
  return request(`/api/team-chat/threads${business ? `?business=${encodeURIComponent(business)}` : ""}`);
}

export function openDirectChat(employeeId: string): Promise<{ thread: { id: string } }> {
  return request("/api/team-chat/direct", { method: "POST", body: JSON.stringify({ employeeId }) });
}

export function getTeamMessages(
  threadId: string,
  before?: string
): Promise<{ messages: TeamChatMessage[]; canPost: boolean; seenByOther: string | null; seenByAllAt?: string | null }> {
  return request(
    `/api/team-chat/threads/${threadId}/messages${before ? `?before=${encodeURIComponent(before)}` : ""}`
  );
}

export function sendTeamMessage(
  threadId: string,
  input: { clientId: string; body: string; mentions?: string[]; shareConversationId?: string; replyTo?: string }
): Promise<{ message: TeamChatMessage }> {
  return request(`/api/team-chat/threads/${threadId}/messages`, { method: "POST", body: JSON.stringify(input) });
}

/**
 * Send a voice note, photo or file (2 Nov 2026). XMLHttpRequest rather than
 * fetch, because only it reports upload progress; otherwise it behaves like
 * `request`: the session cookie, the view-as preview header, and the same
 * "API <status> on <path>: <body>" failure text readableError understands.
 * Aborting rejects with an AbortError.
 */
export function uploadTeamMessage(
  threadId: string,
  form: FormData,
  onProgress: (fraction: number) => void,
  signal: AbortSignal
): Promise<{ message: TeamChatMessage }> {
  const path = `/api/team-chat/threads/${threadId}/messages`;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}${path}`);
    xhr.withCredentials = true;
    const preview = viewingAs();
    if (preview) xhr.setRequestHeader("x-nexus-view-as", preview);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as { message: TeamChatMessage });
        } catch {
          reject(new Error(`API ${xhr.status} on ${path}: the answer could not be read`));
        }
      } else {
        reject(new Error(`API ${xhr.status} on ${path}: ${xhr.responseText}`));
      }
    };
    xhr.onerror = () => reject(new Error(`API 0 on ${path}: the connection failed`));
    xhr.onabort = () => reject(new DOMException("The upload was cancelled.", "AbortError"));
    if (signal.aborted) {
      reject(new DOMException("The upload was cancelled.", "AbortError"));
      return;
    }
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}

/** Where a team chat file is fetched (with credentials) — through its thread. */
function teamFilePath(threadId: string, id: string, preview: boolean): string {
  return preview
    ? `/api/team-chat/threads/${threadId}/files/${id}/preview`
    : `/api/team-chat/threads/${threadId}/files/${id}`;
}

export function teamFileUrl(threadId: string, id: string, preview = false): string {
  return `${API_URL}${teamFilePath(threadId, id, preview)}`;
}

export function setTeamReaction(threadId: string, messageId: string, emoji: string): Promise<{ reactions: TeamReaction[] }> {
  return request(`/api/team-chat/threads/${threadId}/messages/${messageId}/reaction`, {
    method: "PUT",
    body: JSON.stringify({ emoji }),
  });
}

export function clearTeamReaction(threadId: string, messageId: string): Promise<{ reactions: TeamReaction[] }> {
  return request(`/api/team-chat/threads/${threadId}/messages/${messageId}/reaction`, { method: "DELETE" });
}

/** "I am typing" — nothing stored; colleagues looking now see it for 5 seconds. */
export function sendTeamTyping(threadId: string): Promise<{ ok: true }> {
  return request(`/api/team-chat/threads/${threadId}/typing`, { method: "POST" });
}

export function markTeamThreadRead(threadId: string): Promise<{ ok: true }> {
  return request(`/api/team-chat/threads/${threadId}/read`, { method: "POST" });
}

export function removeTeamChatMessage(id: string): Promise<{ message: TeamChatMessage }> {
  return request(`/api/team-chat/messages/${id}`, { method: "DELETE" });
}

export function getTeamUnread(): Promise<{ unread: number; mentioned: number }> {
  return request("/api/team-chat/unread");
}

// ---------------------------------------------------------------- documents and agreements (16 Dec 2026)

export type DocumentOwnerKind = "contact" | "unit";
const docsPath = (slug: BusinessSlug, owner: DocumentOwnerKind, ownerId: string) =>
  `/api/organizations/${slug}/documents/${owner}/${encodeURIComponent(ownerId)}`;

export function getDocuments(slug: BusinessSlug, owner: DocumentOwnerKind, ownerId: string): Promise<{ documents: CustomerDocument[] }> {
  return request(docsPath(slug, owner, ownerId));
}

export function uploadDocument(slug: BusinessSlug, owner: DocumentOwnerKind, ownerId: string, kind: DocumentKind, file: File): Promise<{ document: CustomerDocument }> {
  const form = new FormData();
  form.set("kind", kind);
  form.set("file", file, file.name);
  return request(docsPath(slug, owner, ownerId), { method: "POST", body: form });
}

/** A document's download address: the link carries the session cookie, because the app and the API share a site. */
export function documentUrl(slug: BusinessSlug, documentId: string): string {
  return `${API_URL}/api/organizations/${slug}/documents/${encodeURIComponent(documentId)}`;
}

/** Put a new version in a document's place (17 Dec 2026): an admin or whoever added it. */
export function replaceDocument(slug: BusinessSlug, documentId: string, file: File): Promise<{ document: CustomerDocument }> {
  const form = new FormData();
  form.set("file", file, file.name);
  return request(`/api/organizations/${slug}/documents/${encodeURIComponent(documentId)}/file`, { method: "PUT", body: form });
}

export function removeDocument(slug: BusinessSlug, documentId: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/documents/${encodeURIComponent(documentId)}`, { method: "DELETE" });
}

export function getAgreementTemplates(slug: BusinessSlug): Promise<{ templates: AgreementTemplate[]; admin: boolean }> {
  return request(`/api/organizations/${slug}/agreement-templates`);
}

export type TemplateDraft = { name: string; fields: TemplateField[]; signerRoles: string[]; terms: string; active: boolean };
export function saveAgreementTemplate(slug: BusinessSlug, templateId: string | null, t: TemplateDraft): Promise<{ template: AgreementTemplate }> {
  return templateId
    ? request(`/api/organizations/${slug}/agreement-templates/${encodeURIComponent(templateId)}`, { method: "PATCH", body: JSON.stringify(t) })
    : request(`/api/organizations/${slug}/agreement-templates`, { method: "POST", body: JSON.stringify(t) });
}

export function getDealAgreements(slug: BusinessSlug, dealId: string): Promise<{ agreements: Agreement[] }> {
  return request(`/api/organizations/${slug}/deals/${encodeURIComponent(dealId)}/agreements`);
}

export function startAgreement(slug: BusinessSlug, dealId: string, templateId: string): Promise<{ agreement: Agreement }> {
  return request(`/api/organizations/${slug}/deals/${encodeURIComponent(dealId)}/agreements`, { method: "POST", body: JSON.stringify({ templateId }) });
}

export type SignerDraft = { role: string; name: string; phone: string | null; email: string | null };
export function updateAgreement(
  slug: BusinessSlug,
  agreementId: string,
  change: { values?: Record<string, string>; signers?: SignerDraft[] }
): Promise<{ agreement: Agreement }> {
  return request(`/api/organizations/${slug}/agreements/${encodeURIComponent(agreementId)}`, { method: "PATCH", body: JSON.stringify(change) });
}

export function sendAgreement(slug: BusinessSlug, agreementId: string): Promise<{ agreement: Agreement }> {
  return request(`/api/organizations/${slug}/agreements/${encodeURIComponent(agreementId)}/send`, { method: "POST" });
}

export function voidAgreement(slug: BusinessSlug, agreementId: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/agreements/${encodeURIComponent(agreementId)}/void`, { method: "POST" });
}

/** REM's dashboard (17 Dec 2026): everyone's own, scoped like Leads. */
export function getDashboard(slug: BusinessSlug, days: number): Promise<{ dashboard: import("@nexus/shared").RemDashboard }> {
  return request(`/api/organizations/${slug}/dashboard?days=${days}`);
}
/** Juris Prime's dashboard, REM style (19 Dec 2026): a desk business's cards. */
export function getDeskDashboard(slug: BusinessSlug, days: number): Promise<{ dashboard: import("@nexus/shared").DeskDashboard }> {
  return request(`/api/organizations/${slug}/desk/dashboard?days=${days}`);
}
/** Where clients come from (22 Dec 2026): a JurisPrime business's figures per ad platform, the owner's only. */
export function getWhereClientsComeFrom(slug: BusinessSlug, period: import("@nexus/shared").GrowthPeriod): Promise<{ growth: import("@nexus/shared").WhereClientsComeFrom }> {
  return request(`/api/organizations/${slug}/desk/growth?period=${period}`);
}
export type AdSpendEntry = { month: string; platform: import("@nexus/shared").SpendPlatform; amountAed: number; updatedAt: string };
/** The monthly ad spend an admin entered, newest month first. */
export function getAdSpend(slug: BusinessSlug): Promise<{ spend: AdSpendEntry[] }> {
  return request(`/api/organizations/${slug}/desk/ad-spend`);
}
export function saveAdSpend(slug: BusinessSlug, month: string, platform: import("@nexus/shared").SpendPlatform, amountAed: number | string): Promise<{ entry: AdSpendEntry }> {
  return request(`/api/organizations/${slug}/desk/ad-spend`, { method: "PUT", body: JSON.stringify({ month, platform, amountAed }) });
}
export function removeAdSpend(slug: BusinessSlug, month: string, platform: import("@nexus/shared").SpendPlatform): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/desk/ad-spend/${month}/${platform}`, { method: "DELETE" });
}
/** One of the ad files (offline conversions, audience lists) as a CSV download; an audience list names its platform (Google or Meta hash a phone differently). */
export function downloadAdFile(
  slug: BusinessSlug,
  file: import("@nexus/shared").AdFile,
  period: import("@nexus/shared").GrowthPeriod,
  platform?: "google" | "meta"
): Promise<void> {
  return downloadExport(
    `/api/organizations/${slug}/desk/ad-files/${file}?period=${period}${platform ? `&for=${platform}` : ""}`,
    `${file}${platform ? `-${platform}` : ""}.csv`
  );
}
/** Zipicka's and ABR's dashboard, REM style (19 Dec 2026): a chat business's cards. */
export function getChatDashboard(slug: BusinessSlug, days: number): Promise<{ dashboard: import("@nexus/shared").ChatDashboard }> {
  return request(`/api/organizations/${slug}/chat-dashboard?days=${days}`);
}
/** One business's AI agents and the work each did (24 Dec 2026); an admin account only. */
export function getAiTeam(slug: BusinessSlug): Promise<{ team: import("@nexus/shared").AiTeam }> {
  return request(`/api/organizations/${slug}/ai-team`);
}
/**
 * Staff activity (24 Dec 2026): everything every member of staff did, for the
 * admin account only. No business: all of them.
 */
type StaffAsk = Record<string, string | null | undefined>;
const staffQuery = (ask: StaffAsk): string => {
  const set = Object.entries(ask).filter((e): e is [string, string] => Boolean(e[1]));
  return set.length ? `?${new URLSearchParams(set)}` : "";
};
export function getStaffPulse(business: BusinessSlug | "", range: import("@nexus/shared").StaffRange): Promise<import("@nexus/shared").StaffPulse> {
  const q = staffQuery({ business, range });
  return request(`/api/activity/pulse${q}`);
}
export function getStaffNow(business: string | null): Promise<import("@nexus/shared").StaffNow> {
  const q = staffQuery({ business });
  return request(`/api/activity/now${q}`);
}
export function getStaffAccounts(business: BusinessSlug | ""): Promise<import("@nexus/shared").StaffAccounts> {
  const q = staffQuery({ business });
  return request(`/api/activity/accounts${q}`);
}
export function getStaffActs(ask: { business?: string; person?: string | null; group?: string | null; before?: string | null }): Promise<import("@nexus/shared").StaffActsPage> {
  const q = staffQuery(ask);
  return request(`/api/activity/acts${q}`);
}
export function saveLeadGoals(slug: BusinessSlug, goals: { newLeads: string | number | null; closedLeads: string | number | null; dealValueAed: string | number | null }): Promise<{ goals: import("@nexus/shared").LeadGoals }> {
  return request(`/api/organizations/${slug}/lead-goals`, { method: "PUT", body: JSON.stringify(goals) });
}

/**
 * Connect my Bayut (17 Dec 2026): a member of staff links their own Bayut
 * profile under SFS's company connection. No password: Bayut gives the agency
 * one key. Profiles carry no one's email.
 */
export type MyBayut = {
  connected: boolean;
  agencyName: string | null;
  checkedAt: string | null;
  link: { bayutUserId: number; bayutUserName: string | null } | null;
  request: { bayutUserId: number; bayutUserName: string | null; requestedAt: string } | null;
  leads: { bayut: number; past: number };
  profiles: { id: number; name: string; mine: boolean; taken: boolean }[];
};
export type MyBayutAnswer = MyBayut & { result: "linked" | "requested"; moved: number };

export function getMyBayut(slug: BusinessSlug): Promise<MyBayut> {
  return request(`/api/organizations/${slug}/workflow-board/my-bayut`);
}

export function connectMyBayut(slug: BusinessSlug, bayutUserId: number): Promise<MyBayutAnswer> {
  return request(`/api/organizations/${slug}/workflow-board/my-bayut`, { method: "PUT", body: JSON.stringify({ bayutUserId }) });
}

export function cancelMyBayutRequest(slug: BusinessSlug): Promise<MyBayut> {
  return request(`/api/organizations/${slug}/workflow-board/my-bayut`, { method: "DELETE" });
}

/** An admin says no to a member of staff's Connect my Bayut request. */
export function declineBayutRequest(slug: BusinessSlug, employeeId: string): Promise<PortalSettingsData> {
  return request(`/api/organizations/${slug}/workflow-board/portal-settings/bayut/requests/${encodeURIComponent(employeeId)}`, { method: "DELETE" });
}

/** The AI desk manager (23 Dec 2026), the JurisPrime family only. */
export type AiDeskMode = "off" | "watch" | "act";
export type AiDeskActionRow = {
  id: string;
  fileId: string | null;
  action: import("@nexus/shared").AiAction;
  input: Record<string, unknown>;
  reason: string;
  confidence: "high" | "medium" | "low";
  result: "done" | "refused" | "handed" | "failed" | "watched";
  refusedWhy: string | null;
  model: null;
  at: string;
  undoneAt: string | null;
  resolvedAt: string | null;
  clientName: string | null;
  lane: import("@nexus/shared").LaneId | null;
};
/** Yesterday, in Dubai, as the server's morning brief gives it. */
export type AiDeskBrief = {
  date: string;
  newLeads: number;
  leadsBySource: { source: string; count: number }[];
  moved: number;
  closed: number;
  conflicts: number;
  stuck: number;
  unpaidQuotes: { count: number; aed: number };
  needsPerson: number;
  waiting: { clientName: string | null; reason: string }[];
  aiMessages: number;
  bestAd: { name: string; paidClients: number } | null;
  would: { moved: number; closed: number; conflicts: number; messages: number; handOffs: number };
};
export function getAiDeskMode(slug: BusinessSlug): Promise<{ mode: AiDeskMode }> {
  return request(`/api/organizations/${slug}/desk/ai/mode`);
}
export function setAiDeskMode(slug: BusinessSlug, mode: AiDeskMode): Promise<{ mode: AiDeskMode }> {
  return request(`/api/organizations/${slug}/desk/ai/mode`, { method: "PUT", body: JSON.stringify({ mode }) });
}
/** Today's actions; with a file's id, that file's from any day. */
export function getAiDeskActions(slug: BusinessSlug, fileId?: string): Promise<{ actions: AiDeskActionRow[] }> {
  if (fileId) return request(`/api/organizations/${slug}/desk/ai/actions?fileId=${encodeURIComponent(fileId)}`);
  return request(`/api/organizations/${slug}/desk/ai/actions`);
}
export function undoAiDeskAction(slug: BusinessSlug, id: string): Promise<{ undone: true }> {
  return request(`/api/organizations/${slug}/desk/ai/actions/${id}/undo`, { method: "POST" });
}
export function getAiNeedsPerson(slug: BusinessSlug): Promise<{ items: AiDeskActionRow[] }> {
  return request(`/api/organizations/${slug}/desk/ai/needs-person`);
}
export function resolveAiNeedsPerson(slug: BusinessSlug, id: string): Promise<{ resolved: true }> {
  return request(`/api/organizations/${slug}/desk/ai/needs-person/${id}/resolve`, { method: "POST" });
}
export function getAiDeskBrief(slug: BusinessSlug): Promise<{ brief: AiDeskBrief | null }> {
  return request(`/api/organizations/${slug}/desk/ai/brief`);
}

// ---- Staff Inventory (28 Dec 2026): files and units the staff share with each other ----

export type StaffInventory = { files: InventoryFile[]; units: InventoryUnit[]; total: number; canManageAll: boolean };
export type InventoryLoadResult = { fileId: string; added: number; updated: number; problems: InventoryRowProblem[] };

export function getStaffInventory(slug: BusinessSlug): Promise<StaffInventory> {
  return request(`/api/organizations/${slug}/staff-inventory`);
}
/** The file as it is, with the units read from it (none for a PDF or a photo). */
export function addStaffInventoryFile(slug: BusinessSlug, file: File, note: string, rows: InventoryRaw[]): Promise<InventoryLoadResult> {
  const form = new FormData();
  form.set("note", note);
  form.set("rows", JSON.stringify(rows));
  form.set("file", file, file.name);
  return request(`/api/organizations/${slug}/staff-inventory/files`, { method: "POST", body: form });
}
/** A file's download address: the link carries the session cookie, as a document's does. */
export function staffInventoryFileUrl(slug: BusinessSlug, id: string): string {
  return `${API_URL}/api/organizations/${slug}/staff-inventory/files/${encodeURIComponent(id)}`;
}
export function removeStaffInventoryFile(slug: BusinessSlug, id: string): Promise<{ ok: true; units: number }> {
  return request(`/api/organizations/${slug}/staff-inventory/files/${encodeURIComponent(id)}`, { method: "DELETE" });
}
export function saveStaffInventoryUnit(slug: BusinessSlug, id: string | null, fields: InventoryFields): Promise<{ unit: InventoryUnit }> {
  return request(id ? `/api/organizations/${slug}/staff-inventory/units/${encodeURIComponent(id)}` : `/api/organizations/${slug}/staff-inventory/units`, { method: id ? "PUT" : "POST", body: JSON.stringify(fields) });
}
export function removeStaffInventoryUnit(slug: BusinessSlug, id: string): Promise<{ ok: true }> {
  return request(`/api/organizations/${slug}/staff-inventory/units/${encodeURIComponent(id)}`, { method: "DELETE" });
}
