"use client";

import { useId, useState, type FormEvent } from "react";
import type { DeskLane, DeskService, LaneId } from "@nexus/shared";
import type { ContactSummary } from "@/lib/api";
import { CustomerPicker } from "../workflow/board/add-card";

/**
 * Opening a client file (1 Dec 2026): a client from this business's customers
 * (the SFS board's own picker), a lane, and if known the service and a line on
 * what it is about. It opens on the lane's first step. A client already open
 * on that lane gets their file back rather than a second one — the panel says so.
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */

export type NewFile = { contactId: string; lane: LaneId; serviceId?: string | null; summary?: string | null };

export function AddFile({
  lanes,
  lane: firstLane,
  services,
  contacts,
  message,
  onSearch,
  onCreate,
  onDismiss,
}: {
  lanes: DeskLane[];
  lane: LaneId;
  services: DeskService[];
  contacts: ContactSummary[];
  message: string;
  onSearch: (query: string) => void;
  onCreate: (file: NewFile) => Promise<void>;
  onDismiss: () => void;
}) {
  const ids = { lane: useId(), service: useId(), summary: useId() };
  const [person, setPerson] = useState<string | null>(null);
  const [lane, setLane] = useState<LaneId>(firstLane);
  const [serviceId, setServiceId] = useState("");
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const offered = services.filter((s) => s.lane === lane && s.active);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!person) return;
    setBusy(true);
    try {
      await onCreate({
        contactId: person,
        lane,
        ...(serviceId ? { serviceId } : {}),
        ...(summary.trim() ? { summary: summary.trim() } : {}),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="wf-board-add" onSubmit={submit}>
      <h2 className="wf-h2">Open a client file</h2>
      <CustomerPicker label="Client" contacts={contacts} selected={person} onSearch={onSearch} onPick={setPerson} />
      {lanes.length > 1 ? (
        <>
          <label htmlFor={ids.lane}>Service lane</label>
          <select
            id={ids.lane}
            value={lane}
            onChange={(e) => {
              setLane(e.target.value as LaneId);
              setServiceId("");
            }}
          >
            {lanes.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </>
      ) : null}
      <label htmlFor={ids.service}>Service (optional)</label>
      <select id={ids.service} value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
        <option value="">Not chosen yet</option>
        {offered.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <label htmlFor={ids.summary}>What it is about (optional)</label>
      <input id={ids.summary} dir="auto" value={summary} onChange={(e) => setSummary(e.target.value)} />
      <p className="wf-board-add-note">It opens on {lanes.find((l) => l.id === lane)?.steps[0]?.name ?? "the first step"}.</p>
      {message ? (
        <p className="wf-board-status" role="status">
          {message}
        </p>
      ) : null}
      <div className="wf-board-add-actions">
        <button type="button" className="btn quiet" onClick={onDismiss}>
          Cancel
        </button>
        <button type="submit" className="btn" disabled={!person || busy}>
          Open the file
        </button>
      </div>
    </form>
  );
}
