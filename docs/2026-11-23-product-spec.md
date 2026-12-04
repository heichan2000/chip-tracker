# Chip Tracker: product spec

2026-11-23 · Jin · Replaces `docs/archive/2026-11-22-product-spec.md`. Screens: `docs/2026-11-23-screens.md`. Design: `docs/2026-11-23-design-handoff.md`.

## Purpose and scope

Chip Tracker is a personal, local-first tracker builder. It logs every chip I work on, pass or fail, with each operation, tool and result, and I decide inside the app what gets tracked for each chip type. The goal is to find defect patterns and improve recipes over time.

**The gap it fills**

- The lab MES only records pass/fail and move-outs to shipping. It holds no grinding, lapping or polishing data and no recipes.
- The team tracks Iceman in an Excel sheet, one sheet per chip type, because chips differ in fixtures, recipes, operations and properties.
- LPDN2, the new chip, has no tracker at all.

**Scope of v1**

- One universal app for every chip type, present and future.
- **One user (me) on two devices: my Android phone (portrait) and one Windows laptop.** Personal data collection and backlog, not an MES replacement and not a team tool. The team keeps its Excel sheets. (Changed 2026-12-03.)
- Data stays on my devices. The phone's records reach the laptop as an exported file that I import there. No Box, no shared folder, no cloud.
- No operator picker: every record is stamped with my name.
- Every chip I work on is logged, pass or fail.
- Built in: chip ID (a barcode), chip name, chip type, timestamps, and the route/status workflow below. Every field, layer, material, check and choice list is defined by me in the app.
- Input: a USB-C barcode scanner that types like a keyboard, with camera scan as fallback.
- No lots. Chips arrive in a group; I can import an expected chip list from Excel.

## How the work flows

Each chip type has a **route** I set up in the editor. LPDN2 and Iceman both use:

1. **Check-In** (per chip): inspect the chip fresh from dicing (my checks) and pre-measure how far it is above the polish square (e.g. 125–175 µm). Accept → it waits to mount. Reject (with a reason) → it leaves the route.
2. **Mount** (fixture): chips go into a fixture's numbered slots 1..n. Fixtures belong to one chip type (fixed angle): LPDN2 fixtures hold 6, Iceman's hold 16. Scan a chip into a slot.
3. **Grind & Polish** (fixture run): the fixture goes on the machine for **passes**. A pass has batch inputs shared by every slot (film grit, film, time, rpm, machine setting) and one microscope reading per slot (µm left to square, measured at the desk). Film phases in the recipe: 9 µm down to about 30 ± 10 µm above the square, 3 µm down to about 10 µm, then 0.5 µm polish to the square. 6 µm exists but isn't used yet. Each phase is batch or one-at-a-time per chip type (LPDN2 polishes one at a time; Iceman batch-polishes).
4. **Final inspection** (per chip): checks, final thickness, photo; Pass, Rework or Fail.
5. **Check-Out**: a tick once the chip is logged in the company MES and moved out to shipping.

**Off the route.** A chip can come off the fixture mid-run as:

- **Stand By:** reached the square early (or waits its turn while others polish one at a time); goes to Final inspection.
- **Rework:** failed but fixable (e.g. minor skew over tolerance). Same ID, back to the Mount queue, rework count +1.
- **Fail:** can't be reworked (past the polish square, split, heavily damaged).

Fail reasons come from my own list.

## Core concepts

The app separates what a chip type *is* (its setup) from what *happened* to each chip (its records). I build each chip type's setup in the editor; the app generates the logging screens from it.

**What I define per chip type**

- **Route:** ordered steps, each with a mode: per chip, fixture (mount), fixture run (passes), or check (a tick).
- **Fixtures:** IDs and slot counts.
- **Film phases** of a fixture run: grit, batch or one at a time, and the switch points (recipe values).
- **Fields** at any step: shared by the batch or per slot on a fixture run; per chip elsewhere.
- **Layers:** any number, each with a material from my materials list (e.g. Iceman: glass + silicon ground together, about 50/50 of the grinding face).
- **Choice lists:** fail reasons, defect types, checks, anything I count.

**Field types:** number (unit, optional min/max), choice, text, pass/fail, photo, tool reference (counts usage), calculated (from other fields). Optional role: input or outcome.

**Setups are versioned.** A field added later shows blank on older chips; hidden fields keep their data; renames keep history; each chip records the setup version it was logged with.

## Corrections

Readings get mistyped at the microscope. Any logged pass can be opened and corrected. The app keeps the old value, the new value and the time in an edit log, recalculates what depends on it, and marks the pass "edited". Nothing is overwritten silently.

## Tools and consumables

I create tool types and tools; none are assumed. Films are logged by grit, and a film ID is optional (only when I want to follow its wear). Each tool has a usage count (from logged passes), in-service and retired dates, and an optional barcode. Fixtures count runs.

## Recipes and R&D

A recipe is a versioned preset for a chip type's Grind & Polish: phase presets and switch points. Logging pre-fills from it. Each version has a change note. Planned vs actual: when I change a pre-filled value, both values and a reason are kept, and the recipe screen shows how many chips deviated and why.

## Analysis

Works on whatever fields I define; nothing depends on field names.

1. Field vs field scatter, coloured by any choice (e.g. switch point vs total time, pass vs fail).
2. Counts by choice: Pareto of fail events (rework + fail reasons) with cumulative share.
3. Pass rate grouped by recipe version, slot position, film or any input.
4. Any field against a tool's usage.
5. Saved views.

Every rate shows its sample size (n). Later (opt-in, local by default): similar-chip lookup, plain-language questions, defect photo classification.

## Logging at the machine

Seconds per entry, gloves on: scan instead of type, batch inputs once per pass, a keypad for readings, "same as last pass", a timer, photo now / details later, works offline.

## Excel

- Export: one sheet per chip type in the team's column style, plus raw values and field definitions, so an export doubles as a backup.
- Excel file (laptop, from v0.3.0): the laptop keeps one workbook, `Chip Tracker.xlsx`, with everything an export holds. Each update replaces the whole file. **Update now** updates it at any time. The end-of-day switch is off at first. Once it is on, it updates the file at 5:00 PM laptop time, or at the time you set. If the app is closed or the laptop is asleep then, the update runs when the app is next open. If the file is open in Excel, the old file stays, Home and Setup show why, and the end-of-day update tries again every 5 minutes. The file is in the app's local data folder. Nothing can change its place or upload it. This Excel file and the export are the app's only output.
- Import: the expected chip list; optionally the team's Iceman history (pending permission).

## Open questions

- [ ] Are photos allowed at work? (Photo screen is designed; can be turned off.)
- [ ] Is it OK to import the team's Iceman Excel history?
- [ ] Is 9 → 3 at 30 ± 10 µm and 3 → 0.5 at ~10 µm right for every chip type, or only the current recipes? (Kept as recipe values either way.)
- [ ] Which phone exactly (affects the spike: USB-C OTG scanner, camera).
