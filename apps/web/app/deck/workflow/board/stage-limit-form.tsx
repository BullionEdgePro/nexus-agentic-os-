"use client";

import { useState } from "react";
import { MAX_STAGE_LIMIT } from "@nexus/shared";

/**
 * REM's stage limits (16 Dec 2026): an admin sets the most cards a board
 * column should hold. Over the limit the column turns rose, so a stuck step
 * shows at a glance. "No limit" clears it.
 */
export function StageLimitForm({
  step,
  onSave,
  onCancel,
  busy = false,
  message = "",
}: {
  step: { id: string; name: string; count: number; limit: number | null };
  onSave: (limit: number | null) => void;
  onCancel: () => void;
  busy?: boolean;
  message?: string;
}) {
  const [value, setValue] = useState(step.limit == null ? "" : String(step.limit));
  const n = Number(value);
  const valid = value.trim() === "" || (Number.isInteger(n) && n >= 1 && n <= MAX_STAGE_LIMIT);
  return (
    <form
      className="wf-limit-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !busy) onSave(value.trim() === "" ? null : n);
      }}
    >
      <p className="wf-limit-now">
        {step.name} holds {step.count} {step.count === 1 ? "card" : "cards"} now.
      </p>
      <label className="wf-limit-field">
        <span>Most cards this step should hold</span>
        <input
          type="number"
          inputMode="numeric"
          min="1"
          max={String(MAX_STAGE_LIMIT)}
          step="1"
          value={value}
          placeholder="No limit"
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={!valid}
          autoFocus
        />
      </label>
      {!valid ? <p className="wf-limit-error">A whole number from 1 to {MAX_STAGE_LIMIT}, or leave it empty.</p> : null}
      {message ? (
        <p className="wf-limit-error" role="alert">
          {message}
        </p>
      ) : null}
      <div className="wf-limit-actions">
        <button type="submit" className="kit-pill wf-limit-save" disabled={!valid || busy}>
          Save limit
        </button>
        {step.limit != null ? (
          <button type="button" className="kit-pill" disabled={busy} onClick={() => onSave(null)}>
            No limit
          </button>
        ) : (
          <button type="button" className="kit-pill" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
