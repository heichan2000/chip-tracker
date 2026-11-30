import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { expectNoUppercaseMu, expectScreen, expectStatusTagsReadable, openApp } from './helpers';

const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name });
const listTitle = (page: Page) => page.locator('.list .ph h2');
const chipRows = (page: Page) => page.locator('.list button.row');

async function openChips(page: Page) {
  await openApp(page, '?demo=1');
  await tab(page, 'CHIPS').click();
  await expectScreen(page, 'Chips');
  await expect(listTitle(page)).toHaveText('83 chips');
}

test('Chips: filters by chip type and status, search narrows, counts match the rows', async ({ page }) => {
  await openChips(page);
  await expect(page.locator('.bar .sub')).toHaveText('83 chips · sample data');
  // chip types come from the setup, not from code
  await expect(page.getByRole('radiogroup', { name: 'Chip type' }).getByRole('radio')).toHaveText([/^all$/i, /^lpdn2$/i, /^iceman$/i]);

  await page.getByRole('radiogroup', { name: 'Status' }).getByRole('radio', { name: 'REWORK' }).click();
  await expect(listTitle(page)).not.toHaveText('83 chips');
  const n = Number((await listTitle(page).innerText()).split(' ')[0]);
  expect(n).toBeGreaterThan(0);
  await expect(chipRows(page)).toHaveCount(n);
  // every row was reworked: either waiting with REWORK ×n, or later on with "rework ×n" in its line
  for (const row of await chipRows(page).all()) await expect(row).toContainText(/rework ×\d/i);
  await expect(chipRows(page).filter({ hasText: 'LPDN2-0045' }).locator('.res')).toHaveText('REWORK ×1');

  await page.getByRole('radiogroup', { name: 'Chip type' }).getByRole('radio', { name: 'ICEMAN' }).click();
  for (const row of await chipRows(page).all()) await expect(row).toContainText('ICE-');

  await page.getByRole('radiogroup', { name: 'Chip type' }).getByRole('radio', { name: 'ALL' }).click();
  await page.getByRole('radiogroup', { name: 'Status' }).getByRole('radio', { name: 'ALL' }).click();
  await page.getByPlaceholder('Search chip ID').fill('0045');
  await expect(chipRows(page)).toHaveCount(1);
  await expect(listTitle(page)).toHaveText('1 chip');

  await page.getByPlaceholder('Search chip ID').fill('NO-SUCH-CHIP');
  await expect(page.getByText('No chips match.')).toBeVisible();
  await expect(chipRows(page)).toHaveCount(0);
  await expectNoUppercaseMu(page);
});

test('Chips: every status tag reads at 4.5:1 against its fill', async ({ page }) => {
  await openChips(page);
  expect(await expectStatusTagsReadable(page)).toEqual(['fail', 'pass', 'rework', 'run', 'wait']);
});

test('Chip detail: status, readings, route, timeline with runs that expand to their passes', async ({ page }) => {
  await openChips(page);
  // a scanner types the code and Enter at once: Enter opens the exact match without waiting for the list
  await page.getByPlaceholder('Search chip ID').pressSequentially('LPDN2-0045');
  await page.keyboard.press('Enter');
  await expectScreen(page, 'ChipDetail');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('LPDN2-0045');
  await expect(page.locator('.panel').first().locator('.res')).toHaveText('REWORK ×1');
  await expect(page.locator('.kv').filter({ hasText: 'Now' })).toContainText('Rework · waiting to mount');
  await expect(page.locator('.kv').filter({ hasText: 'at Check-In' })).toContainText('141.8');
  await expect(page.locator('.kv').filter({ hasText: 'Latest reading' })).toContainText('52.7');
  await expect(page.locator('.route i.c')).toHaveCount(1);

  const mount = page.locator('.ev').filter({ hasText: /Mounted on FX-LP-01 · slot 5/ });
  await expect(mount).toContainText('4 passes');
  // the latest run starts open; collapse and expand it again
  await expect(mount.locator('.passes .kv:not(.hd)')).toHaveCount(4);
  await mount.getByRole('button').click();
  await expect(mount.locator('.passes')).toHaveCount(0);
  await mount.getByRole('button').click();
  await expect(mount.locator('.passes .kv:not(.hd)').last()).toContainText('52.7');
  await expect(page.locator('.ev.rework')).toContainText('REWORK');
  await expectNoUppercaseMu(page);

  // the next step's action opens Mount for this chip
  await page.getByRole('button', { name: 'MOUNT THIS CHIP' }).click();
  await expectScreen(page, 'Mount');
});

test('Scan: a known code shows its status and the next step; an unknown one offers Check-In', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.getByRole('button', { name: 'Scan a chip barcode' }).click();
  await expectScreen(page, 'Scan');
  const field = page.getByRole('textbox', { name: 'Chip ID' });
  await expect(field).toBeFocused(); // the USB scanner types straight in

  await field.pressSequentially('LPDN2-0041');
  await field.press('Enter');
  const card = page.locator('.result');
  await expect(card.locator('h2')).toHaveText('LPDN2-0041');
  await expect(card.locator('.res')).toHaveText('IN PROGRESS');
  await expect(card).toContainText('FX-LP-01 · slot 1 · 41.8');
  await expect(field).toHaveValue('');
  await expect(field).toBeFocused();

  await field.fill('NOPE-0001');
  await page.getByRole('button', { name: 'FIND' }).click();
  await expect(card.locator('h2')).toHaveText('NOPE-0001');
  await expect(card).toContainText('Not in the app');
  await expect(page.locator('.panel').filter({ hasText: 'History' }).locator('button.row')).toHaveCount(2);
  await expectNoUppercaseMu(page);
  await page.getByRole('button', { name: 'CHECK IN THIS CHIP' }).click();
  await expectScreen(page, 'CheckIn');

  // back from Check-In skips the scanner (replace), and a rescan from History opens the run
  await page.getByRole('button', { name: 'Back' }).click();
  await expectScreen(page, 'Home');
  await page.getByRole('button', { name: 'Scan a chip barcode' }).click();
  await page.getByRole('button', { name: 'Look up LPDN2-0041 again' }).click();
  await page.getByRole('button', { name: 'OPEN RUN' }).click();
  await expectScreen(page, 'FixtureRun');
});

