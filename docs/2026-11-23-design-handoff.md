# Design handoff: phone v1

2026-11-23 · Jin · Status: **approved for v1 and pitch**. The frontend design is good enough to build; a few areas are marked "not designed yet" below.

This document tells Claude Code how to turn the design files into the real app. Read it with `docs/2026-11-23-screens.md` (what each screen does) and `docs/2026-11-23-product-spec.md` (why).

Live canvas (for Jin, needs a claude.ai login): https://claude.ai/artifact/RYWq6viF8VENCj21smaiA3 · full-app prototype: open the canvas and play board 00. Claude Code cannot open it; everything it needs is in the repo.

## 1. What is in `design/2026-11-23-phone-v1/`

| Path | What it is | Use it for |
|---|---|---|
| `screens/Prototype.dc.html` | The whole app in one file: every screen, shared live state, real transitions, all flows wired | **Behaviour.** How screens connect, what each button does, how data changes |
| `screens/*.dc.html` (22 files) | One file per screen, each with its own small demo logic | **Layout and copy.** Exact structure, labels, spacing, states of one screen |
| `screenshots/*.png` | Every screen and key states rendered at 390×844 @2x | **Visual target.** Compare your build against these |
| `hud.css` | The shared Industrial HUD stylesheet every screen loads | Class names, values, keyframes (port into components + tokens) |
| `sample-data/2026-11-23-build-sample-data.py` + `2026-11-23-sample-dataset.json` | The one synthetic dataset behind every number on every screen | Seed for the in-memory adapter, Playwright tests and demo mode |
| `viewer/viewer.html` + `viewer/dc-lite.js` | A small local viewer for the screen files | Open any screen in a browser without claude.ai |
| `fonts/` | Chakra Petch 500/600/700 and IBM Plex Mono 400/500/600 (woff2, OFL) | Bundle these in the app (no Google Fonts call at runtime: offline rule) |

`design/tokens.json` (unchanged) holds the same colour, type and spacing values as `hud.css`'s `:root`. Tokens stay the single source in code (CLAUDE.md rule 6).

### Open the screens locally

```bash
cd design/2026-11-23-phone-v1
python -m http.server 8000
# then open http://localhost:8000/viewer/viewer.html  (list on the left, phone frame on the right)
# one screen only: http://localhost:8000/viewer/viewer.html?s=FixtureRun.dc.html
```

The viewer re-renders on every state change, so text inputs commit when you leave the field. That is a viewer limit, not the intended behaviour.

## 2. How to read a `.dc.html` file

Each file is a design-canvas document. Ignore the `<script src="./support.js">` and `/_blob/…` lines in `<head>`: the blob is `hud.css`.

```html
<x-dc>
  <helmet> fonts link + <style> extra CSS for this screen </helmet>
  <div class="app"> … markup with holes … </div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"motion":{…},"$preview":{"width":390,"height":844}}'>
class Component extends DCLogic { constructor(){ this.state = … }  renderVals(){ return { … } } }
</script>
```

- `{{name}}` / `{{a.b}}`: text or attribute filled from `renderVals()`.
- `<sc-if value="{{flag}}">`: render children when truthy. `<sc-for list="{{rows}}" as="r">`: repeat children per item.
- `onClick="{{fn}}"`, `onChange="{{fn}}"`: event handlers returned by `renderVals()`.
- `hint-placeholder-*` attributes are canvas hints only.
- The `<script>` holds the screen's demo logic: state shape, derived values, what each action does. Treat it as **behaviour spec**, not code to copy.

**Copy from the files:** layout, hierarchy, copy and labels, states, empty states, which control does what, numbers formatting (one decimal for µm), motion.
**Do not copy:** the dc template syntax, inline `style=""` values (map them to tokens/components), hardcoded sample data (load it through the `DataAdapter`), the demo-only toasts for features not built yet.

## 3. Navigation

