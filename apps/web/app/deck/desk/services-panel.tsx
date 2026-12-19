"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { deskFor, formatFee, isLawyerLane, serviceProblem, type BusinessSlug, type DeskService, type FeeKind, type LaneId } from "@nexus/shared";
import {
  createDeskService,
  getMe,
  listDeskServices,
  readableError,
  updateDeskService,
  viewingAs,
  type DeskServiceFields,
} from "@/lib/api";

/**
 * The services list (1 Dec 2026), Business HQ's Services tab: what each lane
 * offers, what it costs, which papers it needs and how long it takes — the
 * list the AI quotes from. A table per lane; an admin edits a row, adds a
 * service and moves one up or down; nothing is deleted, a service is switched
 * off instead so old files keep their name. Staff, and "View as staff", look
 * only: the server refuses their writes too.
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */

const FEE_LABEL: Record<FeeKind, string> = {
  fixed: "Fixed",
  range: "Range",
  lawyer_sets: "A lawyer sets it",
  staff_confirms: "A colleague confirms",
};

/** The fee kinds a lane may use: legal fees are a lawyer's to set, nothing else. */
export function feeChoices(lane: LaneId): { id: FeeKind; label: string }[] {
  const kinds: FeeKind[] = isLawyerLane(lane) ? ["lawyer_sets"] : ["fixed", "range", "staff_confirms"];
  return kinds.map((id) => ({ id, label: FEE_LABEL[id] }));
}

/** A fee in words: "AED 1,200", "AED 800 to AED 1,500", or who decides it. */
function feeText(s: DeskService): string {
  return formatFee(s) ?? FEE_LABEL[s.feeKind];
}

const byOrder = (a: DeskService, b: DeskService) => a.sort - b.sort || a.name.localeCompare(b.name);

