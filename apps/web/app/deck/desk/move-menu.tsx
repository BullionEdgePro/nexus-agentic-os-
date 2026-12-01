import { useId } from "react";
import { deskMoveProblem, LANES, type DeskFile } from "@nexus/shared";

/**
 * Move to… on the desk (1 Dec 2026): every other step of the file's lane, the
 * next one first. A step the rules shut is shown, disabled, with the reason —
 * the server's own rule from @nexus/shared, so the window never offers a move
 * the server would refuse. The way to move a file by keyboard, with a screen
 * reader, or on a phone where a drag is awkward.
 */
export function DeskMoveMenu({ file, disabled = false, onMove }: { file: DeskFile; disabled?: boolean; onMove: (to: string) => void }) {
  const heading = useId();
  const steps = LANES[file.lane].steps;
  const at = steps.findIndex((s) => s.id === file.step);
  const next = steps[at + 1];
  const rest = steps.filter((s) => s.id !== file.step && s !== next);
  const option = (step: (typeof steps)[number]) => {
    const problem = deskMoveProblem(file, step.id);
    return (
      <button
        key={step.id}
        type="button"
        className="kit-pill"
        disabled={disabled || problem !== null}
        title={problem ?? undefined}
        onClick={() => onMove(step.id)}
      >
        {step.name}
      </button>
    );
  };
  return (
    <div className="wf-board-move" role="group" aria-labelledby={heading}>
      <h4 id={heading} className="wf-h3">
        Move to…
      </h4>
      {next ? (
        <>
          <p className="wf-board-move-label">Next:</p>
          <div className="wf-board-move-row">{option(next)}</div>
        </>
      ) : null}
      {rest.length > 0 ? (
        <>
          <p className="wf-board-move-label">Another step</p>
          <div className="wf-board-move-row">{rest.map(option)}</div>
        </>
      ) : null}
    </div>
  );
}

/** The phone list's compact Move to…: a native list, shut steps greyed with the reason in words. */
export function DeskMoveSelect({ file, disabled = false, onMove }: { file: DeskFile; disabled?: boolean; onMove: (to: string) => void }) {
  return (
    <select
      className="desk-move-select"
      aria-label={`Move ${file.contact.name ?? "this file"} to…`}
      value=""
      disabled={disabled}
      onChange={(e) => {
        if (e.target.value) onMove(e.target.value);
      }}
    >
      <option value="">Move to…</option>
      {LANES[file.lane].steps
        .filter((s) => s.id !== file.step)
        .map((s) => {
          const problem = deskMoveProblem(file, s.id);
          return (
            <option key={s.id} value={s.id} disabled={problem !== null}>
              {problem ? `${s.name} — ${problem}` : s.name}
            </option>
          );
        })}
    </select>
  );
}
