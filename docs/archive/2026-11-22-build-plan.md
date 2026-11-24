# Build plan

2026-11-22 · Order matters: data safety first, dashboards last. Each milestone ends with CI green and a short summary.

## M0 · Android spike (week 1, throwaway repo or branch)

Run the checklist in `docs/2026-11-22-tech-stack.md` on the real tablet: photo capture, atomic multi-row write, `VACUUM INTO` + share-sheet export, 20k-point ECharts scatter, one gloved HUD screen.
**Done when:** each item passes or fails with notes. Two or more bad failures → switch shell to Capacitor + Electron.

## M1 · Repo foundation

Tauri 2 + React 19 + TS + Vite scaffold; GitHub repo; CI (typecheck, Vitest, `cargo test`, Playwright smoke); Style Dictionary build from `design/tokens.json`; fonts bundled; `DataAdapter` interface with in-memory adapter; app shell with NavBar and screen-enter motion; Motion setting + reduced-motion.
**Done when:** the empty app runs in the browser, on Windows and on Android, styled with tokens.

## M2 · Data layer (TDD)

Schema + migrations (`PRAGMA user_version`), Rust write commands (one transaction per action), Tauri adapter, setup versioning, EAV pivot queries, snapshots (`VACUUM INTO` + integrity check + rotation) and restore, startup check of `sqlite_version()`.
**Done when:** tests cover: adding a field creates a new setup version; old chips read blank for it; hidden fields keep data; pivot returns correct typed columns; snapshot/restore round-trip.

## M3 · Synthetic data

Python generator for fake chip types, chips, passes, tools and recipes with planted correlations. Used by tests, demos and screenshots. Never real work data.

## M4 · Chip type editor

Setup screen and Add field dialog: chip types, layers, materials, operations (repeats in passes), all field types, choice lists, calculated fields, copy chip type.
**Done when:** I can build an LDPN2 setup from scratch on the tablet, including adding a fourth layer with a new material.

## M5 · Logging

Log screen generated from the setup via the field-type registry; passes; PASS/FAIL; save animation; "same as last"; photo capture → `photos/<sha256>.jpg` + thumbnail.
**Done when:** I log real LDPN2 chips at the machine with gloves, fast enough to keep up.

## M6 · Chips list and detail

Search, filters, chip detail with operations, passes, defects and photos.

## M7 · Tools and recipes

Tool types, tools, usage from `tool_usage`, retire; recipes with versions, change notes, pre-fill, planned vs actual with reasons.

## M8 · Backup and sync to the PC

Snapshot export to a synced folder / share sheet; restore UI; Settings screen.

## M9 · Excel

rust_xlsxwriter export (one sheet per chip type + raw values + field definitions); calamine import of the team's Iceman history (if permitted). Round-trip tests.

## M10 · Analysis

Field vs field scatter, counts by choice (Pareto), grouped results, tool-life charts, recipe comparison, pass/fail by input, saved views; n shown on every rate.

## M11 · Iceman

Set up Iceman from scratch to prove the app handles a very different chip.

## Later

Similar-chip k-NN; Python notebooks on snapshots → ONNX models in the app; opt-in natural-language questions (fixed query tools, read-only connection); defect photo labelling → classifier; phone layout; change-log sync.
