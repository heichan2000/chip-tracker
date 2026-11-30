# v2 database fixtures

Databases as the app logged them before sync (schema v2, commit `2952ef1`), for migration 003's tests (`src/data/sync/migration.test.ts`). Each `.json` file is every table's rows at their rowids, so the migration sees the legacy insert order. Synthetic data only: the sample generator and test scenarios (rule 5).

| File | What the v2 app did |
|---|---|
| `v2-sample.json` | The 83-chip sample (`seedSampleData`) on device `phone-1`. `loadFixture('v2-sample', { asV1Phone: true })` turns it into Jin's phone after migration 002 ran on its v1 database: no operators, every `operator_id` NULL. |
| `v2-list-three-times.json` | One expected list (L-1, L-2) imported three times. |
| `v2-clock-back.json` | K-1 checked in, then the phone clock stepped back 4 s before the mount. |
| `v2-twins-and-delete.json` | LPDN2 made, deleted with its fixtures, made again; Z-1 checked in and deleted. |
| `v2-laptop-a.json`, `-b`, `-c` | Three laptops (`laptop-a`, `-b`, `-c`) that each made LPDN2 from the template and checked in X-1. C hand-edited a field label first. A also mounted X-2. |
| `v2-typed-reasons.json` | Reject reasons "Chip >5µm" and "Chip <5µm" typed at Check-In (old slug keys `chip_5_m` and `chip_5_m_2`), R-1 rejected with the second. |

## How they were made

The v2 data layer was extracted with `git archive 2952ef1 src/data` into a temporary folder inside the repo, a generator test drove its own commands (`createDataAdapter`, `seedSampleData`, `checkIn`, `importExpectedList`, ...) and wrote each database with `SELECT rowid, * FROM <table> ORDER BY rowid`, and the folder was deleted. Regenerating gives other random ids, so the files are kept as they are.
