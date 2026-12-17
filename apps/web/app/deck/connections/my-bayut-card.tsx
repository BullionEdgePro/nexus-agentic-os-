"use client";

import { useEffect, useMemo, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, type BusinessSlug } from "@nexus/shared";
import { cancelMyBayutRequest, connectMyBayut, getMe, getMyBayut, readableError, type MyBayut } from "@/lib/api";

/**
 * Connect my Bayut (17 Dec 2026), on Connections.
 *
 * The owner: "add a connector in connection where every staff can connect
 * their bayut account also be creative on that". Bayut gives an agency ONE
 * company key, not a login per agent, so there is no Bayut password to type:
 * a member of staff picks which of SFS's Bayut profiles is theirs. Their own
 * email on it links at once; any other asks an admin (so nobody can take a
 * colleague's leads by picking their name). Once linked, their Bayut enquiries
 * — the past ones and every new one — are theirs in Nexus.
 *
 * The CSS (my-bayut.css) is imported by the page: a component rendered in a
 * test imports none.
 */

type View = {
  data: MyBayut;
  busy: boolean;
  error?: string | null;
  notice?: string | null;
  /** Set for a moment after a link, for the small celebration. */
  justLinked?: boolean;
  onPick: (bayutUserId: number) => void;
  onCancel: () => void;
};

const SEARCH_FROM = 8;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

function HouseMark() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path d="M3 11.2 12 4l9 7.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.5 9.6V20h13V9.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M10 20v-5.2h4V20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

