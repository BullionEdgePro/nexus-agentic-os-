import type { AiAgentKey, AiAgentState } from "@nexus/shared";

/** One line drawing per agent, on a 24 by 24 grid; the same one on the stage, in the names, cards and feed. */
const PATHS: Record<AiAgentKey, string[]> = {
  chat: ["M4 5.5h16v10h-9.5L6.5 19v-3.5H4z", "M8 9h8M8 12h5"],
  judge: ["M12 3.5 19 6v5.4c0 4.4-2.8 7.4-7 9.1-4.2-1.7-7-4.7-7-9.1V6z", "m8.7 12 2.4 2.4 4.3-4.8"],
  memory: ["M6.5 4H18v16H7.5A1.5 1.5 0 0 1 6 18.5v-14z", "M6 17h12", "M10 4v7l2.2-1.7 2.3 1.7V4"],
  scorer: ["M4.6 16.8a8 8 0 1 1 14.8 0", "m12 14.4 3.8-5", "M7 16.8h10"],
  assigner: ["M4 12h3.5c4 0 3-5.5 7-5.5H19M7.5 12c4 0 3 5.5 7 5.5H19", "m16.8 4.2 2.4 2.3-2.4 2.3M16.8 15.2l2.4 2.3-2.4 2.3"],
  desk: ["M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.2h8A1.5 1.5 0 0 1 20.5 9.2v8.3A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z", "M8 13.3h7.4m-2.6-2.6 2.6 2.6-2.6 2.6"],
  reader: ["M7 3.5h6.8L17.5 7.3V20.5H7z", "M13.8 3.5v3.8h3.7", "M3.5 13h17", "M10 16.7h4.6"],
  followups: ["M12.5 5.2a7.6 7.6 0 1 1-7.3 5.5", "M12.5 8.8v4.3l3 1.9", "m3 8.2 2.2 2.6L8 8.7"],
  bayut: ["M4.5 20V9.3L10.7 4.7l6.2 4.6v2", "M8.8 20v-5.2h3.8V20z", "M20.6 15.2a3.7 3.7 0 1 0 .3 3M21 12.9v2.5h-2.5"],
  knowledge: ["M12 6.6C10 5.1 7 4.6 4 5v13c3-.4 6 .1 8 1.6 2-1.5 5-2 8-1.6V5c-3-.4-6 .1-8 1.6z", "M12 6.6v13"],
  learning: ["m12 5 9.5 4.5L12 14 2.5 9.5z", "M6.5 11.6v4.6c1.6 1.3 3.4 1.9 5.5 1.9s3.9-.6 5.5-1.9v-4.6", "M21.5 9.5v5.3"],
  watchtower: ["M2.6 12S6 5.9 12 5.9 21.4 12 21.4 12 18 18.1 12 18.1 2.6 12 2.6 12z", "M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z"],
  guard: ["M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z", "M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z"],
  forecaster: ["M3.5 17 8 12.2l3.4 2.9 3.8-4.6", "m16.6 8.8 1-1.2M19.2 5.7l1-1.2", "M3.5 20.5h17"],
  replies: ["M20 10.2V6.5A1.5 1.5 0 0 0 18.5 5h-13A1.5 1.5 0 0 0 4 6.5v12.7l3.4-3H10", "m13 19.6.6-2.8 5-5 2.2 2.2-5 5z"],
  writer: ["M4 10v4h3l8.5 4.6V5.4L7 10z", "M18.5 9.4a3.7 3.7 0 0 1 0 5.2", "m8 14.4 1.2 4.4h2.3l-1-3"],
  lister: ["M3.8 11.6 12 4.8l8.2 6.8", "M6 10.2V19.5h12v-9.3", "M9.3 13.4h5.4M9.3 16.3h3.6"],
  analyst: ["M10.6 4.2a6.4 6.4 0 1 0 0 12.8 6.4 6.4 0 0 0 0-12.8z", "m15.3 15.3 4.9 4.9", "M8 12.7v-1.6M10.6 12.7V8.4M13.2 12.7V10"],
  guide: ["M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z", "m15.4 8.6-2 4.8-4.8 2 2-4.8z"],
};

/** The drawing's strokes alone, for inside another drawing (the stage). */
export function AgentStrokes({ agent }: { agent: AiAgentKey }) {
  return (
    <>
      {PATHS[agent].map((d) => (
        <path key={d} d={d} />
      ))}
    </>
  );
}

export function AgentIcon({ agent, size = 20 }: { agent: AiAgentKey; size?: number }) {
  return (
    <svg className="ait-ico" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <AgentStrokes agent={agent} />
    </svg>
  );
}

/** Each state has its own shape as well as its colour, and is always written out beside it. */
export function StateMark({ state }: { state: AiAgentState }) {
  return (
    <svg className={`ait-mark is-${state}`} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      {state === "working" ? <circle cx="6" cy="6" r="4" fill="currentColor" /> : null}
      {state === "ready" ? <circle cx="6" cy="6" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.8" /> : null}
      {state === "waiting" ? (
        <path d="M2.5 1.5h7M2.5 10.5h7M3.4 1.5c0 2.6 2 3 2.6 4.5.6-1.5 2.6-1.9 2.6-4.5M3.4 10.5c0-2.6 2-3 2.6-4.5.6 1.5 2.6 1.9 2.6 4.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      ) : null}
      {state === "off" ? <path d="M2 6h8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /> : null}
      {state === "trouble" ? <path d="M6 1.2 11.2 10.6H.8zM6 4.6v2.8M6 8.9v.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" /> : null}
    </svg>
  );
}

/** Passed, failed, or could not be checked. */
export function CheckMark({ ok }: { ok: boolean | null }) {
  return (
    <svg className={`ait-check is-${ok === null ? "unknown" : ok ? "ok" : "bad"}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d={ok === null ? "M4 8h8" : ok ? "m3.5 8.4 3 3 6-6.6" : "m4.4 4.4 7.2 7.2M11.6 4.4l-7.2 7.2"} />
    </svg>
  );
}
