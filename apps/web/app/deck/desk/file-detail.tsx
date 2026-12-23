"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  isLawyerLane,
  LANES,
  type CustomerDocument,
  type DeskConflictMatch,
  type DeskConflicts,
  type DeskFile,
  type DeskService,
} from "@nexus/shared";
import type { AiDeskActionRow, DeskFileFields, DeskMove } from "@/lib/api";
import { AiLine, aiTime } from "./ai-line";
import { CardWindow } from "../../kit/card-window";
import { MONEY_HELP, toAed } from "../workflow/board/add-card";
import { aed } from "../workflow/board/board-card";
import { clientName, dayMonth, daysSince, DESK_TIMEZONE, fileBadges } from "./file-card";
import { DeskMoveMenu } from "./move-menu";

/**
 * A client file's window (1 Dec 2026): what it is about and which service,
 * whose it is, the quote with its payment link, the payment, the documents as
 * ticks, for a legal file the conflict check, engagement and POA, the due date
 * and notes, Move to…, its history in words, the client's chat, and Close.
 *
 * The service, the assignee and a document tick are saved at once; the rest
 * with Save, which sends only what this person touched — never a colleague's
 * change read back from a reloaded desk. "View as staff" sees every field,
 * changes none.
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */

export type FileDraft = {
  summary: string;
  quoteAed: string;
  paymentLink: string;
  paidAed: string;
  paidOn: string;
  otherParty: string;
  conflictChecked: boolean;
  engagementSignedOn: string;
  poaIssuedOn: string;
  dueOn: string;
  notes: string;
};

export function draftOf(file: DeskFile): FileDraft {
  return {
    summary: file.summary ?? "",
    quoteAed: file.quoteAed === null ? "" : String(file.quoteAed),
    paymentLink: file.paymentLink ?? "",
    paidAed: file.paidAed === null ? "" : String(file.paidAed),
    paidOn: file.paidOn ?? "",
    otherParty: file.otherParty ?? "",
    conflictChecked: file.conflictCheckedAt !== null,
    engagementSignedOn: file.engagementSignedOn ?? "",
    poaIssuedOn: file.poaIssuedOn ?? "",
    dueOn: file.dueOn ?? "",
    notes: file.notes ?? "",
  };
}

const TEXT = ["summary", "otherParty", "notes"] as const;
const DATES = ["paidOn", "engagementSignedOn", "poaIssuedOn", "dueOn"] as const;
const MONEY: [keyof FileDraft & ("quoteAed" | "paidAed"), string][] = [
  ["quoteAed", "Quote, AED"],
  ["paidAed", "Paid, AED"],
];

