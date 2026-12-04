# Chip Tracker

Personal, local-first app for logging every chip I (Jin) grind, lap and polish at work, pass or fail, with the operations, tools and results, so I can find defect patterns and improve recipes per chip type (LPDN2, Iceman, and any new type). **One user (Jin) on two devices:** an Android phone (portrait, USB-C barcode scanner) and one Windows laptop (keyboard, mouse, USB scanner). The team stays on its Excel sheets. Works fully offline.

Status (2026-12-03): **v0.4.0, single user.** The work loop, Chips, Scan and Settings run on the phone and the laptop. The phone's records reach the laptop as an exported `.ctsync` file that the laptop imports (Setup › Phone files); conflicts show as sync cards on the laptop. The laptop keeps one Excel file, the app's only output. No Box, no shared folder, no operator picker: records are stamped Jin. Deferred: chip type editor, Recipes, Tools & films, Analyze. The design is in `docs/2026-11-23-design-handoff.md`.

## Read these first

| Doc | What it holds |
|---|---|
| `docs/2026-11-23-product-spec.md` | What the app does and why: the route, fixtures, passes, statuses. Source of truth for features. |
| `docs/2026-11-23-design-handoff.md` | **How to build the UI from the design files**: reading them, navigation, visual system, components, motion, behaviour rules, glossary, sample data, gaps. |
| `docs/2026-11-23-screens.md` | Every screen (22 + prototype), what it shows and does, its design file and screenshots |
| `docs/2026-11-23-data-model.md` | SQLite schema draft: setups, route steps, fixtures/runs/slots, passes, edit log, backups |
| `docs/2026-11-23-tech-stack.md` | Chosen stack (phone-only v1), alternatives, the week-1 spike checklist |
| `docs/2026-11-23-build-plan.md` | Milestones in order, with done-criteria |
| `docs/research/2026-11-22-tech-stack-report.md` | Full research behind the stack choice, with sources |
| `design/2026-11-23-phone-v1/` | **The design**: `screens/*.dc.html` (layout + behaviour spec), `screenshots/*.png` (visual target), `hud.css`, `fonts/`, `sample-data/`, `viewer/` |
| `design/tokens.json` | Design tokens. The only place colour/type/spacing values live in code |
| `docs/2026-11-22-design-system.md` | Token names and design principles (still current). Where it differs from the handoff on components or sizes, the handoff wins. |
| `docs/archive/`, `design/archive/` | Superseded Nov 22 docs and mockups. **Do not build from these.** |

Live versions (for Jin; need a claude.ai login): phone design canvas + full-app prototype https://claude.ai/artifact/RYWq6viF8VENCj21smaiA3 · design system https://claude.ai/artifact/6g56CCRAvyPCoc1EdWBhtw

## Stack (decided, pending the spike)

Tauri 2 (Android for v1; Windows in v2) · React 19 + TypeScript + Vite · Base UI (headless) · TanStack Form v1 behind a field-type registry · tokens.json → Style Dictionary → CSS variables · CSS transitions + View Transitions API · ECharts 6 · SQLite (WAL, `synchronous=FULL`) via Rust commands · calamine (xlsx import) + rust_xlsxwriter (xlsx export) · Vitest, `cargo test`, Playwright · Python toolkit on the PC for analysis and model training.

## Rules that must never be broken

