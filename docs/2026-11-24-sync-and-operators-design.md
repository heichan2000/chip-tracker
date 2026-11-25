# Multi-device sync and operators

2026-11-24 · Design for review. Nothing here is built yet. This replaces "Later sync" (Backups, item 4) in `docs/2026-11-23-data-model.md`.

## Goal

From next week, Jin's team logs chips on several shared Windows laptops. Jin's phone joins by file. Every device must end up with every chip, pass and correction. There is no server. Sync works offline, and it never loses or silently overwrites a logged value. Every record says who logged it and on which device.

## The design in brief

1. Each device keeps its own SQLite database. It writes only its own files, in its own folder under `chip-tracker-sync/devices/<device_id>/` in the team's Box folder. No device writes another device's file.
2. A change file holds facts. A fact is a row that is inserted once and never updated by sync. Merging is a union of facts.
3. Everything mutable is a cache or a register. A cache is recomputed from facts: chip status, placement, slot outcome, run end, current setup version, the current value of a corrected field. A register is a built-in column people change, such as a chip name or a `deleted` flag. Each change of a register is an append-only fact, and the latest one wins.
4. A hybrid logical clock (HLC) orders facts. A device never stamps a fact earlier than a fact it has already merged, so a wrong clock can't put an effect before its cause.
5. Rows with a natural key get a deterministic id: a UUIDv5 of the key. The same chip code checked in on two laptops is one chip id on both. Merge never remaps ids.
6. Chip events are folded in HLC order. An event that is no longer valid from the folded state is either a duplicate or a conflict. Conflicts stay in a Sync conflicts list until someone resolves them, and a resolution is itself a fact.
7. Each file applies in one transaction, together with the watermark of its source. A file carries a dependency vector, so it waits until the facts it builds on are present. Applying a file twice is a no-op.
8. Setup and recipe versions made in parallel are both kept. Version numbers are ranks by HLC. Each chip keeps the exact version it was logged with.
9. Operators are a synced table. "Who's logging?" picks one per device, and its id is stamped next to `device_id` on every row.
10. The phone exports "changes since the last export" as one file. A laptop imports it with the same merge and copies it into its own folder for the other laptops. Laptop to phone is not in v1.
11. Migration 002 is additive except for one step. That step re-keys natural-key rows on Jin's phone to their deterministic ids, in one transaction, after a snapshot.
12. A Vitest suite proves convergence. Three in-memory adapters exchange files through a fake folder in many orders and must end with identical databases.

## 1. What a change is

### Facts, registers and caches

The current schema (`src/data/migrations/001-init.ts`) already logs most history as rows. The planners in `src/data/commands.ts` update only a few columns. Those updates are either caches of history (`chips.status` follows `chip_events`) or registers. So sync needs no new history. It needs every mutable column to be one of the two kinds.

| Table | Kind | Id | Mutable columns |
|---|---|---|---|
| `chips` and its `records` row | identity | UUIDv5 of the chip code | `chip_name` register. `status`, `run_id`, `slot`, `recipe_id` cache |
| `records` (step, run, pass, slot reading) | fact | random | `deleted` register |
| `chip_events` | fact | random | new `merge_state` cache: applied, duplicate, conflict or voided |
| `field_values` | fact: the first value | record + field | `value_num`, `value_text`, `value_ref` cache: the latest correction |
| `value_edits` | fact | random | none. New `base_edit_id` |
| `runs` | fact | random | `phase_key`, `fixture_id` register. `ended_at` cache |
| `run_slots` | fact: the placement | run + slot | `off_status`, `off_after_pass`, `off_at` cache, from the leave event |
| `expected_lists` | identity | UUIDv5 of chip type, name and a hash of the codes | none |
| `expected_chips` | identity | UUIDv5 of list + chip | `checked_in_at` cache |
| `photos` | fact | random | `deleted` register |
| `chip_types` | identity | UUIDv5 of the name at creation | `name`, `deleted` register. `current_setup_version_id` cache |
| `setup_versions` | fact | random | `version` cache: the rank. New `based_on_id` |
| `step_defs`, `phase_defs`, `layer_defs`, `field_defs` | fact | random | none. A change is a new setup version |
| `choice_lists` | identity | UUIDv5 of chip type + key | none |
| `choice_items` | identity | UUIDv5 of list + key | `label`, `hidden`, `sort` register |
| `materials` | identity | UUIDv5 of the name | `name`, `deleted` register |
| `fixtures` | identity | UUIDv5 of the label at creation | `label`, `slots`, `deleted` register |
| `tool_types` | identity | UUIDv5 of the key | none |
| `tools` | fact | random | `retired_at` register |
| `recipes` | fact | random | `version` cache: the rank. New `based_on_id` |
| `saved_views` | fact | random | `name`, `config_json`, `deleted` register |
| `operators` (new) | identity | UUIDv5 of the name | `name`, `hidden` register |
| `sync_sets` (new) | fact: one register write | random | none |
| `sync_resolutions` (new) | fact: one conflict decision | random | none |
| `app_meta`, `sync_outbox`, `sync_sources`, `sync_files`, `sync_conflicts` (new) | local, never synced | | |