- **Tab bar (4):** HOME · CHIPS · ANALYZE · SETUP. Sliding amber indicator under the active tab.
- **Scan FAB:** bottom right on Home, Check-In, Final inspection, Chips, Chip detail, Analyze. Opens Scan.
- **Stack navigation** inside a tab: push slides in from the right, back slides in from the left, switching tabs fades.
- **Full-screen tasks hide the tab bar and FAB:** Pass entry, Pass view (fix a pass), Polish one at a time, Scan, Photo.
- **Sheets** (bottom, over a scrim): Remove chip from fixture, Add field.
- Tab grouping (which tab stays lit): Home group = Home, Check-In, Mount, Grind & Polish, Fixture run, Pass entry, Pass view, Polish, Final inspection, Scan, Photo, First run. Chips = Chips, Chip detail. Analyze. Setup = Setup, Chip type editor, Recipes, Tools & films, Settings.
- After **Start run** on Mount, the new fixture run opens and Back goes to Grind & Polish (not to Mount).

```
Home ─┬─ Check-In ─────────────► (accepted chips wait for) Mount
      ├─ Mount ─ Start run ────► Fixture run (FX-…)
      ├─ Grind & Polish ─┬─ Fixture run FX-LP-01 ─┬─ + New pass ─► Pass entry (batch inputs → readings)
      │                  └─ Fixture run FX-ICE-02  ├─ Pass history row ─► Pass view (fix readings, edit log)
      │                                            ├─ Remove slot ─► Remove sheet (Stand By / Rework / Fail)
      │                                            └─ Polish ─► Polish one at a time (LPDN2) | batch pass (Iceman)
      ├─ Final inspection ─ Pass / Rework / Fail ─► Check-Out list (tick)
      └─ Failed chips (rework) ─► Mount
```

## 4. Visual system (Industrial HUD)

Dark, flat, angular, instrument-panel look. No rounded corners anywhere. Amber = attention and primary action, cyan = live/selected/OK, orange-red = fail.

**Colour** (`hud.css :root` = `design/tokens.json`)

| Token | Value | Use |
|---|---|---|
| surface-0 / 1 / 2 / 3 / 3h | #0b0f12 / #0e1418 / #11171b / #1a2328 / #243038 | app bg / slot & card bg / panel bg / chips, keys / hover |
| line / line-strong / line-soft | #27343c / #33444e / #1e292f | borders / inputs / row dividers |
| ink / ink-2 / ink-muted / ink-ph | #e6edf0 / #c3cfd5 / #93a3ab / #8496a0 | text / secondary / labels / placeholders |
| amber / amber-h | #ffb000 / #ffc233 | primary, headings, near-switch, rework |
| cyan | #4fd1e8 | selected chips, running, pass, progress |
| fail | #ff6b3d | fail, NG, reject |
| retired | #5b6b73 | retired tools |

**Type:** Chakra Petch (display: titles, panel headings, buttons, chips, numbers in slots) and IBM Plex Mono (everything else). Panel headings 13px/600, letter-spacing .14em, uppercase. Screen title 18px/700, .12em, uppercase. Body 15px rows, 12px secondary.

**Uppercase and units.** Uppercase headings turn `µ` into a capital Greek letter that reads as "M". Any `µm` inside an uppercased element must keep `text-transform: none` (the files wrap it in `<span class="mu">`). Add a test that no uppercased label renders "MM".

**Shapes:** panels have amber corner brackets (top-left and bottom-right). Primary buttons are full-width parallelograms (`clip-path` 14px). Status badges are slanted. Hazard stripe (4px amber/black) at the very top of the app.

**Sizes:** touch targets ≥ 44px; inputs and secondary buttons 48px; primary buttons 52–56px; keypad keys 52px; tab bar 72px; FAB 60px; screen title bar 64px; content padding 16px; panel padding 14px; gap 12px between panels.

## 5. Components (from `hud.css`)

