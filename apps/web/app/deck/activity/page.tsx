"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BusinessTabs, usePageBusinessOrAll } from "@/lib/business-tabs";
import type { BusinessSlug, MessageDto } from "@nexus/shared";
import {
  getStaffWork,
  getStaffMemberWork,
  getMessages,
  readableError,
  type StaffWorkPerson,
  type StaffWorkAttention,
  type StaffConversation,
  type StaffTimelineItem,
} from "@/lib/api";
import { groupStaff, splitChats, dayGroups, staffFromSearch, senderLabel } from "@/lib/staff-monitor";
import { PageLoading, LoadFailed } from "@/app/kit/load-states";
import { fontVariables } from "@/lib/fonts";
import { ResponseTimes } from "./response-times";
import "../deck.css";
import "./activity.css";
import "./staff-monitor.css";
import "../../kit/load-states.css";

/**
 * Staff work — the admin's view of every staff member's work (22 Oct 2026).
 *
 * Replaces "Team activity", which was a table of counts: the owner asked to see
 * every chat from staff on WhatsApp, social media and email, and everything
 * they do in Nexus. Admin only — /api/activity is operatorOnly, and staff see
 * only their own work everywhere else.
 *
 * AS A MONITOR (6 Dec 2026). The owner: "i can browse each [staff] and see all
 * their chat and all activity … make it reliable and creative", for "all staff
 * in all businesses". A directory of everyone (grouped by business, searchable,
 * people with customers waiting first) beside one person's workspace: Chats
 * (read in place, read-only — the monitor never writes to a customer), Activity
 * (by day) and Overview. The person chosen is in the address (?staff=), so a
 * reload or a shared link opens the same person.
 */

const CHANNEL: Record<string, string> = {
  whatsapp: "WhatsApp",
  email: "Email",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
};

const CONNECTION: Record<string, string> = {
  whatsapp: "WhatsApp",
  gmail: "Gmail",
  imap: "Mailbox",
  tiktok: "TikTok",
  facebook: "Facebook",
  instagram: "Instagram",
};

const KIND_MARK: Record<StaffTimelineItem["kind"], string> = {
  reply: "↩",
  note: "✎",
  event: "•",
  task: "✓",
  booking: "◷",
  campaign: "✉",
  connected: "⚡",
};

/** Every business here keeps Dubai time. */
const TIME_ZONE = "Asia/Dubai";