Rules that follow from the table:

- An identity row is a fact whose id comes from its natural key, so two devices can insert the same row. The earlier insert by (`hlc`, `device_id`) wins. If the payload columns differ, the other version goes to `sync_conflicts` and a card shows it.
- Every `deleted` column is a register. Soft delete stays the only delete (rule 4).
- `updated_at` is a cache everywhere. The `created_at`, `device_id`, `operator_id` and `hlc` of the insert travel with the fact.
- App settings in `app_meta` (motion, vibrate, check-out default) stay per device.
- One registry in code, `src/data/sync/registry.ts`, lists every table with its kind, primary key, payload columns, cache columns and registers. A test fails if a table in the schema is missing from it.

### Registers and corrections

A register write is a `sync_sets` row: `id, tbl, row_id, col, value, base_set_id, hlc, at, device_id, operator_id`. The current value is the set with the greatest (`hlc`, `device_id`, `id`). With no set, the value is the one in the winning insert. `base_set_id` is the set that was current when this one was written. Two sets with the same base and different values are a conflict.

Corrections already work this way. `value_edits` is the history, and `field_values` holds the current value. The new `base_edit_id` is the edit that was current when the correction was made. It is null when the correction replaced the first value. The current value is the latest edit by (`hlc`, `device_id`, `id`). Two edits with the same base and different new values are a conflict. Nothing is overwritten without an edit row (rule 8).

Last-write-wins stays only for registers and corrections. Everything else is a union of facts, or it is computed from facts.

### Ordering by a hybrid logical clock

Each device keeps its last HLC value in `app_meta`. Every command takes the next value and stamps it on each row it writes. A command that writes two events for one chip takes one value per event. The next value is built like this:

- physical part = the larger of the wall clock and the last physical part, in milliseconds
- counter = the last counter + 1 if the physical part did not move, else 0
- text form `2026-11-24T08:15:02.123Z#000003`, which sorts correctly as text

Merging a file sets the last value to the larger of the two. So a device that has seen a fact always stamps later facts after it, whatever its clock says. Prototype S9 shows the difference: with wall-clock order, a mount on a laptop 2 h slow sorts before the check-in it came from and becomes a false conflict. With the HLC it applies.

The tie-break everywhere is (`hlc`, `device_id`, `id`). Screens show wall times (`at`, `created_at`), never the HLC.

A clock that runs ahead pulls every device's HLC forward. Order then rests on the counter, which is still causal. The app never rejects a file for its clock, because that would hold data back. It warns instead (see failure modes).

### Identity

Deterministic ids are UUIDv5 with a fixed namespace in code. The name is the kind and the key parts joined by U+001F, for example `chip␟a123-07`. Keys are normalized to NFC, trimmed, and A to Z lowered, which matches SQLite `COLLATE NOCASE`. Python's `uuid.uuid5` computes the same ids, so the PC toolkit can join on them.

A natural key is fixed when the row is created. Renaming a fixture or a chip type is a register write, and the id stays. A later creation of the old name lands on the renamed row. The v1 UI has no renames.

Unique indexes:

- Kept: `chips_by_code` and the table-level `UNIQUE` keys on `choice_lists`, `choice_items` and `tool_types`. Their columns are the id's own key, so two devices can't produce two ids for one key.
- Kept: the `UNIQUE` keys on the definition tables and `field_defs_by_binding`. One device writes a whole setup version in one transaction, and versions are never merged.
- Kept: `UNIQUE (chip_type_id, version)` on `setup_versions` and `recipes`. Merge renumbers ranks in two steps: negate, then set.
- Made plain (dropped and created again without `UNIQUE`): `chip_types_by_name`, `materials_by_name` and `fixtures_by_label`, because a rename can reach another row's name, and `runs_one_open_per_fixture`, because two laptops can start one fixture. Commands still refuse duplicates on their own device. Merge reports them as conflicts.

Creating a row whose natural key matches a deleted row restores that row, with a register write of `deleted = 0`. Today a deleted chip's code can't be checked in again, because `chips_by_code` still holds it. With this rule the chip comes back with its history.

### Alternatives considered

**Row-level last-write-wins on `updated_at`.** This was the plan in the data model. Every row, caches included, is exported when it changed after the last exchange, and the newer row wins. It fails here for four reasons:

- `chips.status` from one device and `chip_events` from another can disagree, and nothing explains the status.
- Rework on one laptop and Pass on another is decided by the clock, silently. Rule 8 forbids that.
- `chips_by_code` and `UNIQUE (chip_type_id, version)` stop the merge when two devices create the same chip or version.
- "Changed after the last exchange" misses rows from a device whose clock is behind.

**Replaying a command log.** Each device publishes its commands (`logPass {…}`), and every device replays all commands through the planners. It fails for three reasons:

- Planners check the current state. A replayed command can fail on another device, and there is no row to show the failure.
- Every device must run identical planner code forever. A bug fix would change history.
- It replaces the domain layer. The chosen design keeps today's planners and tables.

