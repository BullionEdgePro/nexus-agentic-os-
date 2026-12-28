"use client";

import { useEffect, useState } from "react";
import { getChannels, readableError, type ChannelStatus } from "@/lib/api";
import { AiNumbers } from "./ai-numbers";
import { BusinessMailboxes } from "./business-mailboxes";
import { useFocusBusiness } from "@/lib/focus-business";
import { fontVariables } from "@/lib/fonts";
import "../deck.css";
import "../activity/activity.css";
import "./channels.css";
import { PageLoading } from "@/app/kit/load-states";
import "../../kit/load-states.css";
import { PageHead } from "@/app/kit/page-head";

/**
 * Where every messaging channel stands — the honest map of the multi-channel inbox.
 *
 * The point of this screen is to never lie about what is connected. A channel is
 * LIVE (it carries messages now), NEEDS SETUP (the code is here, waiting on
 * credentials the owner adds), or AWAITING META (waiting on an approval no code
 * can hurry). Each card says exactly what it would take to switch a channel on,
 * so "we support SMS" is never a promise the send button then breaks.
 */

const STATE_LABEL: Record<ChannelStatus["state"], string> = {
  live: "Live",
  "needs-setup": "Needs setup",
  "awaiting-approval": "Awaiting Meta",
};

const CHANNEL_GLYPH: Record<string, string> = {
  whatsapp: "💬",
  email: "✉️",
  sms: "📱",
  phone: "📞",
  instagram: "📷",
  facebook: "📘",
};

export default function ChannelsPage() {
  const [channels, setChannels] = useState<ChannelStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // The business the side menu is on (20 Dec 2026): its standing and its mailbox
  // only. None (All businesses): the whole platform, as before.
  const picked = useFocusBusiness(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    getChannels(picked)
      .then((data) => live && setChannels(data.channels))
      .catch((err) => live && setError(readableError(err)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [picked]);

  const liveCount = channels.filter((c) => c.state === "live").length;

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root">
        <PageHead
          title="Channels"
          about={
            <>
              The ways a customer can reach a business, and where each one stands. Nothing here
              claims to be connected that is not — a channel goes live the moment its setup is done,
              and says exactly what that setup is until then.
            </>
          }
        />

        {error ? <p className="act-msg">{error}</p> : null}

        {loading ? (
          <PageLoading />
        ) : (
          <>
            <p className="ch-count">
              {liveCount} of {channels.length} channels live.
            </p>
            <div className="ch-list">
              {channels.map((ch) => (
                <article className={`ch-card ch-${ch.state}`} key={ch.channel}>
                  <div className="ch-top">
                    <span className="ch-glyph" aria-hidden="true">
                      {CHANNEL_GLYPH[ch.channel] ?? "•"}
                    </span>
                    <h2 className="ch-name">{ch.label}</h2>
                    <span className={`ch-pill ch-pill-${ch.state}`}>{STATE_LABEL[ch.state]}</span>
                  </div>
                  <p className="ch-summary">{ch.summary}</p>
                  {ch.requirements.length ? (
                    <ul className="ch-reqs">
                      {ch.requirements.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="ch-ready">Nothing else needed — this channel is carrying messages.</p>
                  )}
                </article>
              ))}
            </div>

            <AiNumbers only={picked} />
            <BusinessMailboxes only={picked} />

            <section className="ch-note">
              <h2 className="act-sub-head">What each state means</h2>
              <ul>
                <li>
                  <strong>Live</strong> — messages send and receive on this channel right now.
                </li>
                <li>
                  <strong>Needs setup</strong> — the channel is built into the platform; it turns
                  on the moment its credentials are added. For SMS and phone that is a Twilio
                  account (a paid provider); for email, a connected Gmail.
                </li>
                <li>
                  <strong>Awaiting Meta</strong> — Instagram messaging needs Meta&apos;s App Review,
                  the same wall as WhatsApp. It is added to the review once the WhatsApp submission
                  clears, because Meta does not allow editing a submission mid-review.
                </li>
              </ul>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
