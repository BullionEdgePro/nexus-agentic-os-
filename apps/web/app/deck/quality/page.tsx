"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BusinessTabs, usePageBusiness } from "@/lib/business-tabs";
import type { BusinessSlug } from "@nexus/shared";
import {
  getQuality,
  refreshQuality,
  askCopilot,
  getCopilotCapabilities,
  type QualityDay,
  type QualitySummary,
  type CopilotAnswer,
  type EscalationHotspot, readableError } from "@/lib/api";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { BrainSection } from "./brain-section";
import { BarChart, NumberTile } from "../../kit";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "./quality.css";
import { PageLoading, LoadFailed } from "@/app/kit/load-states";
import "../../kit/load-states.css";
import { PageHead } from "@/app/kit/page-head";

/**
 * How well the agent is actually doing.
 *
 * Nothing on this page is the AI's opinion of itself. Every number is a human
 * action the system already recorded — someone took a conversation over, someone
 * replied straight after the agent, or nobody intervened. That is the difference
 * between measuring quality and measuring confidence, and it is the reason this
 * page can be trusted when it says something is going wrong.
 */
export default function QualityPage() {
  const { business, ready, setBusiness } = usePageBusiness("zipicka");
  const [trend, setTrend] = useState<QualityDay[]>([]);
  const [summary, setSummary] = useState<QualitySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /**
   * A LOAD that failed, kept apart from an ACTION that failed.
   *
   * The render below refuses to draw anything when this is set, because the
   * alternative is the previous business's numbers under the new one's name.
   * An action failure — a recompute, a send, a save — must NOT do that: the
   * screen it happened on is still correct, and blanking it would lose the
   * context the message is about.
   */
  const [loadError, setLoadError] = useState("");
  const [question, setQuestion] = useState("");
  // WHAT IT CAN ACTUALLY ANSWER.
  //
  // This box refuses anything it cannot answer from real data, which is the
  // right behaviour and reads as a broken feature if you never knew what to
  // ask. The list comes from the server, derived from the same questions the
  // router matches against, so the screen cannot advertise something the
  // answerer would then decline.
  const [canAnswer, setCanAnswer] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const [reply, setReply] = useState<CopilotAnswer | null>(null);
  const [hotspots, setHotspots] = useState<EscalationHotspot[]>([]);

  // The business last asked for: an answer for one the owner has since left is dropped.
  const asked = useRef<string>("");
  const load = useCallback(async (slug: BusinessSlug) => {
    asked.current = slug;
    setLoading(true);
    setError("");
    setLoadError("");
    try {
      const data = await getQuality(slug, 30);
      if (asked.current !== slug) return;
      setTrend(data.trend);
      setSummary(data.summary);
      setHotspots(data.hotspots ?? []);
    } catch (err) {
      if (asked.current !== slug) return;
      setLoadError(readableError(err));
    } finally {
      if (asked.current === slug) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    void load(business);
    setReply(null);
  }, [ready, business, load]);

  useEffect(() => {
    if (!ready) return;
    getCopilotCapabilities(business)
      .then((data) => setCanAnswer(data.capabilities))
      // Failing soft is right here and only because of what is lost: the box
      // still works, it just stops advertising. There is no claim to get wrong.
      .catch(() => setCanAnswer([]));
  }, [ready, business]);

  async function handleRefresh() {
    setBusy(true);
    setError("");
    try {
      await refreshQuality();
      await load(business);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAsk(event: React.FormEvent) {
    event.preventDefault();
    if (!question.trim()) return;
    setAsking(true);
    setReply(null);
    try {
      setReply(await askCopilot(business, question.trim()));
    } catch (err) {
      setError(readableError(err));
    } finally {
      setAsking(false);
    }
  }

  const hasTraffic = (summary?.aiAnswered ?? 0) > 0;

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root">

        <PageHead
          title="Agent quality"
          about={
            <>
              Measured by what people did, not by what the agent thought of its own answers. A
              conversation counts as escalated when a human joined it, and contained when nobody had to.
            </>
          }
        />

        <BusinessTabs
          value={business}
          onChange={(slug) => {
            // These screens are meaningless without one business chosen, so they
            // hold a plain BusinessSlug and never render the All tab. The guard
            // says that rather than casting the empty case away.
            if (slug) setBusiness(slug);
          }}
          includeAll={false}
        />

        {loadError ? (
          /*
           * WHEN THE LOAD FAILS, NOTHING BELOW IS DRAWN.
           *
           * This line used to appear ABOVE the data, and the data was
           * whatever the last successful load had put in state. Switch
           * business, have the request fail, and this page showed the
           * PREVIOUS business's numbers under the new one's name — one
           * tenant's figures attributed to another, arriving through the
           * UI rather than the database that spent a whole feature
           * preventing exactly that.
           *
           * Clearing the data instead would have been worse: the page
           * would fall through to its empty state and say "nothing to
           * report" when the truth is "nobody could ask". Those are the
           * two silences the operators panel was fixed for this morning.
           */
          <LoadFailed reason={loadError} onRetry={() => void load(business)} />
        ) : null}

        {loadError ? null : loading ? (
          <PageLoading />
        ) : !hasTraffic ? (
          <div className="act-empty">
            <strong>No conversations to measure.</strong>
            <br />
            This business has not handled any customer messages in the last 30 days, so there is no
            quality to report — which is different from perfect quality.
            <br />
            <button className="q-refresh" onClick={handleRefresh} disabled={busy}>
              {busy ? "Recomputing…" : "Recompute now"}
            </button>
          </div>
        ) : (
          <>
            {/* The colour on each tile's top edge is the reading of the figure —
                good, worth watching, bad — so a rate that needs attention is
                visible before the digits are parsed. */}
            <section className="kit-tiles q-tiles">
              <NumberTile
                label="Handled without a human"
                value={pct(summary?.containmentRate)}
                note={`${summary?.aiAnswered ?? 0} conversations the agent answered`}
                edge={EDGE[toneFor(summary?.containmentRate, 0.7, 0.5)]}
              />
              <NumberTile
                label="A human had to join"
                value={pct(summary?.escalationRate)}
                note={`${summary?.escalated ?? 0} escalated`}
                edge={EDGE[toneFor(summary?.escalationRate, 0.3, 0.5, true)]}
              />
              <NumberTile
                label="Answered then corrected"
                value={String(summary?.corrections ?? 0)}
                note="a person replied directly after the agent"
              />
              <NumberTile
                label="Output tokens"
                value={compact(summary?.outputTokens ?? 0)}
                note="over the window — quality is never read without cost"
              />
            </section>

            <h2 className="act-sub-head">Daily</h2>
            {/* An in-progress day is drawn marked and says so, so it never reads
                as a collapse in volume. */}
            <BarChart
              ariaLabel="Conversations per day, escalated portion shaded"
              partLabel="escalated"
              bars={trend.map((day) => ({
                label: day.day.slice(5),
                value: day.conversations,
                part: day.escalated,
                partial: !day.isComplete,
              }))}
            />
            <p className="q-legend">
              <span className="q-key q-key-ai" /> handled by the agent
              <span className="q-key q-key-esc" /> a human joined
              <span className="q-partial-note">Today is still in progress and counts only so far.</span>
            </p>

            <button className="q-refresh" onClick={handleRefresh} disabled={busy}>
              {busy ? "Recomputing…" : "Recompute now"}
            </button>
          </>
        )}

        {hotspots.length > 0 ? (
          <>
            <h2 className="act-sub-head">What reaches a person most</h2>
            <div className="kit-table-wrap">
              <table className="kit-table">
                <thead>
                  <tr>
                    <th>Kind of enquiry</th>
                    <th>Conversations</th>
                    <th>Reached a person</th>
                    <th>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {hotspots.map((spot) => (
                    <tr key={spot.intent}>
                      <td>{spot.intent}</td>
                      <td>{spot.conversations}</td>
                      <td className={spot.escalated ? "" : "act-zero"}>{spot.escalated}</td>
                      <td>{Math.round(spot.escalationRate * 100)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Framed as a ranking, not a verdict. Some enquiries should reach
                a person every time — a live dispute at a law firm ought to, and
                an agent that stopped escalating them would be worse. */}
            <p className="q-hotspot-note">
              A high share is not automatically a fault — some enquiries should reach a person. But
              where it looks wrong, the usual cause is that the agent has nothing to answer from.{" "}
              <a href="/deck/knowledge">Check what it knows</a>.
            </p>
          </>
        ) : null}

        <section className="q-ask">
          <h2 className="act-sub-head">Ask about this business</h2>
          {canAnswer.length > 0 ? (
            <div className="q-can">
              <span>It can answer:</span>
              <ul>
                {canAnswer.map((what) => (
                  /* Clickable, because the shortest path from "what can I ask"
                     to an answer is not retyping the sentence. */
                  <li key={what}>
                    <button type="button" onClick={() => setQuestion(what)}>
                      {what}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <form onSubmit={handleAsk}>
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="How often did a human have to step in last month?"
              maxLength={500}
              aria-label="Ask a question about this business"
            />
            <button type="submit" disabled={asking || !question.trim()}>
              {asking ? "Thinking…" : "Ask"}
            </button>
          </form>

          {reply ? (
            <div className={`q-reply${reply.matched ? "" : " unmatched"}`}>
              <p className="q-answer">{reply.answer}</p>
              {reply.rows.length > 0 ? (
                <div className="kit-table-wrap q-reply-table">
                  <table className="kit-table">
                    <thead>
                      <tr>
                        {Object.keys(reply.rows[0]).map((key) => (
                          <th key={key}>{humanise(key)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {reply.rows.map((row, index) => (
                        <tr key={index}>
                          {Object.values(row).map((value, cell) => (
                            <td key={cell} className={value == null ? "act-zero" : ""}>
                              {value ?? "—"}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {/* Saying what we understood lets the reader catch a
                  misinterpretation, rather than trusting a number answering a
                  question they did not ask. */}
              {reply.matched ? (
                <p className="q-understood">Answered as: {reply.understood.toLowerCase()}</p>
              ) : null}
            </div>
          ) : null}

          <p className="q-ask-note">
            Questions are matched to a fixed set of reviewed queries — the model never writes
            database queries of its own, so it cannot reach another business&apos;s data or invent a
            figure. If nothing matches, it says so instead of guessing.
          </p>
        </section>

        <p className="act-caveat">
          <strong>What these numbers are not.</strong> Escalation is a signal, not a verdict — some
          conversations should reach a person, and an agent that never escalates is more likely
          avoiding handoffs than solving problems. Read it alongside cost: an agent that escalates
          less because it writes longer answers is not better, only more expensive. And messages an
          employee sends from their own phone are invisible here, so a conversation resolved that
          way looks contained.
        </p>

        {/* The platform-wide version of everything above, from the same
            conversation_metrics rows and the same hourly job. Placed last
            because a business's own numbers are what an operator came for. */}
        <BrainSection />
      </div>
    </div>
  );
}

/** A reading's colour on its tile's top edge: the video's green, mustard and terracotta. */
const EDGE = { good: "forest", warn: "mustard", bad: "terra", plain: undefined } as const;

/** Null means "nothing to divide", which must not render as 0%. */
function pct(rate: number | null | undefined): string {
  if (rate == null) return "—";
  return `${Math.round(rate * 100)}%`;
}

function toneFor(
  rate: number | null | undefined,
  good: number,
  bad: number,
  inverted = false
): "good" | "warn" | "bad" | "plain" {
  if (rate == null) return "plain";
  const value = inverted ? 1 - rate : rate;
  const goodAt = inverted ? 1 - good : good;
  const badAt = inverted ? 1 - bad : bad;
  if (value >= goodAt) return "good";
  if (value <= badAt) return "bad";
  return "warn";
}

function humanise(key: string): string {
  return key.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
}

function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}