A single shared database file in Box is ruled out entirely. SQLite needs file locks that Box does not provide, the `-wal` and `-shm` files sync separately, and Box makes conflict copies of the whole database.

## 2. Files in the shared folder

### Layout

```
<Box folder picked in Settings › Sync>/chip-tracker-sync/
  devices/
    <device_id>/
      device.json                          label, app version, schema, last publish. Only the owner writes it.
      2026-11/
        0000000412-0000000460.ctsync       outbox rows 413 to 460 of this device
      relay/
        <phone device_id>/
          0000000000-0000000300.ctsync     a phone file this laptop imported, byte for byte
      photos/<sha256>.jpg                  only when photo sync is on (question 3)
```

`device.json` is for people and for Sync status. Readers never trust it for correctness. They list the files.

Readers accept only two name patterns: `devices/<uuid>/<yyyy-mm>/<10 digits>-<10 digits>.ctsync` and `devices/<uuid>/relay/<uuid>/<10 digits>-<10 digits>.ctsync`. Anything else is ignored and counted in Sync status. That covers Box conflict copies, temporary files and files people drop in by hand. Month folders keep each listing short.

### File format

A `.ctsync` file is UTF-8 JSON Lines. Line 1 is the header. Every other line is one row.

```
{"format":"chip-tracker-sync","v":1,"schema":2,"device":"<uuid>","label":"LAPTOP-7","from":412,"to":460,
 "deps":{"<uuid of LAPTOP-2>":1203,"<uuid of Jin's phone>":300},"rows":48,"hlc_max":"2026-11-24T09:01:12.004Z#000000",
 "written_at":"2026-11-24T09:01:14Z","sha256":"<hash of every byte after line 1>"}
{"t":"chip_events","r":{"id":"…","chip_id":"…","type":"mount","from_status":"waiting_mount",…}}
```

- `from` and `to` are a range of the writer's outbox sequence. The file holds every outbox row with `from < seq ≤ to`.
- `deps` holds the writer's watermarks for the other sources at the time it wrote the file.
- `r` holds the payload columns from the registry. Caches are never in a file.

### Publishing

The outbox is filled where the writes happen. `insert()` in `src/data/sql.ts` tags each statement with its table and row. `run()` in the adapter appends an outbox row for every insert into a synced table, in the same transaction. Register changes go through a new `set()` helper, which inserts a `sync_sets` row, so they reach the outbox the same way. Plain `update()` is left for caches only. Merge writes its rows without tags, so merged rows never enter the local outbox.

A laptop publishes when it has unpublished outbox rows and either 30 s have passed since the last write or 2 min since the last publish. It also publishes on close. Each publish runs these steps:

1. Build a file from outbox rows `published_to < seq ≤ max`.
2. Write it to `.partial-<uuid>` in the target folder, and flush it to disk.
3. Rename it to its final name. Files are never changed after this.
4. Record the name and hash in `sync_files`, and set `published_to`.

A crash between steps 3 and 4 leaves a file the database doesn't know. On the next start the device rebuilds that range from its outbox. If the bytes match, it adopts the file. If they don't, another install is using this device id (see below).

On start, and once a day, a device checks the hash of each file in its own folder. A file that is missing or damaged triggers one new file covering `(0, max]`. Readers treat the overlap as a no-op. Relay copies are published and checked the same way, from a local copy of each imported file.

### Reading

A laptop reads the folder on start, every 30 s while the app is in front, every 2 min behind other windows, and on **Sync now**. For each source it lists the files with `to` above its watermark.

- A read that fails, takes over 10 s or fails the hash is "not ready". The device tries again on the next poll. Box online-only files land here when Box is offline. Listing a folder never downloads files.
- A file that is still bad after 1 h with the same size and time is "damaged". Its source stops at that file until a file that covers the range arrives. Every other source goes on.
- A deleted folder changes nothing for devices that already merged it, because its facts stay in their databases. A device that joins later can't get those facts. The rule is to never delete device folders, including those of retired laptops.
- Compaction is later work, not v1. A device may roll a month of its own files into one file with the same range, then delete the small files 30 days after. Readers need no change, because they check ranges, not names.

### Device identity over time

- `device_id` is created on first open and lives in `app_meta`. Today's `ensureDeviceId` in `src/data/adapter.ts` already does this.
- A device is a database. A shared Windows account gives one device per laptop. Personal accounts give one device per account per laptop. Both work without special cases.
- On Windows the database goes in `app_local_data_dir`. Today `src-tauri/src/lib.rs` uses `app_data_dir`, which is the roaming profile on Windows. A roaming profile would copy one database, and one device id, to several laptops. The Android path must not change, or the phone loses its data.
- `app_meta` stores a host fingerprint: the computer name and Windows user SID, or on Android an install id kept in `no_backup` storage. A mismatch at open means the database was copied or restored from a backup. The device then takes a new `device_id`.
- Restoring a snapshot always gives a new `device_id`. The restore command writes it right after the swap. The old id's files stay in the folder, and the restored device merges them like any other source, from watermark 0. It publishes its unpublished outbox rows under the new id. Some of them may repeat rows the old id already published, which is harmless. Without the new id, the restored device would reuse outbox numbers that readers have already passed, and its new rows would be skipped.
- A file in its own folder that this database can't rebuild from its outbox means a clone. The device stops publishing, takes a new id and says so.
- A reinstalled laptop starts empty with a new id and merges everything from the folder, including its old self. A reinstalled phone restores a snapshot, because v1 sends nothing to the phone.