| Class | Component | Notes |
|---|---|---|
| `.app` `.hz` `.bar` `.sub` `.ib` | Screen frame: hazard stripe, title bar with back/icon buttons (44px), subtitle | Title ellipsis on one line |
| `.body` / `.body.nt` | Scroll area; 104px bottom padding when the tab bar shows, 24px when it doesn't | Children must not shrink (`flex-shrink:0`) |
| `.panel` `.ph` `.tag` | Card with corner brackets; heading row with optional right label or grey tag | Panels enter with a staggered slide (`.d1`–`.d5`, 50ms steps) |
| `.btn` `.btn.full` `.btn.saved .fill` | Primary action; save shows a cyan fill sweep (550ms) before the screen updates | One primary per screen |
| `.ghost` `.sec` | Secondary actions: dashed amber outline (add / create) and solid outline (neutral) | |
| `.chip` `.chip.on` `.chip.off` `.seg` | Toggle chips and segmented controls; selected = cyan | OK/NG pairs: NG selected = fail colour |
| `.res.*` | Status badge: pass (cyan), fail/scrap (orange-red), rework (amber), run (grey), wait (muted) | Labels in §8 |
| `.row` `.go` `.cnt` `.kv` | List row with title/subtitle and arrow; key–value line | Tappable rows are buttons |
| `.slots` `.slot` (`.cur` `.done` `.near` `.out` `.empty`) | Fixture slot map, numbered 1..n as on the fixture | 3 columns for 6 slots, 4 for 16 |
| `.mini i.r/.p/.w/.f` | Mini slot map on fixture cards: running / stand by / rework / fail | |
| `.route i.d/.c` | Route progress (done / current) | 5 steps: CHECK-IN · MOUNT · GRIND & POLISH · FINAL · CHECK-OUT |
| `.track` `.bar-f` | Progress and chart bars, grow 700ms from the left | |
| `.tabbar` `.tab` `.fab` | Bottom navigation and scan button | |
| `.scrim` `.sheet` (`.grab` `.sh` `.sb` `.sf`) | Bottom sheet: grab bar, header, scroll body, footer actions | Slides up |
| `.keypad` `.key` `.big` | Numeric keypad for microscope readings + large readout | `⌫` and `.` keys use `.alt` |
| `.hint` / `.hint.c` | Amber (advice, film switch) / cyan (instruction) callout | |
| `.toggle` `.knob` | Switch row | |
| `.photo` | Photo placeholder (striped) | |
| `.pop` | Entry pop for new items | |
| Screen-level extras in helmets: `.toast`, `.sts` (status tags), `.wq` (waiting rows), `.rwdiv`, `.sd`/`.sx`/`.sy` (scatter), `.filt`/`.hscroll` (pinned filters), `.pvo` (full-screen overlay), `.tind` (tab indicator) | Port as components | |

## 6. Motion

| What | Spec |
|---|---|
| Screen push / back | slide 56px + fade, 320ms, cubic-bezier(.2,.8,.2,1); back from the left |
| Tab switch | fade 260ms |
| Tab indicator | slides between tabs, 320ms cubic-bezier(.7,0,.2,1) |
| Panel entry | slide from left 22px + fade, staggered 50ms |
| Scan sweep line | amber line sweeps down the screen once on enter, 550ms |
| Save | cyan fill across the button 550ms, then the change applies (row slides in, counts update) |
| Bars | grow from left 700ms |
| Sheet | slide up from bottom; scrim fades 250ms |
| New list item | slides down 10px + fades in, briefly tinted cyan |
| Tap feedback | every button/link scales to .96–.97 and brightens while pressed |
| Haptics | 12ms vibration on save and scan (Settings toggle) |
| Reduced motion | all animation off when the OS asks or the Motion setting is off (`.nomotion`) |

## 7. Behaviour rules the design relies on

