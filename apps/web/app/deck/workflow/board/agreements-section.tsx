"use client";

import { useEffect, useState } from "react";
import { signingMessage, type Agreement, type AgreementField, type AgreementSigner, type AgreementTemplate, type BusinessSlug } from "@nexus/shared";
import {
  getAgreementTemplates,
  getDealAgreements,
  readableError,
  sendAgreement,
  startAgreement,
  updateAgreement,
  voidAgreement,
  type SignerDraft,
} from "@/lib/api";

/**
 * Agreements (16 Dec 2026): in a deal's window, Form A / B / F (or the
 * business's own form) made from the card — filled in from the customer, the
 * unit and the agent — corrected while a draft, then sent as one private link
 * per signer. Each signer's state shows here; once everyone has signed, the
 * signed copy opens from here.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */

type Loaded = { agreements: Agreement[]; templates: AgreementTemplate[] };

const STATUS_WORDS: Record<Agreement["status"], string> = {
  draft: "Draft",
  sent: "Sent for signing",
  signed: "Signed by everyone",
  void: "Void",
};
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dubai" });
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const origin = () => (typeof window === "undefined" ? "" : window.location.origin);

export function AgreementsSection(props: {
  slug: BusinessSlug;
  dealId: string;
  canEdit: boolean;
  businessName?: string;
  /** For tests and a first paint; otherwise loaded when the window opens. */
  initial?: Loaded;
}) {
  const [data, setData] = useState<Loaded | null>(props.initial ?? null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (props.initial) return;
    let live = true;
    Promise.all([getDealAgreements(props.slug, props.dealId), getAgreementTemplates(props.slug)])
      .then(([a, t]) => live && setData({ agreements: a.agreements, templates: t.templates }))
      .catch((e: unknown) => live && (setData({ agreements: [], templates: [] }), setError(readableError(e))));
    return () => {
      live = false;
    };
  }, [props.slug, props.dealId, props.initial]);

  const replace = (a: Agreement) => setData((d) => d && { ...d, agreements: d.agreements.map((x) => (x.id === a.id ? a : x)) });
  const start = () => {
    if (!pick) return;
    setBusy(true);
    setError(null);
    startAgreement(props.slug, props.dealId, pick)
      .then((r) => {
        setData((d) => d && { ...d, agreements: [r.agreement, ...d.agreements] });
        setPick("");
      })
      .catch((e: unknown) => setError(readableError(e)))
      .finally(() => setBusy(false));
  };

  const usable = (data?.templates ?? []).filter((t) => t.active);
  return (
    <section className="wf-window-part agr-part">
      <h3>Agreements</h3>
      {data === null ? <p className="wf-board-hint">Loading…</p> : null}
      {data && data.agreements.length === 0 ? <p className="wf-board-empty">None yet.</p> : null}
      {data?.agreements.map((a) => (
        <AgreementCard
          key={a.id}
          slug={props.slug}
          agreement={a}
          businessName={props.businessName ?? ""}
          canEdit={props.canEdit && a.canChange}
          onChange={replace}
          onVoid={() => replace({ ...a, status: "void", signers: a.signers.map((s) => ({ ...s, url: null })) })}
        />
      ))}
      {props.canEdit && usable.length > 0 ? (
        <div className="agr-start">
          <select aria-label="Start an agreement" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Start an agreement…</option>
            {usable.map((t) => (
              <option key={t.id} value={t.id}>
                {t.termsReady ? t.name : `${t.name} (terms not filled in yet)`}
              </option>
            ))}
          </select>
          <button type="button" className="kit-pill" disabled={!pick || busy} onClick={start}>
            {busy ? "Starting…" : "Start"}
          </button>
        </div>
      ) : null}
      {error ? (
        <p className="wf-board-portal-warn" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function AgreementCard(props: {
  slug: BusinessSlug;
  agreement: Agreement;
  businessName: string;
  canEdit: boolean;
  onChange: (a: Agreement) => void;
  onVoid: () => void;
}) {
  const a = props.agreement;
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(a.fields.map((f) => [f.key, f.value])));
  const [signers, setSigners] = useState<SignerDraft[]>(() => a.signers.map((s) => ({ role: s.role, name: s.name, phone: s.phone, email: s.email })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const run = (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    work()
      .catch((e: unknown) => setError(readableError(e)))
      .finally(() => setBusy(false));
  };
  const save = () => updateAgreement(props.slug, a.id, { values, signers }).then((r) => props.onChange(r.agreement));
  const send = () =>
    run(async () => {
      await save();
      const r = await sendAgreement(props.slug, a.id);
      props.onChange(r.agreement);
    });
  const voidIt = () => {
    if (!window.confirm(`Void "${a.title}"? Its signing links stop working. This cannot be undone.`)) return;
    run(() => voidAgreement(props.slug, a.id).then(() => props.onVoid()));
  };
  const agent = a.signers.find((s) => /agent/i.test(s.role));

  return (
    <article className={`agr-card agr-${a.status}`}>
      <header className="agr-head">
        <strong dir="auto">{a.title}</strong>
        <span className="agr-status">{STATUS_WORDS[a.status]}</span>
      </header>

      {a.status === "draft" && props.canEdit ? (
        <>
          <div className="agr-fields">
            {a.fields.map((f) => (
              <FieldInput key={f.key} field={f} value={values[f.key] ?? ""} onChange={(v) => setValues((x) => ({ ...x, [f.key]: v }))} />
            ))}
          </div>
          <h4>Who signs</h4>
          <div className="agr-signers">
            {signers.map((s, i) => (
              <fieldset key={s.role} className="agr-signer">
                <legend>{s.role}</legend>
                <input aria-label={`${s.role}'s name`} value={s.name} onChange={(e) => setSigners((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} />
                <input
                  aria-label={`${s.role}'s WhatsApp number`}
                  inputMode="tel"
                  placeholder="WhatsApp number"
                  value={s.phone ?? ""}
                  onChange={(e) => setSigners((x) => x.map((y, j) => (j === i ? { ...y, phone: e.target.value || null } : y)))}
                />
                <input
                  aria-label={`${s.role}'s email`}
                  type="email"
                  placeholder="Email"
                  value={s.email ?? ""}
                  onChange={(e) => setSigners((x) => x.map((y, j) => (j === i ? { ...y, email: e.target.value || null } : y)))}
                />
              </fieldset>
            ))}
          </div>
          <div className="kit-pills">
            <button type="button" className="kit-pill quiet" disabled={busy} onClick={() => run(save)}>
              Save changes
            </button>
            <button type="button" className="kit-pill" disabled={busy} onClick={send}>
              {busy ? "Working…" : "Send for signing"}
            </button>
            <button type="button" className="kit-pill quiet" disabled={busy} onClick={voidIt}>
              Void
            </button>
          </div>
          <p className="wf-board-hint">Once sent, nothing in it can change — each signer gets their own link, good for 30 days.</p>
        </>
      ) : null}

      {a.status !== "draft" ? (
        <ul className="agr-signed-list">
          {a.signers.map((s) => (
            <SignerRow key={s.id} signer={s} agreement={a} businessName={props.businessName} agentName={agent?.name ?? null} copied={copied === s.id} onCopied={() => setCopied(s.id)} />
          ))}
        </ul>
      ) : null}

      {a.status === "sent" && props.canEdit ? (
        <div className="kit-pills">
          <button type="button" className="kit-pill quiet" disabled={busy} onClick={voidIt}>
            Void
          </button>
        </div>
      ) : null}
      {a.status === "signed" ? (
        <a className="kit-pill" href={a.viewUrl} target="_blank" rel="noreferrer">
          Open the signed copy
        </a>
      ) : null}
      {error ? (
        <p className="wf-board-portal-warn" role="alert">
          {error}
        </p>
      ) : null}
    </article>
  );
}

function SignerRow(props: { signer: AgreementSigner; agreement: Agreement; businessName: string; agentName: string | null; copied: boolean; onCopied: () => void }) {
  const s = props.signer;
  const state = s.signedAt ? `Signed ${day(s.signedAt)}` : s.openedAt ? "Opened — the link is with them" : props.agreement.status === "sent" ? "Not opened yet" : "Did not sign";
  const link = s.url ? `${origin()}${s.url}` : null;
  const message = link
    ? signingMessage({
        firstName: firstName(s.name),
        title: props.agreement.title,
        url: link,
        businessName: props.businessName || "us",
        agentFirstName: props.agentName && !/agent/i.test(s.role) ? firstName(props.agentName) : null,
      })
    : "";
  const phone = s.phone?.replace(/\D/g, "") ?? "";
  return (
    <li>
      <span className="agr-role">{s.role}</span>
      <span dir="auto">{s.name}</span>
      <span className={s.signedAt ? "agr-ok" : "agr-wait"}>{state}</span>
      {link ? (
        <span className="kit-pills">
          <button
            type="button"
            className="kit-pill quiet"
            onClick={() => navigator.clipboard?.writeText(link).then(props.onCopied, () => undefined)}
          >
            {props.copied ? "Copied" : "Copy link"}
          </button>
          {phone ? (
            <a className="kit-pill quiet" href={`https://wa.me/${phone}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
              Send on WhatsApp
            </a>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}

function FieldInput(props: { field: AgreementField; value: string; onChange: (v: string) => void }) {
  const f = props.field;
  const label = `${f.label}${f.required ? " *" : ""}`;
  return (
    <label className={f.type === "longtext" ? "agr-field agr-wide" : "agr-field"}>
      <span>{label}</span>
      {f.type === "longtext" ? (
        <textarea rows={3} value={props.value} onChange={(e) => props.onChange(e.target.value)} dir="auto" />
      ) : (
        <input
          type={f.type === "date" ? "date" : "text"}
          inputMode={f.type === "number" || f.type === "money" ? "decimal" : undefined}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          dir="auto"
        />
      )}
    </label>
  );
}