## 3. Import and merge

### When a file can apply

All four must hold:

1. The header is valid, the hash and row count match, and every row's table and columns are in the registry.
2. The file's `schema` is not above this device's schema. A newer file waits, and the device shows **Update this laptop**.
3. `from` ≤ the source's watermark, so there is no gap, and `to` > the watermark, so something is new. When `to` ≤ the watermark, the file is skipped.
4. For every entry in `deps`, this device's watermark for that source is at least the entry, or the entry is this device.

Check 4 keeps foreign keys whole across devices. A pass logged on laptop B on a run that laptop A started waits until A's run has arrived.

### One file, one transaction

The merge is a planner like the others. TypeScript loads the current facts for every key the file touches and plans the statements. Rust runs them in one `tx` call (rule 4):

1. `PRAGMA defer_foreign_keys = ON`, so foreign keys are checked at commit and row order inside the file doesn't matter.
2. Each row is written with `INSERT … ON CONFLICT (<primary key>) DO NOTHING` for a fact. An identity row keeps the earlier insert, and a differing loser goes to `sync_conflicts`. The merge never uses `INSERT OR IGNORE`, because it also drops rows that fail `NOT NULL` or `CHECK`.
3. Caches are recomputed for the keys the file touched. For a chip, that is the event fold: status, run, slot, recipe, each event's `merge_state`, and `checked_in_at`. For a run, it is the slot outcomes and `ended_at`. For a field value, it is the latest correction. For a register, it is the latest set. For a chip type, it is the version ranks and the current version. For a recipe step, it is the ranks. A row that is new on this device gets its cache columns from the fold in the same transaction.
4. Derived conflicts are recomputed for the same keys.
5. The source's watermark is set to `to`, and the HLC moves to `hlc_max` if that is later.

A failure rolls back all of it. The file stays pending, and Sync status shows the error with the file name.

Local commands keep writing their caches directly, as they do today. Those values must equal what the fold computes. The replay test in section 10 enforces that.

### Repeats and crashes

Applying a file twice does nothing, because check 3 skips it. Even when forced, the inserts hit existing keys and the caches come out the same. A crash during the transaction leaves nothing. A crash after the commit leaves the watermark saying "done". Nothing is half-applied, so there is nothing to reconcile.

### Snapshots

The app takes a `VACUUM INTO` snapshot before every manual file import and before every migration. That is rule 4 as written. For folder merges, which arrive every minute while the team works, the snapshot is taken before the first merge of each app session and then at most once an hour. A snapshot before every merge would fill the 10-snapshot rotation in 10 minutes. This reading of rule 4 is question 2.

### One device, one writer

The adapter runs commands and merges through one queue, so a merge never plans against state that a command is changing. On Windows the Tauri single-instance plugin makes a second launch focus the first window. Two Windows users logged in at once have two databases, which are two devices.

### Interfaces

The sync code lives in `src/data/sync/` and touches files only through this interface (rule 7):

```ts
interface SyncFolder {
	list(dir: string): Promise<{ name: string; isDir: boolean; bytes: number; modifiedAt: string }[]>;
	read(path: string, timeoutMs: number): Promise<Uint8Array>; // throws NotReady
	writeAtomic(path: string, bytes: Uint8Array): Promise<void>; // partial file, flush, rename
	remove(path: string): Promise<void>; // only this device's partial files
}
```

The Tauri version is a set of Rust commands. The browser and the tests use an in-memory `FakeFolder`. `DataAdapter` gains `operators`, `addOperator`, `setOperator`, `syncStatus`, `syncNow`, `syncConflicts`, `resolveConflict`, `exportSyncFile` and `importSyncFile`.

## 4. Conflicts

### How chip events fold

The fold is a pure function of a chip's events, so every device computes the same result from the same facts:

1. Sort the chip's events by (`hlc`, `device_id`, `id`).
2. Walk them with the state set to "new". An event whose transition in `src/data/lifecycle.ts` is valid from the current state is applied, and the state moves.
3. An `expect` event that can't apply is ignored. This covers lists imported again after a chip was checked in.
4. Any other event that can't apply is compared with the applied event that was taken from the last state where this event was valid. If type, run, slot and reason are the same, it is a duplicate. If not, it is a conflict.
5. Voided events are skipped.

Only applied events count toward numbers (rule 8): rework count, fail Pareto and pass rate. Status, placement and slot outcomes come from applied events only. A slot whose mount did not apply shows as void. Duplicates and conflicts stay in the chip timeline with a mark.

To resolve a chip conflict, someone picks a side. Keeping the applied side voids the conflicting events. Keeping the other side voids the applied events from the fork on. A void is a `sync_resolutions` row with the event id, the operator, the device and the time. The fold runs again, and the voided events stay visible, struck through. Prototype S3 shows both choices give the expected status and rework count.

