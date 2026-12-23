"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  deskFor,
  inJurisPrimeFamily,
  isLawyerLane,
  LANES,
  type BusinessSlug,
  type DeskBoard,
  type DeskConflicts,
  type DeskFile,
  type DeskService,
  type LaneId,
} from "@nexus/shared";
import {
  closeDeskFile,
  deskConflicts,
  deskFileHistory,
  getAiDeskActions,
  getDocuments,
  resolveAiNeedsPerson,
  undoAiDeskAction,
  getContact,
  getContacts,
  getDesk,
  getMe,
  getTeam,
  listDeskServices,
  moveDeskFile,
  openDeskFile,
  readableError,
  reopenDeskFile,
  tellDeskClient,
  updateDeskFile,
  viewingAs,
  type ContactDetail,
  type ContactSummary,
  type DeskFileFields,
  type DeskMove,
} from "@/lib/api";
import { updatedLabel } from "@/lib/workflow/pulse";
import { CardWindow } from "../../kit/card-window";
import { DeskView } from "./desk-view";
import { FileDetail, type FileAi } from "./file-detail";
import { AddFile, type NewFile } from "./add-file";
import { clientName } from "./file-card";

/**
 * The client desk's state (1 Dec 2026), as the SFS board panel keeps its own:
 * it loads the desk, keeps the cards on screen while it asks again, and says in
 * words what happened to a move.
 *
 * A move is the server's: the desk redraws from what it saved. A refused move
 * (422) leaves the file where it was and shows the rule's own words; a 409 means
 * a colleague moved the file first, so the desk is fetched again and the server's
 * sentence says where it went; an answer that arrives after a newer question is
 * dropped. "View as staff" looks only: nothing drags, nothing saves.
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */

const raced = (err: unknown) => err instanceof Error && /^API 409 /.test(err.message);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The client's most recent chat, for "Open chat". */
function latestChat(contact: ContactDetail): string | null {
  const at = (c: ContactDetail["conversationList"][number]) => Date.parse(c.lastMessageAt ?? c.openedAt);
  return [...contact.conversationList].sort((a, b) => at(b) - at(a))[0]?.id ?? null;
}

const NO_AI: Omit<FileAi, "onUndo" | "onResolve" | "onRetry"> = { actions: null, documents: null, problem: "", errors: {}, busy: null };

/**
 * After a change in a file's window: the desk is read again, then that file's
 * history and AI lines, unless another file was opened meanwhile. A late answer
 * would put the first file's lines, and its Undo, in the other one's window.
 */
export async function reloadIfStillOpen<F extends { id: string }>(
  open: { current: string | null },
  file: F,
  load: () => Promise<unknown>,
  reload: (file: F) => unknown
): Promise<void> {
  await load();
  if (open.current === file.id) void reload(file);
}