1. **Home "Waiting for you"** lists the route steps with live counts: Check-In, Mount, Grind & Polish (chips on fixtures), Final inspection, Check-Out. A step with 0 fades. **Failed chips** (rework) sit below a dashed divider labelled "Off the route · only for failed chips" and disappear at 0. Rework is not a step.
2. **Check-In** walks the expected list in order. Save adds the chip to the top of "This session" (newest first, count in the header), advances to the next expected chip, resets the checks, and moves the "n of N expected" bar. Reject needs a reason. After the last chip: "All expected chips checked in".
3. **Mount never loses a chip.** Tap a slot to select it. Tapping a waiting chip fills the selected slot; if it was full, the old chip goes back to the waiting list (message names both). "Back to waiting" empties a slot. Busy fixtures can't be picked. Start run needs ≥ 1 chip.
4. **Fixture run statuses:** Running, Stand By (reached the square early, or waiting its turn in one-at-a-time polish), Rework, Fail. Grind & Polish cards show a count tag for each status (0 fades).
5. **Film switch hints** come from the recipe: on 9 µm a slot turns amber at ≤ 40 µm left (30 ± 10 band); on 3 µm at ≤ 10 µm. 0.5 µm polishes the last ~10 µm to the square. Numbers are recipe values, never code constants.
6. **Pass entry** has two steps: batch inputs shared by all slots (grit, film, time, rpm, setting, "same as last pass", timer), then one reading per running slot on the keypad. Unentered time/rpm are saved as blank and shown as "—", never invented.
7. **Passes are correctable.** Tapping a pass opens its readings; fixing one shows the new removal before saving; saving recalculates that pass's and the next pass's averages, updates the slot map if it was the latest pass, marks the pass "edited", and writes an **edit log** entry with old value, new value and time. Old values are never lost.
8. **Remove chip sheet:** one choice of Stand By / Rework / Fail plus a reason (for Rework and Fail). Removing the last running chip ends the run and frees the fixture.
9. **Polish:** LPDN2 polishes one chip at a time (queue, timer, checks, next); others are on stand by. Iceman batch-polishes as a normal pass on 0.5 µm. This is a per-chip-type setup choice (editor, route tab), not a branch on chip names.
10. **Final inspection:** Pass / Rework / Fail. Pass goes to the Check-Out list unless "Check out now" is on. Check-Out is a tick per chip.
11. **Analyze is computed from the data**, never stored: pass rate per recipe (finished chips), Pareto of fail events (rework + fail reasons) with cumulative %, switch point vs total time scatter. Every rate shows n.
12. **Recipes** are versioned; "planned vs actual" counts chips that changed a preset, with reasons.
13. **Demo-only actions** in the files (camera, USB scanner, Excel export, backup copy, restore) show a toast describing what the real feature does. Build the real feature or keep the toast clearly marked as not available.

## 8. Words to use (glossary)

| Use | Not |
|---|---|
| Home | Floor |
| Check-In | Intake |
| Grind & Polish | Grind & polish, Run step |
| Check-Out (logged in the company MES and moved out) | Log in MES |
| µm left to square | Distance above square, Last reading (as a title) |
| Stand By | Passed out, Side |
| Rework / Fail | Scrap |
| LPDN2 | LDPN2 |

Chip status badges: EXPECTED · WAITING · IN PROGRESS · FINAL · CHECK-OUT · CHECKED OUT · REWORK ×n · FAIL · REJECTED.

## 9. Sample data

`sample-data/2026-11-23-sample-dataset.json` + the chips defined in `screens/Prototype.dc.html` (`initial()`) form one consistent dataset: **83 chips** (51 LPDN2, 32 Iceman), Nov 11–23, recipes v1/v2/v3 (pass rate 56% → 67% → 75%), 19 fail events, fixture runs FX-LP-01 ×4, FX-LP-02 ×4, FX-ICE-02 ×2, films F9-007 (24 uses), F9-006 (16, retired Nov 17), F3-004 (18), F05-002 (16).

- Use it as the seed for the in-memory `DataAdapter`, Playwright fixtures and a demo mode.
- Every number on every screen must come from the data. Screens that show a count, average or rate compute it.
- It is synthetic. Real work data never enters the repo (CLAUDE.md rule 5).

## 10. Not designed yet (decide before building these)

- Iceman's chip type editor (the editor is shown for LPDN2; Iceman uses the same screen with its own setup).
- Tablet and laptop layouts (v2). Phone portrait only for v1.
- Real camera, USB-C scanner input, Excel export/import, backup copy/restore flows (toasts in the design).
- Empty and error states beyond: no runs, nothing to inspect, all checked in, nothing waiting, no chips match.
- Text inputs keep the user's value while typing (the viewer can't show this).
- When a screen scrolls, the last button can sit under the FAB; keep the 104px bottom padding so it scrolls clear.
- Accessibility pass: contrast of `ink-muted` on `surface-2` for 11–12px text, screen-reader labels on slot buttons (the files have `aria-label`s to start from).

## 11. Done means

A screen is done when it matches its screenshot at 390×844, uses tokens (no hex in components), meets the sizes in §4, animates per §6 with reduced motion respected, follows §7, uses the words in §8, and gets every number from the data layer.
