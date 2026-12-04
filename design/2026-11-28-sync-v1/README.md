# Sync screens v1: mockups for review

2026-11-28 · Status: built in v0.2.0. **Since 2026-12-03 (v0.4.0) only the phone-file parts hold:** the cards (boards 16 to 21), chip history marks (22), the import summary (23) and the phone export (24). The sync status line and panel (13), the shared-folder half of Setup › Sync (14, now Setup › Phone files) and the shared-folder banner (15) are gone.

The sync engine is built on `wip/sync-build` (`docs/2026-11-24-sync-and-operators-design.md`). Its screens need designs first (rule 6). These boards draw them on the laptop v1 frame, plus one phone board. Each board shows only data the engine has, and marks the rest with a dashed **G** tag. The G numbers match the gap list below.

## Open the mockups

- `index.html`: every board in order, with a note under each one. Laptop boards are 1366 × 768 scaled to the page. The phone board shows at 390 × 844.
- `index.standalone.html`: the same page with the fonts inlined. Use this one to publish or send.
- `screenshots/*.png`: each board at its own size.
- `index.html?board=16` shows one board at the full window size.

Rebuild after you change `src/`:

```bash
node design/2026-11-28-sync-v1/src/build.mjs   # writes both pages and lints them
node design/2026-11-28-sync-v1/src/shoot.mjs   # screenshots + render checks
```

Both reuse the laptop v1 generator (`../2026-11-24-laptop-v1/src/build.mjs` and `shoot.mjs`), its CSS and its frame. `src/sync.css` adds the card, mark, banner and phone styles. The same lint and render checks apply.

## Boards

| # | Board | What it decides |
|---|---|---|
| 13 | Sync status · top bar and panel | The one-line status and the side panel it opens: times, rows waiting, files held or waiting, missing rows, Sync now, Publish everything I hold |
| 14 | Setup › Sync | Box folder, this laptop's label, devices read, the three actions, what syncs, operators |
| 15 | Home · sync card count and update banner | Where the card count sits on Home, and the banner for a file that needs a newer app |
| 16 | Sync card · two outcomes | A chip fork (Pass on DESK-1, Rework on DESK-3), the list and its filters |
| 17 | Sync card · fixed two ways | One reading corrected on two laptops |
| 18 | Sync card · two values | A register set two ways (FX-LP-02 slots) |
| 19 | Sync card · picked two ways | Two picks that did not see each other |
| 20 | Sync card · two LPDN2 setups | The phone's v3 and the laptops' template v1 meet once (Jin's answer 2) |
| 21 | Sync card · deleted, then logged | Restore or Keep deleted |
| 22 | Chip detail · timeline marks | Duplicate, provisional and conflict marks in the history |
| 23 | Import a phone file | The import steps and the result summary |
| 24 | Phone · export for the laptops | Export changes and Export everything on the phone |

## Questions for Jin

1. **Status as a side panel (board 13).** Clicking the top-bar sync status opens a panel over the current screen, not Setup › Sync as board 11's note said. Yes?
2. **Separate Sync and Backup tabs (board 14).** Board 11's Sync & backup tab splits in two, because sync needs the room. Yes?
3. **Anyone may pick a card (boards 15 to 21).** Every operator sees the count and may resolve a card. The alternative is Jin only, which needs an owner check that does not exist yet. Yes?
4. **Provisional results count (boards 15, 22).** While a card is open, counts and next actions use the provisional side, and Check out still works. Yes?
5. **Both sides stay in the chip history (board 22).** Duplicates and the losing side show dimmed with a mark, not hidden behind a toggle. Yes?
6. **What is in the next phone file (board 24).** Show the rows by kind, which needs engine work (G10), or only the row count the engine has today?

## Engine gaps

| | Gap | Boards |
|---|---|---|
| G1 | No table, file or command holds a device label. Every board names devices (DESK-2, Jin's phone). The engine knows only device ids | all |
| G2 | `SyncStatus.folder` is `ok` or `none`. There is no folder path, no missing-folder state and no command to pick the folder | 14 |
| G3 | No last publish time or last export time. The last merge time is in `sync_applied.at` but not in `SyncStatus` | 13, 24 |
| G4 | No per-device list: last file read and rows seen. The data is in `sync_applied` | 14 |
| G5 | Card `detail` holds raw ids. Screens need chip codes, fixture, pass, slot and field labels, setup version numbers, and operator names, hidden operators included (`operators()` drops them) | 16 to 21 |
| G6 | A fork card holds each side's first events only. It has neither what followed on each side nor the pick writes, so "picked two ways" can't name who picked what | 16, 19 |
| G7 | A value card's heads carry the new value, not the value it replaced (`value_edits.old_*` has it) | 17 |
| G8 | `TimelineItem` has no merge state, device or event id, so chip detail can't mark entries or link to the card. `chip_events.merge_state` exists | 22 |
| G9 | `importSyncFile` returns only a status word. The summary needs the file's device, range and rows, and the merge counts (`MergePlan` has `inserted` and `parked`) | 23 |
| G10 | `exportSyncFile` returns rows only after saving. A preview by kind needs a read before the export | 24 |

Smaller ones, not tagged: a held file doesn't say which app version it needs, `filesAheadMs` doesn't name the device, and the parked count doesn't say whose rows the parked rows wait for.

## Data

`src/data.mjs` builds one synthetic state on top of the laptop mockups' chips (which come from `design/2026-11-23-phone-v1/sample-data/`). That state has `sync_applied` ranges per device, DESK-2's outbox, files held or waiting, and six cards shaped like `sync_cards` rows. Every count, gap range, chip count per version and route count is computed from it. The missing phone rows 301 to 412 come from the same gap rule as `engine.gaps()`. "Today" is Mon Dec 7, after the laptops started. The laptops' chips use template v1 here, while boards 04 to 10 of the laptop page say v3 because they came from the phone sample data. Device names, operator names and chip IDs are made up. No real work data is in this folder.
