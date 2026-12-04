# Laptop layout v1: mockups for review

2026-11-24 · Status: built in v0.1.0-laptop-preview. **Since 2026-12-03 (v0.4.0) the laptop is Jin's own, one laptop beside the phone:** Who's logging? (board 02), the operator in the top bar and the Operators tab (board 11) are gone. The rest of the layout holds.

At first the team was to log chips on shared Windows laptops at the microscope desk. The phone app stays Jin's. These mockups show the laptop layout: keyboard, mouse and a USB barcode scanner that types the code and presses Enter. There is no touch and no gloves.

## Open the mockups

- `index.html`: every board in order, each one a 1366 × 768 app frame scaled to the page width, with a note under it. It loads the fonts from `../2026-11-23-phone-v1/fonts/`.
- `index.standalone.html`: the same page with the fonts inlined as base64 (241 KB). Use this one to publish or send.
- `screenshots/*.png`: each board at 1366 × 768. `screenshots/1920/*.png`: the same boards at 1920 × 1080.
- `index.html?board=06` shows one board at the full window size.

Rebuild after you change `src/`:

```bash
node design/2026-11-24-laptop-v1/src/build.mjs   # writes both pages and lints them
node design/2026-11-24-laptop-v1/src/shoot.mjs   # screenshots + render checks at both sizes
```

`build.mjs` fails on a colour literal outside the `:root` token block, a rounded corner, an external URL or an off-glossary word. `shoot.mjs` fails when fonts do not load, when a `µm` renders as a capital mu, or when text is cut off or spills out of its panel. Both pass at this commit.

## Boards

| # | Board | Replaces on the phone |
|---|---|---|
| 01 | App frame, empty Home, scan result | Tab bar, scan FAB, Scan (14) |
| 02 | Who's logging? | New |
| 03 | Home: route counts, fixtures, today's activity | Home (01), Grind & Polish (04) |
| 04 | Check-In, accept | Check-In (02) |
| 05 | Check-In, reject with reason suggestions, offline | Check-In (02) |
| 06 | Fixture run + new pass, readings typed per slot | Fixture run (05, 06), New pass (05d), Pass entry (07) |
| 07 | Pass view, fix a reading, edit log | Pass view (05b) |
| 08 | Remove slot, Rework | Remove chip sheet (09, 05c) |
| 09 | Final inspection + Check-Out | Final inspection (10) |
| 10 | Chips table + chip detail panel | Chips (11), Chip detail (12) |
| 11 | Setup: sync folder, sync conflict, operators, backup | Setup (17), Settings (22) |
| 12 | Analyze, layout only | Analyze (13) |

Not drawn yet: Mount, Polish one at a time, the chip type editor, Recipes, Tools & films and the full shortcut sheet. They follow the same frame and the same rules.

## Layout principles

### Frame

- **Top bar, 56 px.** The global scan box, the sync status and the operator with **Switch**. These three never move.
- **Left rail, 232 px.** Home, Chips, Analyze and Setup, as on the phone tab bar. The five route steps sit under Home with live counts, and Failed chips sits below a dashed divider. Any step is one click away from any screen, so Home is no longer the only way in.
- **Screen title bar, 64 px.** Breadcrumb, back button, title and subtitle, with screen actions on the right. Setup puts its tabs here.
- **Content.** A CSS grid of two or three columns with the 12 px panel gap. Lists that grow (Chips, This session, Today) scroll inside their panel. The page itself does not scroll at 1366 × 768.
- **Side panels replace bottom sheets.** Pass view and Remove slot open as a 480 px panel from the right. The screen behind stays visible and dims. Esc closes the panel.

### Sizes and tokens

All colours, type, spacing and cuts are CSS variables generated from `design/tokens.json`, with the same names as `src/ui/tokens.css`. Clickable things stay at least 44 px and inputs stay 48 px, as rule 6 requires. Clickable table rows are 44 px, and a row with a reading input grows to fit the 48 px input. Read-only tables, such as the pass list in Chip detail, use 32 px rows. Four new sizes are proposed for `tokens.json`: `rail-w` 232 px, `top-h` 56 px, `drawer-w` 480 px and the 1366 × 768 frame.

At 1920 × 1080 the same grids stretch. Fixed columns keep their width and the flexible columns take the extra space.

### Keyboard flow