1. **Never hardcode chip fields.** Only chip ID, chip name, chip type and timestamps are built in. Every other field, layer, material, operation and choice list comes from the user's setup at runtime. No `thickness` column, no `film_grit` enum in code. Examples in docs and mockups are examples only.
2. **Old data never breaks.** Setups are versioned. Adding a field = new setup version; old chips show it blank. Hiding a field keeps its data. Renaming keeps history. Never drop or rewrite logged values in a migration.
3. **Every chip is logged, pass or fail.** Never design flows that only capture defective chips.
4. **Writes are atomic and safe.** A "log a pass" is one transaction covering all its rows, done in a Rust command. WAL + `synchronous=FULL` + foreign keys on. Take a `VACUUM INTO` snapshot before every migration and import. Soft-delete only (`deleted=1`); no hard deletes of user data from the UI.
5. **Offline and private by default.** No network calls unless the user turns on a cloud feature. No real work data in the repo, tests, fixtures, screenshots or commits: use the synthetic data generator. Treat chip names, recipes and photos as confidential.
6. **Use the design system and follow the design.** All colours, type, spacing, cuts and sizes come from `design/tokens.json` as CSS variables. No hex values in components. Touch targets ≥ 44px, inputs 48px. No rounded corners. Every animation respects `prefers-reduced-motion` and the app's Motion setting. Each screen must match its screenshot in `design/2026-11-23-phone-v1/screenshots/` and use the words in the handoff glossary (Home, Check-In, Grind & Polish, Check-Out, Stand By / Rework / Fail, µm left to square). Keep `µm` lowercase inside uppercase labels.
7. **UI is shell-agnostic.** All persistence goes through one `DataAdapter` interface with two implementations: Tauri (real SQLite) and in-memory (browser dev + Playwright). The React app must run in a plain browser with the in-memory adapter.
8. **Numbers come from data.** Counts, averages, rates and usage are computed from records, never typed into components or stored as totals. Unentered values show as "—", never a default. Corrections write an edit log entry; nothing is overwritten silently.

## How to work in this repo

- **Plan first.** For any multi-step task, outline the plan and wait for Jin's approval before changing files. After each major step, summarize what was done and what's next.
- **Ask before destructive changes.** Before deleting, overwriting or renaming an existing file, show what will change and wait for confirmation. Don't touch files outside this repo unless asked.
- **Test first on the data layer.** Use TDD for schema, migrations, EAV pivots, setup versioning, snapshot/restore and Excel round-trips.
- **Building UI from the design.** Read the screen's `.dc.html` (layout, copy, states, behaviour in `renderVals()`), check its screenshot, then build it from components and tokens. Open screens locally with `cd design/2026-11-23-phone-v1 && python -m http.server 8000` → `http://localhost:8000/viewer/viewer.html`. Seed the in-memory adapter from `sample-data/`.
- **Use pstack.** Installed with `/plugin marketplace add cursor/plugins` and `/plugin install pstack@cursor-plugins`; main entry `/pstack:poteto-mode`. It expects git, GitHub PRs and CI, so keep CI green (typecheck, Vitest, `cargo test`, Playwright smoke).
- **Naming.** New docs use `YYYY-MM-DD-descriptive-name.md`. Code files follow normal conventions for their language.
- **End of task.** List every file created or modified, with its path.

## Commands

Node 22.12+ (26 LTS on the dev PC), Rust stable, JDK 21, Android SDK + NDK (`ANDROID_HOME`, `JAVA_HOME`).

| Task | Command |
|---|---|
| Install | `npm ci` |
| Dev server (browser, in-memory sql.js, starts empty) | `npm run dev` → http://localhost:1420 |
| Dev with the synthetic sample data | `http://localhost:1420/?demo=1` · component gallery: `?gallery=1` |
| Typecheck | `npm run typecheck` |
| Unit tests (data layer, helpers) | `npm test` |
| Rust tests (transport, snapshots, photos, xlsx) | `cd src-tauri && cargo test` |
| e2e (Playwright on the production build) | `npm run e2e` (set `E2E_PORT` to avoid another checkout's port) |
| Design tokens → CSS | `npm run tokens` (dev and build run it too) |
| Android APKs, signed with the permanent key | `node scripts/build-android.mjs [phone\|emulator]` → `out/android/` |
| Install on a device | `adb install -r out/android/chip-tracker-<version>-phone-arm64-v8a.apk` |
| Windows installer, unsigned | `node scripts/build-windows.mjs` → `out/windows/` (`-x64-setup.exe`, per-user NSIS, no admin) |

The release keystore lives outside the repo in `C:\Users\shado\.chip-tracker-keys\` (see its README.txt). The app id `app.chiptracker.jin` and that key must never change, or updates can't install over the phone's data. On Windows the app keeps its data in `%LOCALAPPDATA%\app.chiptracker.jin\` (per Windows user; never Roaming).
