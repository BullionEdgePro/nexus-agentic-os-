"use client";

import { useCallback, useEffect, useState } from "react";
import type { BusinessSlug } from "@nexus/shared";
import { addTeamMember, getMe, getTeam, issueAccessCode, readableError, type TeamMember } from "@/lib/api";
import { TeamsAndRightsPanel } from "./teams-and-rights";
import { fontVariables } from "@/lib/fonts";
import "../deck.css";
import "./team.css";

/**
 * The team, as a colleague sees it — who is here and who is on shift now.
 *
 * Read-only by design: managing the roster is the owner's. The roster the API
 * gives a staff member carries names, titles and presence, not colleagues'
 * contact details or sign-in history (employees.ts), so there is nothing here
 * that could show them.
 *
 * THEIR BUSINESS'S ADMIN (8 Dec 2026, the owner: "pooja can add new staff member
 * on sfs international") also adds a colleague here and gives a newcomer their
 * FIRST sign-in code. Whether they are that admin comes from Me (read from the
 * database on every request), and the API decides who is theirs to give a code:
 * never someone who already signs in. Removing people, a new code for a lost one
 * and making someone an admin stay the owner's, on the owner's Team.
 */
const BLANK = { fullName: "", jobTitle: "", whatsappNumber: "", email: "" };

export function TeamDirectory({ slug, myId }: { slug: BusinessSlug; myId: string | null }) {
  const [team, setTeam] = useState<TeamMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [admin, setAdmin] = useState<{ business: string } | null>(null);
  const [form, setForm] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [credential, setCredential] = useState<{ name: string; signInAs: string; code: string } | null>(null);

  const load = useCallback(
    () =>
      getTeam(slug)
        .then(({ employees }) => setTeam(employees.filter((e) => e.isActive)))
        .catch((err) => setError(readableError(err, "Could not load your team."))),
    [slug]
  );

  useEffect(() => {
    void load();
    getMe()
      .then((me) => setAdmin(me.businessAdmin === true ? { business: me.businessName?.trim() || "your business" } : null))
      .catch(() => setAdmin(null));
  }, [load]);

  async function onAdd(event: React.FormEvent) {
    event.preventDefault();
    if (!form.fullName.trim()) return;
    setBusy(true);
    setProblem("");
    setNotice("");
    try {
      const { employee } = await addTeamMember(slug, {
        fullName: form.fullName.trim(),
        jobTitle: form.jobTitle.trim() || undefined,
        email: form.email.trim() || undefined,
        whatsappNumber: form.whatsappNumber.trim() || undefined,
      });
      setForm(BLANK);
      setNotice(`${employee.fullName} added. Press “Give sign-in” on their card to give them their code.`);
      await load();
    } catch (err) {
      setProblem(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  // The code comes back once and is never readable again: kept here until Done.
  async function onGiveSignIn(member: TeamMember) {
    setBusy(true);
    setProblem("");
    setNotice("");
    try {
      const issued = await issueAccessCode(slug, member.id);
      setCredential({ name: issued.employee.fullName, signInAs: issued.signInAs, code: issued.accessCode });
      await load();
    } catch (err) {
      setProblem(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  const online = team?.filter((m) => m.presence.status === "online").length ?? 0;

  return (
    <div className={`deck-root team-root ${fontVariables}`}>
      <header className="team-head">
        <div>
          <div className="eyebrow">Team</div>
          <h1>Your team</h1>
          <p className="team-lede">
            Everyone who answers this business&apos;s customers, and who is on shift right now. Your own hours and
            calendar are under <a href="/deck/my-settings">Settings</a>.
          </p>
          {admin ? (
            <p className="team-lede">
              You are {admin.business}&apos;s admin: add a new colleague below and give them their first sign-in.
              Removing someone, or a new code for someone who lost theirs, is the owner&apos;s.
            </p>
          ) : null}
        </div>
      </header>

      {problem ? <p className="team-msg bad">{problem}</p> : null}
      {notice && !problem ? <p className="team-msg ok">{notice}</p> : null}

      {admin && credential ? (
        <div className="cred">
          <h3>Sign-in for {credential.name}</h3>
          <dl>
            <div>
              <dt>Sign in as</dt>
              <dd>{credential.signInAs}</dd>
            </div>
            <div>
              <dt>Access code</dt>
              <dd className="code">{credential.code}</dd>
            </div>
          </dl>
          <p>
            Shown once — only a hash is stored, so this cannot be displayed again. Pass it on now; if it is lost, the
            owner gives them a new one.
          </p>
          <button type="button" className="btn small" onClick={() => setCredential(null)}>
            Done
          </button>
        </div>
      ) : null}

      {error ? (
        <p className="team-msg bad">{error}</p>
      ) : !team ? (
        <span className="nx-skel" style={{ width: "40%" }} />
      ) : team.length === 0 ? (
        <p className="team-empty">Nobody on the team yet.</p>
      ) : (
        <>
          <p className="dir-summary">
            <span className="dir-live" aria-hidden="true" /> {online} of {team.length} on shift now
          </p>
          <ul className="dir-grid">
            {team.map((m) => {
              const status = m.presence.status;
              return (
                <li key={m.id} className={`dir-card${m.id === myId ? " me" : ""}`}>
                  <span className={`dir-av s-${status}`} aria-hidden="true">
                    {m.fullName.charAt(0).toUpperCase()}
                  </span>
                  <span className="dir-who">
                    <b>
                      {m.fullName}
                      {m.id === myId ? <em> · you</em> : null}
                    </b>
                    <small>{m.jobTitle ?? "Team member"}</small>
                  </span>
                  <span className={`dir-status s-${status}`}>{statusWord(status)}</span>
                  {admin ? (
                    m.canGiveFirstCode ? (
                      <button type="button" className="btn small" disabled={busy} onClick={() => void onGiveSignIn(m)}>
                        Give sign-in
                      </button>
                    ) : null
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {admin ? (
        <form className="team-form" onSubmit={onAdd}>
          <h3>Add someone to {admin.business}</h3>
          <label>
            Full name
            <input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} placeholder="Type their full name" required />
          </label>
          <label>
            Job title
            <input value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} placeholder="Property Consultant" />
          </label>
          <label>
            Their WhatsApp number
            <input
              value={form.whatsappNumber}
              onChange={(e) => setForm({ ...form, whatsappNumber: e.target.value })}
              placeholder="+971 50 123 4567"
              inputMode="tel"
            />
            <small>Include the country code. This is the phone they message customers from.</small>
          </label>
          <label>
            Email
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@company.com (optional)" />
            <small>Optional. With an email they sign in with it; without one, with the staff code shown with their sign-in.</small>
          </label>
          {form.fullName.trim() ? null : <p className="team-add-hint">Type their full name first: Add to team turns on.</p>}
          <button type="submit" className="btn" disabled={busy || !form.fullName.trim()}>
            {busy ? "Saving…" : "Add to team"}
          </button>
        </form>
      ) : null}
      {admin ? <TeamsAndRightsPanel slug={slug} staff={(team ?? []).map((m) => ({ id: m.id, fullName: m.fullName }))} /> : null}
    </div>
  );
}

function statusWord(status: string): string {
  switch (status) {
    case "online":
      return "On shift";
    case "busy":
      return "Busy";
    case "away":
      return "Away";
    default:
      return "Off shift";
  }
}
