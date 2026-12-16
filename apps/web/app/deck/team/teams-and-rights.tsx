"use client";

import { useCallback, useEffect, useState } from "react";
import { PERMISSIONS, type BusinessSlug, type PermissionKey, type PermissionSetFields, type TeamFields } from "@nexus/shared";
import {
  deletePermissionSet,
  deleteStaffTeam,
  getPermissionSets,
  getStaffTeams,
  giveStaffPermissionSet,
  readableError,
  savePermissionSet,
  saveStaffTeam,
  type PermissionSetView,
  type StaffTeamView,
} from "@/lib/api";

/**
 * REM's teams and permission sets (16 Dec 2026), the admin's screen on Team.
 * A team's leader sees the team's leads; a permission set is a named bundle
 * of rights given to staff. Admins keep every right whatever is set here.
 */
type Person = { id: string; fullName: string };
const RIGHT = Object.fromEntries(PERMISSIONS.map((p) => [p.key, p.label])) as Record<PermissionKey, string>;

export function TeamsAndRights({
  staff,
  teams,
  sets,
  busy = false,
  onSaveTeam,
  onDeleteTeam,
  onSaveSet,
  onDeleteSet,
  onGiveSet,
}: {
  staff: Person[];
  teams: StaffTeamView[];
  sets: PermissionSetView[];
  busy?: boolean;
  onSaveTeam: (id: string | null, fields: TeamFields, done: () => void) => void;
  onDeleteTeam: (id: string) => void;
  onSaveSet: (id: string | null, fields: PermissionSetFields, done: () => void) => void;
  onDeleteSet: (id: string) => void;
  onGiveSet: (employeeId: string, setId: string | null) => void;
}) {
  const [team, setTeam] = useState<StaffTeamView | "new" | null>(null);
  const [set, setSet] = useState<PermissionSetView | "new" | null>(null);
  const nameOf = (id: string) => staff.find((p) => p.id === id)?.fullName ?? "Someone who left";
  const setOf = (employeeId: string) => sets.find((s) => s.staffIds.includes(employeeId))?.id ?? "";
  return (
    <div className="tr-wrap">
      <section className="team-panel tr-panel" aria-labelledby="tr-teams">
        <div className="tr-head">
          <div>
            <h2 id="tr-teams">Teams</h2>
            <p className="tr-note">Group staff into teams. A team&apos;s leader sees the team&apos;s leads as well as their own.</p>
          </div>
          {team ? null : (
            <button type="button" className="btn" disabled={busy} onClick={() => setTeam("new")}>
              New team
            </button>
          )}
        </div>
        {team ? (
          <TeamEditor
            staff={staff}
            initial={team === "new" ? null : team}
            busy={busy}
            onCancel={() => setTeam(null)}
            onSave={(fields) => onSaveTeam(team === "new" ? null : team.id, fields, () => setTeam(null))}
          />
        ) : teams.length === 0 ? (
          <p className="tr-empty">No teams yet.</p>
        ) : (
          <ul className="tr-list">
            {teams.map((t) => (
              <li key={t.id} className="tr-row">
                <div className="tr-main">
                  <strong>{t.name}</strong>
                  <span className="tr-meta">{t.leaderId ? `Led by ${nameOf(t.leaderId)}` : "No leader"}</span>
                  <span className="tr-chips">
                    {t.memberIds.map((id) => (
                      <span key={id} className={`tr-chip${id === t.leaderId ? " lead" : ""}`}>
                        {nameOf(id)}
                      </span>
                    ))}
                  </span>
                </div>
                <div className="tr-actions">
                  <button type="button" className="btn ghost" aria-label={`Edit ${t.name}`} disabled={busy} onClick={() => setTeam(t)}>
                    Edit
                  </button>
                  <button type="button" className="btn ghost tr-danger" aria-label={`Delete ${t.name}`} disabled={busy} onClick={() => onDeleteTeam(t.id)}>
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="team-panel tr-panel" aria-labelledby="tr-sets">
        <div className="tr-head">
          <div>
            <h2 id="tr-sets">Permission sets</h2>
            <p className="tr-note">A named bundle of rights. Staff without one see and change only their own leads.</p>
          </div>
          {set ? null : (
            <button type="button" className="btn" disabled={busy} onClick={() => setSet("new")}>
              New permission set
            </button>
          )}
        </div>
        {set ? (
          <SetEditor
            initial={set === "new" ? null : set}
            busy={busy}
            onCancel={() => setSet(null)}
            onSave={(fields) => onSaveSet(set === "new" ? null : set.id, fields, () => setSet(null))}
          />
        ) : sets.length === 0 ? (
          <p className="tr-empty">No permission sets yet.</p>
        ) : (
          <ul className="tr-list">
            {sets.map((s) => (
              <li key={s.id} className="tr-row">
                <div className="tr-main">
                  <strong>{s.name}</strong>
                  <span className="tr-meta">{s.permissions.length ? s.permissions.map((p) => RIGHT[p]).join(" · ") : "No extra rights"}</span>
                  <span className="tr-meta">
                    {s.staffIds.length} {s.staffIds.length === 1 ? "person" : "people"}
                  </span>
                </div>
                <div className="tr-actions">
                  <button type="button" className="btn ghost" aria-label={`Edit ${s.name}`} disabled={busy} onClick={() => setSet(s)}>
                    Edit
                  </button>
                  <button type="button" className="btn ghost tr-danger" aria-label={`Delete ${s.name}`} disabled={busy} onClick={() => onDeleteSet(s.id)}>
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {sets.length > 0 && staff.length > 0 ? (
          <div className="tr-give">
            <h3>Who has which set</h3>
            <ul className="tr-list">
              {staff.map((p) => (
                <li key={p.id} className="tr-row tr-person">
                  <span>{p.fullName}</span>
                  <select
                    className="tr-select"
                    aria-label={`Permission set for ${p.fullName}`}
                    value={setOf(p.id)}
                    disabled={busy}
                    onChange={(e) => onGiveSet(p.id, e.target.value || null)}
                  >
                    <option value="">None — own leads only</option>
                    {sets.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function TeamEditor({
  staff,
  initial,
  busy,
  onSave,
  onCancel,
}: {
  staff: Person[];
  initial: StaffTeamView | null;
  busy: boolean;
  onSave: (fields: TeamFields) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [members, setMembers] = useState<string[]>(initial?.memberIds ?? []);
  const [leader, setLeader] = useState(initial?.leaderId ?? "");
  const toggle = (id: string) => {
    setMembers((all) => (all.includes(id) ? all.filter((m) => m !== id) : [...all, id]));
    if (leader === id) setLeader("");
  };
  return (
    <form
      className="tr-edit"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name, memberIds: members, leaderId: leader && members.includes(leader) ? leader : null });
      }}
    >
      <label className="tr-field">
        Team name
        <input className="tr-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Marina sales" required />
      </label>
      <fieldset className="tr-field">
        <legend>Members</legend>
        <div className="tr-checks">
          {staff.map((p) => (
            <label key={p.id} className="tr-check">
              <input type="checkbox" checked={members.includes(p.id)} onChange={() => toggle(p.id)} />
              {p.fullName}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="tr-field">
        Leader
        <select className="tr-select" value={leader} onChange={(e) => setLeader(e.target.value)}>
          <option value="">No leader</option>
          {members.map((id) => (
            <option key={id} value={id}>
              {staff.find((p) => p.id === id)?.fullName ?? id}
            </option>
          ))}
        </select>
      </label>
      <p className="tr-note">Someone already in another team moves to this one.</p>
      <div className="tr-actions">
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn" disabled={busy || !name.trim()}>
          Save team
        </button>
      </div>
    </form>
  );
}

function SetEditor({
  initial,
  busy,
  onSave,
  onCancel,
}: {
  initial: PermissionSetView | null;
  busy: boolean;
  onSave: (fields: PermissionSetFields) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [rights, setRights] = useState<PermissionKey[]>(initial?.permissions ?? []);
  return (
    <form
      className="tr-edit"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name, permissions: rights });
      }}
    >
      <label className="tr-field">
        Name
        <input className="tr-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sales manager" required />
      </label>
      <fieldset className="tr-field">
        <legend>Rights</legend>
        {PERMISSIONS.map((p) => (
          <label key={p.key} className="tr-check tr-right">
            <input
              type="checkbox"
              checked={rights.includes(p.key)}
              onChange={() => setRights((all) => (all.includes(p.key) ? all.filter((k) => k !== p.key) : [...all, p.key]))}
            />
            <span>
              <strong>{p.label}</strong>
              <span className="tr-help">{p.help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="tr-actions">
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn" disabled={busy || !name.trim()}>
          Save permission set
        </button>
      </div>
    </form>
  );
}

/** The panel with its data: loads the business's teams and sets, saves each change, says what happened. */
export function TeamsAndRightsPanel({ slug, staff }: { slug: BusinessSlug; staff: Person[] }) {
  const [teams, setTeams] = useState<StaffTeamView[]>([]);
  const [sets, setSets] = useState<PermissionSetView[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const [t, s] = await Promise.all([getStaffTeams(slug), getPermissionSets(slug)]);
    setTeams(t.teams);
    setSets(s.sets);
  }, [slug]);

  useEffect(() => {
    load().catch((err) => setMessage({ ok: false, text: readableError(err) }));
  }, [load]);

  const run = (work: () => Promise<unknown>, ok: string, done?: () => void) => {
    setBusy(true);
    setMessage(null);
    work()
      .then(load)
      .then(() => {
        setMessage({ ok: true, text: ok });
        done?.();
      })
      .catch((err) => setMessage({ ok: false, text: readableError(err) }))
      .finally(() => setBusy(false));
  };

  return (
    <>
      <TeamsAndRights
        staff={staff}
        teams={teams}
        sets={sets}
        busy={busy}
        onSaveTeam={(id, fields, done) => run(() => saveStaffTeam(slug, id, fields), `Saved team "${fields.name.trim()}".`, done)}
        onDeleteTeam={(id) => {
          if (!window.confirm("Delete this team? Its members stay on the staff, in no team.")) return;
          run(() => deleteStaffTeam(slug, id), "Team deleted.");
        }}
        onSaveSet={(id, fields, done) => run(() => savePermissionSet(slug, id, fields), `Saved "${fields.name.trim()}".`, done)}
        onDeleteSet={(id) => {
          if (!window.confirm("Delete this permission set? Staff who had it go back to their own leads only.")) return;
          run(() => deletePermissionSet(slug, id), "Permission set deleted.");
        }}
        onGiveSet={(employeeId, setId) => run(() => giveStaffPermissionSet(slug, employeeId, setId), "Saved. It applies from their next click.")}
      />
      {message ? (
        <p className={`team-msg ${message.ok ? "ok" : "bad"}`} role="status">
          {message.text}
        </p>
      ) : null}
    </>
  );
}
