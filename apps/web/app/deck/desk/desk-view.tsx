"use client";

import { useState } from "react";
import { deskMoveProblem, LANES, type DeskFile, type DeskLane, type LaneId } from "@nexus/shared";
import type { Tone } from "@/lib/kit/wait-band";
import { BoardColumn, useBoardDrag } from "../../kit/board";
import { FileCard } from "./file-card";
import { DeskMoveSelect } from "./move-menu";

/**
 * The desk's board (1 Dec 2026): one lane at a time, a column per step, the
 * files as cards that drag by finger or mouse with the kit's own drag, as the
 * SFS board's do. While a file is held, the steps its rules shut are greyed,
 * and a drop there is not offered; the rules are the server's, from
 * @nexus/shared, so the page shows what the server saved.
 *
 * On a phone (≤ 760px) the columns give way to one step at a time as a list:
 * chips to pick the step, and a Move to… on each file. Both are drawn; the
 * stylesheet shows the one that fits.
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */

const TONE: Record<LaneId, Tone> = { legal: "forest", setup: "mustard", visa: "terra", attestation: "ink", litigation: "forest" };

/** The steps a file may not be dropped on (its own included), in lane order. */
export function shutSteps(file: DeskFile): string[] {
  return LANES[file.lane].steps.filter((s) => deskMoveProblem(file, s.id) !== null).map((s) => s.id);
}

/** Whether a file may be dropped on a step: the server's own rules, before asking it. */
export function deskCanDrop(files: DeskFile[], fileId: string, from: string, to: string): boolean {
  const file = files.find((f) => f.id === fileId);
  if (!file || file.step !== from) return false;
  return deskMoveProblem(file, to) === null;
}

export function DeskView({
  lane,
  files,
  now,
  canEdit,
  onMove,
  onOpen,
}: {
  lane: DeskLane;
  /** The lane's open files to show (already narrowed by Mine and the search). */
  files: DeskFile[];
  now: number;
  /** False for "View as staff": nothing drags and nothing moves. */
  canEdit: boolean;
  onMove: (fileId: string, from: string, to: string) => Promise<void>;
  onOpen: (file: DeskFile, el: HTMLElement | null) => void;
}) {
  const drag = useBoardDrag({
    canDrop: (id, from, to) => deskCanDrop(files, id, from, to),
    onDrop: onMove,
  });
  const held = drag.dragging ? files.find((f) => f.id === drag.dragging) : undefined;
  const shut = held ? new Set(shutSteps(held).filter((id) => id !== held.step)) : new Set<string>();
  const tone = TONE[lane.id];
  const byStep = (step: string) =>
    files.filter((f) => f.step === step).sort((a, b) => Date.parse(a.inStepSince) - Date.parse(b.inStepSince));

  // The phone's one step: the first holding files, until a chip is pressed.
  const [picked, setPicked] = useState<string | null>(null);
  const shown = lane.steps.find((s) => s.id === picked) ?? lane.steps.find((s) => byStep(s.id).length > 0) ?? lane.steps[0]!;

  return (
    <div className="desk-view">
      <div className="kit-board desk-board" aria-label={lane.name}>
        {lane.steps.map((step) => {
          const here = byStep(step.id);
          return (
            <div key={step.id} className={`desk-col${shut.has(step.id) ? " desk-shut" : ""}`}>
              <BoardColumn id={step.id} tone={tone} title={step.name} count={here.length} active={drag.over === step.id}>
                {here.map((file) => (
                  <FileCard
                    key={file.id}
                    file={file}
                    now={now}
                    onOpen={(el) => onOpen(file, el)}
                    handlers={canEdit ? drag.cardHandlers(file.id, file.step) : undefined}
                    dragging={drag.dragging === file.id}
                  />
                ))}
                {here.length === 0 ? <p className="wf-board-empty">No files here.</p> : null}
              </BoardColumn>
            </div>
          );
        })}
      </div>

      <div className="desk-phone">
        <div className="kit-pills desk-step-chips" role="group" aria-label="Step">
          {lane.steps.map((step) => (
            <button
              key={step.id}
              type="button"
              className="kit-pill quiet"
              aria-pressed={step.id === shown.id}
              onClick={() => setPicked(step.id)}
            >
              {step.name} <span className="desk-chip-count">{byStep(step.id).length}</span>
            </button>
          ))}
        </div>
        <ul className="desk-phone-list" aria-label={`${shown.name}, ${byStep(shown.id).length}`}>
          {byStep(shown.id).map((file) => (
            <li key={file.id}>
              <FileCard file={file} now={now} onOpen={(el) => onOpen(file, el)} />
              <DeskMoveSelect file={file} disabled={!canEdit} onMove={(to) => void onMove(file.id, file.step, to).catch(() => undefined)} />
            </li>
          ))}
          {byStep(shown.id).length === 0 ? <li className="wf-board-empty">No files on {shown.name}.</li> : null}
        </ul>
      </div>
    </div>
  );
}