/** One service's fields: edit a row, or add a new one (service null). */
export function ServiceForm({
  service,
  lane,
  others,
  message,
  onSave,
  onCancel,
}: {
  service: DeskService | null;
  lane: LaneId;
  others: DeskService[];
  message: string;
  onSave: (fields: DeskServiceFields & { name: string }) => Promise<void> | void;
  onCancel: () => void;
}) {
  const choices = feeChoices(lane);
  const [name, setName] = useState(service?.name ?? "");
  const [feeKind, setFeeKind] = useState<FeeKind>(service?.feeKind ?? choices[0]!.id);
  const [from, setFrom] = useState(service?.feeFromAed != null ? String(service.feeFromAed) : "");
  const [to, setTo] = useState(service?.feeToAed != null ? String(service.feeToAed) : "");
  const [documents, setDocuments] = useState((service?.documents ?? []).join("\n"));
  const [days, setDays] = useState(service?.turnaroundDays != null ? String(service.turnaroundDays) : "");
  const [next, setNext] = useState(service?.nextServiceId ?? "");
  const [active, setActive] = useState(service?.active ?? true);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const feeFromAed = feeKind === "fixed" || feeKind === "range" ? (from.trim() === "" ? null : Number(from)) : null;
    const feeToAed = feeKind === "range" ? (to.trim() === "" ? null : Number(to)) : null;
    const bad = !name.trim()
      ? "Give the service a name."
      : serviceProblem({ lane, feeKind, feeFromAed, feeToAed }) ??
        ([feeFromAed, feeToAed].some((n) => n != null && !(n >= 0)) ? "Fees are amounts in AED." : null);
    setProblem(bad ?? "");
    if (bad) return;
    setBusy(true);
    try {
      await onSave({
        name: name.trim(),
        feeKind,
        feeFromAed,
        feeToAed,
        documents: documents.split("\n").map((d) => d.trim()).filter(Boolean),
        turnaroundDays: days.trim() === "" ? null : Math.round(Number(days)),
        nextServiceId: next || null,
        active,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="desk-svc-form" onSubmit={submit}>
      <label>
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      </label>
      <label>
        <span>Fee</span>
        <select value={feeKind} onChange={(e) => setFeeKind(e.target.value as FeeKind)}>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      {feeKind === "fixed" || feeKind === "range" ? (
        <label>
          <span>{feeKind === "range" ? "From (AED)" : "Amount (AED)"}</span>
          <input inputMode="decimal" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
      ) : null}
      {feeKind === "range" ? (
        <label>
          <span>To (AED)</span>
          <input inputMode="decimal" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      ) : null}
      <label className="desk-svc-wide">
        <span>Documents the client brings (one per line)</span>
        <textarea rows={3} value={documents} onChange={(e) => setDocuments(e.target.value)} />
      </label>
      <label>
        <span>Turnaround (days)</span>
        <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
      </label>
      <label>
        <span>Next service</span>
        <select value={next} onChange={(e) => setNext(e.target.value)}>
          <option value="">None</option>
          {others.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <label className="desk-svc-check">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        <span>On offer</span>
      </label>
      {problem || message ? (
        <p className="desk-svc-problem" role="alert">
          {problem || message}
        </p>
      ) : null}
      <div className="desk-svc-actions">
        <button type="submit" className="kit-pill" disabled={busy}>
          {service ? "Save" : "Add"}
        </button>
        <button type="button" className="kit-pill quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The tables, drawn from what it is given: the stateful panel below feeds it. */
export function ServicesView({
  lanes,
  services,
  canEdit,
  editing,
  message,
  onEdit,
  onAdd,
  onMove,
  onToggle,
  onSave,
}: {
  lanes: { id: LaneId; name: string }[];
  services: DeskService[];
  canEdit: boolean;
  /** The service being edited, "new:<lane>" for an added one, or null. */
  editing: string | null;
  message: string;
  onEdit: (id: string | null) => void;
  onAdd: (lane: LaneId) => void;
  onMove: (lane: LaneId, id: string, by: -1 | 1) => void;
  onToggle: (service: DeskService) => void;
  onSave?: (lane: LaneId, id: string | null, fields: DeskServiceFields & { name: string }) => Promise<void> | void;
}) {
  return (
    <div className="desk-services">
      {lanes.map((lane) => {
        const rows = services.filter((s) => s.lane === lane.id).sort(byOrder);
        const nameOf = (id: string | null) => services.find((s) => s.id === id)?.name ?? "";
        return (
          <section key={lane.id} className="desk-svc-lane">
            <div className="desk-svc-head">
              <h3 className="wf-h2">{lane.name}</h3>
              {canEdit ? (
                <button type="button" className="kit-pill" onClick={() => onAdd(lane.id)}>
                  Add a service
                </button>
              ) : null}
            </div>
            {rows.length === 0 && editing !== `new:${lane.id}` ? <p className="act-empty">No services on this lane yet.</p> : null}
            {rows.length > 0 ? (
              <div className="desk-svc-scroll">
                <table className="desk-svc-table">
                  <thead>
                    <tr>
                      <th>Service</th>
                      <th>Fee</th>
                      <th>Documents</th>
                      <th>Turnaround</th>
                      <th>Next service</th>
                      <th>Active</th>
                      {canEdit ? <th>
                        <span className="desk-svc-sr">Actions</span>
                      </th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((s, i) => (
                      <tr key={s.id} className={s.active ? undefined : "desk-svc-off"}>
                        <td dir="auto">{s.name}</td>
                        <td>{feeText(s)}</td>
                        <td>{s.documents.length ? s.documents.join(", ") : "None"}</td>
                        <td>{s.turnaroundDays != null ? `${s.turnaroundDays} ${s.turnaroundDays === 1 ? "day" : "days"}` : "Not set"}</td>
                        <td>{nameOf(s.nextServiceId) || "None"}</td>
                        <td>{s.active ? "On" : "Off"}</td>
                        {canEdit ? (
                          <td className="desk-svc-row-actions">
                            <button type="button" className="kit-pill quiet" onClick={() => onEdit(s.id)}>
                              Edit
                            </button>
                            <button type="button" className="kit-pill quiet" onClick={() => onToggle(s)}>
                              {s.active ? "Switch off" : "Switch on"}
                            </button>
                            <button
                              type="button"
                              className="kit-pill quiet"
                              aria-label={`Move ${s.name} up`}
                              title="Move up"
                              disabled={i === 0}
                              onClick={() => onMove(lane.id, s.id, -1)}
                            >
                              Move up
                            </button>
                            <button
                              type="button"
                              className="kit-pill quiet"
                              aria-label={`Move ${s.name} down`}
                              title="Move down"
                              disabled={i === rows.length - 1}
                              onClick={() => onMove(lane.id, s.id, 1)}
                            >
                              Move down
                            </button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {canEdit && editing && onSave && (editing === `new:${lane.id}` || rows.some((s) => s.id === editing)) ? (
              <ServiceForm
                key={editing}
                service={rows.find((s) => s.id === editing) ?? null}
                lane={lane.id}
                others={rows.filter((s) => s.id !== editing)}
                message={message}
                onSave={(fields) => onSave(lane.id, editing.startsWith("new:") ? null : editing, fields)}
                onCancel={() => onEdit(null)}
              />
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

export function ServicesPanel({ slug }: { slug: BusinessSlug }) {
  const desk = deskFor(slug);
  const [services, setServices] = useState<DeskService[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  // "View as staff" looks only; read after mount, as the desk panel does.
  const [previewing, setPreviewing] = useState(false);
  useEffect(() => setPreviewing(!!viewingAs()), []);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((me) => {
        if (!cancelled) setIsAdmin(me.role === "operator");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      setServices(await listDeskServices(slug));
    } catch (err) {
      setLoadError(readableError(err));
    }
  }, [slug]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!desk) return null;
  const canEdit = isAdmin && !previewing;

  async function save(lane: LaneId, id: string | null, fields: DeskServiceFields & { name: string }) {
    setMessage("");
    try {
      if (id) await updateDeskService(slug, id, fields);
      else await createDeskService(slug, { ...fields, lane });
      setEditing(null);
      setStatus(id ? "Saved." : "Service added.");
      await load();
    } catch (err) {
      setMessage(readableError(err));
    }
  }

  async function toggle(service: DeskService) {
    setStatus("");
    try {
      await updateDeskService(slug, service.id, { active: !service.active });
      setStatus(service.active ? `${service.name} is switched off.` : `${service.name} is switched on.`);
      await load();
    } catch (err) {
      setStatus(readableError(err));
    }
  }

  async function move(lane: LaneId, id: string, by: -1 | 1) {
    setStatus("");
    const rows = (services ?? []).filter((s) => s.lane === lane).sort(byOrder);
    const at = rows.findIndex((s) => s.id === id);
    const to = at + by;
    if (at < 0 || to < 0 || to >= rows.length) return;
    const order = [...rows];
    [order[at], order[to]] = [order[to]!, order[at]!];
    try {
      // Numbered afresh, so equal sort values cannot leave two rows tied.
      await Promise.all(order.map((s, i) => (s.sort === i + 1 ? null : updateDeskService(slug, s.id, { sort: i + 1 }))));
    } catch (err) {
      setStatus(readableError(err));
    }
    await load();
  }

  return (
    <div className="wf-board-panel desk-panel">
      <p className="wf-board-status" role="status" aria-live="polite">
        {status}
      </p>
      {loadError ? (
        <div className="act-empty wf-error" role="alert">
          <strong>The services could not be loaded.</strong>
          <br />
          {loadError}
          <div className="wf-error-actions">
            <button type="button" className="btn" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      ) : services === null ? (
        <div className="wf-loading" aria-busy="true" aria-label="Loading the services">
          <div className="wf-skeleton wf-skeleton-bar" />
        </div>
      ) : (
        <ServicesView
          lanes={desk.lanes}
          services={services}
          canEdit={canEdit}
          editing={editing}
          message={message}
          onEdit={(id) => {
            setEditing(id);
            setMessage("");
          }}
          onAdd={(lane) => {
            setEditing(`new:${lane}`);
            setMessage("");
          }}
          onMove={(lane, id, by) => void move(lane, id, by)}
          onToggle={(s) => void toggle(s)}
          onSave={save}
        />
      )}
    </div>
  );
}
