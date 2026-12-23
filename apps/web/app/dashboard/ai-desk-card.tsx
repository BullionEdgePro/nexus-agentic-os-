"use client";

import { useEffect, useMemo, useState } from "react";
import { inJurisPrimeFamily, type BusinessSlug } from "@nexus/shared";
import {
  getAiDeskActions,
  getAiDeskBrief,
  getAiDeskMode,
  getAiNeedsPerson,
  getMe,
  readableError,
  resolveAiNeedsPerson,
  setAiDeskMode,
  undoAiDeskAction,
  viewingAs,
  type AiDeskActionRow,
  type AiDeskBrief,
  type AiDeskMode,
} from "@/lib/api";
import { AiLine, aiTime } from "@/app/deck/desk/ai-line";
import { CardHead, aed, plural } from "./rem-dashboard";

/**
 * The AI desk manager on a JurisPrime business's dashboard (23 Dec 2026): the
 * Off / Watch / Act switch (an admin's; staff read it), yesterday's brief, what
 * needs a person, and today's actions with Undo. No other business gets it or
 * asks for it; "View as staff" only reads.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */

const MODES: [AiDeskMode, string, string][] = [
  ["off", "Off", "The AI desk manager is off."],
  ["watch", "Watch", "Watching: the AI shows what it would do and changes nothing."],
  ["act", "Act", "Acting: the AI runs the desk. Every action can be undone."],
];
const ABOUT = "An AI that runs the client desk under fixed rules. Watch shows what it would do; Act lets it do it, and each action can be undone.";

export type AiDeskData = { mode: AiDeskMode; brief: AiDeskBrief | null; items: AiDeskActionRow[]; actions: AiDeskActionRow[] };
export type AiDeskState = {
  data: AiDeskData | null;
  /** Why the card could not be loaded. */
  problem: string;
  modeError: string;
  /** Why an Undo or Resolve was refused, by row. */
  errors: Record<string, string>;
  /** "mode" or the row's id while a write is on its way. */
  busy: string | null;
};
const START: AiDeskState = { data: null, problem: "", modeError: "", errors: {}, busy: null };

/** The card's state and its calls. For any other business every call is a no-op. */
export function createAiDesk(slug: BusinessSlug, onChange: (s: AiDeskState) => void) {
  const family = inJurisPrimeFamily(slug);
  let state = START;
  const put = (next: Partial<AiDeskState>) => {
    state = { ...state, ...next };
    onChange(state);
  };
  const patch = (data: Partial<AiDeskData>) => (state.data ? { ...state.data, ...data } : null);

  /** One row's write: its words beside it when the server refuses. */
  async function onRow(id: string, call: () => Promise<unknown>, done: () => Partial<AiDeskData>, unreachable: string) {
    if (!family) return;
    const { [id]: _gone, ...errors } = state.errors;
    put({ busy: id, errors });
    try {
      await call();
      put({ busy: null, data: patch(done()) });
    } catch (err) {
      put({ busy: null, errors: { ...state.errors, [id]: readableError(err, unreachable) } });
    }
  }

  return {
    async load() {
      if (!family) return;
      put({ problem: "" });
      try {
        const [mode, brief, items, actions] = await Promise.all([
          getAiDeskMode(slug),
          getAiDeskBrief(slug),
          getAiNeedsPerson(slug),
          getAiDeskActions(slug),
        ]);
        put({ data: { mode: mode.mode, brief: brief.brief, items: items.items, actions: actions.actions } });
      } catch (err) {
        put({ problem: readableError(err, "The AI desk manager could not be loaded.") });
      }
    },
    async setMode(mode: AiDeskMode) {
      if (!family) return;
      put({ busy: "mode", modeError: "" });
      try {
        const saved = await setAiDeskMode(slug, mode);
        put({ busy: null, data: patch({ mode: saved.mode }) });
      } catch (err) {
        put({ busy: null, modeError: readableError(err, "The switch could not be saved.") });
      }
    },
    undo: (id: string) =>
      onRow(
        id,
        () => undoAiDeskAction(slug, id),
        () => ({ actions: state.data?.actions.map((a) => (a.id === id ? { ...a, undoneAt: new Date().toISOString() } : a)) ?? [] }),
        "The action could not be undone."
      ),
    resolve: (id: string) =>
      onRow(
        id,
        () => resolveAiNeedsPerson(slug, id),
        () => ({ items: state.data?.items.filter((i) => i.id !== id) ?? [] }),
        "It could not be marked as dealt with."
      ),
  };
}

