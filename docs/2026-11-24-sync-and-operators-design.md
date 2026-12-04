# Multi-device sync and operators

> **One user since 2026-12-03 (v0.4.0).** Chip Tracker is Jin's own log on one phone and one laptop. The team stays on Excel. The shared folder (publish, read, self-check, dump, clone detection), the Box spike, the operator picker, the daily "Still <name>?" check, device label editing and the Sync status panel are deleted from the code. What still holds: the `.ctsync` file format, the outbox, the merge and its cards, the phone's **Export changes** and the laptop's **Import a phone file**, and the operator stamp, which is now always the owner (Jin) unless a device picked a name before. Read the rest of this document for how those parts work, not as a plan to build.

2026-11-24, revised 2026-11-28 · Build steps 1 to 5 are built, except the Box spike: see [Build notes](#build-notes-2026-11-28). This replaces "Later sync" (Backups, item 4) in `docs/2026-11-23-data-model.md`. A runnable model of every mechanism is in `docs/sync-proto/`. It is throwaway code, not product code.

## Goal

From next week, Jin's team logs chips on several shared Windows laptops. Jin's phone joins by file. Every device must end up with every chip, pass and correction. There is no server. Sync works offline, and it never loses or silently overwrites a logged value. Every record says who logged it and on which device.

## Why this revision

An adversarial review of the first version found 15 ways it lost, overwrote or stranded data. Each one has a repro test. Each repro now passes against the prototype, as the [Findings addressed](#findings-addressed) table shows.

Findings 10 to 15 broke the file layer. All six shared one premise: a reader must apply each device's files as one gap-free sequence. The watermark, the dependency vector and the covering file existed only to keep that sequence, and each one could stall it. So the premise was tested on its own. Merge is a union of insert-once facts, and every derived value is a fold of the facts present. The order of files then can't change the result. The only order that matters is a row's foreign-key parent, and that is per row, not per device. A model that applies any valid file in any order, and parks a row until its parent arrives, passes all nine file-layer repros. The same nine scenarios fail on the first version's model. The premise is dropped, and the watermark, the dependency vector and the covering file go with it.

The other nine findings had four causes. Identity rows carried values that differ by device. The chip fold had no causal links, so it guessed cause from the clock. The clock was text with a counter that could overflow. The re-key assumed legacy data had no duplicates.

## The design in brief

1. Each device keeps its own SQLite database. It writes only its own files, under `chip-tracker-sync/devices/<device_id>/` in the team's Box folder.
2. Every synced row is a fact. A fact is inserted once and never updated by sync. Merging is a union of facts.
3. Every value people change is a register: a set of writes. Every other derived value is a cache: a fold of facts.
4. An identity row has a deterministic id from its natural key, and carries only that key. Two devices that create the same chip write the same bytes.
5. A file applies when it is readable and its hash holds, in any order, once. A row whose parent hasn't arrived waits in `sync_parked` and goes in when the parent does.
6. Cause is carried by links, not by clocks. A chip event names the chip's previous event on its device. A register write names the writes it replaced. A fork in those links is a conflict.
7. A hybrid logical clock (HLC), one integer per stamp, only breaks ties between writes that don't know each other.
8. A conflict is a card. A card is resolved by writing a fact, and resolutions are registers too. Two opposite resolutions leave the card open. Nothing is voided.
9. Setup and recipe version numbers are fixed when the version is made. The current version is a register.
10. Migration 003 re-keys the data of every device that logged before sync, Jin's phone and the laptops, to deterministic ids. It runs in one transaction, after a snapshot. Legacy duplicates keep their ids. Links and clocks are backfilled from insert order.
11. Operators already exist when sync ships: migration 002 adds them on their own branch. Sync keeps their identity and makes `name` and `hidden` registers.
12. The phone exports a file. A laptop imports it and relays it to the folder. Laptop to phone is not in v1.

## 1. Facts, registers and caches

The current schema (`src/data/migrations/001-init.ts`) already logs most history as rows. Sync needs every mutable column to be a register or a cache, and every identity row to carry only its key.

| Table | Kind | Id | In the file | Registers | Caches |
|---|---|---|---|---|---|
| `chips` and its `records` row | identity | v5 of the chip code | `id` | `code`, `chip_name`, `deleted` | `chip_type_id`, `setup_version_id`, `status`, `run_id`, `slot`, `recipe_id`, new `head_event_id`, the stamps |
| `records` (step, run, pass, slot reading) | fact | random | every column | `deleted` | `updated_at` |
| `chip_events` | fact | random | every column, new `base_event_id`, `setup_version_id` | | new `merge_state` |
| `field_values` | fact: the first value | record + field | the first value | | `value_num`, `value_text`, `value_ref`: the current value |
| `value_edits` | fact | random | every column, new `base_ids` | | |
| `runs` | fact | random | every column but `ended_at` | `fixture_id`, `phase_key` | `ended_at` |
| `run_slots` | fact: the placement | run + slot | `run_id`, `slot`, `chip_id` | | `off_status`, `off_after_pass`, `off_at` |
| `expected_lists` | identity | v5 of chip type and the file's codes | `id`, `chip_type_id` | `name` | `imported_at`, the stamps |
| `expected_chips` | identity | v5 of list + chip | `id`, `list_id`, `chip_id`, `position` | | `checked_in_at` |
| `photos` | fact | random | every column | `deleted` | |
| `chip_types` | identity | v5 of the name at creation | `id` | `name`, `deleted`, `current_setup_version_id` | the stamps |
| `setup_versions` and the definition tables | fact. A template version is identity | random, or v5 of chip type, template key and template hash | every column, new `based_on_id` | | |
| `choice_lists` | identity | v5 of chip type + stable key | `id`, `chip_type_id`, `stable_key`, `purpose` | `name` | |
| `choice_items` | identity | v5 of list + label at creation, or list + template key | `id`, `list_id` | `label`, `hidden`, `sort` | `key` |
| `choice_aliases` (new) | identity | v5 of list + old key | every column | | |
| `materials` | identity | v5 of the name | `id` | `name`, `deleted` | |
| `fixtures` | identity | v5 of chip type + label at creation | `id`, `chip_type_id` | `label`, `slots`, `deleted` | |
| `tool_types` | identity | v5 of the stable key | `id`, `stable_key` | `name`, `usage_unit` | |
| `tools` | fact | random | every column | `label`, `retired_at` | |
| `recipes` | fact | random | every column, new `based_on_id` | | |
| `saved_views` | fact | random | every column | `name`, `config_json`, `deleted` | |
| `operators` (new) | identity | v5 of the name | `id` | `name`, `hidden` | |
| `sync_sets` (new) | fact: one register write | random | every column | | |
| `app_meta`, `sync_outbox`, `sync_parked`, `sync_applied`, `sync_seen`, `sync_files`, `sync_cards` (new) | local, never synced | | | | |

These rules follow from the table:

- An identity row in a file holds its id and its key columns. It holds no `created_at`, `device_id`, `operator_id` or `hlc`, because those differ by device. They come from its first register writes or its first event. A merge that finds an identity row already present with a different payload is a bug. It fails loudly and never keeps one copy silently.
- Creating an identity row writes one register write per register, in the same transaction. Two devices that create one fixture write two label writes. If the labels match, there is no card.
- A `field_values` row is a fact only when the command that creates its record writes it. Every later value is a correction, including a first value for a blank field and every value on a chip record. So two devices never write the same `field_values` key.
- Every `deleted` column is a register. Soft delete stays the only delete (rule 4).
- App settings in `app_meta` (motion, vibrate, check-out default) stay per device.
- One registry in code, `src/data/sync/registry.ts`, lists every table with its kind, file columns, registers, caches and parents. A test fails if a table or column in the schema is missing from it. A second test checks that every identity table's file columns are a function of its key.

### Registers and corrections

A register write is a `sync_sets` row: `id, tbl, row_id, col, value, base_ids, head_event_id, hlc, at, device_id, operator_id`. `base_ids` lists the writes that were current on the writing device. The heads of a register are the writes that no present write names in its `base_ids`. The value is the head with the greatest (`hlc`, `device_id`, `id`). Two heads with different values are a card.

A few columns are quiet. Two heads that differ only in case or spacing are not a card: a chip code, a fixture label, a choice label and a chip type name. Neither are two names of one expected list. The latest head still shows.

Corrections work the same way. `value_edits` is the history and `field_values` holds the current value. The new `base_ids` are the edits that were current. Two edits with one base and different values are a card. Picking a value writes a correction whose `base_ids` name both, so nothing is overwritten without an edit row (rule 8).

## 2. Cause comes from links, ties from the clock

Each chip event stores `base_event_id`, the chip's head event on the writing device when it was logged. A first event has none. Each register write and correction stores `base_ids`. These links say what the writer knew, so they carry cause even when every clock is wrong.

The HLC orders only writes that don't link to each other. It is one integer, stored as SQLite `INTEGER` and as a JSON number:

- next = max(wall clock in ms × 1000, last + 1)
- merge = max(last, highest stamp in the file)

The counter is the last three digits. When 1,000 stamps land in one millisecond, it carries into the millisecond part. It can't overflow, it never moves back, and it fits a JavaScript number until the year 2255. Test H1 stamps 1,000,001 causal writes with one clock 3 years ahead and checks each one sorts after the last.

The HLC picks the provisional winner among concurrent heads and orders cards and timelines. It never decides cause. A laptop whose clock runs 3 years ahead pulls every stamp forward, and every result stays correct, because the links still hold. Sync status warns when a file's stamps are over 5 min ahead of this clock. Screens show wall times (`at`, `created_at`), never the HLC.

## 3. Identity

Deterministic ids are UUIDv5 with a fixed namespace in code. The name is the kind and the key parts joined by U+001F, for example `chip␟a123-07`. Every key text goes through one function, `nameKey`: NFC, trimmed, inner whitespace collapsed to one space, and lower case. A local lookup by chip code computes the id and reads that row, so SQLite `NOCASE` no longer decides identity. The PC toolkit uses the same rule in Python, and a shared file of test strings keeps the two in step.

A natural key is fixed when the row is made. Renaming a fixture or a chip type is a register write, and the id stays. Making a row whose key matches a deleted row restores that row with a `deleted = 0` write.

### Choice items

A typed item's id comes from its label: v5 of the list and `nameKey(label)`. A template item's id comes from its template key. So "Chip >5µm" and "Chip <5µm" are two items, and "Edge chip near pad" typed on two laptops is one item. This covers the free-text reject reason that `addChoiceItem` makes at Check-In.

From migration 003 on, a reason or a choice field stores the item id. Values logged before 003 keep their old slug keys, because a migration never rewrites a logged value (rule 2). Migration 003 writes one `choice_aliases` row per old item, which maps its old key to its item. A laptop resolves an old phone value through that row. `slugKey` now maps U+00B5 and U+03BC to `u`, but it only makes field stable keys now, never an item id.

### Expected lists

The list id is v5 of the chip type and every code in the file, in file order. Importing writes an `expected_chips` row for every code at its position in the file, whether the device knew the chip or not. Only a chip the device didn't know gets a new chip row and an `expect` event. The same file on two devices is one list with the same rows. Rows never depend on what a device held.

### Setup and recipe versions

A version's number is set when it is made: the highest number this device knows for the chip type, plus 1. Merge never renumbers it, so a label that was shown or exported never changes. Two devices can make the same number. Both versions are kept, and the setup history shows the device next to each. The current version is the `chip_types.current_setup_version_id` register, so two saves from one base are a card. Every chip keeps the version it was logged with (rule 2).

A v1 made from a template has a deterministic id: v5 of the chip type, the template key and a hash of its definitions. Its definition rows get v5 of the version and their stable key. LPDN2 made from one template on five laptops is one v1. A recipe v1 from a template gets v5 of the chip type, template key, step and a hash of its values. Recipes work the same way. The current recipe of a chip type and step is a register.

Three queries assume unique numbers today. `setup.ts` takes the highest recipe version as current, `views.ts` finds a setup by its number, and `excel.ts` maps numbers. They move to ids and registers in build step 3.

### Unique indexes

- Kept: `chips_by_code`, and the `UNIQUE` keys on `choice_lists`, `choice_items` (an item made after 003 has its id as its key), `tool_types`, the definition tables and `field_defs_by_binding`. Their columns are the id's own key, or one device writes them in one transaction.
- Made plain: `chip_types_by_name`, `materials_by_name`, `fixtures_by_label` and `runs_one_open_per_fixture`. Commands still refuse duplicates on their own device. Merge shows them as cards.
- Dropped: `UNIQUE (chip_type_id, version)` on `setup_versions` and `UNIQUE (chip_type_id, step_key, version)` on `recipes`. These are table constraints, so migration 003 rebuilds both tables (section 8).

## 4. Files in the shared folder

### Layout

```
<Box folder picked in Settings › Sync>/chip-tracker-sync/
  devices/
    <device_id>/
      device.json                                     label, app version, schema, last publish
      2026-11/
        0000000412-0000000460-3fa9c2d17e0b.ctsync     outbox rows 413 to 460, then 12 hex of the body hash
      relay/<phone device_id>/
        0000000000-0000000300-91be04aa2c7d.ctsync     a phone file this laptop imported, byte for byte
      dump/
        0000000000-0000000000-5d0e7b1fe9a3.ctsync     everything this device held, on request
```

The body hash in the name means two installs can never write different bytes to one path. Readers accept only these three name patterns. Anything else is ignored and counted in Sync status: Box conflict copies, `.partial-*` files and files people drop in. `device.json` is for people and for Sync status. Readers never trust it.

### File format

A `.ctsync` file is UTF-8 JSON Lines. Line 1 is the header. Every other line is one row.

```
{"format":"chip-tracker-sync","v":2,"schema":2,"kind":"changes","device":"<uuid>","epoch":"<uuid>",
 "from":412,"to":460,"rows":48,"hlc_max":1795168805000001,"sha256":"<hash of every byte after line 1>"}
{"t":"chip_events","r":{"id":"…","chip_id":"…","type":"mount","base_event_id":"…",…}}
```

Every header field is a function of the outbox range. There is no write time and no dependency list. So rebuilding a range from the outbox gives the same bytes. `r` holds the file columns from the registry. Caches are never in a file.

### Publishing

The outbox is filled where the writes happen. `insert()` in `src/data/sql.ts` tags each statement with its table and row. `run()` in the adapter appends an outbox row for every insert into a synced table, in the same transaction. Register changes go through a new `set()` helper that inserts a `sync_sets` row. Plain `update()` is left for caches. Merge writes its rows without tags, so merged rows never enter the local outbox.

A laptop publishes when it has unpublished outbox rows and either 30 s have passed since the last write or 2 min since the last publish. It also publishes on close. Each publish runs these steps:

1. Build a file from outbox rows `published_to < seq ≤ max`. A file ends at a transaction boundary.
2. Write it to `.partial-<uuid>` in the target folder, and flush it to disk.
3. Rename it to its final name. A file never changes after this.
4. Record the path and the file hash in `sync_files`, the body hash in `sync_applied`, and set `published_to`.

A crash before step 3 leaves a partial file that readers ignore. The next publish writes the range again. A crash between steps 3 and 4 leaves a file the database doesn't know. On the next start the device rebuilds that range, gets the same bytes, and adopts the file.

On start and once a day, a device reads and hashes every file in `sync_files`. A file that is missing or damaged is written again at the same path, byte for byte. An own file is rebuilt from the outbox. A relay or dump file comes from the local copy kept next to the database.

### Reading

A laptop reads the folder on start, every 30 s while the app is in front, every 2 min behind other windows, and on **Sync now**. It lists `devices/` and opens every matching path it hasn't read yet, its own folder included. A clone's file, or an own file from before a crash, is then read like any other.

- A read that fails, takes over 10 s or fails the hash is not ready. The device tries again on the next poll. This covers Box online-only files while Box is offline. Listing a folder never downloads files.
- A file still unreadable after 1 h with the same size and time shows as damaged in Sync status. It is still retried on every poll. No other file waits for it.
- A file whose body hash is in `sync_applied` is skipped. A file applies once, whatever its name or folder.

### Epochs and device ids

`app_meta` holds the `device_id` and an `epoch`, a random id that every header carries. The outbox numbers of one epoch are one stream.

- Restoring a snapshot starts a new epoch. The restore command writes it right after the swap and publishes the whole outbox again as one file. The restored device then reads its old files like any others, so the rows written after the snapshot come back.
- `app_meta` stores a host fingerprint: the computer name and Windows user SID, or on Android an install id in `no_backup` storage. A mismatch at open means the database was copied or restored from a backup. The device takes a new `device_id` and a new epoch, and publishes the whole outbox.
- A file in the device's current stream that the outbox can't rebuild means another install shares the id. That device takes a new `device_id` and says so. Both streams were already read, because their names differ by hash.
- A reinstalled laptop starts empty with a new id and reads everything from the folder. A reinstalled phone restores a snapshot.

Sync status shows gaps per stream: "Waiting for Jin's phone rows 301 to 412". The gaps come from the ranges of applied files. They only inform. Nothing waits on a gap.

### Rebuilding a folder

**Settings › Sync › Publish everything I hold** writes one dump file with every fact the device holds, parked rows included. Any device that merged a retired laptop can bring its deleted folder back this way. A new laptop can also start from one dump. People should still not delete device folders, but a deleted folder no longer loses data that any device holds.

Compaction is later work, not v1.

## 5. Merge

### One file, one transaction

The merge is a planner like the others. TypeScript loads the facts the file touches and plans the statements. Rust runs them in one `tx` call (rule 4):

1. Check the header, the hash, the row count, and that every table and column is in the registry.
2. If the file's `schema` is above this device's schema, the file waits. The device shows **Update this laptop**. Rows in other files that need it are parked.
3. If the body hash is in `sync_applied`, stop. The file was applied.
4. `PRAGMA defer_foreign_keys = ON`, so foreign keys are checked at commit.
5. The candidates are the file's rows that aren't present, plus every parked row. An identity row that is present with another payload stops the merge (a bug, see section 1).
6. The rows that go in are the largest set of candidates whose parents are present or going in. A chip row also needs one of its first events going in, because its chip type and version come from that event. The rest stay in `sync_parked` with the row and the hash of the file it came from.
7. Recompute the caches and cards for every key the rows touched: the chip folds, register values, current field values, slot outcomes, `ended_at` and `checked_in_at`.
8. Record the body hash in `sync_applied`, the path in `sync_seen` and the range for the gap display. Move the HLC to `hlc_max` if that is later.

Plain `INSERT` writes every row, because a key that is already present was filtered out in step 5. The merge never uses `INSERT OR IGNORE`, which also drops rows that fail `NOT NULL` or `CHECK`. A failure rolls back all of it. The file stays unapplied, Sync status shows the error with the file name, and every other file goes on.

Parked rows show in Sync status, for example "4 rows wait for rows from Jin's phone". They are also still in their source files, so parking never holds the only copy. Local commands keep writing their caches directly. Those values must equal what the fold computes, and the replay test in section 12 enforces that.

### Repeats, crashes and order

Applying a file twice does nothing, because step 3 skips it. A crash during the transaction leaves nothing. Union and fold don't depend on order, so files can arrive in any order, any number of times. The prototype applies three devices' files in 200 orders with every file twice, and crashes the merge at every statement. Every run gives the same rows, with nothing parked.

### Snapshots

The app takes a `VACUUM INTO` snapshot before every manual file import, every migration and every restore (rule 4). For folder merges, which arrive every minute while the team works, it takes one before the first merge of each app session and then at most once an hour. A snapshot before every merge would fill the 10-snapshot rotation in 10 minutes. This reading of rule 4 is assumption 2.

### One device, one writer

The adapter runs commands and merges through one queue, so a merge never plans against state that a command is changing. On Windows the Tauri single-instance plugin makes a second launch focus the first window. Two Windows users logged in at once have two databases, which are two devices.

### Interfaces

The sync code lives in `src/data/sync/` and touches files only through this interface (rule 7):

```ts
interface SyncFolder {
	list(dir: string): Promise<{ path: string; bytes: number; modifiedAt: string }[]>;
	read(path: string, timeoutMs: number): Promise<Uint8Array>; // throws NotReady
	writeAtomic(path: string, bytes: Uint8Array): Promise<void>; // partial file, flush, rename
	remove(path: string): Promise<void>; // only this device's partial files
}
```

The Tauri version is a set of Rust commands. The browser and the tests use an in-memory `FakeFolder`. `DataAdapter` gains `operators`, `addOperator`, `setOperator`, `syncStatus`, `syncNow`, `syncCards`, `resolveCard`, `exportSyncFile`, `importSyncFile` and `publishEverything`.

## 6. Conflicts

### How chip events fold

The fold is a pure function of a chip's events and its pick writes. Every device computes the same result from the same facts.

1. An `expect` event never forks a chip's story. An event whose base is an `expect` event counts as a first event.
2. Walk the tree from the root. Group the current node's children into duplicates: same type, run, slot, reason and chip type.
3. If there is one group, it applies. Its earliest event is the canonical one, the others are duplicates, and the children of every member are the group's children.
4. If there are several groups, the node is a fork, and the fork is a card. A pick write that names one of the fork's events chooses that group. Without a pick, the earliest group stands until someone picks. Every event in the other groups, and below them, is marked conflict.
5. An event whose base hasn't arrived waits. An event that is invalid from the state it lands on is marked invalid, with everything below it. Only damaged legacy data can do that.

Only applied events count toward numbers (rule 8): rework count, fail Pareto and pass rate. Status, placement and slot outcomes come from applied events. Duplicates and conflicts stay in the timeline with a mark.

The base link settles both fold findings. A late Rework from a laptop that saw the chip on R1 has the R1 mount as its parent. It sits next to the first Rework as a duplicate, not after the remount on R2 (A1). A cycle-1 Pass sits next to the cycle-1 Rework as a fork, not on top of cycle 2 (A2).

### Resolutions

A pick is a register write on the fork. Its `base_ids` are the picks for that fork the writer had seen. If two devices pick different groups without seeing each other, both picks are heads. The card stays open as "resolved two ways", and the latest pick stands until a pick that saw both closes it (A3). Nothing is voided, so no outcome can vanish.

A register card or a correction card is resolved the same way. Picking writes a new write whose `base_ids` name every head.

A delete stores the chip's head event in `head_event_id`. If the chip's head later moves past it, because another device logged on the chip, the chip shows a card: **Restore** or **Keep deleted**.

### What happens in each case

| Case | At merge | The user sees | Kept |
|---|---|---|---|
| Same chip code checked in on two laptops, same result | One chip id. Both check-ins are first events with the same action: duplicates. | One chip with two Check-In visits. No card. | Both visits and their values. Version and start height come from the earliest visit. |
| Same code, accepted on one laptop and rejected on the other | A fork at the root. | Card: accepted on LAPTOP-1 by Mei at 08:01, rejected on LAPTOP-2 by Jin at 08:03. Pick one. | Both events. The earliest stands until a pick. |
| Same code checked in as two chip types | A fork at the root, because the chip type is part of the action. | Card. Pick one. | Both visits. |
| One removal logged on two laptops | Same parent and action: duplicates. | Nothing. | Both events. |
| A decision logged by a laptop that hadn't seen another one | Same parent, other action: a fork, even after the chip moved on. | Card with both stories. | Every event. |
| Rework on one laptop, Pass on another | A fork. | Card with both stories. Pick one. The rework count follows. | Every event. |
| Same chip mounted on two fixtures | A fork. The losing slot shows void. | Card: which fixture was the chip on? | Readings on both runs. |
| Same fixture started on two laptops | Both runs are facts. | Card on the fixture. **Move to fixture…** writes the `runs.fixture_id` register. | Both runs and all passes. |
| Same pass number logged twice on one run | Both passes are facts, ordered by (`seq`, `hlc`). | Card: pass 4 logged twice. **Delete one** or **Keep both**. | Both passes. |
| A card resolved two ways | Two pick writes that didn't see each other. | The card stays open. The latest pick stands. | Both picks. |
| A reading corrected on two laptops from one value | Two edits with one base. | Card with both values, who and when. Picking writes an edit on top. | Every edit. |
| A register set on two devices, such as a chip name | Two heads. | Card with both values. | Every write. |
| Fixture made with one label and different slot counts | One fixture and two slots writes. | Card: keep 4 slots or 6. | Both writes. |
| Chip code or label typed in another case on another device | One row and two quiet writes. | Nothing. The latest text shows. | Both writes. |
| Choice item typed on two devices | Same words: one item. Other words: two items. | Nothing. | Every item. |
| Expected list imported on two devices | Same file: one list, the same rows. | One list. | Nothing doubles. |
| Chip deleted on one device while another logs on it | The delete stands. | Card: **Restore** or **Keep deleted**. | Every fact. |
| Setup saved on two laptops from one version | Two versions that each keep their number, so both are v3. Two heads on the current version. | Card: v3 from LAPTOP-1 and v3 from LAPTOP-2 were both made from v2. **Make v4 with both**, or pick one. | Both versions. Every chip keeps its version and label. |
| Recipe saved on two laptops | The same, with recipe versions. | The same. | Both recipes. Every run keeps its recipe. |
| Two concurrent setup versions add one field key with two meanings | Both definitions are kept. Each value points at its own definition. | The setup card lists the clash. **Make v4 with both** gives the second field a new key. | Every value. |

Who may edit setups and recipes is assumption 4. Concurrent edits are safe either way, because nothing is merged into an existing version.

### What the user sees

A **Sync cards** list opens from a count on Home and from **Settings › Sync**. Each card shows both sides with the device label, operator and time, plus the choices. A choice writes facts, so every device closes the card once it merges them. Card keys come from the facts involved, so every device finds the same card.

Unresolved cards never block logging. Screens use the provisional winner and show a small mark. Operators at the machine rarely see the list. It is meant for Jin.

These screens are not in `design/2026-11-23-phone-v1/` yet. They need designs before they are built (rule 6): Sync status, Sync cards and a card, the timeline marks, and the banners.

## 7. Devices and operators

### Device

- `device_id` is made on first open and lives in `app_meta`. Today's `ensureDeviceId` in `src/data/adapter.ts` already does this.
- A device is a database. A shared Windows account gives one device per laptop. Personal accounts give one device per account per laptop.
- On Windows the database goes in `app_local_data_dir` (`%LOCALAPPDATA%`). Today `src-tauri/src/lib.rs` uses `app_data_dir`, which roams on Windows and would copy one database to several laptops. The Android path must not change, or the phone loses its data.
- The device label is the Windows computer name, or "Phone" on Android, and it can be edited in **Settings › Sync**. Two devices on one laptop add the first four characters of the device id, as in "LAPTOP-7 · a1b2". The Windows user name never goes into the folder. Records show "Mei · LAPTOP-7".

### Operators

Migration 002 adds operators before sync, on its own branch, because the team installs on the laptops next week. Sync takes that shape as existing schema:

- `operators` has `id`, `name`, `hidden` and the usual stamps. The id is v5 of the name, so "Mei" added on two laptops is one operator.
- Every table with `device_id` has `operator_id` next to it. `sync(ctx)` and `touched(ctx)` in `src/data/ctx.ts` write it, and `Ctx` has `operatorId`.
- **Who's logging?** appears at first start and opens from the header. The pick lives in `app_meta.operator_id`. It is local to the device and lasts until someone switches.
- A command with no operator picked fails with `operator_required`, and the work loop shows the picker first.

Sync changes two things and keeps the identity:

- `name` and `hidden` become registers. The columns stay as caches. Migration 003 writes one register write per operator for its name, and one for `hidden` when it is 1. Two laptops that both added "Mei" before sync then hold one id, and their two name writes are quiet.
- An operator row in a file carries only its `id` (section 1).

The id stays the same only if migration 002 computes it the way section 3 does: this design's UUIDv5 namespace and the name `operator␟nameKey(name)`. If 002 ships with another rule, migration 003 adds `operators` to the re-key list. The generic re-key then finds every `operator_id` column, provided each one is declared `REFERENCES operators(id)`.

Other rules:

- On a shared Windows account, the app asks "Still Mei?" at the first command of each day (assumption 6).
- Hiding an operator is a register write. Hidden operators still show on their old records.
- Rows logged before migration 002 have no operator. They show the device label, for example "Jin's phone". No name is guessed (rule 8).
- An operator is attribution, not a login. There are no passwords, and this design makes no security claim for it.

## 8. Schema migration 003

Migration 002 is the operator migration, built now on its own branch so the laptops can install next week (section 7). The sync migration is 003. `migrate()` in `src/data/migrations/index.ts` already takes a snapshot before it migrates a database that holds data. Migration 003 runs as one transaction on every device that holds data: Jin's phone, and every laptop that logged before sync ships. It needs one addition to `Migration`: a planning step, because TypeScript computes the new ids and the backfills from the legacy rows before the transaction starts.

1. `PRAGMA defer_foreign_keys = ON`.
2. Rebuild `setup_versions` and `recipes` without their version `UNIQUE`. For each one, copy the rows with their rowids into a temp table, drop the table, create it again with `based_on_id` and `hlc`, copy the rows back in rowid order, and drop the copy. Foreign keys stay on, and the commit checks every reference.
3. Add the new tables: `sync_sets`, `choice_aliases`, `sync_outbox`, `sync_parked`, `sync_applied`, `sync_seen`, `sync_files` and `sync_cards`. `operators` and every `operator_id` column exist from migration 002.
4. Add the new columns: `hlc` on every table with `device_id` except `field_values`, plus `chip_events.base_event_id`, `chip_events.setup_version_id`, `chip_events.merge_state`, `chips.head_event_id` and `value_edits.base_ids`.
5. Drop the four unique indexes from section 3 and create them again as plain indexes.
6. Re-key the identity rows to their v5 ids: `chip_types`, `choice_lists`, `choice_items`, `materials`, `tool_types`, `fixtures`, chip `records`, `expected_lists`, `expected_chips`, and each template v1 with its definition rows and its recipe v1 (section 3). A v1 edited by hand hashes differently and stays its own version. `PRAGMA foreign_key_list` finds every referencing column, so none can be missed. When several old rows map to one id, the live row takes it, else the first by rowid. The others keep their random ids and are listed in the migration report. A deleted LPDN2 and a live one, or a list imported three times, are the cases seen. The re-key never aborts and never merges two rows.
7. Backfill from the legacy rows, all in insert order:
   - `chip_events.base_event_id` is the previous event of the same chip in rowid order.
   - `chip_events.setup_version_id` is the step record's version, else the chip's.
   - `value_edits.base_ids` names the previous edit of the same record and field in rowid order.
   - `hlc` runs per table in rowid order: max(wall time × 1000, previous + 1). It rises with insert order even where the phone clock stepped back.
   - One register write for every legacy value that a register now holds: codes, names, labels, slots, sorts, current versions, operator names, every `hidden = 1` and every `deleted = 1`.
   - One `choice_aliases` row for every legacy item key.
8. Copy every synced row into `sync_outbox`, parents first. Jin's first export then holds everything he has logged.
9. Commit, then run `PRAGMA integrity_check` and `PRAGMA foreign_key_check`. A failure rolls back, the app reports it, and the snapshot stays.

Rowid order is the insert order on one device. The tables involved (`records`, `chip_events`, `value_edits`) are rowid tables. `field_values` is `WITHOUT ROWID`, has no rowid to order by and needs no `hlc`, because a first value is ordered by its record. That `VACUUM INTO` snapshots keep the relative rowid order is inferred, not measured. Build step 2 tests it.

Step 6 changes ids, not values. Every field value, event and edit keeps its content. The prototype ran steps 1, 2, 3, 4, 6 and 7 on the 83-chip sample in one transaction, against the real schema on sql.js under Node. It re-keyed 203 rows in 15 tables with 1,730 statements, in 148 ms to 408 ms over three runs in memory. The slowest run was the first in a fresh process. That time leaves out disk writes, so the phone's time with `synchronous=FULL` is not measured. The foreign key check was clean and `integrity_check` returned `ok`. A 1.9 MB JSON dump of every view was identical after id substitution. Every chip's fold over its backfilled links equalled its stored status and rework count, and every `hlc` column rose strictly in rowid order. Three laptops that each made LPDN2 from the template and checked in X-1 before sync were migrated apart. Two of them ended with the same v1, field, recipe and chip ids. The third had a hand-edited field and kept its own v1, with the same chip id. Re-keying is the only step that is not additive, so it is question 1.

A chip checked in on two laptops before sync gets the same id on both, and its two histories meet as duplicates or cards (section 6). Every later migration stays additive. A newer app must read every older file and schema. An older app holds back files with a newer schema (section 5, step 2), so updating one laptop first breaks nothing.

## 9. Phone and laptop

The phone has no shared folder. On the phone:

- **Settings › Sync › Export changes** writes one file with the outbox rows since the last export and hands it to the share sheet. After a new epoch it writes everything. The phone is never on the company network. Jin uses a USB cable or a USB drive.
- **Export everything** writes the whole outbox. It fills a gap after a lost file, or brings a new laptop up to date in one step.
- `exported_to` is local and moves only when the save succeeds.

On a laptop, **Settings › Sync › Import a file** runs these steps:

1. Check the file and take a snapshot.
2. Write the relay copy to `devices/<this laptop>/relay/<phone id>/`, and keep a local copy next to the database.
3. Merge the file. The same transaction records the relay copy in `sync_files`.

A crash at any step recovers. Before step 2, nothing happened, and Jin imports again. After step 2, the laptop's next poll reads the relay copy from its own folder and merges it. After step 3, the import is done. Importing a file again is a no-op that makes sure the relay copy exists. Every other laptop picks the file up from the relay folder.

A lost phone file shows as a gap on the laptops: "Waiting for Jin's phone rows 301 to 412". Nothing else waits on it, and **Export everything** fills it.

Laptop to phone is not in v1. The phone's database holds only what was logged on it. If Jin checks in a chip on the phone that a laptop already checked in, the laptops see a duplicate or a card, as in section 6. The merge code doesn't depend on the shell, so a later **Import a laptop bundle** on the phone is small. That is question 3.

## 10. Privacy

- What goes to Box: every synced row. That means chip codes and names, every field value, setups, recipes, tools, operator names, device labels and times. What stays on the device: settings, snapshots, the database file and caches. Photo files stay too (assumption 3).
- The app makes no network calls (rule 5). It reads and writes a local folder, and Box Drive moves the files. The phone does no networking. Jin carries the file.
- Files are plain JSON in a Box folder that only the team can open (assumption 5).
- Photo rows sync, so every device knows a photo exists. Without the file, a device shows "Photo on LAPTOP-2".
- The Excel export doesn't change. It exports the merged data.
- Tests and fixtures use only the synthetic generator (`src/data/sample.ts`). No real file from Box goes into the repo.

## 11. Failure modes

| Situation | What each device does | What it shows |
|---|---|---|
| Box folder missing, Box Drive signed out, or no network | Logging goes on. The outbox grows. Publishing and reading resume when the folder is back. | Sync status: "Box folder not found" |
| Online-only file while Box is offline | That file is retried on every poll. Every other file applies. Rows that need it park. | "1 file waiting for Box" |
| Corrupt or truncated file | Retried on every poll. After 1 h unchanged it shows as damaged. The writer's self-check writes it again if the writer's copy is bad. Nothing else waits. | "File 412 to 460 from LAPTOP-2 can't be read" |
| Disk full | A database write fails like any failed command, and nothing is half-written. A publish fails, its partial file is removed, and it is retried. | "Disk full" |
| Box conflict copy or an unknown file name | Ignored. Two writers can't produce different bytes at one path. | A count in Sync status |
| Clock wrong on one laptop | Links keep cause before effect. The HLC only breaks ties. Wall times on that laptop's records are wrong, as they would be today. | A warning when a file's stamps are over 5 min ahead of this clock |
| Two app windows on one laptop | The second launch focuses the first window. | Nothing |
| Two Windows users on one laptop at once | Two databases and two devices. Both publish. | Both labels in Sync status |
| This laptop is older than a file's schema | Holds that file. Rows in other files that need it park. | Banner: "Update this laptop" |
| This laptop is newer than a file's schema | Reads it. Migrations are additive. | Nothing |
| A device's own folder deleted | The self-check writes every file again, byte for byte. | Nothing |
| Another device's folder deleted | Devices that merged it keep its facts. **Publish everything I hold** on any of them restores it for devices that join later. | "Don't delete device folders" in the setup guide |
| The whole sync folder deleted | Every device writes its files again. | Nothing |
| A merge fails (a bug) | The transaction rolls back. That file stays unapplied with the error. Every other file goes on. | The error with the file name |
| Crash during a publish, an import or a merge | See sections 4, 5 and 9. | Nothing |
| Snapshot restored | A new epoch. The whole outbox is published again, and the old files are read like any others. | Nothing |
| Database copied to another machine, or Android backup restored | A new device id and a new epoch. | "This copy is now a new device" |
| Two installs with one device id write the same folder | Both streams are read, because their names differ by hash. The one that notices takes a new id. | "Another install used this device's id" |
| Lost phone file | A gap in the phone's stream. Nothing waits on it. | "Waiting for Jin's phone rows 301 to 412" |
| A row whose parent never arrives | It stays parked and is kept in every dump. | "4 rows wait for rows from Jin's phone" |

## 12. Test plan

### The prototype suite

`docs/sync-proto/` is a throwaway model of this design. Its tests are the acceptance tests for the build. Run it from the repo root:

```
node node_modules/vitest/vitest.mjs run --root docs/sync-proto --globals
```

| File | What it proves |
|---|---|
| `fold.test.ts` | The author's fold scenarios S1 to S9 and adversary A's A1 to A3, each folded in 200 shuffled orders with identical results. |
| `devices.test.ts` | A1 to A3 again through device commands and real files, so the base links come from what each device had merged. It also covers the conflict-table rows the findings touch, and that devices converge after each one. |
| `files.test.ts` | Adversary C's three sanity tests and nine BREAK tests (F1 to F6), with their assertions kept. Then files in 200 orders with every file twice, a crash at every merge statement, crashes before and after the rename, a dump that restores a retired laptop's folder, a lost phone file, and a newer-schema file. |
| `identity.test.ts` | Adversary B's F1, F2, F3a and F5, adversary A's E1 and H1, the same words typed on two laptops, and an old slug key resolving through its alias. |
| `migration.test.ts` | Migration 003 on the real schema and the real adapter: the 83-chip sample, B's F3b, F4a and F4b, three laptops that logged before sync, a deleted twin chip type, a legacy delete, and the legacy "Chip >5µm" and "Chip <5µm" reasons. |
| `converge.test.ts` | The property test. Three laptops, one clock 2 h slow, and the phone run random commands on four chip codes for 200 seeds. In between, devices publish, crash before or after the rename, apply random subsets of the folder in random order with repeats, meet Box conflict copies, import phone files with a crash at each import step, and lose a USB drive. After a final exchange every laptop has the same facts and views, nothing is parked, and a fresh device that replays every file in a shuffled order equals them. |

Result on 2026-11-28 (measured): 6 files, 58 tests passed. Across the 200 seeds, the property test ran 5,867 commands, 289 publish crashes, 339 import crashes, 195 lost phone files and 962 conflict copies, with up to 5 rows parked at once and 198 fork cards. Two deliberate breaks show the suite can fail. Dropping parked rows fails 5 tests. Folding a chip's events in arrival order fails 16.

### The build suite

Data-layer work is test-first. Each prototype test is ported onto the real adapter in `src/data/sync/*.test.ts`, with the same scenario and assertion:

- `FakeFolder` implements `SyncFolder` in memory. Faults can be switched on per path: online-only, slow, truncated, Box conflict copy and deleted folder.
- `device(name, { clockOffsetMin })` is `createDataAdapter` over sql.js, with a fixed device id, an injected clock and an operator picked.
- `dump(device)` reads every file column and cache of every synced table, plus `sync_cards`, sorted by key. Two devices have converged when their dumps and their views are equal: `chips`, `chipDetail` for every chip, `fixtureRunView`, `passView`, `analyze` and `buildExportSheets`.
- `replay(files)` builds a fresh database from every file. A device's database must equal its replay. That proves no write skipped the outbox and that local caches equal the fold.

CI runs the property test with 200 seeds.

## Findings addressed

Each row names the mechanism that removes the finding and the prototype test that proves it. The adversaries' original repros are in the worktrees `agent-a08f35d2fa90ee0b0` (A), `agent-a3fca6a10aaee8907` (B) and `agent-a76e3f52ddacf382c` (C).

| # | Finding | Mechanism that removes it | Test |
|---|---|---|---|
| 1 | A late duplicate Rework was applied again after the remount (A1) | `base_event_id`: the late Rework's parent is the R1 mount, so it is grouped with the first Rework as a duplicate | `fold.test.ts` A1, `devices.test.ts` A1 |
| 2 | A cycle-1 Pass was applied to cycle 2 (A2) | `base_event_id`: the Pass's parent is the cycle-1 unmount, so it forks with the cycle-1 Rework | `fold.test.ts` A2, `devices.test.ts` A2 |
| 3 | Two opposite resolutions voided both sides (A3) | A resolution is a pick write on the fork's register. Disagreeing heads keep the card open. Nothing is voided | `fold.test.ts` A3, `devices.test.ts` A3 |
| 4 | The HLC counter overflowed and merge moved the clock back (H1) | One integer, max(wall × 1000, last + 1). The counter carries into the millisecond part. Merge is a numeric max | `identity.test.ts` H1 |
| 5 | Identity rows with different payloads never converged, a same-result double check-in was a card, and legacy deletes had no fact (B F1) | An identity row carries only its key. Everything else is a register or a cache. A payload mismatch fails loudly. Migration 003 writes register facts for legacy values, deletes included | `identity.test.ts` F1, `migration.test.ts` legacy twins and deletes, `converge.test.ts` |
| 6 | Choice item ids merged different labels, and `slugKey` turned µm into _m (B F2) | A typed item's id comes from its label. New values store item ids. Aliases resolve old keys. `slugKey` maps both µ characters to u | `identity.test.ts` F2 (4 tests), `migration.test.ts` legacy typed reasons |
| 7 | The expected-list id depended on device state, and the re-key aborted on repeat imports (B F3, A E1) | The list id comes from the whole file, with a row for every code at its file position. Re-key twins keep their ids | `identity.test.ts` F3a and E1, `migration.test.ts` F3b |
| 8 | HLC backfill from wall time broke legacy order, and the plan needed rowid on a `WITHOUT ROWID` table (B F4) | Links and `hlc` are backfilled in rowid order with a running max. `field_values` gets no `hlc` | `migration.test.ts` F4a, F4b and the sample |
| 9 | Ranking by HLC renumbered exported versions (B F5) | Numbers are fixed at creation. The current version is a register. Migration 003 drops the version `UNIQUE` | `identity.test.ts` F5, `devices.test.ts` setup saved on two laptops, `migration.test.ts` sample |
| 10 | Covering files deadlocked on their own dependencies (C F1, F1b) | No dependency vectors, watermarks or covering files. Any file applies, and rows park until their parents arrive | `files.test.ts` F1, F1b |
| 11 | A new device id published past a gap that readers never crossed (C F2, F2b) | Files apply without a sequence. A new epoch publishes the whole outbox again | `files.test.ts` F2, F2b |
| 12 | Two installs on one device id lost rows to the watermark (C F3, F3b) | File names carry the body hash. Every file is read, the own folder included | `files.test.ts` F3, F3b |
| 13 | A crash between rename and record was taken for a clone (C F4) | The header holds no write time or dependencies, so a rebuild gives the same bytes and the file is adopted | `files.test.ts` F4, publish crashes |
| 14 | A crash after the import commit stranded the laptop's stream (C F5) | The relay copy is written before the merge. Re-import makes sure it exists. Nothing waits on a dependency | `files.test.ts` F5 at all three crash points, `converge.test.ts` |
| 15 | An online-only file unreadable for 1 h stopped its source for good (C F6) | Retried on every poll. Damaged is a label. No file waits on another | `files.test.ts` F6 |

The premise test for findings 10 to 15 ran the same nine BREAK scenarios on adversary C's model of the first version, through a thin shim. All nine failed at their intent assertion. They pass on the set-based model. Two further F5 crash points, before and after the relay copy, have no equivalent in the old model.

## Alternatives considered

- **Contiguous per-device sequences.** This was the first version: a watermark per source, a dependency vector per file, and covering files to fill gaps. It made one unreadable or missing file stall its whole source, and each repair path added a new stall (findings 10 to 15).
- **Row-level last-write-wins on `updated_at`.** Every row, caches included, is exported when it changed, and the newer row wins. A clock decides Rework against Pass silently, which rule 8 forbids, and `chips_by_code` stops the merge when two devices create one chip.
- **Replaying a command log.** Every device replays every command through the planners. A replayed command can fail on another device with no row to show it, and a planner bug fix would change history.
- **One shared database file in Box.** SQLite needs file locks that Box does not provide, the `-wal` and `-shm` files sync separately, and Box makes conflict copies of the whole database.

## Build order

Each step ends green on `npm test` and `cargo test` before the next one starts. Each step ports its prototype tests first.

1. Registry, the integer HLC, `Ctx.hlc`, the outbox capture in `insert()` and `run()`, the `set()` helper, and corrections for every value after a record's first. All existing tests pass, and the replay test runs after each change.
2. Migration 003 with the table rebuild, the re-key and the backfills (`migration.test.ts`). Test that a `VACUUM INTO` snapshot keeps relative rowid order.
3. The folds and cards as pure functions: chip tree, registers, picks, corrections (`fold.test.ts`, `devices.test.ts`, `identity.test.ts`). Move the three version-number queries to ids and registers.
4. File format, publish, read, parking, import and dump over `SyncFolder` and `FakeFolder` (`files.test.ts`, then `converge.test.ts`).
5. Rust `SyncFolder` commands and the Windows data path. Then a Box spike on two real laptops: does a renamed file arrive whole, how does an online-only read fail offline, how long does Box take to sync, what do conflict copies look like, and how long does listing 10,000 files take.
6. Sync status and Sync cards screens, after their designs exist. The operator picker ships with migration 002.
7. Phone export and laptop import.

## Build notes (2026-11-28)

Steps 1 to 5 are built on `wip/sync-build`, except the Box spike (its checklist was deleted on 2026-12-03). The data layer is in `src/data/sync/`, migration 003 in `src/data/migrations/003-*.ts`, the Rust folder commands in `src-tauri/src/sync_folder.rs`. The DataAdapter methods of section 5 exist (`syncCards`, `resolveCard`, `syncStatus`, `syncNow`, `exportSyncFile`, `importSyncFile`, `publishEverything`), so screens can be built on them later. Building it changed the design in these places:

| Section | The design said | Built | Why |
|---|---|---|---|
| 1, 3 | Choice aliases have the id v5 of list and old key | v5 of list, device and old key; each legacy typed item's `key` becomes its id | Two devices can give two different labels the same legacy slug. One alias id would then carry two items, and the item rows' payloads would differ by device |
| 1 | An identity row's stamps come from its first register writes or first event | Every row in a file carries its maker's stamps next to its payload, as `s`. A device keeps the earliest (`hlc`, `device_id`) stamps it has seen | One rule for every table. The design's table also listed "every column" for template versions, which would put device stamps in an identity payload |
| 5 | A row waits until its parents arrive | The earlier stamps of a row already present wait too, until the operator they name arrives. A row parked twice keeps the earliest stamps | Both found by the property test: the first broke a foreign key at commit, the second left two devices with different stamps |
| 3 | A template v1 has the id of a hash of its definitions | One hash function, used by the re-key and by a fresh install | Otherwise a laptop installed after sync makes a second v1. The prototype only compared migrated laptops |
| 8 | Migration 003 runs in one transaction | The schema, re-key and backfills run in one. The outbox copy (step 8) runs next as a second transaction, marked in `app_meta` | It reads the migrated rows. It writes only outbox rows, so a crash between the two copies again at the next open |
| 8 | Two table rebuilds | Three: `run_slots` too, so a slot whose mount lost a fork can be `void` | The `off_status` CHECK had no such value |
| 1 | `field_values` holds the first value | New columns `first_num`, `first_text`, `first_ref` hold it; `value_*` caches the current value. Cache updates no longer rewrite `device_id` or `operator_id` | A correction overwrote the file columns, so a dump could not rebuild the fact |
| 1 | `runs.fixture_id` is a register | A fact column. `runs.phase_key` is a register | **Move to fixture…** needs its screen first. A register needs a write at creation, so it is added with that screen |
| 1 | The stamps are caches | `updated_at` is local, except on `chips`, where it caches the latest applied event's time. Views order by stamps and ids, never by rowid | Rowid order differs by device, so converged devices showed different timelines |
| 4 | The restore command starts a new epoch | At start, a device that finds a file in its own stream that its outbox can't rebuild takes a new device id and epoch. That covers a restore that had published past its snapshot | Restoring is native code. The host fingerprint check (a copied database) is not built: it needs a native call |
| 6 | A pick names the picks it saw | It names only the picks of its own fork | A chip can fork twice; naming every pick would cancel the other fork's |

Measured on 2026-11-28: migration 003 on the 83-chip sample took 155 to 207 ms in memory (sql.js, without disk writes), re-keying 190 rows in 15 tables with about 1,830 statements. The property test converged on 200 seeds in 170 s: 6,138 commands applied and 2,862 refused, 281 publish crashes, 360 import crashes, 206 lost phone files, 892 Box conflict copies, up to 103 rows parked at once, 40 fork cards. Two deliberate breaks show the suite can fail: writing earlier stamps without waiting fails with a foreign key error, and merging without parked rows fails 6 tests.

## Assumptions

Jin answered the questions on 2026-11-28 (see [Answers](#answers-2026-11-28)). Every assumption below holds, and the build follows them.

1. **Re-key once.** Migration 003 changes the internal ids of chips, chip types, setup v1s made from a template, choice lists and items, fixtures, materials, tool types and expected lists, on the phone and on every laptop that logged before sync. A snapshot comes first, and no user-visible value changes.
2. **Snapshots.** One before the first folder merge of each app session, then at most hourly. Every manual import, migration and restore still takes one.
3. **Photos.** Photo rows sync. Photo files don't in v1.
4. **Setup editors.** Only Jin edits setups and recipes. Concurrent edits are still safe.
5. **Box access.** Files are plain JSON in a Box folder that only the team can open.
6. **Operator check.** On a shared Windows account the app asks "Still Mei?" at the first command of each day. Confirmed by answer 4: every laptop runs one shared account, so operators are the only attribution. The check is built separately, after the sync data layer.

## Answers (2026-11-28)

1. **Re-key once:** yes, assumption 1 stands.
2. **Two LPDN2 setups meet once:** yes. The phone's LPDN2 v1 and the laptops' template v1 meet once, and a card asks which one is current.
3. **Laptop to phone:** not in v1.
4. **Box login:** one shared Windows login and one shared Box account on every laptop. So:
   - A device is still one laptop. Each laptop has its own database in `%LOCALAPPDATA%` and its own device id, because the login is shared but the disk is not.
   - Operators are the only attribution. The device label says which laptop, the operator says who. The daily "Still Mei?" check (assumption 6) is confirmed.
   - The Box folder is opened by that one shared account. Assumption 5 stands: only the team can open it.
5. **The other assumptions:** they keep their defaults. Only Jin edits setups and recipes. Photo files don't sync.

## Questions for Jin (asked 2026-11-24)

1. **Re-key once.** Is assumption 1 acceptable under rule 2? Screens and the Excel chip sheets show chip codes, never ids. If not, the fallback is an id translation table in the export path, kept for good.
2. **Two LPDN2 setups meet once.** The laptops will make LPDN2 from the template next week, before sync exists. When sync ships, your phone's LPDN2 versions arrive with their own numbers. LPDN2 then shows two versions called v1, your phone's and the template's, and a card asks you which version is current. Nothing is lost, and every chip keeps its version. Is that acceptable for one day? The alternative is that the laptops wait for your phone's setup, which needs sync first.
3. **Laptop to phone.** Will you work the same chips on the phone and on the laptops? If yes, the phone needs **Import a laptop bundle**. It is small, because the merge is shared code.
4. **Box login.** On a shared Windows account, whose Box login runs Box Drive? Who besides the team may open the sync folder?
5. **The other assumptions.** Are assumptions 2 to 6 right? In particular, should any operator other than you edit setups or recipes?
