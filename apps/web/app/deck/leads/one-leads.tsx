"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ALL_LEADS, leadBoardFilter, leadBoardQuery, type BusinessSlug, type LeadBoard, type LeadBoardFilter, type LeadStatusChange, type LeadStatusKey } from "@nexus/shared";
import { addLead, addLeadComment, assignLead, getCustomers, getLeadBoard, getLeadDetail, readableError, setLeadStatus, takeToOwnWhatsApp, type LeadDetail, type LeadRights } from "@/lib/api";
import { PageLoading } from "@/app/kit/load-states";
import { afterMove } from "@/lib/leads/board";
import { AddLead, type LeadDraft } from "./add-lead";
import { BoardOfLeads, LeadFilters, ListOfLeads, type Who } from "./lead-board-view";
import { LeadDrawer } from "./lead-drawer";
import { MoveWindow } from "./move-window";
import "./one-leads.css";

/**
 * One Leads screen for a real-estate business (26 Dec 2026). The owner:
 * "remove Pool leads, Data leads, My clients, Customers and all leads comes to
 * lead segment, and all agents should get their own leads only". Whatever
 * brought a lead, it is here; the server gives each agent only their own.
 */

const PER = 20;
const PAGE = 50;
const REFRESH_MS = 60_000;
const VIEW_KEY = "nexus:leads-view";
type Moving = { id: string; to: LeadStatusKey; done: () => void; stop: (reason: Error) => void };

