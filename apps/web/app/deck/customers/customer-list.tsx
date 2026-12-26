"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BusinessSlug, CustomerFilter, CustomersPage as CustomerPage, CustomerRow } from "@nexus/shared";
import { confirmCustomer, getCustomers, markNotCustomer, readableError } from "@/lib/api";
import { CUSTOMER_CHIPS, sourceLabel, sourceTag } from "@/lib/chat-source";
import { ago as when } from "./history-cards";
import { followUpLine } from "@/lib/customers";
import { PageLoading, LoadFailed } from "@/app/kit/load-states";

/**
 * THE CUSTOMERS LIST (7 Dec 2026).
 *
 * The owner: "customer tab remove all unnecessary contact their make only
 * customer from bayut, meta, dubizle, came for outsource … be good for
 * everything like professional crm dont put any uneccessary things".
 *
 * Only real outside customers (the server decides who: packages/db
 * customers.ts), with chips for where they came from and how many each holds,
 * newest message first, a page at a time. A staff member's chats on their own
 * number that nothing explains wait in a strip until they say "Customer" or
 * "Not a customer". An admin also gets "Nobody's yet": customers no one holds.
 */
export function CustomerList({
  business,
  isOperator,
  search,
  reloadKey,
  onOpen,
}: {
  business: BusinessSlug;
  isOperator: boolean;
  search: string;
  /** Bumped by the page after something that changes the list (an erase). */
  reloadKey: number;
  onOpen: (row: CustomerRow) => void;
}) {
  // ?filter=to_confirm: Leads sends here for the chats waiting to be told customer or private (26 Dec 2026).
  const [filter, setFilter] = useState<CustomerFilter>(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("filter") === "to_confirm" ? "to_confirm" : "all"
  );
  const [data, setData] = useState<CustomerPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [more, setMore] = useState(false);
  const [rowError, setRowError] = useState<{ contactId: string; text: string } | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  /** Which view the rows on screen are: a failed load of ANOTHER view must not keep them. */
  const key = `${business}|${filter}|${search}`;
  const [loadedKey, setLoadedKey] = useState("");
  /** Only the newest request may write: a slow old one must not overwrite it. */
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setLoadError("");
    try {
      const page = await getCustomers(business, { filter, search });
      if (ticket !== latest.current) return;
      setData(page);
      setLoadedKey(`${business}|${filter}|${search}`);
      setLoadedAt(new Date());
    } catch (err) {
      if (ticket !== latest.current) return;
      setLoadError(readableError(err, "The customer list could not be loaded."));
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [business, filter, search]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  // A new business starts on All, and empty: never the last business's rows.
  useEffect(() => {
    setFilter("all");
    setData(null);
  }, [business]);

  async function showMore() {
    if (!data) return;
    setMore(true);
    try {
      const next = await getCustomers(business, { filter, search, offset: data.rows.length });
      setData({ ...next, rows: [...data.rows, ...next.rows] });
    } catch (err) {
      setLoadError(readableError(err, "More customers could not be loaded."));
    } finally {
      setMore(false);
    }
  }

  async function settle(row: CustomerRow, answer: "customer" | "not") {
    setActing(row.contactId);
    setRowError(null);
    try {
      if (answer === "customer") await confirmCustomer(business, row.contactId);
      else await markNotCustomer(business, row.contactId);
      await load();
    } catch (err) {
      setRowError({ contactId: row.contactId, text: readableError(err, "That could not be saved.") });
    } finally {
      setActing(null);
    }
  }

  if (!data || (loadError && loadedKey !== key)) {
    if (loadError) return <LoadFailed reason={loadError} onRetry={() => void load()} />;
    return <PageLoading />;
  }

  const counts = data.counts;
  const confirming = filter === "to_confirm";
  const shown = data.rows.length;

  return (
    <section className="cu-list" aria-busy={loading}>
      {loadError ? (
        <p className="cu-refresh" role="status">
          Couldn't refresh — showing what loaded{loadedAt ? ` at ${clock(loadedAt)}` : ""}.{" "}
          <button type="button" onClick={() => void load()}>
            Try again
          </button>
        </p>
      ) : null}

      {!isOperator && data.toConfirm > 0 && !confirming ? (
        <button type="button" className="cu-confirm-strip" onClick={() => setFilter("to_confirm")}>
          {data.toConfirm} {data.toConfirm === 1 ? "chat" : "chats"} on your number to confirm · Review
        </button>
      ) : null}

      <div className="cu-chips" role="tablist" aria-label="Where they came from">
        <Chip active={filter === "all"} onClick={() => setFilter("all")} label="All" count={counts.all} />
        {CUSTOMER_CHIPS.filter((chip) => counts[chip.chip] > 0 || filter === chip.chip).map((chip) => (
          <Chip
            key={chip.chip}
            active={filter === chip.chip}
            onClick={() => setFilter(chip.chip)}
            label={chip.label}
            count={counts[chip.chip]}
          />
        ))}
        {isOperator && (data.nobodys || filter === "nobodys") ? (
          <Chip active={filter === "nobodys"} onClick={() => setFilter("nobodys")} label="Nobody's yet" count={data.nobodys ?? 0} />
        ) : null}
        {isOperator && (data.toConfirm > 0 || confirming) ? (
          <Chip active={confirming} onClick={() => setFilter("to_confirm")} label="To confirm" count={data.toConfirm} />
        ) : null}
        {confirming && !isOperator ? (
          <Chip active onClick={() => setFilter("all")} label="To confirm" count={data.toConfirm} />
        ) : null}
      </div>

      {confirming ? (
        <p className="cu-note">
          These people wrote to a staff member's own number and nothing says how they found you. Say which are customers;
          the rest stay out of your list.
        </p>
      ) : null}

      {shown === 0 ? (
        <p className="cu-note">
          {search
            ? "Nobody matches that."
            : confirming
              ? "Nothing waiting to be confirmed."
              : "No customers here yet. Someone who writes from Bayut, an ad, a campaign or a link appears here."}
        </p>
      ) : (
        <ul className="cu-rows">
          {data.rows.map((row) => (
            <li key={row.contactId} className="cu-row">
              <button type="button" className="cu-row-main" onClick={() => onOpen(row)}>
                <span className="cu-row-name" dir="auto">
                  {row.name ?? (row.waId ? `+${row.waId}` : "Customer")}
                </span>
                <span className={`cu-src cu-src-${row.chip}`}>{sourceTag(row.source) ?? sourceLabel(row.source.kind)}</span>
                {row.tags.map((tag) => (
                  <span key={tag} className="cu-tag">
                    {tag}
                  </span>
                ))}
                {row.nextFollowUpAt ? <FollowUp due={followUpLine(row.nextFollowUpAt)} /> : null}
                <span className="cu-when">{when(row.lastMessageAt)}</span>
              </button>
              {confirming ? (
                <span className="cu-row-actions">
                  <button type="button" className="kit-btn" disabled={acting === row.contactId} onClick={() => void settle(row, "customer")}>
                    Customer
                  </button>
                  <button
                    type="button"
                    className="kit-btn quiet"
                    disabled={acting === row.contactId}
                    onClick={() => void settle(row, "not")}
                  >
                    Not a customer
                  </button>
                </span>
              ) : null}
              {rowError?.contactId === row.contactId ? <p className="cu-err">{rowError.text}</p> : null}
            </li>
          ))}
        </ul>
      )}

      {data.total > shown ? (
        <p className="cu-more-line">
          Showing {shown} of {data.total} ·{" "}
          <button type="button" disabled={more} onClick={() => void showMore()}>
            {more ? "Loading…" : "Show more"}
          </button>
        </p>
      ) : null}
    </section>
  );
}

function FollowUp({ due }: { due: { text: string; late: boolean } }) {
  return <span className={`cu-due${due.late ? " late" : ""}`}>{due.text}</span>;
}

function Chip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button type="button" role="tab" aria-selected={active} className={`cu-chip${active ? " on" : ""}`} onClick={onClick}>
      {label} <span className="cu-chip-n">{count}</span>
    </button>
  );
}

function clock(at: Date): string {
  return at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" });
}