function LockMark() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
      <rect x="5" y="10.5" width="14" height="10" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function Steps({ at }: { at: 1 | 2 | 3 }) {
  const steps = ["Pick your Bayut profile", "We check it is you", "Your leads come in"];
  return (
    <ol className="mb-steps" aria-label="How it works">
      {steps.map((label, i) => {
        const n = i + 1;
        const state = n < at ? "done" : n === at ? "now" : "next";
        return (
          <li key={label} className={`mb-step is-${state}`} aria-current={state === "now" ? "step" : undefined}>
            <span className="mb-step-dot" aria-hidden="true">{state === "done" ? "✓" : n}</span>
            <span>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function MyBayutCardView({ data, busy, error, notice, justLinked, onPick, onCancel }: View) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? data.profiles.filter((p) => p.name.toLowerCase().includes(q)) : data.profiles;
  }, [data.profiles, query]);

  const state = !data.connected ? "off" : data.link ? "linked" : data.request ? "waiting" : "pick";
  const badge = { off: "Not available yet", linked: "Connected", waiting: "Waiting for an admin", pick: "Not connected" }[state];

  return (
    <section className={`mb-card is-${state}${justLinked ? " mb-celebrate" : ""}`} aria-labelledby="mb-title">
      <div className="mb-head">
        <span className="mb-mark">
          <HouseMark />
        </span>
        <div className="mb-title">
          <h2 id="mb-title">Connect my Bayut</h2>
          <p>Your Bayut enquiries, past and new, land in your Nexus leads with your name on them.</p>
        </div>
        <span className={`mb-badge is-${state}`}>
          {state === "linked" ? <span className="mb-live" aria-hidden="true" /> : null}
          {badge}
        </span>
      </div>

      {error ? (
        <p className="mb-alert" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="mb-notice" role="status">
          {notice}
        </p>
      ) : null}

      {state === "off" ? (
        <p className="mb-empty">
          SFS has not connected Bayut yet. An admin connects it once, in Portal settings &mdash; then come back here and
          pick your profile.
        </p>
      ) : null}

      {state === "linked" && data.link ? (
        <div className="mb-linked">
          <div className="mb-who">
            <span className="mb-avatar is-me" aria-hidden="true">
              {initials(data.link.bayutUserName ?? "B")}
            </span>
            <div>
              <span className="mb-kicker">You on Bayut</span>
              <strong>{data.link.bayutUserName ?? `Bayut profile ${data.link.bayutUserId}`}</strong>
              {data.agencyName ? <span className="mb-sub">{data.agencyName}</span> : null}
            </div>
          </div>
          <dl className="mb-stats">
            <div>
              <dt>Bayut leads that are yours</dt>
              <dd>{data.leads.bayut}</dd>
            </div>
            <div>
              <dt>Brought in</dt>
              <dd className="mb-small">{data.leads.past} from before</dd>
            </div>
          </dl>
          <p className="mb-foot-note">New Bayut enquiries for you arrive within minutes. Wrong profile? Ask an admin to change it.</p>
        </div>
      ) : null}

      {state === "waiting" && data.request ? (
        <div className="mb-waiting">
          <Steps at={2} />
          <p>
            Waiting for an admin to confirm you are <strong>{data.request.bayutUserName ?? `Bayut profile ${data.request.bayutUserId}`}</strong> on
            Bayut. Your leads come in as soon as they say yes.
          </p>
          <button type="button" className="kit-pill quiet" disabled={busy} onClick={onCancel}>
            Cancel request
          </button>
        </div>
      ) : null}

      {state === "pick" ? (
        <div className="mb-pick">
          <Steps at={1} />
          {data.profiles.length === 0 ? (
            <p className="mb-empty">
              No Bayut profiles have been read yet. Ask an admin to press Check again in Portal settings.
            </p>
          ) : (
            <>
              {data.profiles.length > SEARCH_FROM ? (
                <input
                  type="search"
                  className="mb-search"
                  placeholder="Search your name"
                  aria-label="Search Bayut profiles"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              ) : null}
              <ul className="mb-list">
                {shown.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className={`mb-profile${p.mine ? " is-mine" : ""}${p.taken ? " is-taken" : ""}`}
                      disabled={busy || p.taken}
                      onClick={() => onPick(p.id)}
                    >
                      <span className={`mb-avatar${p.mine ? " is-me" : ""}`} aria-hidden="true">
                        {initials(p.name)}
                      </span>
                      <span className="mb-name">{p.name}</span>
                      {p.mine ? <span className="mb-tag is-mine">Looks like you</span> : null}
                      {p.taken ? <span className="mb-tag">A colleague&#x27;s</span> : null}
                      {!p.taken ? <span className="mb-go">{p.mine ? "Connect now" : "Ask an admin"}</span> : null}
                    </button>
                  </li>
                ))}
                {shown.length === 0 ? <li className="mb-empty">No profile matches that name.</li> : null}
              </ul>
            </>
          )}
        </div>
      ) : null}

      <p className="mb-safe">
        <LockMark />
        No Bayut password. SFS&#x27;s company connection reads Bayut for you; you only say which profile is yours.
      </p>
    </section>
  );
}

/** Loads it for a member of staff of a business with Bayut; nothing for anyone else. */
export function MyBayutCard() {
  const [slug, setSlug] = useState<BusinessSlug | null>(null);
  const [data, setData] = useState<MyBayut | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [justLinked, setJustLinked] = useState(false);

  useEffect(() => {
    let alive = true;
    getMe()
      .then((me) => {
        const business = me.businessSlug as BusinessSlug | null;
        if (!alive || me.role !== "employee" || !business || !BUSINESSES_WITH_WORKFLOW.includes(business)) return;
        setSlug(business);
        return getMyBayut(business).then((d) => alive && setData(d));
      })
      .catch((err) => alive && setError(readableError(err, "Could not load your Bayut connection.")));
    return () => {
      alive = false;
    };
  }, []);

  if (!slug) return null;
  if (!data)
    return error ? (
      <p className="mb-alert" role="alert">
        {error}
      </p>
    ) : (
      <section className="mb-card is-loading" aria-busy="true" aria-label="Loading your Bayut connection" />
    );

  const pick = (bayutUserId: number) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    connectMyBayut(slug, bayutUserId)
      .then((answer) => {
        setData(answer);
        if (answer.result === "linked") {
          setJustLinked(true);
          setTimeout(() => setJustLinked(false), 2400);
          setNotice(
            answer.moved > 0
              ? `Connected. ${answer.moved} past Bayut ${answer.moved === 1 ? "lead" : "leads"} came to you.`
              : "Connected. Your Bayut leads come to you from now on."
          );
        } else {
          setNotice("Sent to an admin. You are connected as soon as they say yes.");
        }
      })
      .catch((err) => setError(readableError(err, "Could not connect your Bayut profile.")))
      .finally(() => setBusy(false));
  };

  const cancel = () => {
    setBusy(true);
    setError(null);
    cancelMyBayutRequest(slug)
      .then((d) => {
        setData(d);
        setNotice("Request cancelled.");
      })
      .catch((err) => setError(readableError(err, "Could not cancel the request.")))
      .finally(() => setBusy(false));
  };

  return <MyBayutCardView data={data} busy={busy} error={error} notice={notice} justLinked={justLinked} onPick={pick} onCancel={cancel} />;
}
