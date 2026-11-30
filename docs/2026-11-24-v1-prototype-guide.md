# Install and field-test the v1 prototype

2026-11-24 · How-to for Jin. Build: branch `feat/v1-prototype`, APK on the GitHub prerelease linked from the PR.

## Install the app on the phone

1. On the phone, open the PR on GitHub and tap the prerelease link.
2. Download `chip-tracker-<version>-phone-arm64-v8a.apk`.
3. Open the file. If Android asks, allow your browser to install unknown apps.
4. Open **Chip Tracker**.

Install every later build the same way. It installs over this one and keeps your data, because every build is signed with the same key. If Android ever offers only "uninstall first", stop. Uninstalling deletes the data.

## Prepare before work

1. Connect to Wi-Fi.
2. Open **Scan**, switch to **CAMERA**, and scan any barcode once. The first camera scan downloads the barcode model from Google Play services. The USB scanner does not need this step.
3. Plug in the USB-C scanner. Open **Settings** › **Scanner test**, and scan a chip. The code must appear, and Enter must confirm it.

## Set up LPDN2

1. On **First run**, tap **Create first chip type** › **LPDN2**.
2. Open **Setup** › **LPDN2** and read the summary: route steps, fixtures, fields and checks.

The template is an example setup, not your real recipe. The chip type editor arrives in v1.1, so you cannot change fields or fixtures on the phone yet. Note every field, check, reason or fixture that differs from your real work. Those notes become the first editor task.

## Log chips through the route

Follow the route from **Home**. Every count there comes from what you logged.

1. **Check-In**: scan the chip, set the checks (**ALL OK** sets every check in one tap), enter the µm above square, then **Accept** or **Reject** with a reason. To load the expected list from Excel, use **Import expected list**.
2. **Mount**: pick a fixture, tap a slot, then tap or scan a waiting chip. Tap **Start run**.
3. **Grind & Polish** › the fixture › **+ New pass**: enter the batch inputs once, then one reading per slot on the keypad. To fix a mistyped reading, open the pass in the pass history. The edit log keeps the old value.
4. To take a chip off the fixture, tap its slot › **Remove slot**, then pick **Stand By**, **Rework** or **Fail**.
5. On the 0.5 µm phase, tap **Polish · one at a time** and work through the queue.
6. **Final inspection**: scan the chip, set the checks, then pick **Pass**, **Rework** or **Fail**.
7. Tick **Check out** after you log the chip in the company MES.

Checks and readings start blank. A blank value is saved as "not entered" and shows as "—".

## Back up at the end of the day

1. Open **Settings** › **Backup** › **Back up now**.
2. Tap **Copy to…** and save the snapshot to Google Drive or a USB drive.

The app also takes a snapshot before every migration, import and restore. **Settings** › **Excel** › **Export all** writes an `.xlsx` with every chip, pass and field definition.

## What is not in this build

- The chip type editor, Recipes, Tools & films, and Analyze. The Setup and Analyze tabs say "v1.1".
- Tested only on the emulator: the real phone, a real OTG scanner, the camera barcode decode and restore.

## Report back

Write down anything that slowed you down at the machine, any wrong count, and any field the template is missing. Those notes set the v1.1 order.
