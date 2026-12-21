# Adaptive layout

FluidMusic picks its layout from the space its window actually has, width and
height, and changes it live as the window is resized, split, folded or
rotated. It never decides from the kind of device, so a desktop window dragged
narrow, a browser tab in split screen, an iPad in Slide Over, a folded
foldable and the web app on a phone all get the phone layout.

## Breakpoints

They live in one place, [`design/layout.json`](../design/layout.json), in
density-independent units (CSS px, Android dp, iOS points).
`scripts/layout.py` writes each platform's copy, and CI fails if a copy is out
of step:

| Platform | Copy | Used by |
|---|---|---|
| Desktop and web | `apps/desktop/src/lib/layout/breakpoints.ts` | `lib/layout/shape.ts` sets `data-w`, `data-h` and `data-nav` on `<html>` |
| Android | `apps/android/.../ui/adaptive/Breakpoints.kt` | `WindowShape` and `LocalWindowShape`, read in `Shell.kt` |
| iOS and iPadOS | `apps/apple/FluidMusic/Adaptive/Breakpoints.swift` | `WindowShape` and `\.windowShape`, read in `MainView` |
| Mockup | inline in `mockups/fluidmusic/app.js` | `fmShape` |

| Width class | Window width | Layout |
|---|---|---|
| compact | under 600, or phone-shaped (height at least 1.6 × width) under 840 | Phone layout: bottom tabs, one pane, sheets, larger touch targets |
| medium | 600 to 839 | Side rail; detail panes beside the list where they fit |
| expanded | 840 to 1199 | Full sidebar, two panes |
| large | 1200 to 1599 | Full sidebar, two or three panes |
| xlarge | 1600 and up | More columns; content kept at a readable width (1480) |

| Height class | Window height | Layout |
|---|---|---|
| regular | 480 and up | As above |
| short | 360 to 479 | Navigation moves to the side rail; header, tabs and player slim down |
| tiny | under 360 | Decorations and secondary controls hide first; everything still scrolls |

Every layout can do everything the others can; only the arrangement changes.
Switching keeps the open screen, the selection, playback and anything being
typed. Changes animate gently, or instantly with Reduce motion or calm mode.
The on-screen keyboard doesn't change the layout: the phone layout's tabs and
mini player step aside while it's up.

## Checking it

- Drag a desktop or browser window from full screen down to phone width and
  height and back. Every screen should look right at every step.
- The mockup's **Window** bar (Desktop and web view) switches between the six
  shapes, and its window can be resized by its edges.
- `node apps/desktop/scripts/layout-shots.mjs` (after `npm run build`)
  screenshots the web app at narrow-tall, medium, wide, very wide, short-wide
  and very short, checks each arrangement, and checks that resizing keeps the
  search text. CI runs it and keeps the screenshots.
- The Android and iOS unit tests (`WindowShapeTest`, `WindowShapeTests`) check
  the same six shapes and the breakpoint edges.
