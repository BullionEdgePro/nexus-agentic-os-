import { readableError } from "./api";
import { create } from "zustand";
import type {
  BusinessSlug,
  ConversationSummary,
  InboxSettings,
  MessageDto,
  TimelineItem,
} from "@nexus/shared";
import * as api from "./api";

/** Until a business's own settings arrive — the same defaults the API applies. */
export const DEFAULT_INBOX_SETTINGS: InboxSettings = {
  stages: ["New", "Contacted", "Qualified", "Proposal", "Won", "Lost"],
  slaMinutes: 180,
  isDefault: true,
  autoAssign: false,
};

/** Newest activity first — the order the API serves and the list must keep. */
function byActivity(a: ConversationSummary, b: ConversationSummary): number {
  return (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "");
}

interface InboxState {
  selectedOrg: BusinessSlug;
  selectedConversationId: string | null;
  conversations: ConversationSummary[];
  messagesByConversation: Record<string, MessageDto[]>;
  /** Whether a loaded chat has messages from before the first one on screen (24 Dec 2026). */
  olderByConversation: Record<string, boolean>;
  isLoadingOlder: boolean;
  /** The older messages could not be read; what is on screen is still right. */
  olderError: string;
  /** What happened to each thread (assignments, resolves, handoffs, calls). */
  timelineByConversation: Record<string, TimelineItem[]>;
  /** The selected business's pipeline stages and reply-time target. */
  inboxSettings: InboxSettings;
  isLoadingConversations: boolean;
  isLoadingMessages: boolean;
  /**
   * A LOAD THAT FAILED, WHICH THIS STORE USED TO SWALLOW ENTIRELY.
   *
   * `loadConversations` had `try/finally` and no catch, so a failed request
   * rejected into an effect nobody was listening to and the list stayed empty.
   * On this screen that renders as "No conversations yet for this business" —
   * which is exactly what a quiet day looks like, on the one page a person opens
   * to find out whether any customer is waiting for them.
   */
  loadError: string;
  /**
   * The open CHAT failed to load (19 Dec 2026). Its own field: written into
   * `loadError` it hid the whole list behind "Could not load conversations".
   */
  threadError: string;
  /**
   * A SEND (or another action on the open thread) that failed. Kept separate
   * because the consequence is different: the thread on screen is still
   * correct, and what needs saying is that the action did not happen.
   */
  sendError: string;

  /**
   * WHETHER THE LIVE FEED IS ACTUALLY LIVE. `closed` = down and retrying; `open`
   * = connected; `off` = no socket configured (not a fault); `connecting` = the
   * first attempt.
   */
  socketStatus: "connecting" | "open" | "closed" | "off";
  setSocketStatus: (status: "connecting" | "open" | "closed" | "off") => void;

  setSelectedOrg: (org: BusinessSlug) => void;
  selectConversation: (conversationId: string) => void;
  /** Leave the open thread — the phone layout's way back to the list. */
  closeConversation: () => void;
  loadConversations: () => Promise<void>;
  /** How many of the newest chats are listed, and whether the business has more. */
  conversationLimit: number;
  moreConversations: boolean;
  loadMoreConversations: () => Promise<void>;
  /** A chat to list even when empty: the one a link points at (5 Dec 2026). */
  includeConversationId: string | null;
  /** Which chat the last finished load asked for, so the page knows whether to ask again. */
  loadedWithInclude: string | null;
  includeConversation: (conversationId: string | null) => void;
  loadInboxSettings: () => Promise<void>;
  setInboxSettings: (settings: InboxSettings) => void;
  loadMessages: (conversationId: string) => Promise<void>;
  /** The page of messages just before the first one on screen. */
  loadOlder: (conversationId: string) => Promise<void>;
  appendMessage: (conversationId: string, message: MessageDto) => void;
  sendMessage: (conversationId: string, text: string) => Promise<void>;
  setHumanHandoff: (conversationId: string, isHumanHandoff: boolean) => Promise<void>;
  applyHandoffChange: (conversationId: string, isHumanHandoff: boolean) => void;
  setStatus: (conversationId: string, status: "resolved" | "open") => Promise<void>;
  /** Mark (or unmark) the sender as not a customer; every chat from them follows. */
  setNotACustomer: (conversationId: string, on: boolean) => Promise<void>;
  /** Put a chat aside until a time, or (null) bring it back now. */
  setSnooze: (conversationId: string, until: Date | null) => Promise<void>;
  applyStatusChange: (conversationId: string, status: ConversationSummary["status"]) => void;
  setTags: (conversationId: string, tags: string[]) => Promise<void>;
  /**
   * Reflect a changed assignee in the loaded list, so the "Mine" folder and the
   * folder counts move the instant someone is assigned — the details panel owns
   * the API call and calls this to keep the list in step.
   */
  applyAssignment: (conversationId: string, employeeId: string | null) => void;
  /** The assignee's name for the row label — kept in step alongside applyAssignment. */
  applyAssigneeName: (conversationId: string, name: string | null) => void;
  /** Reload just the open thread's timeline (after a call is logged, say). */
  refreshTimeline: (conversationId: string) => Promise<void>;
}