- **Ctrl+1 to Ctrl+4** open Home, Chips, Analyze and Setup. **F2** focuses the scan box. **Esc** goes back or closes a side panel. **?** shows every shortcut.
- **Check-In** needs three actions per chip: scan, type the µm above square, press Enter. Enter saves as Accept and loads the next expected chip. **R** switches to Reject and puts the cursor in the reason box.
- **New pass** fills the batch inputs from the last pass (**Ctrl+D**). Each reading is typed with the number row or numpad. **Enter** or **Tab** moves to the next running slot, **Shift+Tab** moves back, and **Ctrl+Enter** saves the pass in one transaction. Removal and the near-switch state update as you type.
- **Choices** have one-key shortcuts, shown on the buttons: A and R on Check-In, 1, 2 and 3 for Stand By, Rework and Fail, P, W and F on Final inspection.
- **Reasons** use one box: type to filter earlier reasons, then press Enter to pick the top suggestion. A new reason is kept as typed and joins the list, so Pareto counts still group by reason.

### Scanner focus rules

The USB scanner types fast and ends with Enter. Where the code lands:

1. If a chip ID field has focus, the code goes there. The Check-In and Final inspection barcode fields are chip ID fields.
2. If no text field has focus, the code goes to the global scan box. The current screen decides what happens next. Check-In loads the chip, Final inspection picks it from the waiting list, Chips selects its row, and any other screen opens the chip, or the step where it waits.
3. If a reading or another text field has focus, a burst of keys faster than a person types, with letters and an Enter, is treated as a scan. The app removes those keys from the field and routes the code as in rule 2. A scan never ends up inside a µm reading.
4. A code that is not a chip ID but matches an operator badge switches the operator.

Rule 2 is how the phone build behaves today (`src/screens/useScannerKeys.ts`). Rules 3 and 4 are new.

### Operators and sync

- The operator is a name, not a login. Every record, fix and edit log entry stores who saved it and on which laptop.
- Each laptop keeps its own SQLite database. Sync uses the Box Drive folder: each laptop writes only its own change file there and reads the files of the others. No two laptops ever write the same file, and the database never sits in Box, so Box cannot corrupt it.
- When two laptops change the same value before they sync, the app shows a conflict with a one-click choice. Both values stay in the edit log.

## Open questions for Jin

1. **Left rail with the route steps under Home.** Yes, or a top bar with Home, Chips, Analyze and Setup only?
2. **Fixture run and new pass on one screen (board 06).** Yes, or keep the phone's two steps?
3. **Enter saves a Check-In as Accept.** Is that too fast? The alternative is Enter to confirm the reading and a second Enter to save.
4. **Free-text reasons with suggestions.** You asked for this on Check-In reject. Should Remove slot and Final inspection fail reasons work the same way? Board 08 assumes yes.
5. **44 px targets on a mouse laptop.** Keep rule 6 as it is, or allow 36 px rows on the laptop for denser tables?
6. **Who's logging.** Pick at app start and on Switch, and again after 30 minutes idle. Is 30 minutes right? Do operators have badges with barcodes?
7. **Owner-only settings.** Should only Jin change the sync folder, operators and chip setups?
8. **The phone and sync.** Does Jin's phone join the Box sync, or stay a separate log?
9. **Photos.** The laptops have no camera button. Should Final inspection accept an image file from the microscope PC?
10. **Two people on one fixture.** Can two laptops enter passes on the same fixture run? If not, the second laptop shows "Arjun is entering pass 5 on DESK-1" and opens read-only.
11. **Box Drive at work.** Is Box Drive allowed on the work laptops, and is it the same folder for everyone?
12. **Laptop names.** DESK-1, DESK-2 and DESK-3 are placeholders. What should each laptop be called?

## Data

Every number comes from `design/2026-11-23-phone-v1/sample-data/` and the live state in `screens/Prototype.dc.html`. `src/data.mjs` computes counts, removals and averages from those records. Chip IDs are shown in a long synthetic form, for example `LPDN2-W90D-904-0041-X`, to prove that 21-character IDs fit. The last four digits match the sample dataset. Operator names and laptop names are made up. No real work data is in this folder.

## Files

| Path | What it is |
|---|---|
| `index.html` | The board page, fonts linked |
| `index.standalone.html` | The board page, fonts inlined |
| `screenshots/`, `screenshots/1920/` | One PNG per board at each size |
| `src/build.mjs` | Builds both pages from tokens, CSS and boards, then lints them |
| `src/boards.mjs` | The markup of every board and its note |
| `src/data.mjs` | Synthetic data and the computed numbers |
| `src/laptop.css` | Laptop styles, ported from the phone `hud.css` onto tokens |
| `src/shoot.mjs` | Screenshots and render checks with Playwright |
