"use client";

import { fontVariables } from "@/lib/fonts";
import { NEXUS_VERSION, RELEASES } from "@/lib/whats-new";
import { PageHead } from "@/app/kit/page-head";
import "../deck.css";
import "../activity/activity.css";
import "./whats-new.css";

/**
 * What changed in Nexus (17 Dec 2026): the changelog the side menu's foot
 * links to, newest first. The list itself is lib/whats-new.ts.
 */
export default function WhatsNewPage() {
  const day = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Dubai" });
  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root">
        <PageHead title="What's new" about={<p>Every change to Nexus, newest first. You are on version {NEXUS_VERSION}.</p>} />
        <ol className="wn-list">
          {RELEASES.map((r, i) => (
            <li key={r.date} className="wn-release">
              <div className="wn-when">
                <time dateTime={r.date}>{day(r.date)}</time>
                {i === 0 ? <span className="wn-latest">Latest</span> : null}
              </div>
              <div className="wn-body">
                <h2>{r.title}</h2>
                <ul>
                  {r.points.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
