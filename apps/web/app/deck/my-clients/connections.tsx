"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { launchWhatsAppSignup, SignupStopped } from "@/lib/whatsapp-signup";
import { broughtInSaid, pastChatsSaid } from "@/lib/old-chats";
import { UnheldNumbers } from "./unheld-numbers";
import { setFocusBusiness, useFocusBusiness } from "@/lib/focus-business";
import {
  getConnections,
  getWhatsAppHistory,
  getMainBusinessForStaff,
  requestWhatsAppHistory,
  type WhatsAppHistoryStatus,
  startGmailConnect,
  startFacebookConnect,
  startInstagramConnect,
  getClientMail,
  sendClientEmail,
  disconnectGmail,
  connectBusinessEmail,
  disconnectBusinessEmail,
  connectWhatsAppCoexistence,
  disconnectWhatsApp,
  type ClientMail,
  readableError,
  type ConnectionProvider,
  type SocialConnection,
  setConnectionsBusiness,
} from "@/lib/api";

/**
 * The business an admin is connecting for: the one the side menu is on, if it is
 * one of theirs; none on All businesses, where they choose (25 Dec 2026).
 *
 * This page used to remember a business of its own. With the menu and the
 * address both on Zipicka it still opened on Juris Prime, so a WhatsApp number
 * connected there would have gone to the wrong business's inbox.
 */
export function connectingFor(focus: string | null, businesses: ReadonlyArray<{ slug: string }>): string | null {
  return focus && businesses.some((b) => b.slug === focus) ? focus : null;
}

/**
 * Which business an admin is connecting for (3 Nov 2026). Their connections
 * live in their seat in that business — a WhatsApp number connected here lands
 * in that business's inbox and its Bulk "Send from" list.
 */
