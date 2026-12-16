"use client";

import { useEffect, useRef, useState } from "react";
import type { AgreementField, AgreementForSigning } from "@nexus/shared";

/**
 * Signing an agreement (16 Dec 2026), on the phone of someone with no
 * account: what they are signing, in full; their typed name; a signature
 * drawn with a finger; a box saying they agree to sign electronically. The
 * signed copy (all signatures) opens from the agreement's own link.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dubai" });
const shown = (f: AgreementField) => {
  if (!f.value) return "—";
  if (f.type === "money" && /^\d+(\.\d+)?$/.test(f.value)) return `AED ${Number(f.value).toLocaleString("en-US")}`;
  if (f.type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(f.value)) return day(`${f.value}T08:00:00Z`);
  return f.value;
};

function Fields({ fields }: { fields: AgreementField[] }) {
  return (
    <dl className="sign-fields">
      {fields.map((f) => (
        <div key={f.key} className={f.type === "longtext" ? "sign-wide" : undefined}>
          <dt>{f.label}</dt>
          <dd dir="auto">{shown(f)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Terms({ terms }: { terms: string }) {
  return (
    <section className="sign-terms">
      <h2>Terms</h2>
      <div dir="auto">
        {terms.split(/\n{2,}/).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
    </section>
  );
}

export function SigningPage({ view, token, apiUrl }: { view: AgreementForSigning; token: string; apiUrl: string }) {
  const [typedName, setTypedName] = useState(view.me?.name ?? "");
  const [agree, setAgree] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedAt, setSignedAt] = useState<string | null>(view.me?.signedAt ?? null);
  const canvas = useRef<HTMLCanvasElement>(null);

  // The page says it is open, from the signer's own browser (a link preview never runs this).
  useEffect(() => {
    if (view.me?.signedAt) return;
    void fetch(`${apiUrl}/agreements/sign/${encodeURIComponent(token)}/opened`, { method: "POST" }).catch(() => undefined);
  }, [apiUrl, token, view.me?.signedAt]);

  const sign = () => {
    const pad = canvas.current;
    if (!pad || !drawn) return setError("Draw your signature in the box.");
    setBusy(true);
    setError(null);
    fetch(`${apiUrl}/agreements/sign/${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ typedName, signature: pad.toDataURL("image/png"), agree }),
    })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (res.status === 404) throw new Error("This link does not work any more. Ask your agent for a new one.");
        if (!res.ok) throw new Error(body.error ?? "That did not go through. Try again.");
        setSignedAt(new Date().toISOString());
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "That did not go through. Try again."))
      .finally(() => setBusy(false));
  };

  return (
    <article className="sign-sheet">
      <p className="sign-business">{view.businessName}</p>
      <h1 dir="auto">{view.title}</h1>
      <Fields fields={view.fields} />
      <Terms terms={view.terms} />
      <section className="sign-who">
        <h2>Signatures</h2>
        <ul>
          {view.signers.map((s) => (
            <li key={s.id}>
              <span>{s.role}</span> <span dir="auto">{s.name}</span>{" "}
              <strong>{s.signedAt || (signedAt && s.role === view.me?.role) ? "Signed" : "Waiting"}</strong>
            </li>
          ))}
        </ul>
      </section>
      {signedAt ? (
        <p className="sign-done">You signed this on {day(signedAt)}. You can close this page; your agent has been told.</p>
      ) : (
        <section className="sign-box">
          <h2>You sign as {view.me?.role ?? "a signer"}</h2>
          <label className="sign-label">
            Type your full name
            <input value={typedName} onChange={(e) => setTypedName(e.target.value)} autoComplete="name" dir="auto" />
          </label>
          <p className="sign-label">Draw your signature</p>
          <SignaturePad canvasRef={canvas} onDrawn={setDrawn} />
          <label className="sign-agree">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            I agree to sign this agreement electronically, and that my typed name and drawn signature are my signature.
          </label>
          <button type="button" className="sign-go" disabled={busy || !agree || !drawn || typedName.trim().length < 2} onClick={sign}>
            {busy ? "Signing…" : "Sign"}
          </button>
          {error ? (
            <p className="sign-error" role="alert">
              {error}
            </p>
          ) : null}
        </section>
      )}
      {view.contentHash ? <p className="sign-hash">Document fingerprint: {view.contentHash}</p> : null}
    </article>
  );
}

/** A box to sign in with a finger or a mouse; Clear starts over. */
function SignaturePad({ canvasRef, onDrawn }: { canvasRef: React.RefObject<HTMLCanvasElement>; onDrawn: (drawn: boolean) => void }) {
  const drawing = useRef(false);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    let size = "";
    // Sharp on any screen: draw at the device's own pixel density, kept small enough to send. When the box
    // changes size (the phone turned), the drawing surface follows and the box is cleared (QA W4).
    const fit = () => {
      const now = `${c.clientWidth}x${c.clientHeight}`;
      if (now === size) return;
      const first = size === "";
      size = now;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      c.width = c.clientWidth * ratio;
      c.height = c.clientHeight * ratio;
      const g = c.getContext("2d");
      if (!g) return;
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.lineWidth = 2.2;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.strokeStyle = "#052844";
      if (!first) onDrawn(false);
    };
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("orientationchange", fit);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("orientationchange", fit);
    };
  }, [canvasRef, onDrawn]);

  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = e.currentTarget.getContext("2d");
    if (!g) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const [x, y] = at(e);
    g.beginPath();
    g.moveTo(x, y);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const g = e.currentTarget.getContext("2d");
    if (!g) return;
    const [x, y] = at(e);
    g.lineTo(x, y);
    g.stroke();
    onDrawn(true);
  };
  const up = () => {
    drawing.current = false;
  };
  const clear = () => {
    const c = canvasRef.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    onDrawn(false);
  };
  return (
    <div className="sign-pad">
      <canvas ref={canvasRef} aria-label="Signature box" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      <button type="button" className="sign-clear" onClick={clear}>
        Clear
      </button>
    </div>
  );
}

export function SignedCopy({ view, token, apiUrl }: { view: AgreementForSigning; token: string; apiUrl: string }) {
  const done = view.status === "signed";
  return (
    <article className="sign-sheet sign-copy">
      <div className="sign-copy-head">
        <p className="sign-business">{view.businessName}</p>
        <span className={done ? "sign-ok" : "sign-wait"}>{done ? "Signed by everyone" : "Waiting for signatures"}</span>
        <button type="button" className="sign-print" onClick={() => window.print()}>
          Print
        </button>
      </div>
      <h1 dir="auto">{view.title}</h1>
      <Fields fields={view.fields} />
      <Terms terms={view.terms} />
      <section className="sign-who">
        <h2>Signatures</h2>
        <ul className="sign-marks">
          {view.signers.map((s) => (
            <li key={s.id}>
              <span className="sign-role">{s.role}</span>
              {s.hasSignature ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`${apiUrl}/agreements/${token}/signatures/${s.id}`} alt={`${s.role}'s signature`} />
              ) : (
                <span className="sign-blank" />
              )}
              <span dir="auto">{s.typedName ?? s.name}</span>
              <span>{s.signedAt ? `Signed ${day(s.signedAt)}` : "Not signed yet"}</span>
            </li>
          ))}
        </ul>
      </section>
      {view.contentHash ? <p className="sign-hash">Document fingerprint: {view.contentHash}</p> : null}
    </article>
  );
}

export function AgreementGone() {
  return (
    <article className="sign-sheet">
      <h1>This link does not work any more</h1>
      <p>It may have been used already, replaced, or it is older than 30 days. Ask your agent for a new one.</p>
    </article>
  );
}
