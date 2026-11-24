# Desk query and workbook import

2026-11-24 · Design doc, draft for review. Builds on PR #1 (`feat/v1-prototype`). Nothing here is built yet.

The team keeps its chip records in a shared polish-log workbook (.xlsx) on Box. People edit it together in Excel for the web. This doc covers two things:

1. A **desk query** app for work laptops. Anyone can filter, sort and hide columns without changing what others see, and run as many queries as they like.
2. **Workbook import.** The app reads the workbook itself, so we know exactly what the company tracks. The phone app's fields then follow the company workflow instead of Jin's hand-written templates.

Section 9 maps every workbook column. It was filled in from a copy of the LPDN2-A workbook (v1). No values from that file are in this repo (CLAUDE.md rule 5): no chip IDs, dates, names, vendor codes or spec limits. Only its structure and rules are described here.

---

## 1. Problem and goals

**Today**

- One polish-log workbook per chip type lives on Box. The whole team edits it in Excel for the web at the same time.
- A filter in a co-authored workbook applies to everyone. When one person filters, rows disappear for the others. Excel has a fix for this, Sheet Views, but it only works for files stored in OneDrive or SharePoint, not Box ([Microsoft](https://support.microsoft.com/en-US/Excel/create-and-manage-sheet-views-in-excel)).
- The sheet is hard to move around in: 64 columns, nested column groups, and about 5,000 rows pre-filled with formulas.
- Jin's app templates (`src/data/templates/lpdn2.json`) were written from his own notes, not from what the company records.

**Goals**

- G1. Each person gets their own query of the workbook data. The workbook itself is never filtered, sorted or reformatted by the app.
- G2. Many queries can run at once, on many laptops.
- G3. Views can be saved and shared with the team.
- G4. The app imports the workbook's columns, choice lists and pass/fail rules as a chip type setup. What the app stores is visible and matches the company workflow.
- G5. Later (Phase 2): entries made in the app (desk or phone) reach the workbook without breaking it or anyone's live session.

**Non-goals for now**

- Replacing the workbook as the team's record. It stays the master until the team decides otherwise.
- Any cloud service of our own. Data stays on the laptops and in Box (rule 5).

## 2. Users and permissions

| Who | Needs | Phase |
|---|---|---|
| Whole team | Query the workbook, use shared views | 1 |
| View authors | Save a view and share it with the team | 1 |
| Inspectors | Enter inspection results (angle, depth marks, defects) | 2 (today: in Excel) |
| Lot owner | Assign inspection lots and sample/proxy | 2 |
| Finance | Enter invoiced chip dates | 2 |
| Jin | Grind & Polish logging on the phone (existing app) | now |

Phase 1 is read-only, so it needs no roles. Anyone who can open the workbook in Box Drive can query it. Write permissions in Phase 2 follow Box permissions on the file. The app adds no accounts of its own.

## 3. What the workbook actually tracks

The workbook is an **inspection, lot acceptance and invoicing log**. It records how each finished chip was judged, not how it was polished. It has three tabs:

- **Instructions**: the column groups and step-by-step entry rules.
- **ChipTracker**: one row per chip (a reworked chip gets a second row), 64 columns. Excel outline groups nest them:
  - *Chip Info* (always visible): Chip ID, DPW, Rework, Chip Name, Chip Result.
  - *Finance*: invoiced date, finance comment, copies of the results.
  - *Lot Info*: sampling plan, lot limits, lot size, sample size, fail counts, lot result, inspection lot #, MES lot #, sample/proxy.
  - *Inspection*:
    - result, date, comment;
    - *Angle* subgroup: angle at the two corners of the polished edge;
    - *Defect/Depth* subgroup: any defects (Y/N), # affected waveguides, 13 defect-type counts, Mark-1 and Mark-2 depth (µm), skew.
- **PickList**: the setup.
  - Chip type and vendor code.
  - Which edge is polished (up to 4 edges, each with two named corners).
  - Spec limits: angle min/max, depth min/max, skew min/max, affected-waveguide limit.
  - The sampling-plan table: plan, min lot, max lot, min sample, max fail.
  - Dropdown lists and result codes.

**The rules the formulas encode** (spec limits come from PickList, never typed into rows):

| Result | Rule |
|---|---|
| Angle P/F | Both corner angles within angle min..max |
| Depth P/F | Mark-1 and Mark-2 within depth min..max, and skew (Mark-2 − Mark-1) within skew min..max |
| Defect result | P if # affected waveguides = 0, F if > 0 (defect counts are recorded but don't decide it) |
| Inspection result | F if any of angle/depth/defect is F. P if all three are P. A proxy chip inherits its lot's result as `p-P` / `p-F` / `p-i`. Otherwise `i` (incomplete) |
| Lot result | `i` if: lot size is outside the plan's min/max lot; sample size < the plan's min sample; a sampled chip isn't inspected yet; or not every chip in the lot is marked s or p. `F` if failed samples > the plan's max fail. Otherwise `P` |
| Chip result | F if the inspection result is F or p-F. `i` if the lot is i. P if the inspection result is P or p-P. Otherwise i |
| Chip name | The chip type, if the Chip ID's last letter matches the type's letter. Otherwise "Wrong Type" |

Sampling plans with a numeric code scale with the lot: min sample = code × lot size, max fail = code × sample size. Named plans use fixed numbers from the table.

**Entry rules from the Instructions tab** that the app must keep:

- Chip ID is unique. A duplicate is highlighted red, except a rework row: same Chip ID, Rework = `rwk`.
- The sampling plan defaults to the one in the row above.
- A lot # is assigned only to chips that passed polish. A lot # is required before a chip can be invoiced.
- Answering Any Defects = N sets every defect count and # affected waveguides to 0. Answering Y also sets the counts to 0, but leaves # affected waveguides as FALSE (highlighted) until someone enters it. At least one count must then be typed in.
- A chip is invoiced only if its Chip Result is P.

**What the workbook does not track:** Check-In, mounting, fixtures, grind/polish passes, films, times or readings. Those exist only in Jin's app.

**Data-quality notes from the copy** (these become the import's data checks):

- 26 chips are filled in. The other ~4,950 rows hold only formulas, so the sheet is far bigger than its data.
- Invoiced dates are stored as text with a prefix, not as dates. Inspection lot numbers are stored as text.
- At least one corner angle is recorded as 0. That looks like "not measured", but it fails the rule.
- Some rows have blank Any Defects while their counts are filled in.
- The Instructions mention the inspector's name, but there is no inspector column.
- Some header cells are formulas. Their text depends on PickList: "Angle, ⟨corner⟩ (°)", "⟨corner⟩-⟨edge⟩ Mark-1 (µm)". Header text alone is not a stable key.
- Dropdowns and conditional formats use Excel's extended (x14) format. A common Python library (openpyxl) silently drops these on save. Any tool that writes this file must keep them (see §7).
- The autofilter on row 1 is the shared filter that hides rows for everyone.

### Decision for Jin: how the app's setup changes

**Recommended:** keep Jin's process stages and replace his Final inspection fields with the company's inspection. Then add the company's Lot and Invoice stages after it.

```
Check-In → Mount → Grind & Polish → Final inspection → Lot → Invoice
  (Jin's process, app only)        (company columns)   (company columns)
```

- One chip record then answers both "how was it polished" and "how was it judged". Defect patterns can be traced back to recipes, which is the app's purpose.
- Jin's current Final inspection fields (`fi_surface`, `fi_edge_chipping`, `fi_at_square`, `final_thickness`, `fi_photo`) are replaced by the workbook's angle, depth-mark, skew and defect fields. The photo field stays as an app-only extra.
- Check-In and Grind & Polish fields stay as Jin's, until the team says they want them tracked too.

The alternative is to use only the company columns and drop the process stages. That's simpler, but it loses the polish data that explains failures.

## 4. Phase 1: workbook import and desk query (read-only)

### 4.1 Connect a workbook

1. On the laptop, **Add workbook** and pick the file in the Box Drive folder (for example `C:\Users\<you>\Box\…\PolishLog_<type>_….xlsx`).
2. The app reads it locally with calamine, the reader PR #1 already uses. It reads cached cell values, so Excel's own formula results come through as-is. The app never opens the file for writing.
3. The import wizard shows what it found:
   - tabs;
   - the header row, with header formulas resolved to their cached text;
   - Excel column groups, with spacer columns such as `[Finance` recognised as group markers;
   - for each column: input or formula, value type, dropdown list;
   - PickList setup values.
4. The user confirms or adjusts the **column mapping** (§9). It is saved as a new setup version for that chip type (rule 2). The importer generates every field from the workbook at runtime. No company column is written into code (rule 1).

### 4.2 Local mirror and refresh

- Each laptop keeps its own SQLite mirror of the workbook rows. Only rows with a Chip ID are kept; the formula-only rows are skipped.
- Box Drive keeps the file in sync. The app watches its modified time and size, and re-imports when they change, or when the user taps **Refresh**.
- Each import records the file hash and time. Between imports the app diffs values. A changed cell becomes an edit-log entry with source "workbook", so the history of the hand-edited sheet is visible in the app (rule 8: nothing overwritten silently).
- **Conflict copies.** If Box Drive has left a conflict copy next to the file (same name with a suffix), the app warns and keeps reading the original.
- **Online-only placeholders.** If the file is online-only and not yet downloaded, the app asks Box Drive for it by opening it read-only, or tells the user to mark it "Make available offline".

### 4.3 Query screens

| Screen | What it does |
|---|---|
| **Grid** | Virtualized table of every chip row. Column groups mirror the Excel groups and collapse the same way. Freeze Chip ID. Sort by any column. Per-column filters (text, number range, choice, date, blank / not blank). Quick filters: *Incomplete (i)*, *Failed*, *Not invoiced*, *Duplicates*, *Wrong type* |
| **Column picker** | Show, hide and reorder columns, or pick a group as a whole |
| **Lot view** | One row per inspection lot: plan, lot size, samples, fails, result. For `i`, the reason, using the same rules (e.g. "2 sampled chips not inspected"). Tap a lot to see its chips |
| **Chip detail** | Side panel with all fields, grouped. Shows why each result is P/F/i, the edit history from imports, and the app-only process data (passes, readings) when the chip exists in the app |
| **Views** | Mine and Team. Save the current columns, filters and sort as a view. Share, copy, rename |
| **Data checks** | The §3 data-quality notes as live checks with counts. Also mismatches between Excel's cached results and the app's recomputed results, which flag a typed-over formula or a changed rule |
| **Export** | Current view to a new .xlsx (rust_xlsxwriter, already in PR #1) or CSV. Never to the master |

All counts in these screens are computed from rows on read (rule 8).

### 4.4 Shared views

- Views are stored as small JSON files in a team folder on Box, for example `…/ChipTracker/views/<view-id>.json`. There is one file per view, so two people saving different views never touch the same file.
- A view has a name, an owner, the chip type, columns (by stable field key, not by column letter or header text), filters, sort and group-by.
- Only the owner edits a shared view. Others use it or **Copy** it.
- The `saved_views` table in PR #1 already holds `config_json`. Shared views add the path and owner.

### 4.5 Rules engine

The app must compute the same P/F/i results as the workbook:

- so the desk app can explain them;
- so the phone app can show results before anything reaches Excel;
- so the Data checks screen can catch drift.

PR #1's `calc` fields only support one built-in formula (`removal`), so this needs a small declarative rule set stored in the setup, never in code:

- `range`: a field within limits. Limits are setup values, versioned like fields (rule 2).
- `difference`: for example skew = Mark-2 − Mark-1.
- `all_pass` / `any_fail` / `not_complete`: combine results.
- `lot`: lot size, sample size, fail count and plan lookup over a lot's members.
- Result codes (`P`, `F`, `i`, `-`, proxy `p-…`) come from the setup's list.

The importer builds the rule set from the workbook's known patterns and the PickList. Any formula column it doesn't recognise is shown as "Excel-only result", read from cached values, and listed in the wizard.

## 5. Phase 2: write-back (after the spike)

### 5.1 The constraint

People edit the workbook live in Excel for the web, so three things limit how the app can write:

- While a co-authoring session is open, Box locks the file and rejects changes from anyone outside the Office session. A write through Box Drive would be rejected or turned into a conflict copy.
- Box never merges two versions. A whole-file save made while someone else saved saves separately as a copy.
- Writing the whole file with the wrong library drops formatting, dropdowns or formulas (see the x14 note in §3).

### 5.2 Options

| Option | How | Needs | Verdict |
|---|---|---|---|
| A. **Cell patches via Box API** | The app queues edits as cell patches keyed by (Chip ID, occurrence, field key). Before writing it checks the file lock; if locked, it waits. It downloads the latest version, applies only the queued cells, and uploads with `If-Match: <etag>`. A 412 means someone saved meanwhile, so it re-downloads and re-applies | A Box app approved by the Box admin. A format-preserving cell patcher | **Recommended** if IT approves |
| B. Cell patches via Box Drive | Same patching, but writes the local Box Drive file when no lock is visible | Nothing from IT | Risky: Box Drive can't see the co-authoring lock reliably, so a lost write becomes a conflict copy. Only for a quiet window, with a confirm step |
| C. Move the workbook to SharePoint/OneDrive | Sheet Views fix the filter problem natively, and Microsoft Graph allows cell-level writes into a co-authored workbook | A company decision to move the file | Worth raising with the boss. It changes the problem |
| D. App becomes the record | Inspection, lot and invoice are entered in the app. The workbook becomes an export | Team agreement to stop editing the sheet | Cleanest long-term. The biggest change for the team |

### 5.3 Write-back rules (any option)

- The app only writes **input** cells (§9 kind = Input). It never writes a formula column, except where the workbook expects a value typed over a default formula (defect counts, # affected waveguides). It does exactly what a person would.
- New chips are appended as the next empty data row, keeping that row's existing formulas.
- Every queued write is shown before it's sent: who, chip, column, old → new. It's logged in `pending_writes` and the edit log.
- Before each write the app takes a dated copy of the downloaded version (rule 4). Box's own version history is the second backup.
- After a write, the app re-imports and checks that the cells read back as written and that cached results still agree.
- Phone entries flow the same way: phone → app record → queued patch → workbook. Phone-to-desk sync is its own design (v2).

## 6. Box access

| | Box Drive (Phase 1) | Box API (Phase 2, option A) |
|---|---|---|
| Read the workbook | Local file, synced by Box Drive | Download by file ID |
| Shared views | JSON files in a Box Drive folder | Same, or via API |
| Detect changes | File modified time and hash | Version ID or etag |
| See the co-authoring lock | No | Yes (file lock info) |
| Safe conditional write | No | `If-Match` etag → 412 on change |
| Needs from IT | Box Drive installed (already is); permission to install the desk app | A Box custom app approved by the Box admin, and the access scopes for the workbook's folder |

**Ask IT for, in this order:**

1. Permission to install the desk app on work laptops. It's an unsigned or self-signed Windows installer, so it may need IT signing or allow-listing. It makes no network calls.
2. For Phase 2, a Box custom app, plus the scopes needed to read and write the workbook's folder.

## 7. Tech changes

- **Windows build.** Bring the Tauri Windows target (planned for v2) forward. The domain layer, the SQL transports and the xlsx code are reused. Desk layouts are new. It needs WebView2 (present on Windows 10/11).
- **Grid.** TanStack Table + TanStack Virtual, headless like Base UI and styled from tokens. 5,000 rows × 64 columns is small; design for 100k rows. AG Grid Community is the fallback if TanStack is too slow.
- **Reader.** calamine already reads values. Add reading of column outline levels, data-validation lists (including the x14 extension), header formulas and PickList. calamine doesn't expose all of these, so the importer also reads the few XML parts it needs directly from the .xlsx zip.
- **Format-preserving writer (Phase 2).** rust_xlsxwriter only creates new files, so it can't patch the master. Two candidates for the spike:
  1. Direct XML cell patch: unzip, rewrite only the target `<c>` cells in the sheet XML, set full recalculation on load, re-zip. Every other part stays byte-identical.
  2. `umya-spreadsheet` (Rust, reads and writes existing files). Must prove it keeps x14 dropdowns, conditional formats, outline groups and formulas.

  The spike diffs every XML part before and after, then opens the result in Excel for the web.
- **Synthetic workbook generator** (rule 5). A script that builds a workbook with the same structure (tabs, groups, formulas, dropdowns, PickList) and fake chips. It's used for unit tests, Playwright and demos. The real file never enters the repo or CI.
- **Golden tests for the rules engine.** Generate synthetic rows covering each rule's edges (limits ±, missing values, proxy, lot too small, unsampled samples). Recalculate the workbook with LibreOffice headless. Assert the app's results equal Excel's formulas row by row.

## 8. Desk design

Same Industrial HUD system and tokens as the phone (rule 6), at laptop sizes: 1366–1920 px wide, mouse and keyboard, dense but still ≥ 44 px row targets for touch laptops. Screens to design on the canvas before building:

1. Workbook import wizard: pick file → tabs and groups → column mapping → rules found → confirm.
2. Grid with group headers, filter row, quick filters and view switcher.
3. Lot view.
4. Chip detail side panel (company fields, result reasons, app process data, edit history).
5. Views: mine / team, save and share.
6. Data checks.
7. Phase 2: pending writes queue and conflict states.

## 9. Column mapping (LPDN2-A workbook, v1)

**Kind:**

- Input: typed by a person.
- Input (default): pre-filled by a formula, and a person may type over it.
- Formula: always computed.
- Marker: an empty spacer column that marks a group edge.

Field keys are proposals. They are stable keys stored in the setup, so a header rename doesn't break views.

`⟨edge⟩` / `⟨c1⟩` / `⟨c2⟩` are the edge and corner names from PickList (e.g. edge W, corners WS and WN).

| Col | Header | Excel group | Kind | App field (key · type) | Notes |
|---|---|---|---|---|---|
| A | Chip ID | Chip Info | Input | built-in chip ID | Prefix + two signed die coordinates + type letter. Duplicates highlighted unless rework |
| B | DPW | Chip Info | Input | `dpw` · text | Format `DPW-nnnnn`. Meaning to confirm (§10) |
| C | Rework | Chip Info | Input (list: `rwk`) | rework occurrence | Marks a second row for the same chip |
| D | Chip Name | Chip Info | Formula | built-in chip type + check | "Wrong Type" → data check |
| E | Chip Result | Chip Info | Formula | `chip_result` · rule | P / F / i / - |
| F | [Finance | — | Marker | — | |
| G | Invoiced Chip Date | Finance | Input | `invoice_date` · date | Stored as prefixed text today; importer parses, data check flags |
| H | Finance Coment | Finance | Input | `finance_comment` · text | Header typo kept as label |
| I | Chip Result | Finance | Formula (= E) | — | Duplicate for the group; not imported |
| J | Inspection Result (P/F/I) | Finance | Formula (= AC) | — | Duplicate; not imported |
| K | [Finance | — | Marker | — | |
| L | [Lot Info | — | Marker | — | |
| M | Sampling | Lot Info | Input (default: row above; list) | lot `sampling_plan` · choice | Plans from PickList sampling table |
| N | Min Lot Qty | Lot Info | Formula | plan table | Setup data, not a row value |
| O | Max Lot Qty | Lot Info | Formula | plan table | |
| P | MinSampleQty | Lot Info | Formula | rule `lot` | Code × lot size for numeric plans |
| Q | MaxFailQty | Lot Info | Formula | rule `lot` | Code × sample size for numeric plans |
| R | Lot Size | Lot Info | Formula | computed | Count of chips with this lot # |
| S | Sample Size | Lot Info | Formula | computed | Count of `s` chips in the lot |
| T | SumSmplTst | Lot Info | Formula (helper) | computed reason | Sampled chips not yet inspected |
| U | Sample Test | Lot Info | Formula (helper) | computed reason | Per-row part of T |
| V | Qty Fail in Lot | Lot Info | Formula | computed | Failed samples in the lot |
| W | Lot (P/F/I) | Lot Info | Formula | `lot_result` · rule | |
| X | Inspection Lot # | Lot Info | Input | lot number · text | Any characters, no spaces. Only for chips that passed polish |
| Y | MES Lot# | Lot Info | Formula | computed | Vendor code + "-" + lot # |
| Z | Sample(s) / Proxy(p) | Lot Info | Input (default; list s / p) | lot member role · choice | |
| AA | [Lot Info | — | Marker | — | |
| AB | [Inspection | — | Marker | — | |
| AC | Inspection Result (P/F/I) | Inspection | Formula | `inspection_result` · rule | Proxy → `p-` + lot result |
| AD | Inspection Date | Inspection | Input | `inspection_date` · date | |
| AE | General Comment | Inspection | Input | `inspection_comment` · text | |
| AF | [Angle | — | Marker | — | |
| AG | Angle P/F | Angle | Formula | `angle_result` · rule | |
| AH | ⟨edge⟩ Angle(P/F) | Angle | Formula | `edge1_angle_result` · rule | Header is a formula |
| AI | Angle, ⟨c1⟩ (°) | Angle | Input | `edge1_c1_angle` · number (°) | Header is a formula |
| AJ | Angle, ⟨c2⟩ (°) | Angle | Input | `edge1_c2_angle` · number (°) | Header is a formula |
| AK | [Angle | — | Marker | — | |
| AL | [Defect/Depth | — | Marker | — | |
| AM | Defect Result | Defect/Depth | Formula | `defect_result` · rule | P iff affected waveguides = 0 |
| AN | Depth Result | Defect/Depth | Formula (= BI) | `depth_result` · rule | |
| AO | [⟨edge⟩ Edge | — | Marker | — | |
| AP | # Affected Waveguides | ⟨edge⟩ Edge | Input (default 0 when N) | `affected_waveguides` · number | FALSE highlighted when Y and not entered |
| AQ | Any Defects (Y/N) | ⟨edge⟩ Edge | Input (list Y / N) | `any_defects` · choice | N fills zeros |
| AR | Defect Count | ⟨edge⟩ Edge | Formula | computed | Sum of AS–BE |
| AS | Embeded Particles | ⟨edge⟩ Edge | Input (default 0 when Y or N) | `defect_embedded_particles` · number ≥ 0 | Header typo kept as label |
| AT | Edge Chip | ⟨edge⟩ Edge | Input (default) | `defect_edge_chip` · number ≥ 0 | |
| AU | Missing Waveguide | ⟨edge⟩ Edge | Input (default) | `defect_missing_waveguide` · number ≥ 0 | |
| AV | Top Scratch | ⟨edge⟩ Edge | Input (default) | `defect_top_scratch` · number ≥ 0 | |
| AW | Nitride Crack | ⟨edge⟩ Edge | Input (default) | `defect_nitride_crack` · number ≥ 0 | |
| AX | Delaminated Glass | ⟨edge⟩ Edge | Input (default) | `defect_delaminated_glass` · number ≥ 0 | |
| AY | Smudge over Waveguide | ⟨edge⟩ Edge | Input (default) | `defect_smudge_over_waveguide` · number ≥ 0 | |
| AZ | Face Crack | ⟨edge⟩ Edge | Input (default) | `defect_face_crack` · number ≥ 0 | |
| BA | Face Scratch | ⟨edge⟩ Edge | Input (default) | `defect_face_scratch` · number ≥ 0 | |
| BB | Cleanliness | ⟨edge⟩ Edge | Input (default) | `defect_cleanliness` · number ≥ 0 | |
| BC | Particles | ⟨edge⟩ Edge | Input (default) | `defect_particles` · number ≥ 0 | |
| BD | Residue | ⟨edge⟩ Edge | Input (default) | `defect_residue` · number ≥ 0 | |
| BE | Polymer | ⟨edge⟩ Edge | Input (default) | `defect_polymer` · number ≥ 0 | |
| BF | ⟨c1⟩-⟨edge⟩ Mark-1 (µm) | ⟨edge⟩ Edge | Input (whole ≥ −200) | `edge1_mark1_um` · number (µm) | Distance from polish target 0 to chip edge |
| BG | ⟨c2⟩-⟨edge⟩ Mark-2 (µm) | ⟨edge⟩ Edge | Input (whole ≥ −200) | `edge1_mark2_um` · number (µm) | |
| BH | ⟨edge⟩ Skew (µm) | ⟨edge⟩ Edge | Formula | `edge1_skew_um` · rule `difference` | Mark-2 − Mark-1 |
| BI | ⟨E⟩-Depth P/F | ⟨edge⟩ Edge | Formula | `edge1_depth_result` · rule | |
| BJ | [⟨edge⟩ Edge | — | Marker | — | |
| BK | [Defect/Depth | — | Marker | — | |
| BL | [Inspection | — | Marker | — | |

**PickList → setup (not row fields)**

- Chip type and its type letter.
- Vendor code: used in the MES lot #.
- Polished edges (1–4), each with its two corner names.
- Spec limits: angle min/max per edge, depth min/max, skew min/max, affected-waveguide limit.
- Sampling-plan table.
- Result codes and dropdown lists.
- Comments list (TBD in the sheet).

**Defect types: 13 fields or one list?** Importing them as 13 number fields keeps exact parity with the sheet. Storing them as a "defect type" choice list with a count per type would let a new type be added without a new column. That matters for Pareto charts, and it's how the phone app's reasons already work. The recommendation is the choice list in the app, mapped to the 13 columns on import and export.

### Data model additions (draft, for `docs/2026-11-23-data-model.md` once agreed)

| Table / change | Holds |
|---|---|
| `workbook_sources` | chip type, Box Drive path, tab, header row, last mtime, last hash |
| `workbook_imports` | source, file hash, mtime, rows read, status, snapshot ref |
| `column_maps` | source, setup version, column letter/index, header text, header formula, group path, kind, field_def id, transform |
| `workbook_rows` | import, row number, chip ID, occurrence (rework), chip FK |
| `field_defs` + `source_key`, `spec_min`, `spec_max` | stable workbook key; spec window, separate from input min/max |
| `result_rules` | setup version, key, kind, inputs, outputs (the §4.5 rule set) |
| `sampling_plans` | setup version, code, min lot, max lot, min sample, max fail, scales-with-lot |
| `lots`, `lot_members` | lot #, plan; chip, role s/p. Lot results computed, never stored |
| `saved_views` + `shared_path`, `owner` | shared view files |
| `pending_writes` (Phase 2) | source, row key, field key, old, new, author, created, status queued / applied / conflict / rejected |
| `field_values` + `source` | app or workbook |

## 10. Open questions, risks, milestones

**Open questions for Jin and the team**

1. Approve the setup change in §3 (process stages kept, company inspection replaces Final inspection, Lot and Invoice added)?
2. Is there one workbook per chip type (and per vendor)? Do Iceman and others use the same layout with a different PickList?
3. Is this copy representative of the live file's size? The boss mentioned many rows. Do other tabs or files hold history?
4. What is DPW#?
5. Who enters which groups today: inspector, lot owner, finance?
6. Should the inspector's name be a column? The Instructions ask for it.
7. Sampling: what does the named plan mean, and when is it used? Result code `R` exists in PickList but no formula uses it. What is it for?
8. Rework: does the original row keep its F result when the `rwk` row is added?
9. Who may change PickList spec limits, and how often? Each change becomes a new setup version.
10. Will any chip type polish more than one edge? PickList supports four, the sheet has columns for one.
11. Would the company consider SharePoint/OneDrive for this workbook (option C)?

**Risks**

| Risk | Mitigation |
|---|---|
| A write corrupts the master or drops dropdowns and formats | Phase 1 is read-only. The writer spike runs on a copy in a test Box folder. Cell-only patches, backup before write, read-back check |
| Lost writes or conflict copies during co-authoring | Lock check plus etag (option A). Never write blind through Box Drive |
| App results drift from Excel's formulas | Golden tests. A Data checks mismatch report on every import |
| IT won't allow the install or the Box app | Ask early (§6). Phase 1 works without the Box app |
| Confidential data leaks | Data stays on laptops and in Box. No network calls. No real data in the repo or CI (synthetic generator) |
| Two sources of truth | Phase 1 mirror is read-only. Phase 2 only writes through the workbook |

**Milestones**

| # | Milestone | Done when |
|---|---|---|
| D0 | Spike (1 week) | A Windows build runs on a work laptop. The real file is read from Box Drive: rows, header formulas, groups, dropdowns, timing. Change detection works. Writer round-trip on a **copy**: XML diff clean, opens in Excel for the web, co-authoring lock behaviour recorded |
| D1 | Synthetic workbook + importer + mapping | Generator builds a structurally identical workbook. Import wizard produces the §9 setup. TDD on the data layer |
| D2 | Rules engine | Golden tests pass against LibreOffice-recalculated synthetic workbooks |
| D3 | Desk grid, filters, local views | Every §4.3 screen except shared views and data checks, matching the desk designs |
| D4 | Shared views, refresh, data checks | **Phase 1 release** to the team |
| D5 | Phone setup follows the company workflow | Final inspection, Lot and Invoice fields come from the imported setup |
| D6 | Phase 2 write-back | Option chosen with IT and the boss. Queue, conflicts and audit built and tested on a copy before the master |

## Sources

- Box Drive conflicts: changes saved separately as a copy, no merge. https://support.box.com/hc/en-us/articles/360044193873
- Box for Microsoft Office co-authoring lock rejects changes from outside the session. https://support.box.com/hc/en-us/articles/18099738529555
- Box API upload new file version, `If-Match` → 412 Precondition Failed. https://developer.box.com/reference/post-files-id-content/
- Excel Sheet Views need OneDrive or SharePoint. https://support.microsoft.com/en-US/Excel/create-and-manage-sheet-views-in-excel
