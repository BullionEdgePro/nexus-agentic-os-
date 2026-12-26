"use client";

import { useState } from "react";
import { LEAD_COMMENT_MAX } from "@nexus/shared";
import { CardWindow } from "@/app/kit/card-window";

export type LeadDraft = { name: string; phone: string; email: string; comment: string; employeeId: string };

/** Add a lead by hand (26 Dec 2026): a walk-in, a call, a friend's friend. Staff add their own; an admin picks the agent. */
export function AddLead({
  agents,
  busy,
  error,
  onCancel,
  onSave,
}: {
  /** An admin's list to pick from; empty for staff. */
  agents: { id: string; name: string }[];
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSave: (draft: LeadDraft) => void;
}) {
  const [d, setD] = useState<LeadDraft>({ name: "", phone: "", email: "", comment: "", employeeId: "" });
  const field = (key: keyof LeadDraft) => ({ value: d[key], onChange: (e: { target: { value: string } }) => setD((x) => ({ ...x, [key]: e.target.value })) });
  return (
    <CardWindow open title="Add a lead" onClose={onCancel}>
      <form
        className="ol-move"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) onSave(d);
        }}
      >
        <h2>Add a lead</h2>
        <label className="ol-field">
          <span>Name</span>
          <input className="ol-input" required maxLength={120} autoFocus {...field("name")} />
        </label>
        <div className="ol-two">
          <label className="ol-field">
            <span>Phone</span>
            <input className="ol-input" type="tel" placeholder="050 123 4567" {...field("phone")} />
          </label>
          <label className="ol-field">
            <span>Email</span>
            <input className="ol-input" type="email" placeholder="name@example.com" {...field("email")} />
          </label>
        </div>
        {agents.length ? (
          <label className="ol-field">
            <span>Agent</span>
            <select className="ol-input" {...field("employeeId")}>
              <option value="">Give it out later</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="ol-field">
          <span>Comment</span>
          <textarea className="ol-input" rows={3} maxLength={LEAD_COMMENT_MAX} placeholder="What are they looking for?" {...field("comment")} />
        </label>
        {error ? <p className="ol-error" role="alert">{error}</p> : null}
        <div className="ol-actions">
          <button type="button" className="ol-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="ol-btn main" disabled={busy}>
            {busy ? "Saving" : "Add lead"}
          </button>
        </div>
      </form>
    </CardWindow>
  );
}