### What happens in each case

| Case | At merge | The user sees | Kept |
|---|---|---|---|
| Same chip code checked in on two laptops, same result | One chip id on both. The second accept is a duplicate. | One chip with two Check-In visits. No card. | Both visits and their values. The start height comes from the applied visit. |
| Same code, accepted on one and rejected on the other | The later one is a conflict. | Card: accepted on LAPTOP-1 by Mei at 08:01, rejected on LAPTOP-2 by Jin at 08:03. Pick one. | Both events. The loser is voided. |
| Same code checked in as two chip types | The chip row keeps the earlier chip type. | Card that explains it. Only **OK**. Changing a chip's type is not possible today either. | Both visits. |
| Same fixture started on two laptops | Both runs are facts. The fixture has two open runs. | Card on the fixture. **Move to fixture…** writes the `runs.fixture_id` register. Ending one run also clears the card. | Both runs and all passes. |
| Same chip mounted on two fixtures | The later mount is a conflict. Its slot shows void. | Card: which fixture was the chip on? | Readings on both runs. |
| Same pass number logged twice on one run | Both passes are facts, ordered by (`seq`, `hlc`). | Card: pass 4 logged twice. **Delete one** soft-deletes it. **Keep both** acknowledges. | Both passes. |
| A reading corrected on two laptops | Both edits are facts. The later one by HLC is current. Same base and different values is a conflict. | Card with both values, who and when. Picking one writes a new correction on top. The edit log lists every edit. | Every edit. |
| Removed as Rework on one laptop, Passed on another | One side applies by HLC and the other side conflicts. | Card with both stories. Pick one. The rework count follows. | Every event. |
| Setup saved on two laptops from the same version | Two setup versions with the same `based_on_id`. Ranked by HLC as v3 and v4. v4 is current. | Card: v3 from LAPTOP-1 and v4 from LAPTOP-2 were both made from v2, and v4 lacks these changes from v3. **Make v5 with both** or **OK**. | Both versions. Every chip keeps the version it was logged on (rule 2). |
| Recipe saved on two laptops | The same, with recipe versions. | The same. | Both recipes. Every run keeps its recipe. |
| Choice item added with the same label on two devices | Same key, so the same id. One item. | Nothing. A card appears only if the labels differ, for example in case. | The other label, in the card. |
| Fixture created with the same label and different slot counts | Same id. The earlier row wins. | Card: keep 4 slots or 6. | The other row, in `sync_conflicts`. |
| Expected list imported on two devices | Same list id and the same expected-chip ids. The second `expect` events are ignored. | One list. | Nothing doubles. |
| Chip deleted on one device while another logs on it | The `deleted` register wins by HLC. The new facts are kept. | Card: deleted on LAPTOP-1 at 10:00, logged on LAPTOP-2 at 10:05. **Restore** or **Keep deleted**. | Every fact. |
| A register (chip name, label) set on two devices from the same base | The later set by HLC is current. | Card with both values. Pick one. | Every set. |

Who may edit setups and recipes is a product choice, question 4. Concurrent edits are safe either way, because nothing is merged into an existing version.

### What the user sees

A **Sync conflicts** list opens from a count on Home and from **Settings › Sync**. Each conflict is one card. A card shows both sides with device label, operator and time, plus the choices. Picking a choice writes facts (voids, sets, corrections or an acknowledgement), so every device closes the card once it merges them. Acknowledgements use a key built from the facts involved, so every device finds the same card.

Unresolved conflicts never block logging. Until someone resolves one, screens use the provisional winner and show a small mark. Operators at the machine rarely see the list. It is meant for Jin.

These screens are not in `design/2026-11-23-phone-v1/` yet. They need designs before they are built (rule 6): the Who's logging picker, Sync status, Sync conflicts and a card, the timeline marks, and the banners.

## 5. Devices and operators

### Device

The device label is the Windows computer name, or "Phone" on Android, and it can be edited in **Settings › Sync**. With personal accounts, two devices on one laptop add the first four characters of the device id, as in "LAPTOP-7 · a1b2". The Windows user name never goes into the folder. Records show "Mei · LAPTOP-7".

### Operators

- `operators` is a synced table with `id`, `name`, `hidden` and the usual stamps. The id is the UUIDv5 of the name, so "Mei" added on two laptops is one operator.
- **Who's logging?** appears at first start and opens from the header. The pick is stored in `app_meta` as `operator_id`. It is local to the device and is remembered until someone switches.
- Every table with `device_id` gets `operator_id`. `sync(ctx)` and `touched(ctx)` in `src/data/ctx.ts` write it next to `device_id`, and `Ctx` gains `operatorId` and `hlc`.
- Commands need an operator. With none picked, the work loop shows the picker first.
- Hiding an operator is a register write. Hidden operators still show on their old records.
- Rows logged before this change have no operator. They show the device label, for example "Jin's phone". No name is guessed (rule 8).
- On Jin's phone the picker works the same way. Jin is the only operator unless he adds others. The phone's operators reach the laptops in its file.
- An operator is attribution, not a login. There are no passwords, and this design makes no security claim for it.

