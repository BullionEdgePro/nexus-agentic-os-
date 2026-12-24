import type { StaffRange } from "@nexus/shared";

/**
 * The wall of heartbeats, as numbers (24 Dec 2026): where a step stands, how
 * tall its beat is, and how the clock above it is marked. Pure, and tested.
 */
export type Beats = ReadonlyArray<readonly [step: number, n: number]>;

/** Steps are joined until a beat has room to be seen: a phone shows fewer, wider ones, and loses none. */
const ROOM = 5;
export function joinFor(bins: number, width: number): number {
  return [1, 2, 3, 4, 6, 8, 12, 24].find((by) => bins % by === 0 && width / (bins / by) >= ROOM) ?? 24;
}
export function join(beats: Beats, by: number): Array<[number, number]> {
  const out = new Map<number, number>();
  for (const [step, n] of beats) out.set(Math.floor(step / by), (out.get(Math.floor(step / by)) ?? 0) + n);
  return [...out].sort((a, b) => a[0] - b[0]);
}

/** Taller for more, and one single piece of work still seen. Every line shares `most`, so they compare. */
export function rise(n: number, most: number, room: number): number {
  return n <= 0 ? 0 : Math.max(room * 0.16, room * Math.sqrt(n / Math.max(most, 1)));
}

const f = (n: number) => n.toFixed(1);
/**
 * One light's beats on a line at `y`: each a heartbeat's own shape, up to its
 * height, a little under the line, and back. Nothing is drawn between them.
 */
export function beatPath(beats: Beats, at: { step: number; y: number; most: number; room: number; shift?: number }): string {
  return beats
    .map(([i, n]) => {
      const up = rise(n, at.most, at.room);
      const x = (i + 0.5) * at.step + (at.shift ?? 0);
      const w = Math.min(at.step, 11);
      return `M${f(x - w * 0.5)} ${f(at.y)}L${f(x - w * 0.22)} ${f(at.y)}L${f(x)} ${f(at.y - up)}L${f(x + w * 0.24)} ${f(at.y + Math.min(5, up * 0.16))}L${f(x + w * 0.5)} ${f(at.y)}`;
    })
    .join("");
}

const [HOUR, DAY] = [3_600_000, 86_400_000];
const DUBAI = 4 * HOUR;
const say = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "Asia/Dubai" });
const TIME = say({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DATE = say({ weekday: "short", day: "numeric", month: "short" });
const SHORT = say({ day: "numeric", month: "short" });

/** The clock: hours for a day, days for a week, weeks for a month. `x` is 0 to 1; one with no room beside "Now" has no name. */
export function clock(range: StaffRange, from: string, to: string, width = 1000): Array<{ x: number; text: string; midnight: boolean }> {
  const [a, b] = [Date.parse(from), Date.parse(to)];
  const narrow = width < 520;
  const every = range === "day" ? (narrow ? 6 : 3) * HOUR : range === "week" ? DAY : (narrow ? 10 : 5) * DAY;
  const out = [];
  const midnight = (Math.ceil((b + DUBAI) / DAY)) * DAY - DUBAI;
  for (let t = midnight; t >= a; t -= every) {
    if (t > b) continue;
    const x = (t - a) / (b - a);
    const isMidnight = (t + DUBAI) % DAY === 0;
    const text = range === "day" ? (isMidnight ? DATE.format(t) : TIME.format(t)) : range === "week" ? (narrow ? say({ weekday: "short" }).format(t) : DATE.format(t)) : SHORT.format(t);
    out.push({ x, text: (1 - x) * width < text.length * 7.6 + 40 ? "" : text, midnight: isMidnight });
  }
  return out.reverse();
}

/** When a step was, in words: "Wed 24 Dec, 13:00 to 14:00". */
export function stepTime(from: string, to: string, count: number, i: number): string {
  const [a, b] = [Date.parse(from), Date.parse(to)];
  const size = (b - a) / count;
  const [start, end] = [a + i * size, a + (i + 1) * size];
  return `${DATE.format(start)}, ${TIME.format(start)} to ${TIME.format(end)}`;
}

/** The figures' own end is up to one step ahead of now: where "now" stands, 0 to 1. */
export function nowAt(at: string, from: string, to: string): number {
  return Math.min(1, (Date.parse(at) - Date.parse(from)) / (Date.parse(to) - Date.parse(from)));
}


/** Everybody's beats as one, in one unbroken line up to now, like a monitor's. */
export function tracePath(beats: Beats, at: { step: number; y: number; most: number; room: number }, end: number): string {
  let d = `M0 ${f(at.y)}`;
  for (const one of beats) d += beatPath([one], at).replace("M", "L");
  const last = beats.at(-1);
  const drawn = last ? (last[0] + 0.5) * at.step + Math.min(at.step, 11) * 0.5 : 0;
  return drawn < end ? `${d}L${f(end)} ${f(at.y)}` : d;
}

/** Several people's beats, or several lights, as one. */
export function sumBeats(all: Beats[]): Array<[number, number]> {
  return join(all.flat(), 1);
}

/** What happened in one step, by light, for the note beside the pointer. */
export const atStep = (beats: Beats, step: number): number => beats.find(([i]) => i === step)?.[1] ?? 0;