/** What Save sends: only the fields this person touched that differ from the file — or why it cannot. */
export function fileChanges(file: DeskFile, draft: FileDraft, touched: Set<string>): { changes: DeskFileFields } | { problem: string } {
  const changes: DeskFileFields = {};
  for (const key of TEXT) {
    const value = draft[key].trim() === "" ? null : draft[key].trim();
    if (touched.has(key) && value !== file[key]) changes[key] = value;
  }
  for (const key of DATES) {
    const value = draft[key] === "" ? null : draft[key];
    if (touched.has(key) && value !== file[key]) changes[key] = value;
  }
  for (const [key, label] of MONEY) {
    if (!touched.has(key)) continue;
    const value = toAed(draft[key]);
    if (Number.isNaN(value)) return { problem: `${label}: ${MONEY_HELP}` };
    if (value !== file[key]) changes[key] = value;
  }
  if (touched.has("paymentLink")) {
    const link = draft.paymentLink.trim() === "" ? null : draft.paymentLink.trim();
    if (link !== null && !/^https:\/\//.test(link)) return { problem: "Payment link: a payment link starts with https://." };
    if (link !== file.paymentLink) changes.paymentLink = link;
  }
  if (touched.has("conflictChecked") && draft.conflictChecked !== (file.conflictCheckedAt !== null)) {
    changes.conflictChecked = draft.conflictChecked;
  }
  return { changes };
}

const sameDocument = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export type DocumentTicks = ReturnType<typeof documentTicks>;

/**
 * A file's document ticks, kept here and saved one at a time (fix round 1, 1 Dec
 * 2026). Each save used to be built from the file as last drawn, which changes
 * only after the save and the reload: "Passport" then "Emirates ID", ticked
 * before the first round trip ended, sent ["Emirates ID"] and silently undid
 * Passport. Now a tick changes this list at once, and each save sends the list
 * as it stood after its tick, after the save before it has finished — so the
 * last save always carries every tick.
 */
export function documentTicks(initial: string[], save: (docs: string[]) => Promise<boolean>) {
  let received = [...initial];
  let chain: Promise<unknown> = Promise.resolve();
  let pending = 0;
  let failed = false;
  return {
    received: () => received,
    pending: () => pending,
    /** Whether a save was refused since last asked. */
    takeFailed: () => {
      const was = failed;
      failed = false;
      return was;
    },
    /** Take the server's list (a reloaded desk), when nothing of ours is on the way. */
    follow(list: string[]) {
      if (pending === 0) received = [...list];
    },
    tick(doc: string, on: boolean): string[] {
      const rest = received.filter((d) => !sameDocument(d, doc));
      received = on ? [...rest, doc] : rest;
      const docs = received;
      pending += 1;
      chain = chain
        .then(() => save(docs))
        .then((ok) => {
          if (!ok) failed = true;
        })
        .catch(() => {
          failed = true;
        })
        .finally(() => {
          pending -= 1;
        });
      return received;
    },
    /** Resolves once every save asked for so far has finished. */
    settled: () => chain,
  };
}

/** Only an https link is ever a link; anything else stays words (a javascript: link is never clickable). */
const isPaymentLink = (link: string | null): link is string => link !== null && /^https:\/\//.test(link);

function historyLine(move: DeskMove, lane: DeskFile["lane"]): string {
  const step = (id: string | null) => LANES[lane].steps.find((s) => s.id === id)?.name ?? id ?? "";
  const reason = LANES[lane].closes.find((c) => c.id === move.reason)?.name ?? move.reason;
  const when = new Date(move.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: DESK_TIMEZONE });
  const what =
    move.kind === "open"
      ? `Opened on ${step(move.to)}`
      : move.kind === "move"
        ? `Moved to ${step(move.to)}`
        : move.kind === "close"
          ? `Closed as ${reason}`
          : move.kind === "reopen"
            ? "Reopened"
            : move.kind;
  return `${what} by ${move.by} · ${when}`;
}

/**
 * JurisPrime's tools in the window (22 Dec 2026): the conflict search's answer
 * (null while it is asked) and Tell the client. ABR's desk and any other pass
 * none, and the window is as it was.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §2
 */
export type FileGrowth = {
  conflicts: DeskConflicts | null;
  /** Why the last check could not be made; never shown as "no match". */
  conflictsProblem?: string | null;
  /** Ask again, for the other party as typed. */
  onCheckConflicts: (name: string) => void;
  /** Resolves true once it was sent. */
  onTell: (text: string) => Promise<boolean>;
};

/**
 * The AI desk manager's part of the window (23 Dec 2026), JurisPrime only: what
 * it decided on this file and why, the documents it kept from WhatsApp, Undo
 * on its latest action, and Resolve on a hand-off still waiting for a person
 * (as the dashboard card offers it). Any other desk passes none.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */
export type FileAi = {
  /** This file's, newest first; null while they are asked for. */
  actions: AiDeskActionRow[] | null;
  /** The client's documents; null while asked for. */
  documents: CustomerDocument[] | null;
  problem: string;
  documentsProblem?: string;
  /** Why an Undo or a Resolve was refused, by action. */
  errors: Record<string, string>;
  busy: string | null;
  onUndo: (id: string) => void;
  onResolve: (id: string) => void;
  onRetry: () => void;
};