test('Scan: HISTORY opens the chip; an expected chip starts Check-In', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.getByRole('button', { name: 'Scan a chip barcode' }).click();
  const field = page.getByRole('textbox', { name: 'Chip ID' });
  await field.fill('lpdn2-0048'); // codes match without case
  await field.press('Enter');
  await expect(page.locator('.result .res')).toHaveText('EXPECTED');
  await page.getByRole('button', { name: 'START CHECK-IN' }).click();
  await expectScreen(page, 'CheckIn');

  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Scan a chip barcode' }).click();
  await page.getByRole('textbox', { name: 'Chip ID' }).fill('LPDN2-0045');
  await page.getByRole('textbox', { name: 'Chip ID' }).press('Enter');
  await page.getByRole('button', { name: 'HISTORY', exact: true }).click();
  await expectScreen(page, 'ChipDetail');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('LPDN2-0045');
});

test('Settings: toggles change the settings, Motion off stops animation, browser explains phone-only parts', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openApp(page, '?demo=1');
  await tab(page, 'SETUP').click();
  await page.getByRole('button', { name: /Settings/ }).click();
  await expectScreen(page, 'Settings');

  for (const name of ['Snapshot on close and before changes', 'Camera scan as fallback', 'Vibrate on save and scan', 'Check out now by default']) {
    const sw = page.getByRole('switch', { name: new RegExp(name) });
    const before = await sw.getAttribute('aria-checked');
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
  }
  await expect(page.locator('.app')).not.toHaveClass(/\bnomotion\b/);
  await page.getByRole('switch', { name: /Motion and transitions/ }).click();
  await expect(page.locator('.app')).toHaveClass(/\bnomotion\b/);

  await expect(page.getByText('Backups run in the phone app.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'EXPORT ALL TO .XLSX' })).toBeDisabled();
  await expect(page.locator('.kv').filter({ hasText: 'Data location' })).toContainText('This browser tab only');
  await expect(page.getByText(/Chip Tracker \d+\.\d+\.\d+ · SQLite sql\.js/)).toBeVisible();

  const scanField = page.getByLabel('Test the USB-C scanner');
  await scanField.pressSequentially('LPDN2-0099');
  await expect(page.getByRole('status').filter({ hasText: 'no Enter yet' })).toBeVisible();
  await scanField.press('Enter');
  await expect(page.getByText('✓ READ "LPDN2-0099" · Enter received')).toBeVisible();
  await expectNoUppercaseMu(page);
});

// Visual evidence for the reviewer. Writes outside the repo only when EVIDENCE_DIR is set.
test('lookup screenshots', async ({ page }) => {
  const dir = process.env.EVIDENCE_DIR;
  test.skip(!dir, 'set EVIDENCE_DIR to write screenshots');
  const shot = (name: string) => page.screenshot({ path: join(dir!, name), animations: 'disabled' });
  await openChips(page);
  await shot('11-chips.png');
  await chipRows(page).filter({ hasText: 'LPDN2-0045' }).click();
  await expectScreen(page, 'ChipDetail');
  await shot('12-chip-detail.png');
  await page.locator('.body').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await shot('12-chip-detail-end.png');
  await page.getByRole('button', { name: 'Scan a chip barcode' }).click();
  await shot('14-scan.png');
  await page.getByRole('textbox', { name: 'Chip ID' }).fill('LPDN2-0041');
  await page.getByRole('textbox', { name: 'Chip ID' }).press('Enter');
  await expect(page.locator('.result')).toBeVisible();
  await shot('14b-scan-result.png');
  await page.getByRole('button', { name: 'Close' }).click();
  await tab(page, 'SETUP').click();
  await page.getByRole('button', { name: /Settings/ }).click();
  await shot('22-settings.png');
  await page.locator('.body').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await shot('22-settings-end.png');
});

test('Chip detail: a failed chip shows the steps it went through and where it failed', async ({ page }) => {
  await openChips(page);
  await page.getByPlaceholder('Search chip ID').pressSequentially('LPDN2-0042');
  await page.keyboard.press('Enter');
  await expectScreen(page, 'ChipDetail');
  await expect(page.locator('.kv').filter({ hasText: 'Now' })).toContainText('Fail · Split');
  await expect(page.locator('.route i.d')).toHaveCount(2);
  await expect(page.locator('.route i.f')).toHaveCount(1);
  await expect(page.locator('.route')).toHaveAttribute('aria-label', /Grind & Polish failed/);
  const dir = process.env.EVIDENCE_DIR;
  if (dir) await page.screenshot({ path: join(dir, 'B6-chip-detail-failed-390x844.png'), animations: 'disabled' });
});
