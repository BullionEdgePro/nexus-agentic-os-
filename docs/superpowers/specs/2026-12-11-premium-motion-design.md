# Premium motion on the Cream design (11 Dec 2026)

## Why

The owner: "add some best graphics or motion graphics for entire workflow and
website like it premium crm … show me before to deploy". Nexus should feel like
a premium CRM: alive, smooth, confident. It must stay fast on staff phones and
never get in the way of work.

## What stays

Cream (spec 2026-11-01-cream-foundation-design.md) is the owner's chosen look,
taken from a reference video: a clean cream ground, no backdrops, glass-tile
icons. This work keeps all of it. "Premium" here means motion that explains what
happened, and small signs of life on live data. No new colours, no busy
backgrounds, no layout changes.

## Goals

1. **Cards glide.** A card moved to another step (drag or Move menu) slides
   from its old column into its new one, and the rest of the board closes up
   around it. Today it vanishes and reappears.
2. **The board arrives in order.** Columns come in left to right as the board
   opens. Columns, not cards: a card remounts when it moves, and a card-level
   cascade would make it fade in a second time while it glides.
3. **A light follows the pointer.** On a desktop mouse, a soft warm light
   follows the pointer across a card or tile, like a premium dashboard. Not on
   touch screens.
4. **Live things look live.** "From Bayut · live" gets a slowly breathing dot,
   and "Permit expired" pulses once when the board opens.
5. ~~Loading shimmers~~: the kit's loading outlines already shimmer
   (load-states.css), so nothing to add.
6. **Titles reveal.** A page's title rises out of a mask when the page opens.
7. **Progress fills.** The Live picture's Supply and Demand bars fill segment
   by segment.

## Non-goals and anti-goals

- No animation library (Framer Motion, GSAP, Lottie). Everything is CSS plus a
  few lines in lib/motion.ts.
- Nothing loops forever except the live dot, which only changes opacity.
- Nothing delays work. Typing is never animated (so no glide on search), and
  every animation is under 0.6 s.
- Reduced motion gets none of it. Every rule sits inside
  `@media (prefers-reduced-motion: no-preference)`, which the existing test
  already enforces for motion.css.
- Only transform, opacity, filter and background-position move.

## Approaches

| | Trade-off | |
|---|---|---|
| **A. Extend the Cream motion kit** (CSS + View Transitions API) | No new dependency; same-document View Transitions give a real glide in Chrome, Edge and Safari 18; Firefox simply shows the move without the glide | **Picked** |
| B. Framer Motion layout animations | Richer physics, but about 40 KB more JavaScript on every page, and every animated component rewritten as `motion.*` | Too heavy for staff phones |
| C. Lottie or illustrated animation | Off-brand for Cream's clean ground, and heavy assets | Rejected |

## How

- `glide(update)` in lib/motion.ts: marks the page `html.nx-glide`, runs
  `document.startViewTransition` with React's update inside `flushSync`, and
  clears the mark when it ends. Without the API, or under reduced motion, it
  just runs the update.
- Each board card carries `--vt: c-<id>`; only while `html.nx-glide` is set do
  cards get `view-transition-name: var(--vt)`, so the 150 cards cost nothing
  the rest of the time.
- The board's `move` re-reads the board inside `glide`.
- MotionBoot sets `--mx`/`--my` on the card under a fine pointer, for the
  spotlight.

Calls made by Claude under the owner's standing "go with my recommendation":
approach A, the seven goals above, no search glide.
