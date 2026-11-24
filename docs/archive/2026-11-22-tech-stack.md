# Tech stack decisions

2026-11-22 · Based on `docs/research/2026-11-22-tech-stack-report.md` (sources there). Status: **decided pending the week-1 spike.**

## Decision

One React web front end, packaged by **Tauri 2** as native apps for Android and Windows, with SQLite and Excel on the Rust side and a separate Python toolkit on the PC.

| Layer | Choice | Fallback |
|---|---|---|
| App shell | Tauri 2.12, Android + Windows targets | Capacitor 8 (Android) + Electron (Windows), same React code |
| UI | React 19 + React Compiler, TypeScript, Vite | Svelte 5 |
| Components | Base UI 1.x (headless, unstyled) | — |
| Dynamic forms | Field-type registry + TanStack Form v1 | TanStack Form v2 once stable |
| Design tokens | `design/tokens.json` → Style Dictionary → CSS custom properties (Tailwind v4 `@theme` optional) | — |
| Motion | CSS transitions/keyframes on duration tokens + View Transitions API | Motion or GSAP (both free) for timelines |
| Charts | Apache ECharts 6, tree-shaken, theme from tokens | Chart.js for very large scatters |
| Database | SQLite file, WAL + `synchronous=FULL`, writes as Rust commands (rusqlite or sqlx), migrations keyed on `PRAGMA user_version` | — |
| Photos | Files at `photos/<sha256>.jpg` + thumbnail BLOB in DB | — |
| Backup / sync | `VACUUM INTO` snapshots + `integrity_check`, copied to a synced folder (OneDrive/Drive/Syncthing) or shared from Android | Change-log merge with per-field last-write-wins, later |
| Excel | calamine (read), rust_xlsxwriter (write) | openpyxl on the PC to fill the team's template in place |
| Analysis / AI | In-app k-NN for similar chips; Python notebooks on the PC train models → ONNX → `ort` / onnxruntime-android; opt-in Claude Haiku for NL questions with fixed query tools on a read-only connection | Foundry Local (Windows), LiteRT-LM (Android) for on-device |
| Testing | Vitest, `cargo test`, Playwright against the browser build | — |
| Workflow | GitHub repo + CI from commit 1, pstack plugin | — |

## Why

- Only web-view shells let my HTML/CSS/JS skills and the CSS-based HUD motion carry over directly, with 100% shared UI code.
- Tauri gives both devices a real SQLite file from one codebase, plus the best maintained styled-xlsx writer and an ONNX runtime, all on the Rust side.
- A pure PWA is ruled out for primary storage: browser storage can be evicted or wiped.
- Sync engines (PowerSync, ElectricSQL, Turso offline sync, cr-sqlite) need server infrastructure or are beta/Android-unsupported. Snapshots are the safe version of "sync" for one user with two devices.
- JS Excel libraries are weak: SheetJS CE is off npm and drops styles; ExcelJS is unmaintained.

## Known risks

- Tauri mobile is widely called rough (mostly iOS complaints; Android + Windows is its best pair). Mitigated by the spike and by keeping the UI shell-agnostic behind a `DataAdapter`.
- Tauri 2.12 Android upgrades caused churn (Gradle 9, re-running `tauri android init`). Pin versions.
- The bundled SQLite must be newer than 3.51.2 (WAL-reset corruption bug). Check `select sqlite_version()` at startup.

## Week-1 spike (throwaway, on the real tablet)

Prove each item; if two or more fail badly, switch the shell to Capacitor + Electron and keep the React code.

- [ ] **Photo capture** saving to app storage (`<input type="file" capture>` or getUserMedia; no first-party Tauri camera plugin is confirmed)
- [ ] **Atomic multi-row write** via a Rust command (one "log a pass" = one transaction)
- [ ] **`VACUUM INTO` snapshot + export** through the Android share sheet / Storage Access Framework
- [ ] **20k-point ECharts scatter** renders and pans smoothly
- [ ] **One HUD screen** with tokenized transitions, operated with gloves
- [ ] Bonus: `select sqlite_version()` > 3.51.2; calamine reads the team's real workbook

## Still unverified (settle during the spike or when reached)

Camera route on Tauri Android · whether multi-statement JS transactions via tauri-plugin-sql stay on one connection · ECharts scatter speed on the tablet · calamine read support and umya-spreadsheet in-place edits · Android file export from Tauri · WebGPU in Android WebView (only for local LLMs, deferred).

## pstack notes

- Install: `/plugin marketplace add cursor/plugins` then `/plugin install pstack@cursor-plugins`. Entry: `/pstack:poteto-mode`; `/pstack:setup-pstack` writes model routing.
- Stack-agnostic, but assumes git, GitHub PRs, worktrees and CI.
- In Claude Code, Cursor-only steps (Bugbot, Automations) are skipped, and the Gemini reviewer falls back to the session model, so cross-model reviews are weaker.