function wouldWords(w: AiDeskBrief["would"]): string {
  return [
    w.moved ? `moved ${plural(w.moved, "file", "files")}` : null,
    w.closed ? `closed ${plural(w.closed, "file", "files")}` : null,
    w.conflicts ? `decided ${plural(w.conflicts, "conflict", "conflicts")}` : null,
    w.messages ? `sent ${plural(w.messages, "message", "messages")}` : null,
    w.handOffs ? `handed ${plural(w.handOffs, "file", "files")} to a person` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Brief({ brief }: { brief: AiDeskBrief }) {
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${brief.date}T12:00:00Z`));
  const tiles: [string, string | number][] = [
    ["New leads", brief.newLeads],
    ["Moved", brief.moved],
    ["Closed", brief.closed],
    ["Conflicts", brief.conflicts],
    ["AI messages", brief.aiMessages],
    ["Needs a person", brief.needsPerson],
    ["Stuck", brief.stuck],
    ["Unpaid quotes", brief.unpaidQuotes.count ? `${brief.unpaidQuotes.count} · ${aed(brief.unpaidQuotes.aed)}` : 0],
  ];
  const would = wouldWords(brief.would);
  return (
    <>
      <h3 className="dash-lane-name">Yesterday, {day}</h3>
      <dl className="dash-ai-tiles">
        {tiles.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {brief.bestAd ? (
        <p className="dash-small">
          Best ad: {brief.bestAd.name}, {plural(brief.bestAd.paidClients, "paying client", "paying clients")}.
        </p>
      ) : null}
      {would ? <p className="dash-where-hint">In watch mode the AI would have: {would}.</p> : null}
    </>
  );
}

export function AiDeskView({
  slug,
  data,
  errors,
  busy,
  modeError,
  canSwitch,
  canAct,
  onMode,
  onUndo,
  onResolve,
}: {
  slug: BusinessSlug;
  data: AiDeskData;
  errors: Record<string, string>;
  busy: string | null;
  modeError: string;
  /** The owner or this business's admin. */
  canSwitch: boolean;
  /** False for "View as staff": no Undo, no Resolve. */
  canAct: boolean;
  onMode: (mode: AiDeskMode) => void;
  onUndo: (id: string) => void;
  onResolve: (id: string) => void;
}) {
  const [, name, line] = MODES.find(([m]) => m === data.mode) ?? MODES[0]!;
  const who = (a: AiDeskActionRow) =>
    a.fileId ? (
      <a href={`/deck/desk?business=${slug}&f=${a.fileId}`} dir="auto">
        {a.clientName ?? "A client"}
      </a>
    ) : (
      <span dir="auto">{a.clientName ?? "A client"}</span>
    );
  return (
    <section className="dash-card dash-ai" aria-label="AI desk manager">
      <CardHead title="AI desk manager" sub={line} about={ABOUT}>
        {canSwitch ? (
          <div className="dash-chips" role="group" aria-label="AI desk manager mode">
            {MODES.map(([mode, word]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={data.mode === mode}
                className={`dash-chip${data.mode === mode ? " on" : ""}`}
                disabled={busy === "mode"}
                onClick={() => {
                  if (mode !== data.mode) onMode(mode);
                }}
              >
                {word}
              </button>
            ))}
          </div>
        ) : (
          <p className="dash-small">
            Mode: <b>{name}</b>
          </p>
        )}
      </CardHead>
      {modeError ? (
        <p className="dash-problem" role="alert">
          {modeError}
        </p>
      ) : null}

      {data.brief ? <Brief brief={data.brief} /> : null}

      <div className="dash-grid-2">
        <div>
          <h3 className="dash-lane-name">AI needs a person{data.items.length ? ` (${data.items.length})` : ""}</h3>
          {data.items.length ? (
            <ul className="dash-ai-list">
              {data.items.map((a) => (
                <li className="ai-line" key={a.id}>
                  <div className="ai-line-head">
                    <strong>{who(a)}</strong>
                    <time dateTime={a.at}>{aiTime(a.at, true)}</time>
                    {canAct ? (
                      <button type="button" className="dash-btn quiet small" disabled={busy === a.id} onClick={() => onResolve(a.id)}>
                        Resolve
                      </button>
                    ) : null}
                  </div>
                  <p dir="auto">{a.reason}</p>
                  {errors[a.id] ? (
                    <p className="ai-line-error" role="alert">
                      {errors[a.id]}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="dash-small">Nothing is waiting.</p>
          )}
        </div>
        <div>
          <h3 className="dash-lane-name">Today's AI actions</h3>
          {data.actions.length ? (
            <ul className="dash-ai-list">
              {data.actions.map((a) => (
                <AiLine key={a.id} action={a} who={who(a)} when={aiTime(a.at)} error={errors[a.id]}>
                  {canAct && a.result === "done" && a.action !== "wait" && !a.undoneAt ? (
                    <button type="button" className="dash-btn quiet small" disabled={busy === a.id} onClick={() => onUndo(a.id)}>
                      Undo
                    </button>
                  ) : null}
                </AiLine>
              ))}
            </ul>
          ) : (
            <p className="dash-small">No AI actions today.</p>
          )}
        </div>
      </div>
    </section>
  );
}

// ---- the loader -------------------------------------------------------------------------

type Props = {
  slug: BusinessSlug;
  owner?: boolean;
  /** Changes when the dashboard reloads; the card reloads with it. */
  stamp?: number;
};

function Loaded({ slug, owner = false, stamp }: Props) {
  const [state, setState] = useState<AiDeskState>(START);
  const desk = useMemo(() => createAiDesk(slug, setState), [slug]);
  // "View as staff" lives in this tab's sessionStorage, so it is read after mount.
  const [canAct, setCanAct] = useState(false);
  const [admin, setAdmin] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setCanAct(!viewingAs());
    getMe()
      .then((me) => {
        if (!cancelled) setAdmin(me.role === "operator" || (me.businessAdmin === true && me.businessSlug === slug));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    void desk.load();
  }, [desk, stamp]);

  const problem = state.problem ? (
    <div className="dash-card dash-failed" role="alert">
      <strong>{state.problem}</strong>
      <button type="button" className="dash-btn primary" onClick={() => void desk.load()}>
        Try again
      </button>
    </div>
  ) : null;

  if (!state.data) return problem ?? <div className="dash-skel card" aria-busy="true" aria-label="Loading the AI desk manager" />;
  return (
    <>
      {problem}
      <AiDeskView
        slug={slug}
        data={state.data}
        errors={state.errors}
        busy={state.busy}
        modeError={state.modeError}
        canSwitch={canAct && (owner || admin)}
        canAct={canAct}
        onMode={(mode) => void desk.setMode(mode)}
        onUndo={(id) => void desk.undo(id)}
        onResolve={(id) => void desk.resolve(id)}
      />
    </>
  );
}

/** Nothing at all, and no call, outside the JurisPrime family. */
export function AiDeskSection(props: Props) {
  return inJurisPrimeFamily(props.slug) ? <Loaded key={props.slug} {...props} /> : null;
}
