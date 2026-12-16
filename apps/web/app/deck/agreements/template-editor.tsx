"use client";

import { useState } from "react";
import { FIELD_TYPES, type AgreementTemplate, type FieldType, type TemplateField } from "@nexus/shared";
import { readableError, type TemplateDraft } from "@/lib/api";

/**
 * The form editor (16 Dec 2026): an admin keeps Form A, B and F — pasting
 * their current terms once — and builds the business's own forms: the fields
 * an agent fills, which are required, who signs, and the terms.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */

export const FIELD_TYPE_WORDS: Record<FieldType, string> = {
  text: "Text",
  longtext: "Long text",
  number: "Number",
  money: "Money",
  date: "Date",
};

export function TemplateEditor(props: { template: AgreementTemplate | null; onSave: (draft: TemplateDraft) => Promise<void>; onCancel?: () => void }) {
  const t = props.template;
  const [name, setName] = useState(t?.name ?? "");
  const [fields, setFields] = useState<TemplateField[]>(t?.fields ?? [{ key: "", label: "", type: "text", required: true }]);
  const [roles, setRoles] = useState<string[]>(t?.signerRoles ?? ["Client", "Agent"]);
  const [terms, setTerms] = useState(t?.terms ?? "");
  const [active, setActive] = useState(t?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const setField = (i: number, change: Partial<TemplateField>) => setFields((f) => f.map((x, j) => (j === i ? { ...x, ...change } : x)));
  const moveField = (i: number, by: -1 | 1) =>
    setFields((f) => {
      const j = i + by;
      if (j < 0 || j >= f.length) return f;
      const next = [...f];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const save = () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    props
      .onSave({ name, fields, signerRoles: roles, terms, active })
      .then(() => setSaved(true))
      .catch((e: unknown) => setError(readableError(e)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="agr-editor">
      <label className="agr-field agr-wide">
        <span>Name of the form</span>
        <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} dir="auto" />
      </label>

      <h4>Fields the agent fills in</h4>
      <ol className="agr-editor-fields">
        {fields.map((f, i) => (
          <li key={i}>
            <input aria-label={`Field ${i + 1} label`} placeholder="Label" value={f.label} maxLength={80} onChange={(e) => setField(i, { label: e.target.value })} dir="auto" />
            <select aria-label={`Field ${i + 1} type`} value={f.type} onChange={(e) => setField(i, { type: e.target.value as FieldType })}>
              {FIELD_TYPES.map((ft) => (
                <option key={ft} value={ft}>
                  {FIELD_TYPE_WORDS[ft]}
                </option>
              ))}
            </select>
            <label className="agr-check">
              <input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} />
              Required
            </label>
            <span className="kit-pills">
              <button type="button" className="kit-pill quiet" aria-label={`Move field ${i + 1} up`} disabled={i === 0} onClick={() => moveField(i, -1)}>
                ↑
              </button>
              <button type="button" className="kit-pill quiet" aria-label={`Move field ${i + 1} down`} disabled={i === fields.length - 1} onClick={() => moveField(i, 1)}>
                ↓
              </button>
              <button type="button" className="kit-pill quiet" disabled={fields.length === 1} onClick={() => setFields((x) => x.filter((_, j) => j !== i))}>
                Remove
              </button>
            </span>
          </li>
        ))}
      </ol>
      <button type="button" className="kit-pill quiet" disabled={fields.length >= 60} onClick={() => setFields((f) => [...f, { key: "", label: "", type: "text", required: false }])}>
        Add a field
      </button>

      <h4>Who signs</h4>
      <div className="agr-editor-roles">
        {roles.map((r, i) => (
          <span key={i} className="agr-role-edit">
            <input aria-label={`Signer ${i + 1}`} value={r} maxLength={40} onChange={(e) => setRoles((x) => x.map((y, j) => (j === i ? e.target.value : y)))} />
            <button type="button" className="kit-pill quiet" aria-label={`Remove signer ${r}`} disabled={roles.length === 1} onClick={() => setRoles((x) => x.filter((_, j) => j !== i))}>
              ×
            </button>
          </span>
        ))}
        <button type="button" className="kit-pill quiet" disabled={roles.length >= 6} onClick={() => setRoles((x) => [...x, ""])}>
          Add a signer
        </button>
      </div>
      <p className="wf-board-hint">A signer called Buyer, Tenant or Client is filled in from the deal's customer; Owner, Seller or Landlord from the unit's owner; Agent from the deal's agent.</p>

      <label className="agr-field agr-wide">
        <span>Terms</span>
        <textarea rows={10} value={terms} maxLength={20000} onChange={(e) => setTerms(e.target.value)} dir="auto" />
      </label>
      {t && !t.termsReady ? (
        <p className="wf-board-portal-warn">Paste the current terms of this form here. Agreements made from it cannot be sent for signing until you do.</p>
      ) : null}

      <label className="agr-check">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        In use (agents can start agreements from it)
      </label>
      <div className="kit-pills">
        <button type="button" className="kit-pill" disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </button>
        {props.onCancel ? (
          <button type="button" className="kit-pill quiet" onClick={props.onCancel}>
            Close
          </button>
        ) : null}
        {saved ? <span className="wf-board-hint">Saved. Agreements already made keep their own copy.</span> : null}
      </div>
      {error ? (
        <p className="wf-board-portal-warn" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
