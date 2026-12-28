"use client";

import { useEffect, useState } from "react";
import {
  connectAiNumber,
  disconnectAiNumber,
  getAiNumbers,
  pauseAiNumber,
  readableError,
  type AiNumber,
} from "@/lib/api";
import { TENANTS } from "@/lib/tenants";
import { launchWhatsAppSignup, SignupStopped } from "@/lib/whatsapp-signup";
import { phone } from "../staff-activity/words";

/**
 * The WhatsApp number each business's AI answers on (28 Dec 2026). Not a staff
 * member's: the AI stays out of those, so a business needs one of its own before
 * any customer can reach its AI.
 */
export function AiNumbers({ only }: { only?: string | null }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof getAiNumbers>> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = () =>
    getAiNumbers()
      .then(setData)
      .catch((err) => setError(readableError(err)));
  useEffect(() => void load(), []);

  async function run(business: string, work: () => Promise<unknown>, failed: string) {
    setBusy(business);
    setError("");
    setAsking(null);
    try {
      await work();
      await load();
    } catch (err) {
      setError(err instanceof SignupStopped ? err.message : readableError(err, failed));
    } finally {
      setBusy(null);
    }
  }

  // The person finishes Meta's own window themself; nothing is saved until they do.
  function connect(business: string, label: string) {
    const signup = data?.signup;
    return (
      <button
        type="button"
        className="btn small"
        disabled={busy !== null || !signup?.configured}
        onClick={() => {
          if (!signup) return;
          void run(business, async () => connectAiNumber(business, await launchWhatsAppSignup(signup)), "That number could not be connected.");
        }}
      >
        {busy === business ? "Connecting\u2026" : label}
      </button>
    );
  }

  return (
    <section className="mb" aria-labelledby="ain-head">
      <h2 className="act-sub-head" id="ain-head">
        AI WhatsApp numbers
      </h2>
      <p className="mb-lede">
        The number customers write to when the AI should answer. Use one that no staff member has connected, in the
        WhatsApp Business app on a phone. It keeps working on that phone. When somebody answers a customer from the phone,
        the AI leaves that customer alone for 24 hours. When somebody answers in the Nexus inbox, the chat is theirs
        until they switch it back to AI on there.
      </p>
      <div className="mb-list">
        {TENANTS.filter((t) => !only || t.slug === only).map((t) => {
          const line = data?.numbers.find((n) => n.business === t.slug);
          return (
            <div className="mb-row" key={t.slug}>
              <div className="mb-biz">{t.name}</div>
              <div className="mb-state">{data ? <Standing line={line} /> : "Checking\u2026"}</div>
              <div className="ain-do">
                {!data ? null : line ? (
                  <>
                    {line.problem ? (
                      connect(t.slug, "Connect again")
                    ) : (
                      <button
                        type="button"
                        className="btn small"
                        disabled={busy !== null}
                        onClick={() => void run(t.slug, () => pauseAiNumber(t.slug, !line.paused), "That did not go through. Please try again.")}
                      >
                        {line.paused ? "Resume the AI" : "Pause the AI"}
                      </button>
                    )}
                    <button type="button" className="btn ghost small" disabled={busy !== null} onClick={() => setAsking(asking === t.slug ? null : t.slug)}>
                      Disconnect
                    </button>
                  </>
                ) : (
                  connect(t.slug, "Connect a number")
                )}
              </div>
              {asking === t.slug ? (
                <div className="mb-form">
                  <p className="mb-help">
                    The AI stops answering on this number and new messages to it no longer reach Nexus. The chats already
                    here stay.
                  </p>
                  <div className="mb-fields">
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => void run(t.slug, () => disconnectAiNumber(t.slug), "That number could not be disconnected.")}
                    >
                      Disconnect this number
                    </button>
                    <button type="button" className="btn ghost small" onClick={() => setAsking(null)}>
                      Keep it
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {error ? (
        <p className="mb-err" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function Standing({ line }: { line?: AiNumber }) {
  if (!line) return <>No number yet, so customers cannot reach this AI.</>;
  return (
    <>
      <b>{line.number ? phone(line.number) : "Connected"}</b>
      {line.problem ? (
        <span className="bad"> · {line.problem}</span>
      ) : line.paused ? (
        " · paused. Messages are kept, and the AI answers nobody."
      ) : !line.agentOn ? (
        <span className="bad"> · connected, but this business's agent is switched off</span>
      ) : (
        <span className="ok"> · the AI is answering</span>
      )}
    </>
  );
}