function ago(iso: string | null): string {
  if (!iso) return "never";
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

const STATUS_WORDS: Record<StaffWorkPerson["status"], string> = {
  online: "Online",
  away: "Away",
  "never-signed-in": "Never signed in",
};

type Tab = "chats" | "activity" | "overview";

export default function StaffWorkPage() {
  const { business, ready, setBusiness } = usePageBusinessOrAll();
  const [people, setPeople] = useState<StaffWorkPerson[]>([]);
  const [attention, setAttention] = useState<StaffWorkAttention | null>(null);
  const [loading, setLoading] = useState(true);
  // A failed LOAD is kept apart from anything else: when the data did not
  // arrive, nothing below is drawn as though it had (a-failed-load-draws-nothing).
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  // The business on screen, so an answer for one the admin has since left is
  // dropped (review fix, 6 Dec 2026: an "All businesses" refresh could land
  // after a switch to SFS and list everyone under the SFS tab).
  const businessRef = useRef(business);
  businessRef.current = business;

  const load = useCallback(async () => {
    const asked = business;
    try {
      const data = await getStaffWork(asked);
      if (asked !== businessRef.current) return;
      setPeople(data.people);
      setAttention(data.attention);
      setLoadError("");
      setLoadedAt(new Date().toISOString());
    } catch (err) {
      setLoadError((shown) => (asked === businessRef.current ? readableError(err) : shown)); // only for the business on screen
    } finally {
      if (asked === businessRef.current) setLoading(false);
    }
  }, [business]);

  // A failed refresh keeps what the admin is reading (review fix): the
  // full-page failure is only for a first load that brought nothing.
  const hasData = people.length > 0 || attention !== null;

  useEffect(() => {
    if (!ready) return;
    void load();
    // Fresh every minute: "waiting on them" is the number that goes stale.
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [ready, load]);

  // The person in the address, once, so a reload or a shared link opens them.
  useEffect(() => {
    setSelected(staffFromSearch(window.location.search));
  }, []);

  const choose = useCallback((id: string | null) => {
    setSelected(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("staff", id);
    else url.searchParams.delete("staff");
    history.replaceState(history.state, "", url.toString());
  }, []);

  const groups = useMemo(() => groupStaff(people, query), [people, query]);
  const person = useMemo(() => people.find((p) => p.employeeId === selected) ?? null, [people, selected]);
  const unownedTotal = attention?.unowned.reduce((sum, row) => sum + row.count, 0) ?? 0;
  const waitingTotal = people.reduce((sum, p) => sum + p.waiting, 0);
  const online = people.filter((p) => p.status === "online").length;

  return (
    <div className={`deck-root ${fontVariables}`}>
      <main className="sw">
        <header className="sw-head">
          <div>
            <p className="sw-eyebrow">People</p>
            <h1 className="sw-title">Staff work</h1>
            <p className="sw-lede">
              Pick anyone, in any business, and see every chat they handle and everything they do in Nexus.
            </p>
          </div>
          <BusinessTabs
            value={business}
            onChange={(slug) => {
              setLoading(true);
              setPeople([]);
              setAttention(null);
              setLoadError("");
              setBusiness(slug);
              choose(null);
            }}
          />
        </header>

        {loadError && !hasData ? (
          <LoadFailed reason={loadError} onRetry={() => void load()} />
        ) : loading && !hasData ? (
          <PageLoading rows={4} />
        ) : (
          <>
            {loadError ? (
              <p className="sm-refresh" role="status">
                Couldn't refresh — showing what loaded{loadedAt ? ` at ${clock(loadedAt)}` : ""}.{" "}
                <button type="button" onClick={() => void load()}>
                  Try again
                </button>
              </p>
            ) : null}
            {attention ? (
              <section className="sw-card sw-attention" aria-label="Needs your attention">
                <h2>Needs your attention</h2>
                <div className="sw-tiles">
                  <div className={`sw-tile ${attention.waitingLongTotal ? "crit" : "ok"}`}>
                    <strong>{attention.waitingLongTotal}</strong>
                    <span>Customers waiting more than 2 hours</span>
                  </div>
                  <a className={`sw-tile ${unownedTotal ? "warn" : "ok"}`} href="/inbox">
                    <strong>{unownedTotal}</strong>
                    <span>Open chats that belong to nobody — assign them in Conversations</span>
                  </a>
                  <a className={`sw-tile ${attention.staffWithoutNumber ? "plain" : "ok"}`} href="/deck/team">
                    <strong>{attention.staffWithoutNumber}</strong>
                    <span>Staff without their own WhatsApp number</span>
                  </a>
                  <div className={`sw-tile ${attention.pausedCampaigns ? "warn" : "ok"}`}>
                    <strong>{attention.pausedCampaigns}</strong>
                    <span>Campaigns paused because most messages were refused</span>
                  </div>
                </div>
                {attention.waitingLong.length ? (
                  <ul className="sw-waiting">
                    {attention.waitingLong.map((row) => (
                      <li key={row.conversationId}>
                        <a href={`/inbox?business=${row.businessSlug}&conversation=${row.conversationId}`}>
                          <span className="sw-waiting-who">{row.contactName ?? "A customer"}</span>
                          <span className="sw-waiting-on">waiting on {row.employeeName}</span>
                          <span className="sw-waiting-since">waiting {ago(row.since).replace(" ago", "")}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ) : null}

            <div className={`sm-layout${person ? " has-person" : ""}`}>
              <aside className="sw-card sm-dir" aria-label="All staff">
                <div className="sm-dir-head">
                  <strong>{people.length} staff</strong>
                  <span>
                    {online} online · {waitingTotal} waiting
                  </span>
                </div>
                <input
                  className="sm-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Find a person, a job or a number"
                  aria-label="Find a staff member"
                />
                {groups.length === 0 ? <p className="sw-note">{query.trim() ? `Nobody matches “${query.trim()}”.` : "No staff here yet."}</p> : null}
                {groups.map((group) => (
                  <section key={group.businessSlug} className="sm-group" aria-label={group.businessName}>
                    <h3>{group.businessName}</h3>
                    <ul>
                      {group.people.map((p) => (
                        <li key={p.employeeId}>
                          <button
                            type="button"
                            className={`sm-person${selected === p.employeeId ? " on" : ""}`}
                            aria-pressed={selected === p.employeeId}
                            onClick={() => choose(p.employeeId)}
                          >
                            <span className={`sm-avatar ${p.status}`} aria-hidden="true">
                              {initials(p.fullName)}
                            </span>
                            <span className="sm-person-name">
                              <strong dir="auto">{p.fullName}</strong>
                              <span>{p.jobTitle ?? STATUS_WORDS[p.status]}</span>
                            </span>
                            {p.waiting ? (
                              <span className="sm-badge crit" title={`${p.waiting} customers waiting on them`}>
                                {p.waiting}
                              </span>
                            ) : (
                              <span className="sm-badge" title={`${p.chats} chats`}>
                                {p.chats}
                              </span>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </aside>

              <section className="sm-work" aria-label="Their work">
                {person ? (
                  <PersonWorkspace key={person.employeeId} person={person} onBack={() => choose(null)} />
                ) : selected && people.length > 0 ? (
                  <div className="sw-card sm-empty">
                    <h2>This person isn't here</h2>
                    <p>They are no longer on the team, or not in the business you picked.</p>
                    <button type="button" className="sm-open" onClick={() => choose(null)}>
                      Show everyone
                    </button>
                  </div>
                ) : (
                  <div className="sw-card sm-empty">
                    <span className="sm-empty-mark" aria-hidden="true">
                      ◎
                    </span>
                    <h2>Pick someone on the left</h2>
                    <p>Their chats on every channel, read in place, and a day-by-day record of what they did.</p>
                  </div>
                )}
              </section>
            </div>
          </>
        )}

        {ready ? <ResponseTimes business={business} /> : null}
      </main>
    </div>
  );
}

function PersonWorkspace({ person, onBack }: { person: StaffWorkPerson; onBack: () => void }) {
  const [conversations, setConversations] = useState<StaffConversation[]>([]);
  const [timeline, setTimeline] = useState<StaffTimelineItem[]>([]);
  const [tab, setTab] = useState<Tab>("chats");
  const [channel, setChannel] = useState("all");
  const [open, setOpen] = useState<StaffConversation | null>(null);
  const [showNotYet, setShowNotYet] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    getStaffMemberWork(person.employeeId)
      .then((data) => {
        if (cancelled) return;
        setConversations(data.conversations);
        setTimeline(data.timeline);
      })
      .catch((err) => !cancelled && setError(readableError(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [person.employeeId, attempt]);

  const channels = useMemo(() => ["all", ...new Set(conversations.map((c) => c.channel))], [conversations]);
  const inChannel = channel === "all" ? conversations : conversations.filter((c) => c.channel === channel);
  const { active, notYet } = splitChats(inChannel);
  const days = useMemo(() => dayGroups(timeline, new Date(), TIME_ZONE), [timeline]);
  const maxChannel = Math.max(1, ...Object.values(person.chatsByChannel));

  return (
    <article className="sw-card sm-person-work">
      <header className="sm-work-head">
        <button type="button" className="sm-back" onClick={onBack}>
          ← All staff
        </button>
        <span className={`sm-avatar big ${person.status}`} aria-hidden="true">
          {initials(person.fullName)}
        </span>
        <div className="sm-work-name">
          <h2 dir="auto">{person.fullName}</h2>
          <p>
            {person.businessName}
            {person.jobTitle ? ` · ${person.jobTitle}` : ""} ·{" "}
            {person.status === "never-signed-in" ? "Never signed in" : `${STATUS_WORDS[person.status]}, active ${ago(person.lastActiveAt)}`}
          </p>
        </div>
        <div className="sm-work-chips">
          {person.whatsappNumber ? <span>WhatsApp {person.whatsappNumber}</span> : <span className="muted">No own WhatsApp yet</span>}
          {person.connections
            .filter((c) => c !== "whatsapp")
            .map((c) => (
              <span key={c}>{CONNECTION[c] ?? c}</span>
            ))}
        </div>
      </header>

      <div className="sm-tabs" role="tablist" aria-label={`${person.fullName}'s work`}>
        {(
          [
            ["chats", "Chats", conversations.length],
            ["activity", "Activity", timeline.length],
            ["overview", "Overview", null],
          ] as const
        ).map(([key, label, count]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "on" : ""} onClick={() => setTab(key)}>
            <span>{label}</span>
            {count !== null && !loading ? <em>{count}</em> : null}
          </button>
        ))}
      </div>

      {error ? (
        <LoadFailed reason={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : loading ? (
        <PageLoading rows={3} />
      ) : tab === "chats" ? (
        <div className={`sm-chats${open ? " reading" : ""}`}>
          <div className="sm-chat-list">
            <div className="sw-filter" role="tablist" aria-label="Channel">
              {channels.map((c) => (
                <button key={c} type="button" role="tab" aria-selected={channel === c} className={channel === c ? "on" : ""} onClick={() => setChannel(c)}>
                  {c === "all" ? "All" : CHANNEL[c] ?? c}
                </button>
              ))}
            </div>
            {!active.length && !notYet.length ? <p className="sw-note">No chats here yet.</p> : null}
            <ul className="sm-chat-rows">
              {active.map((c) => (
                <ChatRow key={c.id} chat={c} on={open?.id === c.id} onOpen={() => setOpen(c)} />
              ))}
            </ul>
            {notYet.length ? (
              <div className="sm-not-yet">
                <button type="button" className="sm-fold" aria-expanded={showNotYet} onClick={() => setShowNotYet((v) => !v)}>
                  {showNotYet ? "▾" : "▸"} {notYet.length} customer{notYet.length === 1 ? "" : "s"} not written to yet
                </button>
                {showNotYet ? (
                  <ul className="sm-chat-rows">
                    {notYet.map((c) => (
                      <ChatRow key={c.id} chat={c} on={open?.id === c.id} onOpen={() => setOpen(c)} />
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
          {open ? <ChatReader key={open.id} chat={open} staffName={person.fullName} onClose={() => setOpen(null)} /> : null}
        </div>
      ) : tab === "activity" ? (
        <div className="sm-activity">
          <h3 className="sm-section-title">What they did</h3>
          {!timeline.length ? <p className="sw-note">Nothing recorded yet.</p> : null}
          {days.map((day) => (
            <section key={day.label} className="sm-day">
              <h4>{day.label}</h4>
              <ol className="sm-timeline">
                {day.items.map((t, i) => (
                  <li key={`${t.at}-${i}`} className={`k-${t.kind}`}>
                    <span className="sm-tl-mark" aria-hidden="true">
                      {KIND_MARK[t.kind] ?? "•"}
                    </span>
                    <span className="sm-tl-what">
                      {t.conversationId ? (
                        <a href={`/inbox?business=${person.businessSlug}&conversation=${t.conversationId}`}>{t.what}</a>
                      ) : (
                        t.what
                      )}
                    </span>
                    <time dateTime={t.at}>{clock(t.at)}</time>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      ) : (
        <div className="sm-overview">
          <div className="sm-stats">
            <Stat label="Chats" value={person.chats} />
            <Stat label="Waiting on them" value={person.waiting} tone={person.waiting ? "crit" : ""} />
            <Stat label="Replies today" value={person.repliesToday} />
            <Stat label="Replies this week" value={person.repliesWeek} />
            <Stat label="Open tasks" value={person.openTasks} tone={person.overdueTasks ? "warn" : ""} note={person.overdueTasks ? `${person.overdueTasks} late` : undefined} />
            <Stat label="Upcoming appointments" value={person.upcomingBookings} />
          </div>
          <h3 className="sm-section-title">Chats by channel</h3>
          {Object.keys(person.chatsByChannel).length ? (
            <ul className="sm-bars">
              {Object.entries(person.chatsByChannel)
                .sort((a, b) => b[1] - a[1])
                .map(([ch, n]) => (
                  <li key={ch}>
                    <span>{CHANNEL[ch] ?? ch}</span>
                    <span className="sm-bar" aria-hidden="true">
                      <span style={{ width: `${Math.round((n / maxChannel) * 100)}%` }} />
                    </span>
                    <strong>{n}</strong>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="sw-note">No chats yet.</p>
          )}
          {person.oldestWaitingAt ? <p className="sm-callout">Their longest-waiting customer has waited {ago(person.oldestWaitingAt).replace(" ago", "")}.</p> : null}
        </div>
      )}
    </article>
  );
}

function Stat({ label, value, tone = "", note }: { label: string; value: number; tone?: string; note?: string }) {
  return (
    <div className={`sm-stat ${tone}`}>
      <strong>{value}</strong>
      <span>{label}</span>
      {note ? <em>{note}</em> : null}
    </div>
  );
}

function ChatRow({ chat, on, onOpen }: { chat: StaffConversation; on: boolean; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className={`sm-chat${on ? " on" : ""}`} onClick={onOpen}>
        <span className={`sm-ch ${chat.channel}`}>{CHANNEL[chat.channel] ?? chat.channel}</span>
        <span className="sm-chat-main">
          <strong dir="auto">{chat.contactName ?? chat.contactWaId ?? "Unknown customer"}</strong>
          <span className="sm-chat-preview">
            {chat.lastDirection === "outbound" ? "They: " : ""}
            <bdi>{chat.lastBody ?? "No messages yet"}</bdi>
          </span>
        </span>
        <span className="sm-chat-side">
          <time>{chat.lastAt ? ago(chat.lastAt) : ""}</time>
          <span className={`sw-state ${chat.waiting ? "crit" : chat.pitch || chat.status === "resolved" ? "muted" : "ok"}`}>
            {chat.waiting ? "Waiting" : chat.pitch ? "Sales pitch" : chat.status === "resolved" ? "Closed" : chat.lastAt ? "Answered" : "New"}
          </span>
        </span>
      </button>
    </li>
  );
}

/** One chat, read in place and read-only: the monitor never writes to a customer. */
function ChatReader({ chat, staffName, onClose }: { chat: StaffConversation; staffName: string; onClose: () => void }) {
  const [messages, setMessages] = useState<MessageDto[] | null>(null);
  const [older, setOlder] = useState(false);
  const [bringing, setBringing] = useState(false);
  const [olderError, setOlderError] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const threadRef = useRef<HTMLOListElement | null>(null);
  /** Distance from the bottom to keep when older messages go in above; null opens at the newest. */
  const fromBottom = useRef<number | null>(null);

  // Opens at the newest message, as a chat app does (review fix); older ones go
  // in above without moving what is being read.
  useLayoutEffect(() => {
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight - (fromBottom.current ?? 0);
    fromBottom.current = null;
  }, [messages]);

  async function showOlder() {
    const first = messages?.[0];
    if (!first || bringing) return;
    setBringing(true);
    setOlderError("");
    try {
      const page = await getMessages(chat.id, first.id);
      const thread = threadRef.current;
      fromBottom.current = thread ? thread.scrollHeight - thread.scrollTop : 0;
      setMessages((now) => (now?.[0]?.id === first.id ? [...page.messages, ...now] : now));
      setOlder(Boolean(page.older));
    } catch (err) {
      setOlderError(readableError(err));
    } finally {
      setBringing(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setError("");
    getMessages(chat.id)
      .then((data) => {
        if (cancelled) return;
        setMessages(data.messages);
        setOlder(Boolean(data.older));
      })
      .catch((err) => !cancelled && setError(readableError(err)));
    return () => {
      cancelled = true;
    };
  }, [chat.id, attempt]);

  const customer = chat.contactName ?? chat.contactWaId ?? null;

  return (
    <section className="sm-reader" aria-label={`Chat with ${customer ?? "a customer"}`}>
      <header>
        <div>
          <strong dir="auto">{customer ?? "Unknown customer"}</strong>
          <span>
            {CHANNEL[chat.channel] ?? chat.channel} · handled by {staffName} · read-only
          </span>
        </div>
        <a className="sm-open" href={`/inbox?business=${chat.businessSlug}&conversation=${chat.id}`}>
          Open in Inbox
        </a>
        <button type="button" className="sm-close" onClick={onClose} aria-label="Close the chat">
          ×
        </button>
      </header>
      {error ? (
        <LoadFailed reason={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : messages === null ? (
        <PageLoading rows={4} />
      ) : messages.length === 0 ? (
        <p className="sw-note">Nobody has written here yet.</p>
      ) : (
        <ol className="sm-thread" ref={threadRef}>
          {older ? (
            <li className="sm-older">
              <button type="button" disabled={bringing} onClick={() => void showOlder()}>
                {bringing ? "Loading older messages…" : "Show older messages"}
              </button>
              {olderError ? <span role="alert">Could not load older messages. {olderError}</span> : null}
            </li>
          ) : null}
          {messages.map((m, i) => {
            const day = new Date(m.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: TIME_ZONE });
            const prevDay =
              i > 0 ? new Date(messages[i - 1].createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: TIME_ZONE }) : null;
            return (
              <li key={m.id} className={`sm-msg ${m.direction === "inbound" ? "in" : "out"} ${m.senderType}`}>
                {day !== prevDay ? <span className="sm-msg-day">{day}</span> : null}
                <span className="sm-bubble">
                  <span className="sm-msg-who">{senderLabel(m, customer)}</span>
                  <span className="sm-msg-body" dir="auto">{m.body ?? (m.attachment ? "📎 A file" : "—")}</span>
                  <time dateTime={m.createdAt}>{clock(m.createdAt)}</time>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
