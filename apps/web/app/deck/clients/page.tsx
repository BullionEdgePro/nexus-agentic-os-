"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, type BusinessSlug } from "@nexus/shared";
import { useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { getOwnerClients, readableError, setPersonTags, type OwnerClient } from "@/lib/api";
import { PageLoading } from "@/app/kit/load-states";
import { PageHead } from "@/app/kit/page-head";
import { TagEditor } from "./tag-editor";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";
import "./clients.css";

/**
 * Clients — the property owners (SFS staff CRM piece 3, 7 Dec 2026).
 *
 * Everyone who owns at least one unit on the board. A staff member sees the
 * owners in their own book and the owners of units they are the agent on; an
 * admin sees every owner. Each row shows the owner's units as status chips
 * (Draft · Sending to Bayut · Live on Bayut · Refused · Let · Sold), their tags
 * and when they were last in touch. Owners are added with the two-step "Add
 * unit" form on the Workflow board; this page reads them, and tags them.
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §3d
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

function ago(iso: string | null): string {
  if (!iso) return "No contact yet";
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

const chipClass = (chip: string) =>
  chip === "Live on Bayut" ? "cl-chip live" : chip === "Refused" ? "cl-chip bad" : chip === "Draft" ? "cl-chip draft" : "cl-chip";

export default function ClientsPage() {
  const { isOperator, known } = useVisibleBusinesses();
  const [slug, setSlug] = useState<BusinessSlug | null>(null);
  const [clients, setClients] = useState<OwnerClient[] | null>(null);
  const [problem, setProblem] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("business");
    setSlug((asked ?? BUSINESSES_WITH_WORKFLOW[0] ?? null) as BusinessSlug | null);
  }, []);

  // A business with no Workflow board (Juris Prime, Zipicka, ABR) has no
  // property owners: say so plainly instead of showing the API's 404.
  const noClientsHere = slug !== null && !(BUSINESSES_WITH_WORKFLOW as readonly string[]).includes(slug);

  const load = useCallback(async () => {
    if (!slug || noClientsHere) return;
    try {
      const r = await getOwnerClients(slug);
      setClients(r.clients);
      setProblem("");
    } catch (err) {
      setProblem(readableError(err));
    }
  }, [slug, noClientsHere]);

  useEffect(() => {
    if (known) {
      setClients(null);
      void load();
    }
  }, [known, load]);

  const shown = useMemo(() => {
    if (!clients) return [];
    const words = q.trim().toLowerCase();
    if (!words) return clients;
    const digits = words.replace(/\D/g, "");
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(words) ||
        (digits.length >= 3 && c.phone.includes(digits)) ||
        c.tags.some((t) => t.toLowerCase().includes(words)) ||
        c.units.some((u) => u.reference.toLowerCase().includes(words) || (u.community ?? "").toLowerCase().includes(words)),
    );
  }, [clients, q]);

  const cardHref = (unitId: string) => `/deck/workflow?business=${encodeURIComponent(slug ?? "")}&card=${encodeURIComponent(unitId)}`;

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page cl-page">
        <PageHead
          title={`Clients${slug ? ` · ${nameOf(slug)}` : ""}`}
          about="Property owners: everyone who owns a unit on the board. Add an owner with Add unit on the Workflow board."
        />
        {isOperator && BUSINESSES_WITH_WORKFLOW.length > 1 ? (
          <div className="kit-pills wf-pills" role="group" aria-label="Business">
            {BUSINESSES_WITH_WORKFLOW.map((b) => (
              <button key={b} type="button" className="kit-pill quiet" aria-pressed={b === slug} onClick={() => setSlug(b as BusinessSlug)}>
                {nameOf(b)}
              </button>
            ))}
          </div>
        ) : null}
        {problem ? (
          <p className="wf-board-portal-warn">
            {problem}{" "}
            <button type="button" className="kit-btn" onClick={() => void load()}>
              Try again
            </button>
          </p>
        ) : null}
        {noClientsHere ? (
          <p className="cl-empty">Clients are not set up for {nameOf(slug ?? "")}. This page lists property owners from the Workflow board, which only real-estate businesses have.</p>
        ) : !clients ? (
          problem ? null : <PageLoading />
        ) : clients.length === 0 ? (
          <p className="cl-empty">No owners yet. When you add a unit on the Workflow board, its owner appears here.</p>
        ) : (
          <>
            <input className="cl-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number, unit or tag" aria-label="Search clients" />
            <p className="cl-count">
              {shown.length} of {clients.length} owner{clients.length === 1 ? "" : "s"}
            </p>
            <ul className="cl-list">
              {shown.map((c) => {
                const isOpen = open === c.contactId;
                return (
                  <li key={c.contactId} className={isOpen ? "cl-row open" : "cl-row"}>
                    <button type="button" className="cl-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : c.contactId)}>
                      <span className="cl-name" dir="auto">
                        {c.name}
                      </span>
                      <span className="cl-phone">+{c.phone}</span>
                      <span className="cl-chips">
                        {c.units.map((u) => (
                          <span key={u.id} className={chipClass(u.chip)} title={u.reference}>
                            {u.chip}
                          </span>
                        ))}
                      </span>
                      <span className="cl-tagline">{c.tags.join(" · ")}</span>
                      <span className="cl-when">{ago(c.lastContactAt)}</span>
                    </button>
                    {isOpen && slug ? (
                      <div className="cl-detail">
                        <p>
                          <a href={`https://wa.me/${c.phone}`} target="_blank" rel="noreferrer noopener">
                            +{c.phone}
                          </a>
                          {c.email ? (
                            <>
                              {" · "}
                              <a href={`mailto:${c.email}`}>{c.email}</a>
                            </>
                          ) : null}
                          {" · "}
                          <a href={`/deck/customers?business=${encodeURIComponent(slug)}&contact=${encodeURIComponent(c.contactId)}`}>Chats and notes</a>
                        </p>
                        <ul className="cl-units">
                          {c.units.map((u) => (
                            <li key={u.id}>
                              <a href={cardHref(u.id)}>
                                {u.reference}
                                {u.community ? ` · ${u.community}` : ""}
                              </a>{" "}
                              <span className={chipClass(u.chip)}>{u.chip}</span>
                            </li>
                          ))}
                        </ul>
                        <TagEditor
                          tags={c.tags}
                          onSave={async (tags) => {
                            const r = await setPersonTags(slug, c.contactId, tags);
                            setClients((all) => all?.map((x) => (x.contactId === c.contactId ? { ...x, tags: r.tags } : x)) ?? all);
                            return r.tags;
                          }}
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
