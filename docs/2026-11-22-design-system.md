# Design system: Chip Tracker HUD

2026-11-22 · Live version with component previews: https://claude.ai/artifact/6g56CCRAvyPCoc1EdWBhtw · Tokens: `design/tokens.json`

A dark, data-dense instrument-panel look, built to be read at arm's length and tapped with gloves on, next to a grinding machine. One theme (dark). Values are copied exactly from the Industrial HUD mockups in `design/mockups/`.

## Using the tokens

- `design/tokens.json` is the only place values live. Build it with Style Dictionary into CSS custom properties (`--amber`, `--surface-2`, `--space-4`, `--cut-lg`, `--touch-min`, ...). Components use only the variables.
- Families in the file: `color` (one `dark` theme), `type` (families `display`, `mono` + styles), `spacing`, `radius`, `shadow`, `cut` (diagonal corner cuts), `size` (touch sizes).
- Fonts are Google-hosted: **Chakra Petch** (500–700) and **IBM Plex Mono** (400–600). Bundle them locally in the app so it works offline.
- Charts read the same variables at init via `getComputedStyle` to build the ECharts theme.

## Principles

1. **Readable at the machine.** No tap target under `touch-min` (44px). Inputs `input-h` (48px), pass/fail `action-h` (56px), save `save-h` (60px). Body text ≥ 15px; labels ≥ 11px.
2. **Colour means something.** `amber` = action and structure. `cyan` = selected, measured or pass. `fail` = fail and defects only. Nothing else gets a hue.
3. **Sharp, not rounded.** `radius-0` everywhere. Shape comes from diagonal cuts on controls (`cut-*`) and amber corner brackets on panels.
4. **Mono for data.** Values, IDs and tables use IBM Plex Mono with tabular numbers. Chakra Petch is for headings, buttons and nav, always uppercase.
5. **Honest placeholders.** Mockup content is tagged `SAMPLE DATA` or `EXAMPLE`. In the app, empty states say what to do, never show fake data.

## Colour

| Token | Value | Use for | Never for |
|---|---|---|---|
| `surface-0` | #0b0f12 | Page ground, input wells | Text |
| `surface-1` | #0e1418 | Recessed: nav track, list rows | Text |
| `surface-2` | #11171b | Panels, dialogs | Text |
| `surface-3` | #1a2328 | Unselected controls, bar tracks | Text |
| `surface-3-hover` | #243038 | Hover on surface-3 | — |
| `line` / `line-strong` / `line-soft` | #27343c / #33444e / #1e292f | Panel borders / input borders / row dividers | — |
| `ink` / `ink-2` / `ink-muted` | #e6edf0 / #c3cfd5 / #93a3ab | Text / control text / labels | — |
| `ink-placeholder` | #8496a0 | Placeholders | — |
| `ink-on-accent` | #0b0f12 | Text on amber, cyan, fail | — |
| `amber` / `amber-hover` | #ffb000 / #ffc233 | Primary action, active nav, panel headings, brackets, IDs | Status |
| `cyan` | #4fd1e8 | Selected, calculated values, pass, usage bars | Primary actions |
| `fail` | #ff6b3d | Fail badge, defects, deviations | Anything that isn't a failure |
| `retired` | #5b6b73 | Retired tools, inactive bars | Text |

Pass and fail also differ by shape in charts (circle vs. square), never by hue alone.

## Type

| Style | Family | Size / line | Weight | Tracking | Use |
|---|---|---|---|---|---|
| numeral-lg | display | 34/40 | 700 | — | One big number in a panel |
| id-lg | display | 26/32 | 700 | .06em | Chip ID on detail header |
| app-title | display | 22/28 | 700 | .12em | App name |
| dialog-title | display | 20/26 | 700 | .14em | Dialog titles (amber) |
| button | display | 15/20 | 700 | .18em | Primary, pass/fail buttons |
| panel-heading | display | 15/20 | 600 | .14em | Panel headings (amber) |
| nav | display | 14/18 | 600 | .12em | Nav, ghost buttons |
| value | mono | 16/22 | 400 | — | Inputs, key values |
| body | mono | 15/22 | 400 | — | Tables, body text |
| caption | mono | 13/20 | 400 | — | Help text (muted) |
| label | mono | 12/16 | 400 | .12em | Field labels (muted, uppercase) |
| micro | mono | 11/14 | 400 | .14em | Column headers, tags |

## Shapes

- **Panel:** `surface-2`, 1px `line` border, 18px (`bracket`) 2px amber brackets top-left and bottom-right; 24px on dialogs. Padding 18px × `space-5`. Panels sit `space-4` apart.
- **Control cut:** `clip-path: polygon(C 0, 100% 0, calc(100% - C) 100%, 0 100%)`, C = `cut-sm` 7px (segments), `cut-md` 8px (chips, badges), `cut-lg` 10px (active nav, pass/fail, primary), `cut-xl` 14px (full-width save). Clip-path also clips focus outlines: draw focus rings with an inset box-shadow or pseudo-element.
- **Input:** `surface-0` well, 1px `line-strong` border, 3px left edge; focus turns the border `amber`.
- **Header:** 6px hazard stripe (`amber`/`surface-0`, 10px bands at 135°), then a 78px bar with a `line` rule. Screen padding `space-5` top, `space-7` sides.

## Motion

Short, mechanical, always skippable. Animate only `transform`, `opacity` and sparing `clip-path`.

| Moment | Animation | Duration · easing |
|---|---|---|
| Screen enters | Amber scan line (`glow-amber`) sweeps top to bottom | 550ms · ease-in |
| Panels appear | Slide in from left 26px, staggered 40–80ms | 420ms · cubic-bezier(.2,.8,.2,1) |
| Table rows appear | Same slide, staggered 40–50ms | 350ms · ease-out |
| Tab change | Amber indicator slides to the new tab | 320ms · cubic-bezier(.7,0,.2,1) |
| Save | Cyan fill sweeps across button; label → "LOGGED ✓" for ~1.4s | 550ms · cubic-bezier(.7,0,.2,1) |
| Bars | Grow from left (in ECharts animation config for charts) | 700ms · cubic-bezier(.7,0,.2,1) |
| Dialog opens | Scrim fades; dialog unfolds from its middle (use `scaleY` on low-end tablets) | 250ms fade · 400ms unfold |
| Hover, focus | Colour/border | 200ms |

All motion is off under `prefers-reduced-motion: reduce` and with the app's Motion setting off (zero the duration tokens). Nothing loops except the cursor blink.

## Components

- **Button:** primary (amber fill, cut), ghost (dashed amber, for "+ ADD …"), secondary (outlined, Cancel/Back). Uppercase verbs. One primary per screen.
- **Panel:** as above, heading row with optional `micro` tag on the right.
- **Field:** uppercase label + input well; units in the label, e.g. "DISTANCE AFTER (µm)"; `inputmode="decimal"` for numbers; real `<label for>`.
- **Segmented / chips:** `surface-3` options, selected = `cyan`; 2–5 options, else a select.
- **ResultBadge:** PASS `cyan` / FAIL `fail`, display face, always shows the word.
- **NavBar:** LOG · SETUP · ANALYZE · CHIPS · TOOLS · RECIPES; 108×46 items; active = amber with `cut-lg`.

## Don't

- Round a corner, add a gradient, or use a hue outside the palette.
- Use `fail` for anything that isn't a failure.
- Put body text in Chakra Petch, or headings in lowercase.
- Drop a tap target below 44px to fit more; scroll instead.
