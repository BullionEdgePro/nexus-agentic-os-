"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useFindShortcut } from "@/lib/find-shortcut";
import { workflowFor, type Board, type BoardCard, type BusinessSlug, type CardMove, type LiveListing, type WorkflowAudit } from "@nexus/shared";
import {
  closeBoardCard,
  createBoardDeal,
  createBoardUnit,
  getCardHistory,
  getContacts,
  getMe,
  getTeam,
  getLiveListings,
  getWorkflowBoard,
  linkBoardUnit,
  moveBoardCard,
  orderUnitPhotos,
  readableError,
  removeUnitPhoto,
  revokePocketShare,
  searchBayutLocations,
  takeOffBayut,
  putBackOnBayut,
  setUnitPocket,
  setUnitPortalWanted,
  listUnitOnBayut,
  getUnitListingCheck,
  sharePocket,
  unitPhotoUrl,
  unlinkBoardUnit,
  updateBoardDeal,
  updateBoardUnit,
  uploadUnitPhoto,
  viewingAs,
  type ContactSummary,
  type DealInput,
  type UnitInput,
  setStageLimit,
} from "@/lib/api";
import { PORTAL_PHOTO, shrinkTo } from "@/lib/team-chat/shrink-image";
import { addPhotosInTurn, photoSummary } from "@/lib/workflow/add-photos";
import { MAX_PHOTOS } from "./photos-section";
import { updatedLabel } from "@/lib/workflow/pulse";
import { asksToAddUnit } from "@/lib/menu-links";
import { offersOnlyMine } from "@/lib/workflow/board-layout";
import { withParams } from "@/lib/workflow/board-link";
import { glide } from "@/lib/motion";
import { PORTAL_LABEL } from "./portals-section";
import { PortalSettings, PortalSettingsButton } from "./portal-settings";
import { ShareWindow, type SharedLink } from "./pocket-section";
import { CardWindow } from "../../../kit/card-window";
import { WorkflowBoardView, type AddRequest } from "./board-view";
import { StageLimitForm } from "./stage-limit-form";
import { CardDetail } from "./card-detail";
import { AddCard, type NewCard } from "./add-card";
import { AddUnitForm } from "./add-unit-form";

/**
 * The workflow board's state (3 Nov 2026): it loads the board, keeps the cards
 * on screen while it asks again, and says in words what happened to a move.
 *
 * A move is the server's: the board redraws from what it saved. A refused move
 * leaves the card where it was and shows the rule's own words; a 409 means a
 * colleague moved the card first, so the board is fetched again; an answer
 * that arrives after a newer question is dropped.
 * Spec: docs/superpowers/specs/2026-11-03-sfs-workflow-board-design.md §2, §9
 */

const kindOf = (card: BoardCard) => (card.kind === "unit" ? "units" : "deals");
const raced = (err: unknown) => err instanceof Error && /^API 409 /.test(err.message);

