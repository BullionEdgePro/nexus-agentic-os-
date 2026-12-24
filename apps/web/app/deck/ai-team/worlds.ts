import type { CSSProperties } from "react";

/**
 * Each business's room on the AI team page (24 Dec 2026): the dark it stands
 * in, and the colour of its light, taken from its own logo and brightened until
 * it reads on that dark. Automatic workers are lit in the same ice white
 * everywhere, so a light's colour always says AI or automatic.
 */
type World = { ground: string; lift: string; light: string; hot: string };

const WORLDS: Record<string, World> = {
  // Copper scales on navy.
  "juris-prime": { ground: "#0A1022", lift: "#22315F", light: "#F2A469", hot: "#FFE3CF" },
  // Gold on near-black.
  "juris-prime-legal": { ground: "#0D0C0B", lift: "#3A3018", light: "#E8C055", hot: "#FFF3CC" },
  // Gold on the deep violet its website stands on.
  "sfs-international": { ground: "#0F0B1E", lift: "#372763", light: "#EBC07A", hot: "#FFF0D6" },
  // The blue of the swoosh.
  zipicka: { ground: "#051029", lift: "#0E3F9C", light: "#66B8FF", hot: "#DFF1FF" },
  // Gold on court green.
  abr: { ground: "#05170F", lift: "#12573F", light: "#E0BE70", hot: "#FFF2D0" },
};

/** A business without its own keeps the stylesheet's (./ai-team.css). */
export function worldStyle(slug: string): CSSProperties | undefined {
  const w = WORLDS[slug];
  if (!w) return undefined;
  return { "--ground": w.ground, "--lift": w.lift, "--light": w.light, "--hot": w.hot } as CSSProperties;
}
