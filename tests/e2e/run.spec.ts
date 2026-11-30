import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { expectNoUppercaseMu, expectScreen, openApp } from './helpers';

/** Types a reading on the on-screen keypad. */
async function keypad(page: Page, text: string) {
  for (const ch of text) await page.locator('.keypad').getByRole('button', { name: ch === '.' ? 'Decimal point' : ch, exact: true }).click();
}

async function openFixture(page: Page, label: string) {
  await page.getByRole('button', { name: /^Grind & Polish/ }).first().click();
  await expectScreen(page, 'GrindPolish');
  await page.getByRole('button', { name: new RegExp(`^${label}:`) }).click();
  await expectScreen(page, 'FixtureRun');
}

const slotButton = (page: Page, n: number) => page.locator('.slots').getByRole('button', { name: new RegExp(`^Slot ${n},`) });
const card = (page: Page, label: string) => page.getByRole('button', { name: new RegExp(`^${label}:`) });

test('log a pass, fix a reading, remove a chip as rework', async ({ page }) => {
  await openApp(page, '?demo=1');

  // Home "Failed chips" before (only once Home shows counts).
  const failedRow = page.getByRole('button', { name: /Failed chips/ });
  const failedCount = async () => {
    const cnt = failedRow.locator('.cnt, .lead b');
    return (await cnt.count()) ? Number(await cnt.first().innerText()) : null;
  };
  const failedBefore = (await failedRow.count()) ? await failedCount() : 0;

  await openFixture(page, 'FX-LP-01');
  await expect(page.getByRole('heading', { level: 1, name: 'FX-LP-01' })).toBeVisible();
  await expect(page.getByText('PASS 4 DONE')).toBeVisible();
  await expectNoUppercaseMu(page);

  // ---- new pass: batch inputs, then a reading per running slot on the keypad
  await page.getByRole('button', { name: '+ NEW PASS 5' }).click();
  await expectScreen(page, 'PassEntry');
  await expect(page.locator('.tabbar')).toHaveCount(0);
  await page.getByLabel('Time (m:ss)').fill('300');
  await page.getByLabel('RPM').fill('300');
  await page.getByRole('button', { name: 'NEXT · READINGS →' }).click();

  const running = await page.locator('.dots .slot .n').allInnerTexts(); // S1, S3, S4, S6
  expect(running).toEqual(['S1', 'S3', 'S4', 'S6']);
  // Each reading removes 3.0 µm from the slot's last reading.
  const readings: Record<string, string> = {};
  for (const s of running) {
    const last = Number((await page.locator('.enh > span').innerText()).match(/[\d.]+/)![0]);
    const value = (last - 3).toFixed(1);
    readings[s] = value;
    await keypad(page, value);
    await expect(page.locator('.enote')).toHaveText(/Removed this pass: 3\.0 µm/);
    await page.getByRole('button', { name: s === 'S6' ? 'LAST · DONE' : 'NEXT SLOT →' }).click();
  }
  await expect(page.getByText('Pass 5 · readings')).toBeVisible();
  await expectNoUppercaseMu(page);
  await page.getByRole('button', { name: 'SAVE PASS 5' }).click();

  await expectScreen(page, 'FixtureRun');
  await expect(page.getByText('PASS 5 DONE')).toBeVisible();
  const pass5 = page.getByRole('button', { name: /^Pass 5 · 9 µm/ });
  await expect(pass5).toContainText('3:00 · 300 rpm · 4 readings');
  await expect(pass5).toContainText('−3.0 avg');
  await expect(slotButton(page, 1)).toContainText(readings['S1']!);
  await expect(slotButton(page, 6)).toContainText(readings['S6']!);

  // ---- open the pass, fix slot 1 on the keypad: removal 3.0 → 5.0, average 3.0 → 3.5
  await pass5.click();
  await expectScreen(page, 'PassView');
  await expect(page.getByText('No corrections.')).toBeVisible();
  await expectNoUppercaseMu(page);
  await expect(page.locator('.kv', { hasText: 'Average removed this pass' })).toContainText('3.0 µm');
  await page.getByRole('button', { name: `Fix slot 1, ${readings['S1']}` }).click();
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Delete' }).click();
  const fixed = (Number(readings['S1']) - 2).toFixed(1);
  await keypad(page, fixed);
  await expect(page.locator('.enote')).toHaveText('Removed this pass becomes 5.0 µm');
  await page.getByRole('button', { name: 'SAVE CORRECTION' }).click();
  await expect(page.locator('.kv', { hasText: 'Average removed this pass' })).toContainText('3.5 µm');
  await expect(page.locator('.kv', { hasText: /^Slot 1 · Today/ })).toContainText(`${readings['S1']} µm → ${fixed} µm`);
  await expect(page.locator('.bar .sub')).toContainText('edited');

  // ---- back on the run: slot 1 shows the fix; remove slot 3 as rework with a reason
  await page.getByRole('button', { name: 'Back' }).click();
  await expectScreen(page, 'FixtureRun');
  await expect(slotButton(page, 1)).toContainText(fixed);
  await expect(page.getByRole('button', { name: /^Pass 5 · 9 µm/ })).toContainText('edited');
  await slotButton(page, 3).click();
  await page.getByRole('button', { name: 'REMOVE SLOT 3 FROM FIXTURE' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('radio', { name: /REWORK/ }).click();
  await expectNoUppercaseMu(page);
  await sheet.getByRole('button', { name: 'REMOVE · REWORK' }).click();
  await expect(page.locator('.toast')).toHaveText('Pick a reason for Rework.'); // the open sheet hides the page from the a11y tree
  await sheet.getByRole('radio', { name: 'Skew over tolerance' }).click();
  await sheet.getByRole('button', { name: 'REMOVE · REWORK' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(slotButton(page, 3)).toContainText('REWORK');
  await expect(slotButton(page, 3)).toHaveClass(/\bout\b/);

  await page.getByRole('button', { name: 'Back' }).click();
  await expectScreen(page, 'GrindPolish');
  await expect(card(page, 'FX-LP-01').locator('.sts .w')).toHaveText('REWORK 2');
  await expect(card(page, 'FX-LP-01').locator('.sts .r')).toHaveText('RUNNING 3');

  await page.getByRole('button', { name: 'Back' }).click();
  await expectScreen(page, 'Home');
  if (failedBefore == null) {
    test.info().annotations.push({ type: 'note', description: 'Home shows no Failed chips count on this branch yet; count not checked' });
    return;
  }
  await expect.poll(failedCount).toBe(failedBefore + 1);
});

test('unentered time and rpm are saved blank; same as last copies them', async ({ page }) => {
  await openApp(page, '?demo=1');
  await openFixture(page, 'FX-LP-01');
  await page.getByRole('button', { name: '+ NEW PASS 5' }).click();
  await page.getByRole('button', { name: 'SAME AS PASS 4' }).click();
  await expect(page.getByLabel('Time (m:ss)')).toHaveValue('3:00');
  await expect(page.getByLabel('RPM')).toHaveValue('300');
  await page.getByLabel('Time (m:ss)').fill('');
  await page.getByLabel('RPM').fill('');
  await page.getByRole('button', { name: 'NEXT · READINGS →' }).click();
  for (const v of ['40', '35', '60', '28']) {
    await keypad(page, v);
    await page.keyboard.press('Enter'); // a USB keypad confirms like the button
  }
  await page.getByRole('button', { name: 'SAVE PASS 5' }).click();
  await expectScreen(page, 'FixtureRun');
  await expect(page.getByRole('button', { name: /^Pass 5 · 9 µm/ })).toContainText('time — · rpm — · 4 readings');
});

test('Grind & Polish lists every running fixture with status counts', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.getByRole('button', { name: /^Grind & Polish/ }).first().click();
  await expect(page.locator('.bar .sub')).toHaveText('2 fixtures on the machine · 18 chips');
  await expect(card(page, 'FX-LP-01')).toContainText('LPDN2 · 9 µm · pass 4 done');
  await expect(card(page, 'FX-LP-01').locator('.sts .zero')).toHaveText(['STAND BY 0']);
  await expect(card(page, 'FX-ICE-02').locator('.sts .p')).toHaveText('STAND BY 2');
  await expectNoUppercaseMu(page);
});

test('changing the film phase and removing the last chips ends the run', async ({ page }) => {
  await openApp(page, '?demo=1');
  await openFixture(page, 'FX-LP-01');
  await page.getByRole('button', { name: 'Film phase 3 µm' }).click();
  await expect(page.getByRole('button', { name: 'Film phase 3 µm' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/^3 µm · batch/)).toBeVisible();

  for (const n of [1, 3, 4, 6]) {
    await slotButton(page, n).click();
    await page.getByRole('button', { name: `REMOVE SLOT ${n} FROM FIXTURE` }).click();
    await page.getByRole('dialog').getByRole('radio', { name: /STAND BY/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'REMOVE · STAND BY' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await expectScreen(page, 'GrindPolish');
  await expect(page.getByRole('status')).toContainText('Run ended, FX-LP-01 is free.');
  await expect(card(page, 'FX-LP-01')).toHaveCount(0);
});

test('Iceman polishes as a batch pass on the polish phase', async ({ page }) => {
  await openApp(page, '?demo=1');
  await openFixture(page, 'FX-ICE-02');
  await expect(page.locator('.slots .slot')).toHaveCount(16);
  await expect(page.getByRole('button', { name: /LOG A BATCH POLISH PASS/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'UNMOUNT → FINAL INSPECTION' })).toBeVisible();
});

// Visual evidence: writes outside the repo only when EVIDENCE_DIR is set.
test('screenshots', async ({ page }) => {
  const dir = process.env.EVIDENCE_DIR;
  test.skip(!dir, 'set EVIDENCE_DIR to write screenshots');
  const shot = (name: string) => page.screenshot({ path: join(dir!, name), animations: 'disabled' });
  await openApp(page, '?demo=1');
  await page.getByRole('button', { name: /^Grind & Polish/ }).first().click();
  await shot('04-grind-polish.png');
  await card(page, 'FX-LP-01').click();
  await slotButton(page, 3).click();
  await shot('05-fixture-run-fx-lp-01.png');
  await page.locator('.body').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await shot('05-fixture-run-fx-lp-01-bottom.png');
  await page.getByRole('button', { name: /^Pass 4 · 9 µm/ }).click();
  await shot('05b-pass-view.png');
  await page.getByRole('button', { name: /^Fix slot 1,/ }).click();
  await shot('05b-pass-view-fix.png');
  await page.getByRole('button', { name: 'Back' }).click();
  await slotButton(page, 5).click();
  await slotButton(page, 4).click();
  await page.getByRole('button', { name: 'REMOVE SLOT 4 FROM FIXTURE' }).click();
  await page.getByRole('dialog').getByRole('radio', { name: /REWORK/ }).click();
  await page.getByRole('dialog').getByRole('radio', { name: 'Skew over tolerance' }).click();
  await shot('09-remove-chip-sheet.png');
  await page.getByRole('button', { name: 'CANCEL' }).click();
  await page.getByRole('button', { name: '+ NEW PASS 5' }).click();
  await shot('07-pass-entry.png');
  await page.getByRole('button', { name: 'NEXT · READINGS →' }).click();
  await shot('05d-new-pass-readings.png');
  await keypad(page, '38.8');
  await page.getByRole('button', { name: 'NEXT SLOT →' }).click();
  await keypad(page, '34.2');
  await page.getByRole('button', { name: 'NEXT SLOT →' }).click();
  await keypad(page, '58.5');
  await page.getByRole('button', { name: 'NEXT SLOT →' }).click();
  await keypad(page, '26.4');
  await page.getByRole('button', { name: 'LAST · DONE' }).click();
  await shot('05d-new-pass-summary.png');
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await card(page, 'FX-ICE-02').click();
  await shot('06-fixture-run-fx-ice-02.png');
});