export function WorkflowBoardPanel({ slug, audit }: { slug: BusinessSlug; audit: WorkflowAudit | null }) {
  const workflow = workflowFor(slug);
  const [board, setBoard] = useState<Board | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [status, setStatus] = useState("");
  const [opened, setOpened] = useState<{ id: string; el: HTMLElement | null } | null>(null);
  const [history, setHistory] = useState<CardMove[] | null>(null);
  const [detailMessage, setDetailMessage] = useState("");
  const [adding, setAdding] = useState<AddRequest | null>(null);
  const [addMessage, setAddMessage] = useState("");
  const [contacts, setContacts] = useState<ContactSummary[]>([]);
  const requestId = useRef(0);
  const historyFor = useRef<string | null>(null);
  const searchId = useRef(0);
  // "View as staff" is look-only (the server refuses its writes); read after
  // mount, since the preview lives in this tab's sessionStorage.
  const [canEdit, setCanEdit] = useState(true);
  useEffect(() => setCanEdit(!viewingAs()), []);
  // The side menu's Create property (?add=unit, 17 Dec 2026) opens Add a unit
  // straight away; "View as staff" is look-only, so it does not.
  useEffect(() => {
    if (asksToAddUnit(window.location.search) && !viewingAs()) setAdding({ kind: "unit" });
  }, []);
  // Portal settings are an admin's; "View as staff" sees what staff see.
  const [isAdmin, setIsAdmin] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** REM's stage limits (16 Dec 2026): the column whose limit an admin is setting. */
  const [limitStep, setLimitStep] = useState<{ id: string; name: string; count: number; limit: number | null } | null>(null);
  const [limitBusy, setLimitBusy] = useState(false);
  const [limitMessage, setLimitMessage] = useState("");
  /** The private link just made, shown in its own window (pocket listings). */
  const [sharedLink, setSharedLink] = useState<SharedLink | null>(null);
  /** Staff's "Only mine" switch (compact board, 25 Nov 2026 §3.8). */
  const [onlyMine, setOnlyMine] = useState(false);
  /** The search bar (10 Dec 2026): find any property on the board by any word on its card. */
  const [boardSearch, setBoardSearch] = useState("");
  // Ctrl+F goes to this box (19 Dec 2026).
  const boardSearchBox = useRef<HTMLInputElement>(null);
  useFindShortcut(boardSearchBox);
  /** A card named by ?card= (from My board on My Day) is opened once, on the first board. */
  const linkedCard = useRef(false);
  /**
   * The business's active staff, for a unit card's Agent choice (28 Nov 2026). Null until read,
   * or when it cannot be: the card then shows the agent's name, no choice.
   */
  const [agents, setAgents] = useState<{ id: string; name: string }[] | null>(null);
  const [myName, setMyName] = useState("");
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
    return () => {
      cancelled = true;
    };
  }, [slug]);
  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((me) => {
        if (cancelled) return;
        setIsAdmin(me.role === "operator" && !viewingAs());
        setMyName(me.fullName ?? me.email);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  /** `glide`: the cards slide to where the board now has them (a move, 11 Dec 2026). */
  const load = useCallback(async (options?: { glide?: boolean }) => {
    const asked = ++requestId.current;
    setLoading(true);
    setLoadError("");
    try {
      const data = await getWorkflowBoard(slug);
      if (asked !== requestId.current) return;
      if (options?.glide) glide(() => setBoard(data));
      else setBoard(data);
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

  // Days in a step and "Updated … ago" move on by themselves.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);

  const loadHistory = useCallback(
    async (card: BoardCard) => {
      historyFor.current = card.id;
      setHistory(null);
      try {
        const { moves } = await getCardHistory(slug, kindOf(card), card.id);
        if (historyFor.current === card.id) setHistory(moves);
      } catch {
        if (historyFor.current === card.id) setHistory([]);
      }
    },
    [slug]
  );

  // A card named by ?card= opens once, on the first board received; one this
  // viewer cannot see, or one now closed, is simply not opened. Once read it
  // leaves the address, the Board still asked for (business= and the rest
  // stay), so going back to the Board tab or reloading does not open it again
  // and a reload stays on the Board (final review, 25 Nov 2026). Written now,
  // after the board has loaded, when the app's router already keeps history.
  useEffect(() => {
    if (!board || linkedCard.current) return;
    linkedCard.current = true;
    const wanted = new URLSearchParams(window.location.search).get("card");
    if (wanted) {
      const rest = withParams(window.location, { card: null, view: "board" });
      if (rest !== null) window.history.replaceState(null, "", rest);
    }
    const card = wanted ? [...board.units, ...board.deals].find((c) => c.id === wanted) : undefined;
    if (card) {
      setOpened({ id: card.id, el: null });
      void loadHistory(card);
    }
  }, [board, loadHistory]);

  /** Thrown on failure, so the drag puts the card back and plays no chime. */
  const move = useCallback(
    async (cardId: string, from: string, to: string) => {
      const card = board ? [...board.units, ...board.deals].find((c) => c.id === cardId) : undefined;
      if (!card) return;
      setStatus("");
      try {
        await moveBoardCard(slug, kindOf(card), cardId, from, to);
        await load({ glide: true });
      } catch (err) {
        setStatus(readableError(err));
        // Someone moved it first: show where it really is.
        if (err instanceof Error && /^API 409 /.test(err.message)) void load();
        throw err;
      }
    },
    [board, slug, load]
  );

  if (!workflow) return null;

  const cards: BoardCard[] = board ? [...board.units, ...board.deals] : [];
  const current = opened ? cards.find((c) => c.id === opened.id) ?? null : null;

  // Every listing live on Bayut or dubizzle, for a deal's Matches (16 Dec 2026): read each
  // time a deal window opens. Out of reach (no portal connection) is no live listings.
  const [liveListings, setLiveListings] = useState<LiveListing[] | null>(null);
  const openDealId = current?.kind === "deal" ? current.id : null;
  useEffect(() => {
    if (!openDealId) return;
    let cancelled = false;
    getLiveListings(slug)
      .then((r) => !cancelled && setLiveListings(r.listings))
      .catch(() => !cancelled && setLiveListings([]));
    return () => {
      cancelled = true;
    };
  }, [openDealId, slug]);
  const stepName = (id: string) => workflow.steps.find((s) => s.id === id)?.name ?? id;

  /** Runs a change from the card window, then shows the board as saved; true when it went through. */
  async function fromWindow(card: BoardCard, change: () => Promise<unknown>, done: string): Promise<boolean> {
    setDetailMessage("");
    try {
      await change();
    } catch (err) {
      setDetailMessage(readableError(err));
      if (raced(err)) void load();
      return false;
    }
    setDetailMessage(done);
    await load();
    void loadHistory(card);
    return true;
  }

  /** One tap (7 Dec 2026): to Listing & ads if it is not there, then Bayut on — the server puts dubizzle on with it. */
  async function listOnBayut(card: BoardCard) {
    setDetailMessage("");
    try {
      // One server call: to Listing & ads and Bayut on together, undone together if Bayut refuses.
      await listUnitOnBayut(slug, card.id);
    } catch (err) {
      setDetailMessage(readableError(err));
      void load();
      return;
    }
    setDetailMessage("On for Bayut and dubizzle — sending to Bayut.");
    await load();
    void loadHistory(card);
  }

  async function create(card: NewCard) {
    setAddMessage("");
    try {
      if (card.kind === "unit") {
        const { kind: _kind, ...input } = card;
        await createBoardUnit(slug, input);
        setStatus("Unit added on Classify unit.");
      } else {
        const { kind: _kind, ...input } = card;
        await createBoardDeal(slug, input);
        setStatus(`Lead put on ${stepName(input.step)}.`);
      }
      setAdding(null);
      await load();
    } catch (err) {
      setAddMessage(readableError(err));
    }
  }

  /**
   * Photos for the portals: each shrunk here to 2048 px at JPEG 0.85 and sent
   * one at a time (the server checks the size again). Since 19 Dec 2026 a photo
   * that cannot go in is named with its reason and the rest still go in; a
   * dropped connection is tried once more; an upright photo counts like a wide one.
   */
  async function addPhotos(card: BoardCard, files: File[]) {
    const room = card.kind === "unit" ? MAX_PHOTOS - card.photos.length : MAX_PHOTOS;
    setDetailMessage(`Adding ${files.length === 1 ? "the photo" : `${files.length} photos`}…`);
    const run = await addPhotosInTurn(files, room, {
      shrink: (file) => shrinkTo(file, PORTAL_PHOTO.longest, PORTAL_PHOTO.quality),
      upload: (blob) => uploadUnitPhoto(slug, card.id, blob as Blob),
      explain: (err) => readableError(err),
      progress: (done, total) => {
        if (total > 1 && done < total) setDetailMessage(`Adding photo ${done + 1} of ${total}…`);
      },
    });
    setDetailMessage(photoSummary(run, files.length));
    if (run.added > 0) await load();
  }

  function movePhoto(card: BoardCard, photoId: string, by: -1 | 1) {
    if (card.kind !== "unit") return;
    const ids = card.photos.map((p) => p.id);
    const at = ids.indexOf(photoId);
    const to = at + by;
    if (at < 0 || to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to]!, ids[at]!];
    void fromWindow(card, () => orderUnitPhotos(slug, card.id, ids), to === 0 ? "That photo is the cover now." : "Photos reordered.");
  }

  function search(query: string) {
    const asked = ++searchId.current;
    getContacts(slug, query)
      .then((r) => {
        if (asked === searchId.current) setContacts(r.contacts.slice(0, 8));
      })
      .catch(() => {
        if (asked === searchId.current) setContacts([]);
      });
  }

  return (
    <div className="wf-board-panel">
      <div className="wf-board-bar">
        <input
          type="search"
          ref={boardSearchBox}
          className="wf-board-search"
          value={boardSearch}
          onChange={(e) => setBoardSearch(e.target.value)}
          placeholder="Search building, area, reference, permit, owner, agent… (Ctrl+F)"
          aria-label="Search the board's properties"
          enterKeyHint="search"
        />
        <div className="wf-fresh">
          {board && fetchedAt !== null ? <span className="wf-updated">{updatedLabel(fetchedAt, now)}</span> : null}
          <button type="button" className="kit-pill quiet" disabled={loading} aria-busy={loading} onClick={() => void load()}>
            Refresh
          </button>
          <PortalSettingsButton isAdmin={isAdmin} onOpen={() => setSettingsOpen(true)} />
          {board && offersOnlyMine(board.viewer) ? (
            <button type="button" className="kit-pill quiet" aria-pressed={onlyMine} onClick={() => setOnlyMine((v) => !v)}>
              Only mine
            </button>
          ) : null}
        </div>
      </div>
      <p className="wf-board-status" role="status" aria-live="polite">
        {status}
      </p>

      {loadError ? (
        <div className="act-empty wf-error" role="alert">
          <strong>The board could not be loaded.</strong>
          <br />
          {loadError}
          {board ? (
            <>
              <br />
              The cards below are the last ones received.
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
          <div className="wf-loading" aria-busy="true" aria-label="Loading the board">
            <div className="wf-skeleton wf-skeleton-bar" />
            <div className="wf-skeleton wf-skeleton-lanes" />
            <div className="wf-skeleton wf-skeleton-lanes" />
          </div>
        )
      ) : (
        <WorkflowBoardView
          workflow={workflow}
          board={board}
          audit={audit}
          now={now}
          onlyMine={onlyMine}
          search={boardSearch}
          onLimit={isAdmin && canEdit ? (step) => {
            setLimitStep(step);
            setLimitMessage("");
          } : undefined}
          onMove={move}
          onOpen={(card, el) => {
            setOpened({ id: card.id, el });
            setDetailMessage("");
            void loadHistory(card);
          }}
          onAdd={(request) => {
            setAdding(request);
            setAddMessage("");
            setContacts([]);
          }}
        />
      )}

      {board && current ? (
        <CardDetail
          key={current.id}
          slug={slug}
          workflow={workflow}
          card={current}
          board={board}
          history={history}
          now={now}
          timezone={audit?.business.timezone ?? "Asia/Dubai"}
          origin={opened?.el ?? null}
          message={detailMessage}
          onDismiss={() => setOpened(null)}
          onSave={(changes) =>
            fromWindow(
              current,
              () =>
                current.kind === "unit"
                  ? updateBoardUnit(slug, current.id, changes as UnitInput)
                  : updateBoardDeal(slug, current.id, changes as DealInput),
              "Saved."
            )
          }
          onMove={(to) =>
            void move(current.id, current.step, to)
              .then(() => {
                setDetailMessage(`Moved to ${stepName(to)}.`);
                void loadHistory(current);
              })
              .catch((err) => setDetailMessage(readableError(err)))
          }
          onCloseCard={(reason, note) => {
            setDetailMessage("");
            closeBoardCard(slug, kindOf(current), current.id, reason, note)
              .then(async () => {
                setOpened(null);
                setStatus(`${current.kind === "unit" ? "Unit" : "Deal"} closed.`);
                await load();
              })
              .catch((err) => {
                setDetailMessage(readableError(err));
                if (raced(err)) void load();
              });
          }}
          onLink={(unitId) => void fromWindow(current, () => linkBoardUnit(slug, current.id, unitId), "Unit offered.")}
          onUnlink={(unitId) => void fromWindow(current, () => unlinkBoardUnit(slug, current.id, unitId), "Unit removed.")}
          canEdit={canEdit}
          photoSrc={(photoId) => unitPhotoUrl(slug, current.id, photoId)}
          liveListings={liveListings}
          unitPhotoSrc={(unitId, photoId) => unitPhotoUrl(slug, unitId, photoId)}
          onAddPhotos={(files) => void addPhotos(current, files)}
          onMovePhoto={(photoId, by) => movePhoto(current, photoId, by)}
          onRemovePhoto={(photoId) => void fromWindow(current, () => removeUnitPhoto(slug, current.id, photoId), "Photo removed.")}
          onSwitchPortal={(portal, wanted) =>
            void fromWindow(
              current,
              () => setUnitPortalWanted(slug, current.id, portal, wanted),
              wanted ? `On for ${PORTAL_LABEL[portal]}.` : `Off ${PORTAL_LABEL[portal]}.`
            )
          }
          onListOnBayut={() => void listOnBayut(current)}
          onCheckListing={() => getUnitListingCheck(slug, current.id).then((r) => r.missing)}
          onSwitchPocket={(on) =>
            void fromWindow(
              current,
              () => setUnitPocket(slug, current.id, on),
              on ? "Pocket on — kept off the portals." : "Pocket off — every private link revoked."
            )
          }
          onSharePocket={(dealId) => {
            setDetailMessage("");
            void sharePocket(slug, current.id, dealId)
              .then((link) => {
                setSharedLink({ url: link.url, message: link.message, whatsappUrl: link.whatsappUrl });
                void load();
              })
              .catch((err) => {
                setDetailMessage(readableError(err));
                if (raced(err)) void load();
              });
          }}
          onRevokePocketShare={(shareId) =>
            void fromWindow(current, () => revokePocketShare(slug, current.id, shareId), "Link revoked.")
          }
          onSearchBayut={(q, city) => searchBayutLocations(slug, q, city)}
          onTakeOffBayut={() => fromWindow(current, () => takeOffBayut(slug, current.id), "Taken off Bayut.")}
          onPutBackBayut={() => fromWindow(current, () => putBackOnBayut(slug, current.id), "Sent back to Bayut — it shows once Bayut has checked it.")}
          agents={agents}
        />
      ) : null}

      {limitStep ? (
        <CardWindow open title="Stage limit" onClose={() => setLimitStep(null)} origin={null}>
          <StageLimitForm
            step={limitStep}
            busy={limitBusy}
            message={limitMessage}
            onCancel={() => setLimitStep(null)}
            onSave={(limit) => {
              setLimitBusy(true);
              setLimitMessage("");
              setStageLimit(slug, limitStep.id, limit)
                .then(({ stageLimits }) => {
                  setBoard((b) => (b ? { ...b, stageLimits } : b));
                  setStatus(limit === null ? `${limitStep.name} has no limit now.` : `${limitStep.name} limit set to ${limit}.`);
                  setLimitStep(null);
                })
                .catch((e: unknown) => setLimitMessage(e instanceof Error ? e.message : "Could not save the limit. Try again."))
                .finally(() => setLimitBusy(false));
            }}
          />
        </CardWindow>
      ) : null}
      {sharedLink ? (
        <CardWindow open title="Private link" onClose={() => setSharedLink(null)} origin={null}>
          <ShareWindow
            link={sharedLink}
            onCopy={(text, what) =>
              void navigator.clipboard
                .writeText(text)
                .then(() => setStatus(`${what} copied.`))
                .catch(() => setStatus("Copy it by hand from the window."))
            }
          />
        </CardWindow>
      ) : null}

      {settingsOpen ? (
        <CardWindow
          open
          title="Portal settings"
          onClose={() => {
            setSettingsOpen(false);
            void load(); // an ORN, a BRN or the Bayut connection changes what the cards say
          }}
          origin={null}
        >
          <PortalSettings slug={slug} timezone={audit?.business.timezone ?? "Asia/Dubai"} />
        </CardWindow>
      ) : null}

      {adding ? (
        <CardWindow open title={adding.kind === "unit" ? "Add a unit" : "Put a lead on the board"} onClose={() => setAdding(null)} origin={null}>
          {adding.kind === "unit" ? (
            <AddUnitForm
              slug={slug}
              isAdmin={isAdmin}
              agents={agents}
              myName={myName}
              onDone={(message) => {
                setStatus(message);
                setAdding(null);
                void load();
              }}
              onDismiss={() => setAdding(null)}
            />
          ) : (
          <AddCard
            kind={adding.kind}
            preset={adding.kind === "deal" && adding.contactId ? { contactId: adding.contactId, name: adding.name ?? null } : null}
            contacts={contacts}
            message={addMessage}
            onSearch={search}
            onCreate={create}
            onDismiss={() => setAdding(null)}
          />
          )}
        </CardWindow>
      ) : null}
    </div>
  );
}