## 6. Schema migration 002

`migrate()` in `src/data/migrations/index.ts` already takes a snapshot before migrating a database that holds data. Migration 002 runs as one transaction. It needs one addition to `Migration`: an optional planning step, because TypeScript computes the new ids before the transaction starts.

1. New tables: `operators`, `sync_sets`, `sync_resolutions`, `sync_outbox`, `sync_sources` (watermark and status per source), `sync_files` (files this device wrote) and `sync_conflicts`.
2. `ALTER TABLE … ADD COLUMN operator_id TEXT REFERENCES operators(id)` and `ADD COLUMN hlc TEXT` on the 24 tables that have `device_id`.
3. `chip_events.merge_state TEXT NOT NULL DEFAULT 'applied'`, `value_edits.base_edit_id`, `setup_versions.based_on_id` and `recipes.based_on_id`.
4. Drop the four unique indexes from section 1 and create them again as plain indexes. Indexes hold no data.
5. Fill the new columns from existing data. `hlc` comes from `created_at`, `at`, `edited_at` or `updated_at`, with a counter in `rowid` order. `base_edit_id` chains each field's edits by `edited_at`. `based_on_id` is the previous version.
6. Re-key the natural-key rows to their UUIDv5 ids: `chip_types`, `choice_lists`, `choice_items`, `materials`, `tool_types`, `fixtures`, chip `records`, `expected_lists` and `expected_chips`. `PRAGMA foreign_key_list` finds every referencing column, so none can be missed. With `PRAGMA defer_foreign_keys = ON`, the commit checks the result. If two old rows map to one id, such as a deleted LPDN2 and a live one, the later row keeps its random id and gets a conflict card.
7. Copy every synced row into `sync_outbox`, parents first. Jin's first export then holds everything he has logged.
8. Commit, then run `PRAGMA integrity_check`. A failure rolls back, the app reports it, and the snapshot stays.

Step 6 changes ids, not values. Every field value, event and edit keeps its content, and prototype 1 checked that on the 83-chip sample. It is the only step that is not additive, so it is question 1. If Jin says no, the fallback is a local `id_map` table that translates old ids to UUIDv5 ids in exported files, and back on import. That fallback stays in the export path for good.

The laptops start empty, so on them 002 only creates the schema.

Every later migration stays additive. A newer app must read every older file and schema. An older app holds back files with a newer schema (section 3, check 2). So when one laptop is updated first, nothing breaks. The others wait for its new files until they are updated too.

## 7. Phone and laptop

On the phone, which has no shared folder:

- **Settings › Sync › Export changes** writes one file with the outbox rows since the last export and hands it to the share sheet. The phone is never on the company network. Use a USB cable or a USB drive.
- **Export everything** writes `(0, max]`. It fills a gap after a lost file, or brings a new laptop up to date in one step.
- `exported_to` is local and moves only when the save succeeds.

On a laptop:

- **Settings › Sync › Import a file** checks the file, takes a snapshot, and applies it with the same rules. Then it copies the file into `devices/<this laptop>/relay/<phone id>/` and keeps a local copy, so it can relay the file again if the folder is lost. Every other laptop picks the file up from the relay folder.
- The same file imported twice, or on two laptops, is a no-op after the first time.
- A lost phone file leaves a gap. Laptops show "Waiting for phone rows 301 to 412", and **Export everything** fills it.

Laptop to phone is not in v1. The phone's database holds only what was logged on it. If Jin checks in a chip on the phone that a laptop already checked in, the laptops see a duplicate or a conflict, as in section 4. The merge code doesn't depend on the shell, so a later **Import a laptop bundle** on the phone is small. The bundle is every file beyond the watermarks in the header of the phone's last export. That is question 5.

## 8. Privacy

- What goes to Box: every synced row. That means chip codes and names, every field value, setups, recipes, tools, operator names, device labels and times. What stays on the device: settings, snapshots, the database file and caches. Photo files stay too, unless photo sync is on.
- The app makes no network calls (rule 5). It reads and writes a local folder, and Box Drive moves the files. The phone does no networking. Jin carries the file.
- Files are plain JSON. Anyone with access to the Box folder can read them. Question 6 covers access and encryption.
- Photos: photo rows sync, so every device knows a photo exists. The files sync only if question 3 says so. Without them a device shows "Photo on LAPTOP-2".
- The Excel export doesn't change. It exports the merged data.
- Tests and fixtures use only the synthetic generator (`src/data/sample.ts`). No real file from Box goes into the repo.

## 9. Failure modes

