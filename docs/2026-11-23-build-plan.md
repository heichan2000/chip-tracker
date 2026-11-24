# Build plan

2026-11-23 · Replaces `docs/archive/2026-11-22-build-plan.md`. **v1 = Android phone only.** Order: data safety first, dashboards last. Each milestone ends with CI green and a short summary. Screen numbers refer to `docs/2026-11-23-screens.md`.

## M0 · Android spike (week 1, throwaway branch)

On the real phone: USB-C barcode scanner typing into a focused field (OTG), camera photo to app storage, atomic multi-row write (one pass = one transaction), `VACUUM INTO` snapshot + share-sheet export, one HUD screen with tokenized transitions operated with gloves, `select sqlite_version()` > 3.51.2.
**Done when:** each item passes or fails with notes. Two or more bad failures → switch the shell to Capacitor and keep the React code.

## M1 · Repo foundation

Tauri 2 Android + React 19 + TS + Vite; GitHub repo; CI (typecheck, Vitest, `cargo test`, Playwright smoke on the browser build); Style Dictionary from `design/tokens.json`; bundled fonts from `design/2026-11-23-phone-v1/fonts/`; `DataAdapter` interface with an in-memory adapter seeded from the sample dataset; app shell: hazard stripe, title bar, tab bar with sliding indicator, scan FAB, stack navigation with push/back/fade transitions, tap feedback, Motion setting + reduced motion.
**Done when:** the shell runs in the browser and on the phone and matches `01-home.png` frame-for-frame (empty content allowed).

## M2 · Data layer (TDD)

Schema from `docs/2026-11-23-data-model.md`, migrations (`PRAGMA user_version`), Rust write commands (one transaction per action), Tauri adapter, setup versioning, EAV pivots, value edit log, snapshots + integrity check + rotation, restore.
**Done when:** tests cover: new field → new setup version, old chips blank; hidden fields keep data; a pass writes batch + per-slot rows atomically; correcting a reading writes `value_edits` and recomputes averages; rework keeps the chip code and +1s the count; snapshot/restore round-trip.

## M3 · Sample data in the adapter

Port `2026-11-23-build-sample-data.py` output (and the prototype's current-day chips) into seed data for the in-memory adapter and Playwright. Assert the known totals (83 chips, 56/67/75% pass rates, 19 fail events). Never real work data.

## M4 · Work loop (screens 01–10)

Home counts → Check-In (session log, expected list) → Mount (slot rules, swap, busy fixtures) → Grind & Polish (cards, status tags) → Fixture run (phases, slot map, switch hints from the recipe) → Pass entry → Pass view (corrections + edit log) → Remove sheet (Stand By / Rework / Fail) → Polish one at a time / batch polish pass → Final inspection (Pass / Rework / Fail) → Check-Out tick.
**Done when:** each screen matches its screenshot and the full loop runs on the sample data in the browser and on the phone, gloves on.

## M5 · Chips, chip detail, scan, photo (11, 12, 14, 15)

Pinned filters, status badges, history timeline with expandable runs, scanner/camera lookup to the right next action, photos as `photos/<sha256>.jpg` + thumbnail.

## M6 · Setup (16–19)

First run, Setup hub, chip type editor (route steps with modes, film phases batch/one-at-a-time, fixtures, layers + materials, fields by step), Add field sheet with every field type and scopes (shared by batch / per slot).
**Done when:** I can build the LPDN2 setup from scratch on the phone, then Iceman's (16-slot fixture, batch polish).

## M7 · Recipes and tools (20, 21)

Versioned recipes with switch points and change notes, compare, planned vs actual; films by grit (optional IDs), usage from logged passes, retire/restore; fixtures with run counts.

## M8 · Backup and Excel (22)

Snapshot export through the share sheet, restore, Settings; Excel export (one sheet per chip type + raw values + field definitions) and expected-list import.

## M9 · Analyze (13)

Scatter, Pareto with cumulative %, pass rate by recipe/slot/film, saved views; all computed from the data; n on every rate.

## v2 and later

Work laptop at the desk (Windows build, scanner on the laptop, same data via snapshots); tablet layout; similar-chip lookup; Python notebooks → ONNX; opt-in plain-language questions; defect photo labelling → classifier; change-log sync.