function AiPart({ file, ai, canEdit }: { file: DeskFile; ai: FileAi; canEdit: boolean }) {
  // Only the latest thing the AI did can be undone; a wait did nothing, nor does
  // an action already undone stand in front of the one under it.
  const latest = ai.actions?.find((a) => a.result === "done" && a.action !== "wait" && !a.undoneAt);
  const kept = ai.documents?.filter((d) => d.clientFileId === file.id) ?? [];
  return (
    <section className="wf-window-part desk-ai">
      <h3>AI desk manager</h3>
      {file.conflictDecision ? (
        <p dir="auto">
          <b>
            Conflict check: {file.conflictDecision}
            {file.conflictDecidedByAi ? " (decided by the AI)" : ""}
          </b>
          {file.conflictReason ? <span> {file.conflictReason}</span> : null}
        </p>
      ) : null}
      {ai.problem ? (
        <p role="alert">
          {ai.problem}{" "}
          <button type="button" className="kit-pill quiet" onClick={ai.onRetry}>
            Try again
          </button>
        </p>
      ) : ai.actions === null ? (
        <p className="wf-board-empty">Loading what the AI did…</p>
      ) : ai.actions.length === 0 ? (
        <p className="wf-board-empty">The AI has done nothing on this file.</p>
      ) : (
        <ul>
          {ai.actions.map((a) => (
            <AiLine key={a.id} action={a} lane={file.lane} when={aiTime(a.at, true)} error={ai.errors[a.id]}>
              {canEdit && a.id === latest?.id && !a.undoneAt ? (
                <button type="button" className="kit-pill quiet" disabled={ai.busy === a.id} onClick={() => ai.onUndo(a.id)}>
                  Undo
                </button>
              ) : null}
              {canEdit && a.action === "hand_to_person" && a.result === "handed" && !a.resolvedAt ? (
                <button type="button" className="kit-pill quiet" disabled={ai.busy === a.id} onClick={() => ai.onResolve(a.id)}>
                  Resolve
                </button>
              ) : null}
            </AiLine>
          ))}
        </ul>
      )}
      {ai.documentsProblem ? <p className="wf-board-empty">{ai.documentsProblem}</p> : null}
      {kept.length ? (
        <>
          <h4>Documents from WhatsApp</h4>
          <ul>
            {kept.map((d) => (
              <li key={d.id} dir="auto">
                <b>{d.label ?? "Not labelled"}</b> · {d.fileName}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function conflictLine(m: DeskConflictMatch): string {
  const who = m.how === "client" ? `${m.name} is a client` : `${m.name} is the other party on a file`;
  const where = [m.business, m.laneName, m.step, m.openedOn ? `opened ${dayMonth(m.openedOn)}` : null, m.closed ? "closed" : null]
    .filter(Boolean)
    .join(", ");
  return `Possible conflict: ${who} (${where}).`;
}

/** The step's client sentence, after a greeting with the client's first name. */
export function tellWords(name: string | null, plain: string): string {
  const first = (name ?? "").trim().split(/\s+/)[0];
  return `Hi ${first || "there"},\n${plain}`;
}

export function FileDetail({
  file,
  services,
  agents,
  history,
  now,
  origin,
  message,
  chatHref,
  canEdit,
  isAdmin,
  onSave,
  onMove,
  onClose,
  onReopen,
  onCopy,
  onDismiss,
  growth = null,
  ai = null,
}: {
  file: DeskFile;
  /** The business's services; the picker offers the lane's active ones. */
  services: DeskService[];
  /** The business's active staff; null until read (the file then shows the name, no choice). */
  agents: { id: string; name: string }[] | null;
  history: DeskMove[] | null;
  now: number;
  origin: HTMLElement | null;
  message: string;
  /** The client's latest chat in the inbox, once found; null when there is none to open. */
  chatHref: string | null;
  /** False for "View as staff": everything shown, nothing changeable. */
  canEdit: boolean;
  isAdmin: boolean;
  /** Resolves true once the save went through. */
  onSave: (fields: DeskFileFields) => Promise<boolean>;
  onMove: (to: string) => void;
  onClose: (reason: string) => void;
  onReopen: () => void;
  onCopy: (text: string) => void;
  onDismiss: () => void;
  /** JurisPrime only: the conflict search and Tell the client. */
  growth?: FileGrowth | null;
  /** JurisPrime only: the AI desk manager's lines on this file. */
  ai?: FileAi | null;
}) {
  const lane = LANES[file.lane];
  const [draft, setDraft] = useState<FileDraft>(() => draftOf(file));
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const base = useId();
  const name = clientName(file);
  const closed = file.closedAt !== null;
  const stepName = lane.steps.find((s) => s.id === file.step)?.name ?? file.step;
  const offered = services.filter((s) => s.lane === file.lane && s.active);
  const set = <K extends keyof FileDraft>(key: K, value: FileDraft[K]) => {
    setTouched((t) => (t.has(key) ? t : new Set(t).add(key)));
    setDraft((d) => ({ ...d, [key]: value }));
  };

  async function save() {
    const result = fileChanges(file, draft, touched);
    if ("problem" in result) {
      setProblem(result.problem);
      return;
    }
    if (Object.keys(result.changes).length === 0) {
      setProblem("Nothing has changed.");
      return;
    }
    setProblem("");
    setBusy(true);
    try {
      if (await onSave(result.changes)) setTouched(new Set());
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof FileDraft, label: string, type: "text" | "date" | "money" = "text") => (
    <div className="wf-board-field">
      <label htmlFor={`${base}-${key}`}>{label}</label>
      <input
        id={`${base}-${key}`}
        type={type === "date" ? "date" : "text"}
        inputMode={type === "money" ? "decimal" : undefined}
        dir={type === "text" ? "auto" : undefined}
        value={String(draft[key])}
        onChange={(e) => set(key, e.target.value)}
      />
    </div>
  );

  // The ticks are this window's own list, one save at a time (fix round 1): see documentTicks.
  const latest = useRef({ file, onSave });
  latest.current = { file, onSave };
  const ticks = useRef<DocumentTicks | null>(null);
  if (!ticks.current) ticks.current = documentTicks(file.documentsIn, (docs) => latest.current.onSave({ documentsIn: docs }));
  const [received, setReceived] = useState<string[]>(file.documentsIn);
  const filed = JSON.stringify(file.documentsIn);
  // A reloaded desk (a colleague's tick, or ours saved) is followed once nothing of ours is on the way.
  useEffect(() => {
    const t = ticks.current!;
    if (t.pending() > 0) return;
    t.follow(latest.current.file.documentsIn);
    setReceived(t.received());
  }, [filed]);
  const toggleDocument = (doc: string, on: boolean) => {
    const t = ticks.current!;
    setReceived(t.tick(doc, on));
    void t.settled().then(() => {
      // A refused save leaves the server as it was: show what it still holds.
      if (t.pending() === 0 && t.takeFailed()) {
        t.follow(latest.current.file.documentsIn);
        setReceived(t.received());
      }
    });
  };
  const has = (doc: string) => received.some((d) => sameDocument(d, doc));

  // Tell the client: offered after a move, with that step's sentence written in.
  const lastMove = history && history.length > 0 ? history[history.length - 1] : null;
  const toldStep = lastMove?.kind === "move" ? lane.steps.find((s) => s.id === lastMove.to) ?? null : null;
  const [tellText, setTellText] = useState<string | null>(null);
  const [telling, setTelling] = useState(false);
  async function tell() {
    if (!growth || !toldStep) return;
    const text = (tellText ?? tellWords(file.contact.name, toldStep.plain)).trim();
    if (!text) return;
    setTelling(true);
    try {
      if (await growth.onTell(text)) setTellText(null);
    } finally {
      setTelling(false);
    }
  }

  return (
    <CardWindow open title={name} onClose={onDismiss} origin={origin}>
      <div className="wf-window wf-board-detail desk-detail">
        <p className="wf-window-tag">{lane.name}</p>
        <h2 dir="auto">{name}</h2>
        <p className="wf-window-sub">
          {closed
            ? `Closed as ${lane.closes.find((c) => c.id === file.closedReason)?.name ?? file.closedReason} · ${dayMonth(file.closedAt!)}`
            : `${stepName} · ${daysSince(file.inStepSince, now)} d · ${file.assignee ? file.assignee.name : "Unassigned"}`}
        </p>
        {fileBadges(file, now).length > 0 ? (
          <p className="desk-badges">
            {fileBadges(file, now).map((b) => (
              <span key={b.text} className={`desk-badge desk-${b.tone}`}>
                {b.text}
              </span>
            ))}
          </p>
        ) : null}
        <p className="desk-detail-links">
          {chatHref ? (
            <a className="kit-btn quiet" href={chatHref}>
              Open chat
            </a>
          ) : (
            <span className="wf-board-empty">No chat found for this client.</span>
          )}
        </p>

        {message || problem ? (
          <p className="wf-board-status" role="status">
            {problem || message}
          </p>
        ) : null}

        <fieldset className="desk-fields" disabled={!canEdit || closed}>
          <section className="wf-window-part wf-board-fields">
            <h3>The file</h3>
            <div className="wf-board-field wf-board-field-wide">
              <label htmlFor={`${base}-summary`}>What it is about</label>
              <textarea id={`${base}-summary`} rows={3} dir="auto" value={draft.summary} onChange={(e) => set("summary", e.target.value)} />
            </div>
            <div className="desk-field-row">
              <label className="wf-board-agent">
                <span>Service</span>
                <select aria-label="Service" value={file.service?.id ?? ""} onChange={(e) => void onSave({ serviceId: e.target.value || null })}>
                  <option value="">Not chosen</option>
                  {file.service && !offered.some((s) => s.id === file.service!.id) ? (
                    <option value={file.service.id}>{file.service.name}</option>
                  ) : null}
                  {offered.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              {agents ? (
                <label className="wf-board-agent">
                  <span>Assignee</span>
                  <select
                    aria-label="Assignee"
                    value={file.assignee?.id ?? ""}
                    onChange={(e) => void onSave({ assignedEmployeeId: e.target.value || null })}
                  >
                    <option value="">Unassigned</option>
                    {/* Someone who has left stays the shown choice until it is changed. */}
                    {file.assignee && !agents.some((a) => a.id === file.assignee!.id) ? (
                      <option value={file.assignee.id}>{file.assignee.name}</option>
                    ) : null}
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="wf-window-sub">Assignee: {file.assignee?.name ?? "Unassigned"}</p>
              )}
            </div>
          </section>

          <section className="wf-window-part wf-board-fields">
            <h3>Quote and payment</h3>
            <div className="desk-field-row">
              {field("quoteAed", "Quote, AED", "money")}
              {field("paymentLink", "Payment link (https://…)")}
            </div>
            <p className="desk-pay-link">
              {isPaymentLink(file.paymentLink) ? (
                <a href={file.paymentLink} target="_blank" rel="noreferrer noopener" dir="ltr">
                  {file.paymentLink}
                </a>
              ) : file.paymentLink ? (
                <span dir="ltr">{file.paymentLink}</span>
              ) : (
                <span className="wf-board-empty">No payment link yet.</span>
              )}
              <button
                type="button"
                className="kit-pill quiet"
                disabled={!isPaymentLink(file.paymentLink)}
                onClick={() => isPaymentLink(file.paymentLink) && onCopy(file.paymentLink)}
              >
                Copy link
              </button>
            </p>
            {file.quoteSentAt && file.quoteAed !== null ? (
              <p className="wf-window-sub">
                {aed(file.quoteAed)} sent {dayMonth(file.quoteSentAt)}
              </p>
            ) : null}
            <div className="desk-field-row">
              {field("paidAed", "Paid, AED", "money")}
              {field("paidOn", "Paid on", "date")}
            </div>
          </section>

          {file.documentsRequired.length > 0 ? (
            <section className="wf-window-part">
              <h3>Documents</h3>
              <ul className="desk-docs">
                {file.documentsRequired.map((doc) => (
                  <li key={doc}>
                    <label className="wf-board-flag">
                      <input type="checkbox" checked={has(doc)} onChange={(e) => toggleDocument(doc, e.target.checked)} />
                      {` ${doc}`}
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {isLawyerLane(file.lane) ? (
            <section className="wf-window-part wf-board-fields">
              <h3>Conflict check and engagement</h3>
              {field("otherParty", "Other party")}
              {growth && (file.otherParty || draft.otherParty.trim()) ? (
                <div className="desk-conflicts" role="status">
                  {growth.conflictsProblem ? (
                    <p className="wf-board-empty">{growth.conflictsProblem}</p>
                  ) : growth.conflicts === null ? (
                    <p className="wf-board-empty">
                      {file.otherParty ? "Checking past clients…" : "Press Check to look for this name among past clients."}
                    </p>
                  ) : growth.conflicts.matches.length === 0 ? (
                    <p className="wf-window-sub">No match among past clients.</p>
                  ) : (
                    <ul className="desk-conflict-list">
                      {growth.conflicts.matches.map((m, i) => (
                        <li key={i} dir="auto">
                          {conflictLine(m)}
                        </li>
                      ))}
                    </ul>
                  )}
                  <button type="button" className="kit-pill quiet" onClick={() => growth.onCheckConflicts(draft.otherParty.trim())}>
                    {growth.conflicts === null && !file.otherParty ? "Check" : "Check again"}
                  </button>
                </div>
              ) : null}
              <label className="wf-board-flag">
                <input type="checkbox" checked={draft.conflictChecked} onChange={(e) => set("conflictChecked", e.target.checked)} />
                {" Conflict check done"}
              </label>
              {file.conflictCheckedAt ? (
                <p className="wf-window-sub">
                  Checked {dayMonth(file.conflictCheckedAt)}
                  {file.conflictCheckedBy ? ` by ${file.conflictCheckedBy}` : ""}
                </p>
              ) : null}
              <div className="desk-field-row">
                {field("engagementSignedOn", "Engagement signed", "date")}
                {field("poaIssuedOn", "POA issued", "date")}
              </div>
            </section>
          ) : null}

          <section className="wf-window-part wf-board-fields">
            <h3>Due and notes</h3>
            {field("dueOn", "Due", "date")}
            <textarea aria-label="Notes" rows={3} dir="auto" value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
            <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
              Save
            </button>
          </section>

          {closed ? null : (
            <section className="wf-window-part">
              <DeskMoveMenu file={file} onMove={onMove} />
            </section>
          )}
        </fieldset>

        {growth && !closed && toldStep && lastMove ? (
          <section className="wf-window-part desk-tell">
            <h3>Tell the client</h3>
            {lastMove.toldAt ? (
              <p className="wf-window-sub">Client told {dayMonth(lastMove.toldAt)} that the file is on {toldStep.name}.</p>
            ) : (
              <>
                <textarea
                  aria-label="Message to the client"
                  rows={3}
                  dir="auto"
                  value={tellText ?? tellWords(file.contact.name, toldStep.plain)}
                  onChange={(e) => setTellText(e.target.value)}
                  disabled={!canEdit}
                />
                <p className="wf-board-empty">Goes in their WhatsApp chat, only within 24 hours of their last message.</p>
                <button type="button" className="btn" disabled={!canEdit || telling} onClick={() => void tell()}>
                  Send in their chat
                </button>
              </>
            )}
          </section>
        ) : null}

        {ai ? <AiPart file={file} ai={ai} canEdit={canEdit} /> : null}

        <section className="wf-window-part">
          <h3>History</h3>
          {history === null ? (
            <p className="wf-board-empty">Loading the history…</p>
          ) : history.length === 0 ? (
            <p className="wf-board-empty">Nothing recorded yet.</p>
          ) : (
            <ol className="wf-board-history">
              {history.map((m, i) => (
                <li key={i}>{historyLine(m, file.lane)}</li>
              ))}
            </ol>
          )}
        </section>

        <section className="wf-window-part">
          <h3>{closed ? "Closed" : "Close"}</h3>
          {closed ? (
            isAdmin ? (
              <button type="button" className="kit-pill" disabled={!canEdit} onClick={onReopen}>
                Reopen
              </button>
            ) : (
              <p className="wf-board-empty">Only an admin can reopen a file.</p>
            )
          ) : (
            <div className="wf-board-move-row">
              {lane.closes.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="kit-pill"
                  disabled={!canEdit}
                  // Staff cannot undo a close themselves (ruling, fix round 1): ask first.
                  onClick={() => {
                    if (window.confirm(`Close this file as ${c.name}? Only an admin can reopen it.`)) onClose(c.id);
                  }}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </CardWindow>
  );
}