/** Chats listed at first, and how many more each "older chats" adds. */
const CHAT_PAGE = 500;

export const useInboxStore = create<InboxState>((set, get) => ({
  selectedOrg: "zipicka",
  selectedConversationId: null,
  conversations: [],
  messagesByConversation: {},
  olderByConversation: {},
  isLoadingOlder: false,
  olderError: "",
  timelineByConversation: {},
  conversationLimit: CHAT_PAGE,
  moreConversations: false,
  inboxSettings: DEFAULT_INBOX_SETTINGS,
  isLoadingConversations: false,
  isLoadingMessages: false,
  loadError: "",
  threadError: "",
  sendError: "",
  socketStatus: "connecting",

  setSocketStatus: (status) => set({ socketStatus: status }),

  setSelectedOrg: (org) => {
    set({
      selectedOrg: org,
      selectedConversationId: null,
      conversations: [],
      conversationLimit: CHAT_PAGE,
      moreConversations: false,
      loadError: "",
      threadError: "",
      sendError: "",
      inboxSettings: DEFAULT_INBOX_SETTINGS,
    });
    get().loadConversations();
    get().loadInboxSettings();
  },

  selectConversation: (conversationId) => {
    set((state) => ({
      selectedConversationId: conversationId,
      sendError: "",
      // Opening a thread IS reading it — clear the badge at once, then tell the
      // server (best-effort: a failed mark only means the badge returns on reload).
      conversations: state.conversations.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c)),
    }));
    get().loadMessages(conversationId);
    void api.markConversationRead(conversationId).catch(() => {});
  },

  closeConversation: () => set({ selectedConversationId: null, sendError: "" }),

  includeConversationId: null,
  loadedWithInclude: null,
  includeConversation: (conversationId) => set({ includeConversationId: conversationId }),

  loadConversations: async () => {
    set({ isLoadingConversations: true, loadError: "" });
    try {
      const org = get().selectedOrg;
      const include = get().includeConversationId;
      const { conversations, more } = await api.getConversations(org, include, get().conversationLimit);
      // An answer for a business the person has since left is dropped: it would
      // overwrite the list they are now looking at (review fix, 6 Dec 2026).
      if (get().selectedOrg !== org) return;
      set({ conversations, moreConversations: Boolean(more), loadedWithInclude: include });
    } catch (err) {
      // Recorded rather than thrown into an effect nobody listens to. The list
      // is left as it is and the page refuses to draw it — emptying it here
      // would produce "No conversations yet", which is the answer this failure
      // must not be mistaken for.
      set({ loadError: readableError(err) });
    } finally {
      set({ isLoadingConversations: false });
    }
  },

  loadMoreConversations: async () => {
    if (get().isLoadingConversations || !get().moreConversations) return;
    set((state) => ({ conversationLimit: state.conversationLimit + CHAT_PAGE }));
    await get().loadConversations();
  },

  loadInboxSettings: async () => {
    const org = get().selectedOrg;
    try {
      const { settings } = await api.getInboxSettings(org);
      // Only adopt it if the person has not moved to another business meanwhile.
      if (get().selectedOrg === org) set({ inboxSettings: settings });
    } catch {
      // The defaults stand; a settings read failing must not break the inbox.
    }
  },

  setInboxSettings: (settings) => set({ inboxSettings: settings }),

  loadMessages: async (conversationId) => {
    set({ isLoadingMessages: true, threadError: "", olderError: "" });
    try {
      const { messages, timeline, older } = await api.getMessages(conversationId);
      set((state) => {
        // Older pages already on screen stay, when this page joins on to them.
        // Without a message in both there is a stretch nobody has read between
        // the two, so the newest page stands alone and says there is more.
        const onScreen = state.messagesByConversation[conversationId] ?? [];
        const joins = messages[0] ? onScreen.findIndex((m) => m.id === messages[0].id) : -1;
        return {
          messagesByConversation: {
            ...state.messagesByConversation,
            [conversationId]: joins > 0 ? [...onScreen.slice(0, joins), ...messages] : messages,
          },
          olderByConversation: {
            ...state.olderByConversation,
            [conversationId]: joins > 0 ? (state.olderByConversation[conversationId] ?? false) : Boolean(older),
          },
          timelineByConversation: { ...state.timelineByConversation, [conversationId]: timeline ?? [] },
        };
      });
    } catch (err) {
      // A thread that fails to load shows nothing rather than the previous
      // conversation's messages — somebody else's customer under this
      // customer's name, one click away from a reply. The list stays as it is.
      set({ threadError: readableError(err) });
    } finally {
      set({ isLoadingMessages: false });
    }
  },

  loadOlder: async (conversationId) => {
    const first = get().messagesByConversation[conversationId]?.[0];
    if (!first || !get().olderByConversation[conversationId] || get().isLoadingOlder) return;
    set({ isLoadingOlder: true, olderError: "" });
    try {
      const { messages, older } = await api.getMessages(conversationId, first.id);
      set((state) => {
        const onScreen = state.messagesByConversation[conversationId] ?? [];
        // The chat was reloaded meanwhile and starts somewhere else now.
        if (onScreen[0]?.id !== first.id) return state;
        return {
          messagesByConversation: { ...state.messagesByConversation, [conversationId]: [...messages, ...onScreen] },
          olderByConversation: { ...state.olderByConversation, [conversationId]: Boolean(older) },
        };
      });
    } catch (err) {
      set({ olderError: readableError(err) });
    } finally {
      set({ isLoadingOlder: false });
    }
  },

  refreshTimeline: async (conversationId) => {
    try {
      const { timeline } = await api.getMessages(conversationId);
      set((state) => ({
        timelineByConversation: { ...state.timelineByConversation, [conversationId]: timeline ?? [] },
      }));
    } catch {
      // Stale timeline for a moment is fine; the next open reloads it.
    }
  },

  appendMessage: (conversationId, message) => {
    const state0 = get();
    const isNewConversation = !state0.conversations.some((c) => c.id === conversationId);
    const isOpen = state0.selectedConversationId === conversationId;

    set((state) => {
      const existing = state.messagesByConversation[conversationId] ?? [];
      if (existing.some((m) => m.id === message.id)) return state; // dedupe optimistic + WS echo
      return {
        messagesByConversation: {
          ...state.messagesByConversation,
          [conversationId]: [...existing, message],
        },
        conversations: state.conversations
          .map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  lastMessagePreview: message.body,
                  lastMessageAt: message.createdAt,
                  // Keep the "awaiting reply" dot honest as messages stream in.
                  lastMessageDirection: message.direction,
                  // A customer writing again reopens a resolved thread (server
                  // trigger, migration 090) — mirror it so it leaves "Closed".
                  status:
                    message.direction === "inbound" && (c.status === "resolved" || c.status === "closed")
                      ? "open"
                      : c.status,
                  unreadCount:
                    message.direction === "inbound" && !isOpen ? (c.unreadCount ?? 0) + 1 : isOpen ? 0 : c.unreadCount,
                }
              : c
          )
          // RE-SORTED: a thread that just got a message moves to the top, as
          // the server orders it — it used to stay put until the next reload.
          .sort(byActivity),
      };
    });

    // Reading it as it arrives counts as reading it.
    if (isOpen && message.direction === "inbound") {
      void api.markConversationRead(conversationId).catch(() => {});
    }

    // A message for a conversation we don't have yet (new contact, or a
    // conversation started while this client was disconnected) — refresh the
    // list rather than trying to reconstruct a summary row by hand.
    if (isNewConversation) void get().loadConversations();
  },

  sendMessage: async (conversationId, text) => {
    set({ sendError: "" });
    let message;
    try {
      ({ message } = await api.sendMessage(conversationId, text));
    } catch (err) {
      // THE PERSON MUST BE TOLD. A rejected send — Meta refusing a message
      // outside the 24-hour window is the common one — must never look like a
      // send that worked while the customer waits on a reply that does not exist.
      set({ sendError: readableError(err, "The message was not sent.") });
      throw err;
    }
    get().appendMessage(conversationId, message);
    get().applyHandoffChange(conversationId, true);
    void get().refreshTimeline(conversationId);
  },

  setHumanHandoff: async (conversationId, isHumanHandoff) => {
    // Optimistic — and now reverted on failure. It used to flip the box, fire
    // the request and never look back, so a refused toggle left the wrong state
    // on screen (and an unhandled rejection in the console).
    get().applyHandoffChange(conversationId, isHumanHandoff);
    try {
      await api.setHandoff(conversationId, isHumanHandoff);
      void get().refreshTimeline(conversationId);
    } catch (err) {
      get().applyHandoffChange(conversationId, !isHumanHandoff);
      set({ sendError: readableError(err, "The handoff did not change.") });
    }
  },

  applyHandoffChange: (conversationId, isHumanHandoff) =>
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c.id === conversationId ? { ...c, isHumanHandoff } : c
      ),
    })),

  setStatus: async (conversationId, status) => {
    const previous = get().conversations.find((c) => c.id === conversationId)?.status ?? "open";
    get().applyStatusChange(conversationId, status);
    try {
      await api.setConversationStatus(conversationId, status);
      void get().refreshTimeline(conversationId);
    } catch (err) {
      get().applyStatusChange(conversationId, previous);
      set({ sendError: readableError(err, status === "resolved" ? "Could not resolve this." : "Could not reopen this.") });
    }
  },

  setSnooze: async (conversationId, until) => {
    const before = get().conversations;
    const snoozedUntil = until ? until.toISOString() : null;
    const snoozedAt = until ? new Date().toISOString() : null;
    set((state) => ({
      conversations: state.conversations.map((c) => (c.id === conversationId ? { ...c, snoozedUntil, snoozedAt } : c)),
    }));
    try {
      if (snoozedUntil) await api.snoozeConversation(conversationId, snoozedUntil);
      else await api.wakeConversation(conversationId);
    } catch (err) {
      set({ conversations: before, sendError: readableError(err, until ? "Could not snooze this." : "Could not wake this.") });
    }
  },

  setNotACustomer: async (conversationId, on) => {
    // The mark is on the SENDER, so every chat from them changes together.
    const target = get().conversations.find((c) => c.id === conversationId);
    if (!target) return;
    const before = get().conversations;
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c.contactId === target.contactId
          ? { ...c, notACustomer: on, status: on && c.id === conversationId ? "resolved" : c.status }
          : c
      ),
    }));
    try {
      if (on) await api.markNotACustomer(conversationId);
      else await api.unmarkNotACustomer(conversationId);
      void get().refreshTimeline(conversationId);
    } catch (err) {
      set({ conversations: before, sendError: readableError(err, on ? "Could not mark this sender." : "Could not undo that.") });
    }
  },

  applyStatusChange: (conversationId, status) =>
    set((state) => ({
      conversations: state.conversations.map((c) => (c.id === conversationId ? { ...c, status } : c)),
    })),

  applyAssignment: (conversationId, employeeId) =>
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c.id === conversationId ? { ...c, assignedEmployeeId: employeeId } : c
      ),
    })),

  applyAssigneeName: (conversationId, name) =>
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c.id === conversationId ? { ...c, assignedEmployeeName: name } : c
      ),
    })),

  setTags: async (conversationId, tags) => {
    // Optimistic: the chip appears the moment it is typed. The server normalises
    // (trim, de-dupe, cap) and we adopt whatever it kept; on failure we put the
    // previous set back rather than leaving a label that was never saved.
    const previous = get().conversations.find((c) => c.id === conversationId)?.tags ?? [];
    const apply = (next: string[]) =>
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === conversationId ? { ...c, tags: next } : c
        ),
      }));
    apply(tags);
    try {
      const res = await api.setConversationTags(conversationId, tags);
      apply(res.tags);
    } catch (err) {
      apply(previous);
      set({ sendError: readableError(err, "Could not update the labels.") });
    }
  },
}));

// Re-exported so existing imports keep working; the list itself lives in
// lib/tenants.ts, which is the only place the five businesses are described.
export { BUSINESS_OPTIONS } from "./tenants";