export function BusinessPicker({
  businesses,
  value,
  onChange,
}: {
  businesses: Array<{ slug: string; name: string }>;
  value: string | null;
  onChange: (slug: string | null) => void;
}) {
  return (
    <label className="cnx-business">
      <span>Connect for</span>
      <select value={value ?? ""} onChange={(event) => onChange(event.target.value || null)}>
        <option value="">Choose a business…</option>
        {businesses.map((b) => (
          <option key={b.slug} value={b.slug}>
            {b.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Accounts a staff member has actually connected — Gmail for their client mail,
 * and their own WhatsApp Business number via Coexistence.
 *
 * THE PANEL SAYS WHAT EACH ONE IS NOT. Connecting Gmail reads, to most people,
 * as handing over their whole mailbox — it does not, and that has to be said
 * before anybody clicks. So each provider states what it offers AND what it
 * cannot do, in one line each, from the server rather than from copy written
 * here — one place for that to be true, and no chance of it drifting.
 *
 * (Facebook Page and Instagram messaging are handled as inbox CHANNELS on the
 * Channels screen, not here — those answer messages, they do not just link an
 * account. TikTok was removed.)
 */
export function ConnectionsPanel() {
  const [connections, setConnections] = useState<SocialConnection[] | null>(null);
  const [providers, setProviders] = useState<ConnectionProvider[]>([]);
  const [mail, setMail] = useState<{ messages: ClientMail[]; note: string | null } | null>(null);
  const [replyTo, setReplyTo] = useState<ClientMail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // An admin only (3 Nov 2026): every business, and the one they are connecting
  // for. Null for staff, who have exactly one.
  const [businesses, setBusinesses] = useState<Array<{ slug: string; name: string }> | null>(null);
  const [business, setBusiness] = useState<string | null>(null);
  // The business the side menu is on (20 Dec 2026): the one an admin connects for.
  // The unheld-numbers warning is about numbers no business holds, so it shows on
  // All businesses only.
  const focus = useFocusBusiness(true);
  const loadTicket = useRef(0);

  const load = async () => {
    // Only the newest load may write: an admin switching business quickly must
    // not see a slower answer for the business they just left.
    const ticket = ++loadTicket.current;
    try {
      const data = await getConnections();
      if (ticket !== loadTicket.current) return null;
      // Staff never name a business, even on a computer an admin has used.
      if (!data.businesses) setConnectionsBusiness(null);
      setConnections(data.connections);
      setProviders(data.providers);
      setBusinesses(data.businesses ?? null);
      setBusiness(data.business ?? null);
      setError(null);

      if (data.connections.some((c) => c.provider === "gmail" && c.usable)) {
        getClientMail()
          .then((m) => setMail({ messages: m.messages, note: m.note }))
          .catch((err) => setNotice(readableError(err, "Gmail could not be read just now.")));
      }
      return data;
    } catch (err) {
      if (ticket !== loadTicket.current) return null;
      const message = readableError(err, "Could not load your connections.");
      // The owner has no personal accounts here. That is a fact about the role,
      // not a failure, so it is shown as a note rather than an error.
      if (/owner has no personal account/i.test(message)) setConnections([]);
      else setError(message);
      return null;
    }
  };

  /** For a card that only needs the list read again. */
  const reload = async (): Promise<void> => {
    await load();
  };

  /**
   * An admin picks the business here: the side menu and the address follow, so
   * the two never disagree, and a sign-in round trip lands back on it. The page
   * then loads it, as for any switch in the menu (below).
   */
  const choose = (slug: string | null) => {
    const url = new URL(window.location.href);
    if (slug) url.searchParams.set("business", slug);
    else url.searchParams.delete("business");
    window.history.replaceState(null, "", url);
    setFocusBusiness(slug);
  };

  // On opening, and on every switch of the business.
  useEffect(() => {
    void (async () => {
      const known = businesses ?? (await load())?.businesses;
      // Only the server says this is an admin; staff have the one business.
      if (!known) return;
      const slug = connectingFor(focus, known);
      setConnectionsBusiness(slug);
      setMail(null);
      await load();
    })();
  }, [focus]);

  useEffect(() => {
    // A returning OAuth redirect carries its outcome in the URL. Read once,
    // then stripped, so a refresh does not repeat a stale "connected" banner.
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    if (connected) {
      setNotice(connected);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const gmail = providers.find((p) => p.id === "gmail");
  const imap = providers.find((p) => p.id === "imap");
  const whatsapp = providers.find((p) => p.id === "whatsapp");
  const facebook = providers.find((p) => p.id === "facebook");
  const instagram = providers.find((p) => p.id === "instagram");
  const mailbox = connections?.find((c) => c.provider === "gmail") ?? null;
  const imapConn = connections?.find((c) => c.provider === "imap") ?? null;
  const whatsappConn = connections?.find((c) => c.provider === "whatsapp") ?? null;
  // Business-level (the API folds these in), so each Meta card can show it is connected.
  const facebookConn = connections?.find((c) => c.provider === "facebook") ?? null;
  const instagramConn = connections?.find((c) => c.provider === "instagram") ?? null;

  if (connections === null || (!gmail && !imap && !whatsapp && !facebook && !instagram)) return null;

  const picker = businesses ? (
    <BusinessPicker businesses={businesses} value={business} onChange={choose} />
  ) : null;
  // Admins only (5 Nov 2026): numbers connected at Meta that nobody here holds.
  const unheld = <>{businesses && focus === null ? <UnheldNumbers /> : null}</>;

  // An admin who has not chosen a business sees the choice, not the cards: a
  // card would connect an account to nobody.
  if (businesses && !business) {
    return (
      <section className="cnx">
        <h2>Your accounts</h2>
        {unheld}
        {picker}
        {notice ? <p className="cnx-note">{notice}</p> : null}
        {error ? <p className="mc-error">{error}</p> : null}
        <p className="cnx-note">Choose a business to connect your accounts for.</p>
      </section>
    );
  }

  return (
    <section className="cnx">
      <h2>Your accounts</h2>
      {unheld}
      {picker}

      {notice ? <p className="cnx-note">{notice}</p> : null}
      {error ? <p className="mc-error">{error}</p> : null}

      {/* The cards start over for each business an admin picks: the WhatsApp
          history card reads its business once, and must not show the last one's. */}
      <Fragment key={business ?? "mine"}>
      {gmail ? (
        <div className="cnx-card">
          <div className="cnx-head">
            <div>
              <strong>Gmail</strong>
              {mailbox ? <span className="cnx-on">{mailbox.displayName ?? "connected"}</span> : null}
            </div>
            {mailbox ? (
              <button
                type="button"
                className="cnx-off"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await disconnectGmail().catch(() => undefined);
                  setMail(null);
                  await load();
                  setBusy(false);
                }}
              >
                Disconnect
              </button>
            ) : gmail.configured ? (
              <button
                type="button"
                className="cnx-go"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    const { url } = await startGmailConnect();
                    window.location.href = url;
                  } catch (err) {
                    setError(readableError(err, "Could not start the Google sign-in."));
                    setBusy(false);
                  }
                }}
              >
                Connect Gmail
              </button>
            ) : null}
          </div>

          <p className="cnx-offers">{gmail.offers}</p>
          {/* The most important line on this screen. A mailbox holds a person's
              bank, their doctor, their arguments. What comes in, and that the
              admin can read it, is said before anybody clicks, not after. */}
          <p className="cnx-cannot">{gmail.cannot}</p>

          {!gmail.configured ? <p className="cnx-needs">Not set up on this server yet. {gmail.needs}</p> : null}
          {mailbox && !mailbox.usable ? (
            <p className="cnx-needs">The stored sign-in can no longer be read — connect it again.</p>
          ) : null}
          {mailbox?.lastError ? <p className="cnx-needs">{mailbox.lastError}</p> : null}
          <BroughtIn connection={mailbox} one="email" />

          {mail?.note ? <p className="cnx-note">{mail.note}</p> : null}

          {mail?.messages.length ? (
            <ul className="cnx-mail">
              {mail.messages.map((message) => (
                <li key={message.id} className={message.unread ? "cnx-unread" : undefined}>
                  <span className="cnx-subject">{message.subject ?? "(no subject)"}</span>
                  <span className="cnx-who">{message.from ?? message.to ?? ""}</span>
                  {message.snippet ? <span className="cnx-snippet">{message.snippet}</span> : null}
                  {addressIn(message.from) || addressIn(message.to) ? (
                    <button
                      type="button"
                      className="cnx-reply"
                      onClick={() => setReplyTo(replyTo?.id === message.id ? null : message)}
                    >
                      {replyTo?.id === message.id ? "Cancel" : "Reply"}
                    </button>
                  ) : null}
                  {replyTo?.id === message.id ? (
                    <Composer
                      to={addressIn(message.from) ?? addressIn(message.to) ?? ""}
                      subject={message.subject ? `Re: ${message.subject.replace(/^re:\s*/i, "")}` : ""}
                      onDone={(said) => {
                        setReplyTo(null);
                        setNotice(said);
                      }}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : mailbox && mail && !mail.note ? (
            <p className="cnx-note">Nothing recent to or from your clients.</p>
          ) : null}
        </div>
      ) : null}

      {imap ? (
        <BusinessEmailCard
          provider={imap}
          connection={imapConn}
          onChange={reload}
          onError={setError}
          onNotice={setNotice}
        />
      ) : null}

      {whatsapp ? (
        <WhatsAppCard
          provider={whatsapp}
          connection={whatsappConn}
          busy={busy}
          setBusy={setBusy}
          onNotice={setNotice}
          onError={setError}
          onChange={reload}
        />
      ) : null}

      {/* Facebook and Instagram are separate connects — each rides its own
          Facebook-Login flow and asks only for its channel's permissions. */}
      {facebook ? (
        <MetaConnectCard
          provider={facebook}
          connection={facebookConn}
          buttonLabel="Connect Page"
          busy={busy}
          onConnect={startFacebookConnect}
          onBusy={setBusy}
          onError={setError}
        />
      ) : null}

      {instagram ? (
        <MetaConnectCard
          provider={instagram}
          connection={instagramConn}
          buttonLabel="Connect Instagram"
          busy={busy}
          onConnect={startInstagramConnect}
          onBusy={setBusy}
          onError={setError}
        />
      ) : null}
      </Fragment>
    </section>
  );
}

/**
 * One Meta channel's connect card — Facebook Page or Instagram.
 *
 * The two are deliberately separate: connecting the Page must not make a person
 * grant Instagram access, and vice versa. The button only shows when the server
 * reports the shared Meta app configured; `needs` states the Meta App Review gate
 * either way. The redirect leaves the page, so a failure to even START is the only
 * thing shown here — the outcome is reported on the /deck/channels page it returns to.
 */
function MetaConnectCard({
  provider,
  connection,
  buttonLabel,
  busy,
  onConnect,
  onBusy,
  onError,
}: {
  provider: ConnectionProvider;
  connection: SocialConnection | null;
  buttonLabel: string;
  busy: boolean;
  onConnect: () => Promise<{ url: string }>;
  onBusy: (b: boolean) => void;
  onError: (m: string | null) => void;
}) {
  return (
    <div className="cnx-card">
      <div className="cnx-head">
        <div>
          <strong>{provider.name}</strong>
          {/* Connected state, the same chip Gmail and WhatsApp show, so a staff
              member can see at a glance the Page/IG is wired up. */}
          {connection ? (
            <span className="cnx-on">{connection.displayName ?? "connected"}</span>
          ) : null}
        </div>
        {provider.configured ? (
          <button
            type="button"
            className="cnx-go"
            disabled={busy}
            onClick={async () => {
              onBusy(true);
              onError(null);
              try {
                const { url } = await onConnect();
                window.location.href = url;
              } catch (err) {
                onError(readableError(err, `Could not start the ${provider.name} sign-in.`));
                onBusy(false);
              }
            }}
          >
            {connection ? "Reconnect" : buttonLabel}
          </button>
        ) : null}
      </div>

      <p className="cnx-offers">{provider.offers}</p>
      <p className="cnx-cannot">{provider.cannot}</p>
      {/* A stored token that can no longer be read means the connection is stale —
          say so, since the card otherwise reads as healthy. */}
      {connection && !connection.usable ? (
        <p className="cnx-needs">The stored sign-in can no longer be read — reconnect it.</p>
      ) : null}
      {connection?.lastError ? <p className="cnx-needs">{connection.lastError}</p> : null}
      <BroughtIn connection={connection} one="message" />
      {provider.needs ? <p className="cnx-needs">{provider.needs}</p> : null}
    </div>
  );
}

/**
 * Connecting a staff member's own WhatsApp Business number via Coexistence.
 *
 * ============================================================
 * WHY THIS ONE IS A POPUP, NOT A REDIRECT
 * ============================================================
 *
 * TikTok and Gmail leave the page for their provider and come back. Meta's
 * Embedded Signup runs in a popup opened by its own JS SDK: the staff member
 * completes it on their phone, and the SDK hands back — right here in the page —
 * a one-time code, while a window message carries the WABA and phone-number ids
 * it created. The three are posted to the server together. Nothing is stored
 * client-side and no token is ever seen here.
 *
 * The card refuses to open the popup unless the server reported the provider as
 * configured (a real app id and Embedded Signup configuration exist), so on a
 * server without them it reads as "not enabled yet" rather than failing when
 * clicked.
 */
export function WhatsAppCard({
  provider,
  connection,
  busy,
  setBusy,
  onNotice,
  onError,
  onChange,
}: {
  provider: ConnectionProvider;
  connection: SocialConnection | null;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onNotice: (m: string) => void;
  onError: (m: string) => void;
  onChange: () => Promise<void>;
}) {
  // Which Meta business to choose, so the company card pays (30 Oct 2026).
  const [mainBusiness, setMainBusiness] = useState<{ id: string; name: string } | null>(null);
  const [businessWarning, setBusinessWarning] = useState<string | null>(null);
  useEffect(() => {
    getMainBusinessForStaff()
      .then((result) => setMainBusiness(result.main))
      .catch(() => setMainBusiness(null));
  }, []);

  const connect = async () => {
    setBusy(true);
    onError("");
    try {
      const result = await launchWhatsAppSignup(provider);
      const connected = await connectWhatsAppCoexistence(result);
      onNotice(`WhatsApp connected — ${connected.number}. Messages to it now appear in your conversations.`);
      setBusinessWarning(connected.businessWarning ?? null);
      await onChange();
    } catch (err) {
      // Meta's window says what happened in its own words (5 Nov 2026).
      onError(err instanceof SignupStopped ? err.message : readableError(err, "WhatsApp could not be connected."));
    } finally {
      setBusy(false);
    }
  };
  const again = provider.configured ? <ConnectAgain busy={busy} onConnect={() => void connect()} /> : null;
  /** The line itself has gone: until it is connected again, nothing else here matters. */
  const gone = connection !== null && (!connection.usable || connection.lastError !== null);

  return (
    <div className="cnx-card">
      <div className="cnx-head">
        <div>
          <strong>WhatsApp Business</strong>
          {connection ? <span className="cnx-on">{connection.displayName ?? "connected"}</span> : null}
        </div>
        {connection ? (
          <button
            type="button"
            className="cnx-off"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await disconnectWhatsApp().catch(() => undefined);
              await onChange();
              setBusy(false);
            }}
          >
            Disconnect
          </button>
        ) : provider.configured ? (
          <button type="button" className="cnx-go" disabled={busy} onClick={() => void connect()}>
            Connect WhatsApp
          </button>
        ) : null}
      </div>

      <p className="cnx-offers">{provider.offers}</p>
      {/* Said every time. The 'Business app, not personal' line is the whole
          reason this is possible at all, and the thing people most misread. */}
      <p className="cnx-cannot">{provider.cannot}</p>

      {!provider.configured ? <p className="cnx-needs">{provider.needs}</p> : null}
      {connection && !connection.usable ? (
        <p className="cnx-needs">The stored connection can no longer be read — connect it again.</p>
      ) : null}
      {connection?.lastError ? <p className="cnx-needs">{connection.lastError}</p> : null}
      {gone ? again : null}
      {businessWarning ? <p className="cnx-needs">{businessWarning}</p> : null}
      {connection ? (
        <WhatsAppHistory connectedAt={connection.connectedAt} again={gone ? null : again} />
      ) : provider.configured ? (
        <>
          {mainBusiness ? (
            <p className="cnx-offers">
              When WhatsApp asks which business, choose <b>{mainBusiness.name}</b> — that is the company account whose card
              pays for your messages. If it is not in the list, ask the owner to add you to it in Meta first.
            </p>
          ) : null}
          <p className="cnx-offers">
            When WhatsApp asks, leave <b>Share chat history</b> switched on — your past chats (up to 6 months) then
            appear in Nexus.
          </p>
        </>
      ) : null}
    </div>
  );
}

/**
 * Connecting a number once more: the only way back for a key that has run out or
 * a number that was disconnected, and the only way to old chats WhatsApp has not
 * sent, which it does once per connection. The phone goes first.
 */
function ConnectAgain({ busy, onConnect }: { busy: boolean; onConnect: () => void }) {
  return (
    <div className="cnx-again">
      <ol>
        <li>
          On your phone, open WhatsApp Business: Settings → Account → Business Platform → <b>Disconnect Account</b>.
        </li>
        <li>
          Press <b>Connect again</b> here, and scan the code with that phone.
        </li>
        <li>
          When WhatsApp asks, leave <b>Share chat history</b> on. Your chats of the last 6 months then come in.
        </li>
      </ol>
      <button type="button" className="cnx-go" disabled={busy} onClick={onConnect}>
        Connect again
      </button>
    </div>
  );
}

/** Old mail, or old Facebook and Instagram messages, that a connection brought in. */
function BroughtIn({ connection, one }: { connection: SocialConnection | null; one: "email" | "message" }) {
  const said = broughtInSaid(connection?.broughtIn ?? null, one);
  return said ? <p className="cnx-note">{said}</p> : null;
}

const A_DAY = 24 * 60 * 60_000;

/** Meta takes the question only within a day of connecting, so it is offered only then. */
export function PastChats({
  status,
  connectedAt,
  now,
  asking,
  onAsk,
  again,
}: {
  status: WhatsAppHistoryStatus | null;
  connectedAt: string;
  now: number;
  asking: boolean;
  onAsk: () => void;
  again?: ReactNode;
}) {
  const said = pastChatsSaid(status);
  const missing = said.state === "none" || said.state === "part";
  const canAsk = (!status || status.state === "refused") && now - Date.parse(connectedAt) < A_DAY;
  return (
    <div className="cnx-history">
      <strong>Your chat history</strong>
      <p className={missing ? "cnx-needs" : "cnx-offers"}>
        {said.text}
        {said.state === "in" && status?.imported ? " They are filed as closed, so they do not crowd your queue." : ""}
      </p>
      {canAsk ? (
        <button type="button" className="cnx-go" disabled={asking} onClick={onAsk}>
          {asking ? "Asking WhatsApp…" : status ? "Ask WhatsApp again" : "Ask WhatsApp for my past chats"}
        </button>
      ) : missing ? (
        again
      ) : null}
    </div>
  );
}

/**
 * The staff member's past chats, brought in from their WhatsApp Business app
 * (28 Oct 2026). Said in every state, because "my old chats are missing" has
 * three different answers and only one of them is "wait".
 */
function WhatsAppHistory({ connectedAt, again }: { connectedAt: string; again: ReactNode }) {
  const [status, setStatus] = useState<WhatsAppHistoryStatus | null | undefined>(undefined);
  const [asking, setAsking] = useState(false);

  // Read again when the number is connected again: that asks for them again.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const result = await getWhatsAppHistory().catch(() => null);
      // Not read is not the same as not there: nothing is said.
      if (cancelled || !result) return;
      setStatus(result.status);
      // Keep the count moving while chunks are still arriving.
      if (pastChatsSaid(result.status).state === "coming") timer = setTimeout(load, 10_000);
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [connectedAt]);

  if (status === undefined) return null;
  return (
    <PastChats
      status={status}
      connectedAt={connectedAt}
      now={Date.now()}
      asking={asking}
      again={again}
      onAsk={async () => {
        setAsking(true);
        const result = await requestWhatsAppHistory().catch(() => null);
        if (result) setStatus(result.status);
        setAsking(false);
      }}
    />
  );
}

/**
 * A business mailbox connected by address + password (Hostinger / any IMAP).
 *
 * Unlike Gmail, which redirects out to Google, this is a small form: the server
 * verifies the login before it stores anything, so a wrong password comes back
 * HERE rather than as a connection that silently never syncs. The password is a
 * real password field and is dropped from state the moment it is accepted.
 */
function BusinessEmailCard({
  provider,
  connection,
  onChange,
  onError,
  onNotice,
}: {
  provider: ConnectionProvider;
  connection: SocialConnection | null;
  onChange: () => Promise<void> | void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="cnx-card">
      <div className="cnx-head">
        <div>
          <strong>Business email</strong>
          {connection ? (
            <span className="cnx-on">{connection.displayName ?? "connected"}</span>
          ) : null}
        </div>
        {connection ? (
          <button
            type="button"
            className="cnx-off"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await disconnectBusinessEmail().catch(() => undefined);
              await onChange();
              setBusy(false);
            }}
          >
            Disconnect
          </button>
        ) : null}
      </div>

      <p className="cnx-offers">{provider.offers}</p>
      <p className="cnx-cannot">{provider.cannot}</p>
      {connection && !connection.usable ? (
        <p className="cnx-needs">The stored sign-in can no longer be read — connect it again.</p>
      ) : null}
      {connection?.lastError ? <p className="cnx-needs">{connection.lastError}</p> : null}
      <BroughtIn connection={connection} one="email" />

      {!connection ? (
        <form
          className="cnx-imap-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!email.trim() || !password) return;
            setBusy(true);
            onError("");
            try {
              const { email: connected } = await connectBusinessEmail({
                email: email.trim(),
                password,
              });
              setPassword("");
              onNotice(
                `Business email connected — ${connected}. Client mail now appears in your conversations.`
              );
              await onChange();
            } catch (err) {
              onError(readableError(err, "That mailbox could not be connected."));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            <span>Email address</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="marketing@yourdomain.com"
              autoComplete="email"
              required
            />
          </label>
          <label>
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="mailbox or app password"
              autoComplete="off"
              required
            />
          </label>
          <button type="submit" className="cnx-go" disabled={busy || !email.trim() || !password}>
            {busy ? "Connecting…" : "Connect email"}
          </button>
        </form>
      ) : null}
    </div>
  );
}

/**
 * The address inside a From or To header.
 *
 * Headers arrive as `Name <someone@example.com>` or bare. This is a convenience
 * for prefilling the reply box, NOT a permission check — the server re-reads the
 * client book and refuses anything not in it, which is what actually stops this
 * from sending to a stranger.
 */
function addressIn(header: string | null): string | null {
  if (!header) return null;
  const angled = /<([^>]+)>/.exec(header);
  const candidate = (angled ? angled[1] : header).trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(candidate) ? candidate : null;
}

/** Write one email, to somebody already in the client book. */
function Composer({
  to,
  subject: initialSubject,
  onDone,
}: {
  to: string;
  subject: string;
  onDone: (message: string) => void;
}) {
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  return (
    <form
      className="cnx-compose"
      onSubmit={async (event) => {
        event.preventDefault();
        if (sending) return;
        setSending(true);
        setProblem(null);
        try {
          await sendClientEmail({ to, subject, body });
          onDone(`Sent to ${to}.`);
        } catch (err) {
          setProblem(readableError(err, "It did not send."));
          setSending(false);
        }
      }}
    >
      <p className="cnx-to">To {to}</p>
      <input
        value={subject}
        onChange={(event) => setSubject(event.target.value)}
        placeholder="Subject"
        required
      />
      <textarea
        value={body}
        onChange={(event) => setBody(event.target.value)}
        rows={4}
        placeholder="Your message"
        required
      />
      {problem ? <p className="mc-error">{problem}</p> : null}
      <button type="submit" className="cnx-go" disabled={sending}>
        {sending ? "Sending…" : "Send from your mailbox"}
      </button>
      {/* Said on the button rather than beside it. It leaves as them, from their
          real address, and a reply comes back to their inbox rather than here. */}
    </form>
  );
}