| Situation | What each device does | What it shows |
|---|---|---|
| Box folder missing, Box Drive signed out, or no network | Logging goes on. The outbox grows. Publishing and reading resume when the folder is back. | Sync status: "Box folder not found" |
| Online-only file while Box is offline | That file waits. Files that don't need it apply. | "3 files waiting for Box" |
| Disk full | A database write fails like any failed command, and nothing is half-written. A publish fails, its partial file is removed, and it is retried. | "Disk full" |
| Box conflict copy or an unknown file name | Ignored | A count in Sync status |
| Clock wrong on one laptop | HLC keeps cause before effect. Wall times on that laptop's records are wrong, as they would be today. | A warning when a file's HLC is over 5 min ahead of this clock, or when this clock trails every other device |
| Corrupt or truncated file | Retried. After 1 h it is "damaged", and that source stops there. Other sources go on. The writer's self-check republishes a covering file. | "File 412 to 460 from LAPTOP-2 is damaged" |
| Two app windows on one laptop | The second launch focuses the first window. | Nothing |
| Two Windows users on one laptop at once | Two databases and two devices. Both publish. | Both labels in Sync status |
| This laptop is older than a file's schema | Holds that file and every file that depends on it | Banner: "Update this laptop" |
| This laptop is newer than a file's schema | Reads it. Migrations are additive. | Nothing |
| A device's own folder deleted | The self-check republishes `(0, max]` and the relay copies. | Nothing |
| Another device's folder deleted | Devices that merged it keep its facts. A device that joins later misses them. | "Don't delete device folders" in the setup guide |
| The whole sync folder deleted | Every device republishes its outbox and relay copies. | Nothing |
| A merge fails on a constraint (a bug) | The transaction rolls back. The file stays pending, and that source stops. | The error with the file name |
| Crash during a merge or a publish | See section 3 and section 2. | Nothing |
| Database copied to another machine, Android backup restored, or snapshot restored | Takes a new `device_id` and merges its old self from the folder | "This copy is now a new device" |
| Two installs with one device id write the same folder | The one that finds a file it can't rebuild takes a new id. | "Another install used this device's id" |
| Lost phone file | Laptops wait at the gap. | "Waiting for phone rows 301 to 412" |

## 10. Test plan

Data-layer work is test-first. The suite lives next to the code in `src/data/sync/*.test.ts`.

### Harness

- `FakeFolder` implements `SyncFolder` in memory. Faults can be switched on per path: online-only (reads fail until "downloaded"), slow (reads time out), truncated, Box conflict copy, and deleted folder.
- `device(name, { clockOffsetMin })` is `createDataAdapter` over sql.js, with a fixed device id, an injected clock and an operator picked.
- `exchange(devices, order)` publishes on every device, then lets each device read in the given order.
- `dump(device)` reads every payload and cache column of every synced table, plus `sync_conflicts`, sorted by primary key. Two devices have converged when their dumps are equal and their views are equal: `chips`, `chipDetail` for every chip, `fixtureRunView`, `passView`, `analyze` and `buildExportSheets`.
- `replay(files)` builds a fresh database from the union of all files.

### Scenarios

Every scenario ends with two checks. The devices have converged, and the database rebuilt from the files equals each device's database. Replay is what proves that no write skipped the outbox and that local caches equal the fold.

Round trip and idempotence:

1. A full chip life on A reaches B with identical views: check-in, mount, three passes, a correction, Stand By, Final pass and Check-Out.
2. B applies the same file twice. The dump and the watermark don't change.
3. The merge transaction fails at statement k, for every k. After a retry the state equals a clean merge.
4. Publishing crashes after the rename and before the record. The next start adopts the file, and readers see no duplicate rows.
5. Three devices log concurrently. Their files applied in 50 seeded orders give identical dumps on every device.
6. C reads B's file before A's file that B depends on. C holds B's file, then applies both when A's arrives.

Conflicts, one test per row of the table in section 4:

7. Same code checked in on A and B: one chip, two visits, no card, and a rework count of 0.
8. Accepted on A, rejected on B: one card. Resolving it on C closes it on A and B after they read C's file.
9. Rework on A, unmount and Final pass on B: a card. Each choice gives the expected status and rework count, and the event count never drops.
10. Same fixture started on A and B: two open runs and a card. **Move to fixture** clears it.
11. Same chip mounted on two fixtures: the losing slot is void, and the choice flips it.
12. Reading corrected on A to 41.2 and on B to 41.5 from the same base: the later value is current, both edits are in the log, and there is a card. A third correction on top closes it.
13. B corrects after reading A's correction: no card.
14. "Edge chip" added on A and B: one choice item and no card.
15. Setup saved on A and B from v2: v3 and v4 by HLC on both devices. Records keep their own versions, and the card lists the missing change.
16. Recipe saved on A and B: the same as 15.
17. Expected list imported on A and B: one list and no doubled expected chips.
18. Chip deleted on A while B logs a pass on it: deleted wins, the pass is kept, and there is a card.
19. Pass 4 logged on A and on B: both passes and a card. **Delete one** hides it everywhere.

Clocks, files and devices:

20. B's clock is 2 h slow. B reads A's check-in and mounts the chip. The mount applies with no conflict.
21. A's clock is 3 years ahead. Order stays causal, and B shows the clock warning.
22. A file with schema 3 reaching a schema-2 device is held, and so are the files that depend on it. After "updating" the device, both apply.
23. Junk names, Box conflict copies and `.partial` files are ignored. A truncated file is retried, then reported as damaged, while other sources go on.
24. A device's own folder is deleted. It republishes, and readers see no change.
25. Two adapters share one device id. The second finds a file it can't rebuild from its outbox and takes a new id. Both streams then converge.
26. A snapshot is restored. The device takes a new id, merges its old self, and republishes. Everyone converges.
27. Phone round trip: the phone exports `(0, N]`. Laptop A imports it twice, and the second import is a no-op. Laptop B gets it from A's relay folder. The phone exports `(N, M]`, the file is lost, and **Export everything** closes the gap.

