import { Inter, Noto_Sans_Arabic, IBM_Plex_Mono } from "next/font/google";

/**
 * Inter, as REM CRM uses (16 Dec 2026).
 *
 * The owner asked for Nexus to take REM CRM's look, "including color, font".
 * REM's app (crm.remapp.ae) loads Inter 300-700 for everything and Noto Sans
 * Arabic for Arabic, so Nexus does the same: one family across the weights,
 * 800 for the nameplate, 700 headings, 600 buttons, 500 card titles, 400 copy.
 * (Manrope, the face before this, is gone.)
 */
export const fontDisplay = Inter({
  subsets: ["latin"],
  variable: "--font-display",
  weight: ["600", "700", "800"],
});

export const fontBody = Inter({
  subsets: ["latin"],
  variable: "--font-body",
  weight: ["400", "500", "600"],
});

/** Noto Sans Arabic: Arabic titles, descriptions and names (REM pairs it with Inter). */
export const fontArabic = Noto_Sans_Arabic({
  subsets: ["arabic"],
  variable: "--font-arabic",
  weight: ["400", "500", "600", "700"],
});

/**
 * IBM Plex Mono: spec-sheet labels, severity pills, tabular figures, ids.
 *
 * DELIBERATELY KEPT. The reference is a landing-page system and has no mono at
 * all — it does not need one, because nothing on a landing page is a reading
 * instrument. This console is nothing else: every screen is a list of things
 * that are true right now, and the mono labels are what stop it reading as
 * marketing. Plex Mono is also genuinely cool-toned, so it sits on the new
 * marble ground without the warmth that made the old palette feel like paper.
 */
export const fontMono = IBM_Plex_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  weight: ["400", "500"],
});

/*
 * No serif since 16 Dec 2026: REM CRM's look sets every headline, the front
 * page's too, in Inter, so Instrument Serif is no longer downloaded.
 */

export const fontVariables = `${fontDisplay.variable} ${fontBody.variable} ${fontArabic.variable} ${fontMono.variable}`;