export function DeskPanel({ slug }: { slug: BusinessSlug }) {
  const desk = deskFor(slug);
  const [board, setBoard] = useState<DeskBoard | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [status, setStatus] = useState("");
  const [lane, setLane] = useState<LaneId | null>(desk?.lanes[0]?.id ?? null);
  const [onlyMine, setOnlyMine] = useState(false);
  const [query, setQuery] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const [opened, setOpened] = useState<{ id: string; el: HTMLElement | null } | null>(null);
  const [history, setHistory] = useState<DeskMove[] | null>(null);
  const [chatHref, setChatHref] = useState<string | null>(null);
  const [detailMessage, setDetailMessage] = useState("");
  const [adding, setAdding] = useState(false);
  const [addMessage, setAddMessage] = useState("");
  const [contacts, setContacts] = useState<ContactSummary[]>([]);
  const [services, setServices] = useState<DeskService[]>([]);
  const [agents, setAgents] = useState<{ id: string; name: string }[] | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [myEmployeeId, setMyEmployeeId] = useState<string | null>(null);
  // "View as staff" is look-only (the server refuses its writes); read after
  // mount, since the preview lives in this tab's sessionStorage.
  const [canEdit, setCanEdit] = useState(true);
  useEffect(() => setCanEdit(!viewingAs()), []);
  const requestId = useRef(0);
  const historyFor = useRef<string | null>(null);
  const searchId = useRef(0);
  // JurisPrime's tools in the file window (22 Dec 2026): the conflict search and
  // Tell the client. ABR's desk does without, as before.
  const jurisPrime = inJurisPrimeFamily(slug);
  const [conflicts, setConflicts] = useState<DeskConflicts | null>(null);
  const [conflictsProblem, setConflictsProblem] = useState<string | null>(null);
  const conflictsAsked = useRef(0);
  // The AI desk manager's lines in the file window (23 Dec 2026), JurisPrime only.
  const [ai, setAi] = useState<Omit<FileAi, "onUndo" | "onResolve" | "onRetry">>(NO_AI);
  const aiFor = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((me) => {
        if (cancelled) return;
        setIsAdmin(me.role === "operator" && !viewingAs());
        setMyEmployeeId(me.employeeId ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // The business's active staff for the assignee picker, as the SFS board reads them.
  useEffect(() => {
    let cancelled = false;
    setAgents(null);
    getTeam(slug)
      .then((data) => {
        if (cancelled) return;
        setAgents(
          data.employees
            .filter((member) => member.isActive)
            .map((member) => ({ id: member.id, name: member.fullName }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      })
      .catch(() => {
        if (!cancelled) setAgents(null);
      });
    listDeskServices(slug)
      .then((list) => {
        if (!cancelled) setServices(list);
      })
      .catch(() => {
        if (!cancelled) setServices([]);
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const load = useCallback(async () => {
    const asked = ++requestId.current;
    setLoading(true);
    setLoadError("");
    try {
      const data = await getDesk(slug);
      if (asked !== requestId.current) return;
      setBoard(data);
      setFetchedAt(Date.now());
      setNow(Date.now());
    } catch (err) {
      if (asked !== requestId.current) return;
      setLoadError(readableError(err));
    } finally {
      if (asked === requestId.current) setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  // Days on a step, "Stuck" and "Updated … ago" move on by themselves.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);

  /** The open file's AI actions and documents; another file's late answer is dropped. */
  const loadAi = useCallback(
    (file: DeskFile) => {
      if (!jurisPrime) return;
      if (aiFor.current !== file.id) setAi(NO_AI);
      aiFor.current = file.id;
      const put = (next: Partial<FileAi>) => {
        if (aiFor.current === file.id) setAi((now) => ({ ...now, ...next }));
      };
      getAiDeskActions(slug, file.id)
        .then(({ actions }) => put({ actions, problem: "" }))
        .catch((err) => put({ problem: readableError(err, "What the AI did could not be loaded.") }));
      getDocuments(slug, "contact", file.contact.id)
        .then(({ documents }) => put({ documents, documentsProblem: "" }))
        .catch((err) => put({ documentsProblem: `The client's documents could not be shown: ${readableError(err)}` }));
    },
    [slug, jurisPrime]
  );

  const loadHistory = useCallback(
    async (file: DeskFile) => {
      historyFor.current = file.id;
      setHistory(null);
      loadAi(file);
      try {
        const moves = await deskFileHistory(slug, file.id);
        if (historyFor.current === file.id) setHistory(moves);
      } catch {
        if (historyFor.current === file.id) setHistory([]);
      }
    },
    [slug, loadAi]
  );

  const open = useCallback(
    (file: DeskFile, el: HTMLElement | null) => {
      setOpened({ id: file.id, el });
      setDetailMessage("");
      setChatHref(null);
      // A fresh window: no AI lines or refusals left over from the last time.
      aiFor.current = null;
      void loadHistory(file);
      getContact(slug, file.contact.id)
        .then(({ contact }) => {
          const chat = latestChat(contact);
          if (historyFor.current === file.id && chat) {
            setChatHref(`/inbox?business=${encodeURIComponent(slug)}&conversation=${encodeURIComponent(chat)}`);
          }
        })
        .catch(() => undefined);
    },
    [slug, loadHistory]
  );

  // A chat's "Client files" chip links here with ?f=<file id>: open that file once the desk is in.
  const wanted = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!board) return;
    if (wanted.current === undefined) wanted.current = new URLSearchParams(window.location.search).get("f");
    const id = wanted.current;
    const file = id ? board.files.find((f) => f.id === id) : null;
    wanted.current = null;
    if (file) {
      setLane(file.lane);
      open(file, null);
    }
  }, [board, open]);

  /** Thrown on failure, so the drag puts the card back and plays no chime. */
  const move = useCallback(
    async (fileId: string, from: string, to: string) => {
      setStatus("");
      try {
        await moveDeskFile(slug, fileId, { from, to });
        await load();
      } catch (err) {
        setStatus(readableError(err));
        // Someone moved it first: show where it really is.
        if (err instanceof Error && /^API 409 /.test(err.message)) void load();
        throw err;
      }
    },
    [slug, load]
  );

  /** Asks who in the family carries this name; an answer to an older question is dropped. */
  const checkConflicts = useCallback(
    (fileId: string, name?: string) => {
      const asked = ++conflictsAsked.current;
      setConflicts(null);
      setConflictsProblem(null);
      deskConflicts(slug, fileId, name)
        .then((found) => {
          if (asked === conflictsAsked.current) setConflicts(found);
        })
        .catch((err) => {
          // Never "no match" when nobody was asked.
          if (asked === conflictsAsked.current) setConflictsProblem(`Could not check past clients: ${readableError(err)}`);
        });
    },
    [slug]
  );

  // A legal file's saved other party is checked when its window opens, and again once it changes.
  const openedFile = opened && board ? board.files.find((f) => f.id === opened.id) ?? null : null;
  const checkId = jurisPrime && openedFile && isLawyerLane(openedFile.lane) && openedFile.otherParty ? openedFile.id : null;
  const checkName = openedFile?.otherParty ?? null;
  // Another file's answer never shows in this one's window.
  const openedId = opened?.id ?? null;
  useEffect(() => {
    conflictsAsked.current += 1;
    setConflicts(null);
    setConflictsProblem(null);
  }, [openedId]);
  useEffect(() => {
    if (checkId) checkConflicts(checkId);
  }, [checkId, checkName, checkConflicts]);

  if (!desk || !lane) return null;

  const files = board?.files ?? [];
  const current = opened ? files.find((f) => f.id === opened.id) ?? null : null;
  const laneOf = (id: LaneId) => LANES[id];
  const needle = query.trim().toLowerCase();
  const matches = (f: DeskFile) =>
    !needle ||
    [f.contact.name, f.service?.name, f.summary].some((text) => (text ?? "").toLowerCase().includes(needle));
  const shown = files.filter((f) => f.lane === lane && matches(f) && (!onlyMine || f.assignee?.id === myEmployeeId));
  const openHere = shown.filter((f) => f.closedAt === null);
  const closedHere = shown.filter((f) => f.closedAt !== null);

  /** Runs a change from the file window, then shows the desk as saved; true when it went through. */
  async function fromWindow(file: DeskFile, change: () => Promise<unknown>, done: string): Promise<boolean> {
    setDetailMessage("");
    try {
      await change();
    } catch (err) {
      setDetailMessage(readableError(err));
      if (raced(err)) void load();
      return false;
    }
    setDetailMessage(done);
    await reloadIfStillOpen(historyFor, file, load, loadHistory);
    return true;
  }

  async function undoAi(file: DeskFile, id: string) {
    setAi((now) => ({ ...now, busy: id, errors: {} }));
    try {
      await undoAiDeskAction(slug, id);
    } catch (err) {
      setAi((now) => ({ ...now, busy: null, errors: { [id]: readableError(err, "The action could not be undone.") } }));
      return;
    }
    setAi((now) => ({ ...now, busy: null }));
    await reloadIfStillOpen(historyFor, file, load, loadHistory);
  }

  /** A hand-off on this file dealt with, through the same door as the dashboard card's Resolve. */
  async function resolveAi(file: DeskFile, id: string) {
    setAi((now) => ({ ...now, busy: id, errors: {} }));
    try {
      await resolveAiNeedsPerson(slug, id);
    } catch (err) {
      setAi((now) => ({ ...now, busy: null, errors: { [id]: readableError(err, "The hand-off could not be resolved.") } }));
      return;
    }
    setAi((now) => ({ ...now, busy: null }));
    await reloadIfStillOpen(historyFor, file, load, loadHistory);
  }

  async function create(input: NewFile) {
    setAddMessage("");
    try {
      const { file, existing } = await openDeskFile(slug, input);
      setAdding(false);
      setLane(file.lane);
      setStatus(
        existing
          ? `${clientName(file)} already has an open file on ${laneOf(file.lane).name} — here it is.`
          : `File opened on ${laneOf(file.lane).steps[0]?.name ?? "the first step"}.`
      );
      await load();
      open(file, null);
    } catch (err) {
      setAddMessage(readableError(err));
    }
  }

  function search(text: string) {
    const asked = ++searchId.current;
    getContacts(slug, text)
      .then((r) => {
        if (asked === searchId.current) setContacts(r.contacts.slice(0, 8));
      })
      .catch(() => {
        if (asked === searchId.current) setContacts([]);
      });
  }

  const counts = board?.counts;

  return (
    <div className="wf-board-panel desk-panel">
      <div className="desk-bar">
        {desk.lanes.length > 1 ? (
          <div className="kit-pills desk-lanes" role="group" aria-label="Service lane">
            {desk.lanes.map((l) => (
              <button key={l.id} type="button" className="kit-pill quiet" aria-pressed={l.id === lane} onClick={() => setLane(l.id)}>
                {l.name} <span className="desk-chip-count">{files.filter((f) => f.lane === l.id && f.closedAt === null).length}</span>
              </button>
            ))}
          </div>
        ) : (
          <h2 className="wf-h2">{desk.lanes[0]!.name}</h2>
        )}
        <div className="wf-fresh">
          {board && fetchedAt !== null ? <span className="wf-updated">{updatedLabel(fetchedAt, now)}</span> : null}
          <button
            type="button"
            className="kit-pill quiet"
            disabled={loading}
            aria-busy={loading}
            // On a phone the "Updated …" words fold away to keep one row; they stay here.
            title={board && fetchedAt !== null ? updatedLabel(fetchedAt, now) : undefined}
            onClick={() => void load()}
          >
            Refresh
          </button>
          {canEdit ? (
            <button
              type="button"
              className="kit-pill"
              onClick={() => {
                setAdding(true);
                setAddMessage("");
                setContacts([]);
              }}
            >
              Open a file
            </button>
          ) : null}
        </div>
      </div>

      <div className="desk-tools">
        {myEmployeeId ? (
          <div className="kit-pills desk-whose" role="group" aria-label="Whose files">
            <button type="button" className="kit-pill quiet" aria-pressed={onlyMine} onClick={() => setOnlyMine(true)}>
              Mine
            </button>
            <button type="button" className="kit-pill quiet" aria-pressed={!onlyMine} onClick={() => setOnlyMine(false)}>
              Everyone
            </button>
          </div>
        ) : null}
        <input
          type="search"
          className="desk-search"
          aria-label="Search the files"
          placeholder="Search by client, service or what it is about"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {counts ? (
        <dl className="desk-counts" aria-label="Needs attention">
          <div>
            <dt>Unpaid quotes</dt>
            <dd>{counts.unpaidQuotes}</dd>
          </div>
          <div>
            <dt>Stuck</dt>
            <dd>{counts.stuck}</dd>
          </div>
          <div className={counts.overdue > 0 ? "desk-count-amber" : undefined}>
            <dt>Overdue</dt>
            <dd>{counts.overdue}</dd>
          </div>
          <div>
            <dt>Due this week</dt>
            <dd>{counts.dueThisWeek}</dd>
          </div>
        </dl>
      ) : null}

      <p className="wf-board-status" role="status" aria-live="polite">
        {status}
      </p>

      {loadError ? (
        <div className="act-empty wf-error" role="alert">
          <strong>The desk could not be loaded.</strong>
          <br />
          {loadError}
          {board ? (
            <>
              <br />
              The files below are the last ones received.
            </>
          ) : null}
          <div className="wf-error-actions">
            <button type="button" className="btn" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      ) : null}

      {!board ? (
        loadError ? null : (
          <div className="wf-loading" aria-busy="true" aria-label="Loading the desk">
            <div className="wf-skeleton wf-skeleton-bar" />
            <div className="wf-skeleton wf-skeleton-lanes" />
          </div>
        )
      ) : (
        <>
          <DeskView lane={laneOf(lane)} files={openHere} now={now} canEdit={canEdit} onMove={move} onOpen={open} />
          {closedHere.length > 0 ? (
            <section className="desk-closed">
              <button type="button" className="wf-board-hot-more" aria-expanded={showClosed} onClick={() => setShowClosed((v) => !v)}>
                {showClosed ? "Hide closed files" : `Closed in the last 30 days (${plural(closedHere.length, "file", "files")})`}
              </button>
              {showClosed ? (
                <ul>
                  {closedHere.map((f) => (
                    <li key={f.id}>
                      <button type="button" className="wf-board-wait" onClick={(e) => open(f, e.currentTarget)}>
                        <span dir="auto">{clientName(f)}</span>
                        <span className="wf-board-wait-step">
                          {laneOf(f.lane).closes.find((c) => c.id === f.closedReason)?.name ?? f.closedReason}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </>
      )}

      {board && current ? (
        <FileDetail
          key={current.id}
          file={current}
          services={services}
          agents={canEdit ? agents : null}
          history={history}
          now={now}
          origin={opened?.el ?? null}
          message={detailMessage}
          chatHref={chatHref}
          canEdit={canEdit}
          isAdmin={isAdmin}
          onDismiss={() => setOpened(null)}
          growth={jurisPrime ? {
            conflicts,
            conflictsProblem,
            onCheckConflicts: (name) => checkConflicts(current.id, name || undefined),
            onTell: (text) => fromWindow(current, () => tellDeskClient(slug, current.id, text), "Sent in their chat."),
          } : null}
          ai={jurisPrime ? { ...ai, onUndo: (id) => void undoAi(current, id), onResolve: (id) => void resolveAi(current, id), onRetry: () => loadAi(current) } : null}
          onSave={(fields: DeskFileFields) => fromWindow(current, () => updateDeskFile(slug, current.id, fields), "Saved.")}
          onMove={(to) =>
            void move(current.id, current.step, to)
              .then(() => {
                setDetailMessage(`Moved to ${laneOf(current.lane).steps.find((s) => s.id === to)?.name ?? to}.`);
                // The move has already re-read the desk.
                void reloadIfStillOpen(historyFor, current, async () => {}, loadHistory);
              })
              .catch((err) => setDetailMessage(readableError(err)))
          }
          onClose={(reason) => {
            setDetailMessage("");
            closeDeskFile(slug, current.id, reason)
              .then(async () => {
                setOpened(null);
                setStatus(`${clientName(current)}'s file closed.`);
                await load();
              })
              .catch((err) => {
                setDetailMessage(readableError(err));
                if (raced(err)) void load();
              });
          }}
          onReopen={() => void fromWindow(current, () => reopenDeskFile(slug, current.id), "Reopened.")}
          onCopy={(text) =>
            void navigator.clipboard
              .writeText(text)
              .then(() => setDetailMessage("Payment link copied."))
              .catch(() => setDetailMessage("Copy it by hand from the window."))
          }
        />
      ) : null}

      {adding ? (
        <CardWindow open title="Open a client file" onClose={() => setAdding(false)} origin={null}>
          <AddFile
            lanes={desk.lanes}
            lane={lane}
            services={services}
            contacts={contacts}
            message={addMessage}
            onSearch={search}
            onCreate={create}
            onDismiss={() => setAdding(false)}
          />
        </CardWindow>
      ) : null}
    </div>
  );
}