Migration and operators:

28. Migration 002 on the sample data as a legacy database: a snapshot is taken, the foreign key check is clean, every view is equal after mapping ids, and the outbox holds every row. An empty laptop that imports the first export ends with views equal to the phone's.
29. Migration 002 with a deleted and a live chip type of the same name: the later row keeps its id and gets a card.
30. Every new row carries the picked operator. With none picked, a command fails with `operator_required`. "Mei" added on two devices is one operator.

### Property test

A seeded generator drives three devices with random commands. Chip codes come from a pool of six, so duplicates are common. The commands cover two fixtures, passes, corrections, removals, Final inspection and resolutions. Between commands, a random device publishes and a random device reads a random subset of files in random order. After a final full exchange, all dumps are equal and replay matches. CI runs 200 seeds.

## Build order

Each step ends green on `npm test` and `cargo test` before the next one starts.

1. Registry, HLC, `Ctx.operatorId`, the outbox capture in `insert()` and `run()`, `set()` for registers. All existing tests pass, and a replay test runs after each of them.
2. Migration 002 with the re-key and the backfills (tests 28 and 29).
3. Folds and derived conflicts as pure functions (tests 7 to 19 at the fold level).
4. File format, publish and read over `SyncFolder` and `FakeFolder` (tests 1 to 6, 20 to 27, then the property test).
5. Rust `SyncFolder` commands and the Windows data path. Then a Box spike on two real laptops: does a renamed file arrive whole, how does an online-only read fail offline, how long does Box take to sync, what do conflict copies look like, and how long does listing 10,000 files take.
6. Operators, Sync status and Sync conflicts screens, after their designs exist.
7. Phone export and laptop import.

## Prototypes run for this design

Both are throwaway Vitest files outside the repo, run against the real `src/data` code. They are not committed.

1. **Re-key on the real schema.** The sample seed (`seedSampleData`: 83 chips, 2 chip types) was re-keyed to UUIDv5 ids with the generic `PRAGMA foreign_key_list` update in one transaction. That covered 139 rows in 9 tables, with 176 statements. The transaction took 24 ms and 148 ms in two runs, measured in memory on sql.js under Node. That number leaves out disk writes, so the phone's time with `synchronous=FULL` on flash is not measured. The foreign key check was clean, `integrity_check` returned `ok`, and every table's row count was unchanged. A 1.9 MB JSON dump of every view was identical after id substitution. That dump covered every chip detail, run, pass and setup, plus Analyze, Recipes, Tools and the Excel sheets. A run that left out one referencing column (`run_slots.chip_id`) failed at commit with a foreign key error and left the data untouched. Result: the generic re-key is sound on the real schema, and a missed column fails loudly instead of leaving broken references.
2. **Chip event fold on `src/data/lifecycle.ts`.** Nine scenarios, S1 to S9, passed. Each one was folded in 200 shuffled input orders, with identical results every time. In order, the scenarios were a double check-in, accept against reject, rework against unmount plus Pass (both resolutions), a double unmount, a double mount, a list imported again, a second rework cycle, one removal logged twice, and clock skew. Two rules came out of it. First, "valid from the current state" has to replace "same `from_status`", or a check-in from an expected list and one without a list look like a conflict. Second, a stale event has to be compared with the applied action taken from the last state where it was valid, or a second rework cycle looks like a duplicate of the first.

## Questions for Jin

1. **Re-key once.** Migration 002 changes the internal ids of chips, chip types, choice lists and items, fixtures, materials, tool types and expected lists on your phone. A snapshot comes first, and no value changes. Ids are internal: screens and the Excel chip sheets show chip codes. Is that acceptable under rule 2? If not, the fallback is an id translation table in the export path, kept for good.
2. **Snapshots before folder merges.** Is it OK to take one before the first merge of each session and then hourly, instead of before every merge? Manual imports and migrations keep a snapshot every time.
3. **Photos in Box.** Should photo files sync through Box, or only their rows? With only the rows, a laptop shows "Photo on LAPTOP-2". The app saves the camera's JPEG without resizing it, so each photo is likely several MB (not measured), and every synced photo sits in Box.
4. **Who may edit setups and recipes?** Every operator, or only operators you mark as setup editors (by default only you)? Concurrent edits are safe either way, as shown in section 4.
5. **Laptop to phone.** Will you work the same chips on the phone and on the laptops? If yes, the phone needs **Import a laptop bundle**. It is small, because the merge is shared code.
6. **Box access.** On a shared Windows account, whose Box login runs Box Drive? Who may open the sync folder? Should files be encrypted with a team passphrase, or is plain JSON in the team's Box acceptable?
7. **Operator check on shared accounts.** Should the app ask "Still Mei?" at the first action of each day, or only switch when someone taps the header?
