/**
 * A person's avatar (REM polish, 17 Dec 2026): their initials in a round chip,
 * in a colour that is always the same for the same name, as REM shows agents
 * in its tables, tasks and teams.
 */

/** REM's working colours, each dark enough for white initials. */
const COLOURS = ["#0A4879", "#0A66C2", "#2563EB", "#0E7490", "#047857", "#7C3AED", "#B45309", "#BE123C", "#475569", "#052844"];

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0][0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}

function colourOf(name: string): string {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLOURS[h % COLOURS.length];
}

export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  return (
    <span className="kit-avatar" title={name} aria-hidden="true" style={{ background: colourOf(name), width: size, height: size, fontSize: Math.round(size * 0.4) }}>
      {initialsOf(name)}
    </span>
  );
}
