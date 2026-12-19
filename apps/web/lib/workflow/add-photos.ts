import { bigEnoughForPortals } from "@nexus/shared";

/**
 * Adding a unit's photos (19 Dec 2026). The owner: staff "encounter when
 * uploading photo ... some error". One photo the portals would refuse used to
 * stop the whole batch and every photo after it was silently left out. Now each
 * photo goes in on its own: a bad one is named with its reason and the rest
 * still go in; a dropped connection or a server restarting is tried once more;
 * a signed-out session stops the batch (every later photo would fail the same
 * way); and nothing past the unit's room under 30 is tried.
 * Kept free of the browser so it can be tested: the steps are passed in.
 */

export type PhotoProblem = { name: string; why: string };
export type PhotoRun = { added: number; problems: PhotoProblem[]; leftOut: string[]; notTried: string[] };

type Named = { name: string };
type Shrunk = { blob: Blob | { size: number }; width: number; height: number };

export type PhotoSteps<F extends Named> = {
  shrink: (file: F) => Promise<Shrunk | null>;
  upload: (blob: Shrunk["blob"], file: F) => Promise<unknown>;
  explain: (err: unknown) => string;
  progress?: (done: number, total: number) => void;
};

const CANNOT_OPEN = "This browser could not open it. Save it as a JPEG (or send it to yourself as a photo) and try again.";

/** The HTTP status `request` put in its error, or null when no answer came back. Never shown to anyone. */
function statusOf(err: unknown): number | null {
  const text = String((err as { message?: unknown } | null)?.message ?? err);
  const status = /API (\d{3}) on /.exec(text);
  return status ? Number(status[1]) : null;
}

/** No answer came back, or the server was restarting: worth one more try. */
function worthRetrying(err: unknown): boolean {
  const status = statusOf(err);
  if (status === null) return true;
  return [502, 503, 504].includes(status);
}

const signedOut = (err: unknown) => statusOf(err) === 401;

export async function addPhotosInTurn<F extends Named>(files: F[], room: number, steps: PhotoSteps<F>): Promise<PhotoRun> {
  const run: PhotoRun = { added: 0, problems: [], leftOut: [], notTried: [] };
  const tried = files.slice(0, Math.max(0, room));
  run.leftOut = files.slice(Math.max(0, room)).map((f) => f.name);
  for (let i = 0; i < tried.length; i++) {
    const file = tried[i];
    steps.progress?.(i, tried.length);
    let photo: Shrunk | null = null;
    try {
      photo = await steps.shrink(file);
    } catch {
      photo = null;
    }
    if (!photo) {
      run.problems.push({ name: file.name, why: CANNOT_OPEN });
      continue;
    }
    if (!bigEnoughForPortals(photo.width, photo.height)) {
      run.problems.push({
        name: file.name,
        why: `Too small for the portals (${photo.width} × ${photo.height}). Use a photo at least 800 × 600, or 600 × 800 upright.`,
      });
      continue;
    }
    let failure: unknown = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await steps.upload(photo.blob, file);
        failure = null;
        break;
      } catch (err) {
        failure = err;
        if (!worthRetrying(err)) break;
      }
    }
    if (failure === null) {
      run.added += 1;
      continue;
    }
    run.problems.push({ name: file.name, why: steps.explain(failure) });
    if (signedOut(failure)) {
      run.notTried = tried.slice(i + 1).map((f) => f.name);
      break;
    }
  }
  steps.progress?.(tried.length, tried.length);
  return run;
}

/** One sentence for the unit window: what went in, and each photo that did not, with why. */
export function photoSummary(run: PhotoRun, total: number): string {
  const clean = run.problems.length === 0 && run.leftOut.length === 0 && run.notTried.length === 0;
  if (clean) return run.added === 1 ? "Photo added." : `${run.added} photos added.`;
  const parts = [run.added === 0 ? "No photo was added." : `${run.added} of ${total} photos added.`];
  if (run.problems.length > 0) parts.push(`Not added: ${run.problems.map((p) => `${p.name}: ${p.why}`).join(" ")}`);
  if (run.notTried.length > 0) parts.push(`Not tried: ${run.notTried.join(", ")}.`);
  if (run.leftOut.length > 0) parts.push(`Left out (a unit has at most 30 photos): ${run.leftOut.join(", ")}.`);
  return parts.join(" ");
}