export function OneLeads({ slug }: { slug: BusinessSlug }) {
  const [filter, setFilter] = useState<LeadBoardFilter | null>(null);
  const [view, setView] = useState<"board" | "list">("board");
  const [per, setPer] = useState(PER);
  const [limit, setLimit] = useState(PAGE);
  const [board, setBoard] = useState<LeadBoard | null>(null);
  const [who, setWho] = useState<Who & { rights: LeadRights }>({ me: null, admin: false, teamLead: false, rights: { assign: false, settings: false, team: false } });
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [toConfirm, setToConfirm] = useState(0);
  const [detail, setDetail] = useState<LeadDetail | null>(null);
  const [moving, setMoving] = useState<Moving | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Only the newest read may draw: a slow answer to an older search is dropped. */
  const turn = useRef(0);
  const openTurn = useRef(0);

  // The address: a dashboard tile's filter, an alert's lead, an old bookmark's Pool or Data leads.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const asked = leadBoardFilter((k) => params.get(k));
    if (params.get("view") === "pool") asked.agent = "none";
    if (params.get("view") === "data") asked.age = "past";
    setFilter(asked);
    let kept: string | null = null;
    try {
      kept = window.localStorage.getItem(VIEW_KEY);
    } catch {
      // Storage may be off: the board, then.
    }
    setView(asked.status !== "all" || asked.due || kept === "list" ? "list" : "board");
    const lead = params.get("lead");
    if (lead) void open(lead);
    if (params.get("add") === "1") setAdding(true);
    // Read once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const load = useCallback(async () => {
    if (!filter) return;
    const mine = ++turn.current;
    try {
      const r = await getLeadBoard(slug, view === "board" ? { ...filter, status: "all" } : filter, view === "board" ? { per } : { list: true, limit });
      if (mine !== turn.current) return;
      setBoard(r.board);
      setWho({ me: r.me, admin: r.admin, teamLead: r.rights.team, rights: r.rights });
      setProblem("");
    } catch (err) {
      if (mine === turn.current) setProblem(readableError(err));
    }
  }, [slug, filter, view, per, limit]);

  // A typed search waits for the typing to stop; everything else is read at once.
  const lastQ = useRef("");
  useEffect(() => {
    if (!filter) return;
    const typing = filter.q !== lastQ.current;
    lastQ.current = filter.q;
    const t = setTimeout(() => void load(), typing ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, filter]);

  // New leads arrive while the page is open. Never under an open window.
  const still = moving === null && !adding && detail === null;
  useEffect(() => {
    if (!still) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [still, load]);

  // Chats on a staff member's own number wait for "customer or private?" before they count as leads.
  useEffect(() => {
    getCustomers(slug, { filter: "to_confirm" }).then((c) => setToConfirm(c.toConfirm)).catch(() => setToConfirm(0));
  }, [slug]);

  function change(next: Partial<LeadBoardFilter>) {
    const f = { ...(filter ?? ALL_LEADS), ...next };
    setFilter(f);
    setPer(PER);
    setLimit(PAGE);
    const q = leadBoardQuery(f);
    const business = new URLSearchParams(window.location.search).get("business");
    if (business) q.set("business", business);
    window.history.replaceState(null, "", `${window.location.pathname}${q.size ? `?${q}` : ""}`);
  }
  function pickView(v: "board" | "list") {
    setView(v);
    if (v === "board" && filter?.status !== "all") change({ status: "all" });
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Not kept; the page still switches.
    }
  }

  async function open(id: string) {
    const mine = ++openTurn.current;
    setError("");
    try {
      const d = await getLeadDetail(slug, id);
      if (mine === openTurn.current) setDetail(d);
    } catch (err) {
      if (mine === openTurn.current) setProblem(readableError(err));
    }
  }
  /** Saves something on the open lead, then reads the lead and the board again. True when it was saved. */
  async function act(id: string, save: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError("");
    try {
      await save();
    } catch (err) {
      setError(readableError(err));
      return false;
    } finally {
      setBusy(false);
    }
    // Given to someone else by a leader or a rights-holder: it may no longer be theirs to see.
    await Promise.all([getLeadDetail(slug, id).then(setDetail).catch(() => setDetail(null)), load()]);
    return true;
  }

  /** Write from the agent's own phone: the AI stops on that chat, so nobody is answered twice. */
  async function fromMyPhone(d: LeadDetail) {
    if (!d.conversationId || !who.me) return;
    // Opened inside the click, or the browser blocks it.
    const tab = window.open("", "_blank");
    const { conversationId } = d;
    const me = who.me;
    const ok = await act(d.lead.id, async () => {
      const contact = await takeToOwnWhatsApp(conversationId, me);
      if (tab) tab.location.href = contact.url;
      else window.location.href = contact.url;
    });
    if (!ok) tab?.close();
  }

  /** Every change of status asks for its comment first; the board waits for the answer. */
  const ask = (id: string, to: LeadStatusKey) =>
    new Promise<void>((done, stop) => {
      setError("");
      setMoving({ id, to, done, stop });
    });
  const movingLead = moving ? (detail?.lead.id === moving.id ? detail.lead : board?.leads.find((l) => l.id === moving.id)) ?? null : null;
  async function saveMove(c: LeadStatusChange) {
    if (!moving) return;
    const { id, done } = moving;
    setBusy(true);
    setError("");
    try {
      await setLeadStatus(slug, id, c);
      setBoard((b) => (b ? afterMove(b, id, c, "You") : b));
      setMoving(null);
      done();
      if (detail?.lead.id === id) void open(id);
      void load();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }
  async function saveNew(d: LeadDraft) {
    setBusy(true);
    setError("");
    try {
      const r = await addLead(slug, d);
      setAdding(false);
      setNotice("already" in r ? "You already have this person as a lead. Here they are." : "Lead added.");
      void load();
      void open("already" in r ? r.already : r.leadId);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  const agents = board?.agents ?? [];
  return (
    <section className="wf-window-part ol-root">
      {toConfirm > 0 ? (
        <a className="ol-confirm" href={`/deck/customers?business=${slug}&filter=to_confirm`}>
          {toConfirm} {toConfirm === 1 ? "chat" : "chats"} on {who.admin ? "staff's own numbers" : "your own number"} to check: customer or private? <b>Check now</b>
        </a>
      ) : null}
      {filter ? <LeadFilters filter={filter} board={board} view={view} who={who} onFilter={change} onView={pickView} onAdd={() => (setError(""), setNotice(""), setAdding(true))} /> : null}
      {notice ? <p className="ol-notice" role="status">{notice}</p> : null}
      {problem ? <p className="wf-board-portal-warn" role="alert">{problem}</p> : null}
      {!board ? (
        problem ? null : <PageLoading />
      ) : view === "board" ? (
        <BoardOfLeads board={board} who={who} onOpen={(id) => void open(id)} onMove={ask} onMore={() => setPer((n) => Math.min(n + 40, 200))} />
      ) : (
        <ListOfLeads board={board} who={who} more={board.totals.all.count > board.leads.length && limit < 200} onOpen={(id) => void open(id)} onMore={() => setLimit((n) => Math.min(n + PAGE, 200))} />
      )}
      {detail ? (
        <LeadDrawer
          key={`${detail.lead.id}:${detail.lead.amountAed ?? ""}`}
          slug={slug}
          detail={detail}
          busy={busy}
          error={moving ? "" : error}
          agents={who.rights.assign ? agents : []}
          onClose={() => {
            openTurn.current += 1;
            setDetail(null);
            setError("");
          }}
          onMove={(to) => void ask(detail.lead.id, to).catch(() => undefined)}
          onChange={(c) => void act(detail.lead.id, () => setLeadStatus(slug, detail.lead.id, c))}
          onComment={(body) => act(detail.lead.id, () => addLeadComment(slug, detail.lead.id, body))}
          onGive={(e) => void act(detail.lead.id, () => assignLead(slug, detail.lead.id, e))}
          onOpenOther={(id) => void open(id)}
          onMyPhone={detail.conversationId && detail.lead.phone && who.me !== null && detail.lead.assignedTo?.id === who.me ? () => void fromMyPhone(detail) : null}
        />
      ) : null}
      {moving && movingLead ? (
        <MoveWindow
          key={`${moving.id}:${moving.to}`}
          lead={movingLead}
          to={moving.to}
          busy={busy}
          error={error}
          onCancel={() => {
            moving.stop(new Error("cancelled"));
            setMoving(null);
            setError("");
          }}
          onSave={(c) => void saveMove(c)}
        />
      ) : null}
      {adding ? <AddLead agents={who.admin ? agents : []} busy={busy} error={error} onCancel={() => setAdding(false)} onSave={(d) => void saveNew(d)} /> : null}
    </section>
  );
}
