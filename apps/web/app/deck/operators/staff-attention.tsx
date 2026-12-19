"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AttentionItem, AttentionList, BusinessSlug } from "@nexus/shared";
import { getAttention, readableError, snoozeConversation } from "@/lib/api";
import { ATTENTION_EVENT, attentionAction, attentionLine, staffSnoozeTimes } from "@/lib/attention";
import { CUSTOMER_CHIPS } from "@/lib/chat-source";
import { PageLoading, LoadFailed } from "@/app/kit/load-states";

/**
 * NEEDS ATTENTION FOR STAFF (7 Dec 2026, piece 2).
 *
 * The signed-in staff member's own list, computed live by the API: new
 * customers nobody has answered, customers waiting on them, follow-ups due,
 * viewings soon, unit problems, people tagged Urgent or To do. Each item has
 * one button that goes where the work is; a chat can also be snoozed.
 *
 * Re-read every two minutes, and after a snooze. A failed first load shows the
 * error alone; a failed refresh keeps what loaded and says when it was.
 */

const CLOCK = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Dubai",
});

const chipLabel = (chip: string) => CUSTOMER_CHIPS.find((c) => c.chip === chip)?.label ?? chip;

export function StaffAttention({ business }: { business: BusinessSlug }) {
  const [data, setData] = useState<AttentionList | null>(null);
  const [loadError, setLoadError] = useState("");
  /** Which business the items on screen belong to: a failed load of ANOTHER must not keep them. */
  const key = business;
  const [loadedKey, setLoadedKey] = useState("");
  /** Only the newest request may write: a slow old one must not overwrite it. */
  const latest = useRef(0);
  const [snoozeOpen, setSnoozeOpen] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoadError("");
    try {
      const list = await getAttention(business);
      if (ticket !== latest.current) return;
      setData(list);
      setLoadedKey(business);
      window.dispatchEvent(new CustomEvent(ATTENTION_EVENT, { detail: list.total }));
    } catch (err) {
      if (ticket !== latest.current) return;
      setLoadError(readableError(err, "Your list could not be loaded."));
    }
  }, [business]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 120_000); // every two minutes
    return () => clearInterval(timer);
  }, [load]);

  async function snooze(item: AttentionItem, until: Date) {
    if (!item.conversationId) return;
    const rowKey = `${item.kind}:${item.id}`;
    setSnoozeOpen(null);
    setActing(rowKey);
    setRowError(null);
    try {
      await snoozeConversation(item.conversationId, until.toISOString());
      await load();
    } catch (err) {
      setRowError({ id: rowKey, text: readableError(err, "That chat could not be snoozed.") });
    } finally {
      setActing(null);
    }
  }

  if (!data || loadedKey !== key) {
    if (loadError) return <LoadFailed reason={loadError} onRetry={() => void load()} />;
    return <PageLoading />;
  }

  const checked = CLOCK.format(new Date(data.checkedAt));

  return (
    <section className="sa-root" aria-label="Your list">
      {loadError ? (
        <p className="sa-stale" role="status">
          Couldn't refresh — showing what loaded at {checked}.{" "}
          <button type="button" className="sa-link" onClick={() => void load()}>
            Try again
          </button>
        </p>
      ) : null}

      {data.items.length === 0 ? (
        <p className="sa-empty">Nothing needs you right now · checked {CLOCK.format(new Date(data.checkedAt))}</p>
      ) : (
        <ul className="sa-list">
          {data.items.map((item) => {
            const rowKey = `${item.kind}:${item.id}`;
            const action = attentionAction(item, business);
            const line = attentionLine(item);
            const snoozable = item.kind === "new_customer" || item.kind === "waiting";
            return (
              <li key={rowKey} className="sa-row">
                <div className="sa-main">
                  <p className="sa-name">
                    <span dir="auto">{item.name}</span>
                    {item.chip ? <span className={`cu-src cu-src-${item.chip}`}>{chipLabel(item.chip)}</span> : null}
                  </p>
                  <p className={line.late ? "sa-line late" : "sa-line"}>{line.text}</p>
                  {rowError?.id === rowKey ? (
                    <p className="sa-row-error" role="alert">
                      {rowError.text}
                    </p>
                  ) : null}
                </div>
                <div className="sa-actions">
                  <a className="kit-btn" href={action.href}>
                    {action.label}
                  </a>
                  {snoozable && item.conversationId ? (
                    <div className="sa-snooze">
                      <button
                        type="button"
                        className="sa-link"
                        aria-expanded={snoozeOpen === rowKey}
                        disabled={acting === rowKey}
                        onClick={() => setSnoozeOpen(snoozeOpen === rowKey ? null : rowKey)}
                      >
                        Snooze ▾
                      </button>
                      {snoozeOpen === rowKey ? (
                        <div className="sa-snooze-pop" role="menu" aria-label="Snooze until">
                          {staffSnoozeTimes().map((t) => (
                            <button
                              key={t.label}
                              type="button"
                              role="menuitem"
                              onClick={() => void snooze(item, t.until)}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {data.total > data.items.length ? (
        <p className="sa-more">
          Showing {data.items.length} of {data.total}
        </p>
      ) : null}
    </section>
  );
}
