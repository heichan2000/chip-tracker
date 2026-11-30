# Box spike checklist

> **Do not run this checklist.** The company Box Drive is shared with the client. The checks put test files there, including 10,000 files in check 7. Jin ruled out Box on 2026-11-29. Since v0.2.1, the app has no shared folder. This document is kept only as history.

2026-11-28 · For Jin, on two of the team's Windows laptops. About one hour. Build step 5 of `docs/2026-11-24-sync-and-operators-design.md` ends with this spike. The sync code is built and tested against a fake folder, and the Rust folder commands are tested on a local disk. This spike checks the one thing tests can't: how Box Drive behaves.

It needs no Chip Tracker build. Every check uses Explorer and PowerShell on plain files, because the app does nothing more than that: it writes a file, renames it, lists folders and reads files.

## Before you start

- Two laptops, A and B, signed in to Windows with the shared login and to Box Drive with the shared Box account (answer 4).
- On A, make a folder `Chip Tracker spike` in the team's Box folder. Wait until B shows it in Explorer.
- On both, open PowerShell and go to that folder: `cd "$env:USERPROFILE\Box\Chip Tracker spike"` (adjust if Box Drive uses another path; note the path).

Write each result in the last column. Send the filled table back.

## Checks

| # | Check | How | Fine if | Result |
|---|---|---|---|---|
| 1 | A renamed file arrives whole | On A: `$b = [byte[]]::new(2MB); (New-Object Random).NextBytes($b); [IO.File]::WriteAllBytes("$pwd\.partial-1", $b); Move-Item .partial-1 big.bin; (Get-FileHash big.bin).Hash`. On B, when `big.bin` shows: `(Get-FileHash big.bin).Hash` | The two hashes match, every time, over 5 tries | |
| 2 | B never sees a half-written file under the final name | On B, while check 1 runs: `while ($true) { Get-ChildItem -Name; Start-Sleep -Milliseconds 200 }` | `big.bin` appears only once whole; `.partial-*` may appear first | |
| 3 | How long Box takes | On A: `Get-Date -Format o > t.txt`. On B: wait until `t.txt` shows, then `Get-Date -Format o` and compare | Under 2 min. Note the time | |
| 4 | An online-only file while Box is offline | On B: right-click `big.bin` › Box › Make online-only (or Free up space). Quit Box Drive from the tray. Then `Get-Content big.bin -TotalCount 1` | It fails with an error, fast. Copy the exact message (expected: "The cloud file provider is not running") | |
| 5 | Listing never downloads | With Box still quit: `Get-ChildItem -Recurse` | The list shows `big.bin` with its size, and no download starts | |
| 6 | Conflict copies | Start Box on B again. Take both laptops offline (Wi-Fi off). On A and on B: `"from A" > same.txt` and `"from B" > same.txt`. Wi-Fi on, wait 5 min. `Get-ChildItem -Name` | Note every file name Box makes, for example `same (1).txt` or `same (Jin's conflicted copy).txt` | |
| 7 | Listing 10,000 files | On A: `1..10000 \| % { "x" > "f$_.txt" }`, wait until B has them, then on B: `Measure-Command { Get-ChildItem -Recurse } \| % TotalSeconds` | Under 5 s. Note the time | |
| 8 | Two laptops, two databases | On each laptop: `Test-Path "$env:LOCALAPPDATA\app.chiptracker.jin"`, after installing the app once | Each laptop has its own folder there, and the Box folder holds no `.db` file | |

Delete the `Chip Tracker spike` folder when done.

## What a result changes

| If | Then |
|---|---|
| 1 or 2 fails (a file arrives torn, or under its name before it is whole) | Readers already reject a file whose hash doesn't hold and retry it, so nothing is lost. But the retries cost time: tell me, and the writer will add a delay before the rename. |
| 3 takes over 5 min | Nothing breaks. Sync status shows rows waiting. The poll interval stays at 30 s. |
| 4 hangs instead of failing | The read already gives up after 10 s and counts the file as waiting for Box. Note how long it hung. |
| 5 starts a download | Listing would cost data on every poll. Tell me; the app will list less often. |
| 6 makes names other than those in the design | Readers open only exact `.ctsync` names, so any other name is ignored. The names only matter for the count in Sync status. |
| 7 takes over 30 s | Compaction (later work, not v1) moves up. |
| 8 shows one shared database | Stop: the install is wrong. Each laptop must keep its own database. |
