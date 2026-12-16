"use client";

import { useEffect, useState } from "react";

/**
 * The proposal page's calls (16 Dec 2026): the view beacon (link previews run
 * no script, so they are never a view), "I'm interested" per unit, and the
 * browser's own Save as PDF.
 */

export function ProposalBeacon({ token, apiUrl }: { token: string; apiUrl: string }) {
  useEffect(() => {
    void fetch(`${apiUrl}/proposals/${token}/view`, { method: "POST", keepalive: true }).catch(() => undefined);
  }, [token, apiUrl]);
  return null;
}

export function UnitInterest(props: {
  token: string;
  apiUrl: string;
  unitId: string;
  already: boolean;
  label: string;
  thanks: string;
  failed: string;
}) {
  const [state, setState] = useState<"idle" | "sending" | "done" | "failed">(props.already ? "done" : "idle");
  if (state === "done") {
    return (
      <p className="proposal-thanks" role="status">
        {props.thanks}
      </p>
    );
  }
  return (
    <>
      <button
        type="button"
        className="proposal-button"
        disabled={state === "sending"}
        onClick={() => {
          setState("sending");
          fetch(`${props.apiUrl}/proposals/${props.token}/interest/${props.unitId}`, { method: "POST" })
            .then((res) => setState(res.ok ? "done" : "failed"))
            .catch(() => setState("failed"));
        }}
      >
        {props.label}
      </button>
      {state === "failed" ? (
        <p className="proposal-note" role="status">
          {props.failed}
        </p>
      ) : null}
    </>
  );
}

export function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" className="proposal-button quiet proposal-no-print" onClick={() => window.print()}>
      {label}
    </button>
  );
}
