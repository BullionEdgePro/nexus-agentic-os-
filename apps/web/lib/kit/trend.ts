/**
 * A week's change (16 Dec 2026, REM's dashboard look): the last seven days of a
 * daily series against the seven before, as REM's figure cards show it
 * ("↗ 12% vs last wk"). Fewer than fourteen days, or nothing at all the week
 * before, gives null: a change from nothing is not a percentage.
 */
export type WeekTrend = { pct: number; dir: "up" | "down" | "flat" };

export function weekTrend(daily: number[]): WeekTrend | null {
  if (daily.length < 14) return null;
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const last = sum(daily.slice(-7));
  const prev = sum(daily.slice(-14, -7));
  if (prev <= 0) return null;
  const pct = Math.round(((last - prev) / prev) * 100);
  return { pct, dir: pct > 0 ? "up" : pct < 0 ? "down" : "flat" };
}
