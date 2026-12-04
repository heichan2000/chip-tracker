import { expect, test, type Browser, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { expectNoUppercaseMu, openApp } from './helpers';

/**
 * Phone files (design/2026-11-28-sync-v1, boards 16 to 24, without the shared folder), on synthetic data. The
 * phone saves its changes as a file; the laptop imports it in Setup › Phone files. Each page keeps its own
 * in-memory database. A page at phone width is the phone: its Settings export the file.
 */

const shots = process.env.SYNC_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shoot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const toast = (page: Page) => page.locator('.toast');
const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };

async function newPage(browser: Browser, viewport = LAPTOP): Promise<Page> {
  return (await browser.newContext({ viewport })).newPage();
}

/** Phone › Setup › Settings › Export changes: saves the file and returns its path and name. */
async function exportChanges(phone: Page): Promise<{ path: string; name: string; panel: ReturnType<Page['locator']> }> {
  await phone.setViewportSize(PHONE);
  await phone.locator('.tabbar').getByText('Setup').click();
  await phone.getByText('Settings', { exact: true }).first().click();
  const panel = phone.locator('.panel', { hasText: 'Send to the laptop' });
  await expect(panel).toContainText('Last export');
  const download = phone.waitForEvent('download');
  await panel.getByRole('button', { name: /EXPORT CHANGES/ }).click();
  const file = await download;
  await expect(phone.locator('.toast')).toContainText(`Saved ${file.suggestedFilename()}`);
  const path = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(path);
  return { path, name: file.suggestedFilename(), panel };
}

/** Laptop › Setup › Phone files › Import a phone file…; leaves the result panel open. */
async function importFile(laptop: Page, path: string) {
  await laptop.keyboard.press('Control+4');
  await laptop.getByRole('button', { name: 'Phone files', exact: true }).click();
  const chooser = laptop.waitForEvent('filechooser');
  await laptop.getByRole('button', { name: 'IMPORT A PHONE FILE…' }).click();
  await (await chooser).setFiles(path);
  await expect(laptop.locator('.lt-side', { hasText: 'Import a phone file' })).toBeVisible();
}

/** Laptop Final inspection on the first chip waiting there: p for Pass, w for Rework with a reason. */
async function finalInspection(page: Page, key: 'p' | 'w', reason?: string) {
  await page.keyboard.press('Control+1');
  await page.locator('[data-step="final"]').click();
  await expect(page.locator('#lt-fi-code')).toHaveValue('ICE-0136');
  await page.locator('.lt-bar h1').click();
  await page.keyboard.press(key);
  if (reason) await page.getByPlaceholder('Type or pick a reason').fill(reason);
  await page.keyboard.press('Control+Enter');
  await expect(toast(page)).toContainText('ICE-0136');
}

test('the same chip judged two ways on the phone and the laptop: the import makes a card, and a pick closes it', async ({ browser }) => {
  test.setTimeout(180_000);
  const phone = await newPage(browser);
  await openApp(phone, '?demo=1');
  const first = await exportChanges(phone);
  await phone.setViewportSize(LAPTOP);
  const laptop = await newPage(browser);
  await openApp(laptop);
  await importFile(laptop, first.path);
  await laptop.keyboard.press('Escape');

  // ICE-0136 at Final inspection: Pass on the phone, Rework on the laptop.
  await finalInspection(phone, 'p');
  await finalInspection(laptop, 'w', 'Edge chipping');
  const second = await exportChanges(phone);
  await importFile(laptop, second.path);
  await expect(laptop.locator('.lt-side').locator('.stat').nth(1)).toContainText('+1');
  await laptop.keyboard.press('Escape');

  // Boards 15, 16: the count on Home, and the card with both sides.
  await laptop.keyboard.press('Control+1');
  await laptop.locator('[data-sync-cards]').click();
  const card = laptop.locator('.lt-card');
  await expect(card).toContainText('ICE-0136');
  await expect(card).toContainText('Final inspection · Pass');
  await expect(card).toContainText('Final inspection · Rework');
  await expect(card).toContainText('Reason · Edge chipping');
  await expect(card).toContainText('Jin');
  const { sw, cw } = await card.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
  expect(sw, 'sync card overflows sideways').toBeLessThanOrEqual(cw);
  await shoot(laptop, '16-sync-card-phone-and-laptop');

  // Board 22: the chip's history keeps both sides while the card is open.
  await laptop.keyboard.press('Control+2');
  await laptop.getByRole('textbox', { name: 'Search chips' }).fill('ICE-0136');
  await laptop.keyboard.press('Enter');
  await expect(laptop.locator('.lt-detail')).toContainText('Sync card · provisional');
  await shoot(laptop, '22-chip-detail-timeline-marks');

  // Keep the laptop's Rework: the card closes, and the side not kept stays in the history.
  await laptop.keyboard.press('Control+1');
  await laptop.locator('[data-sync-cards]').click();
  const rework = await laptop.locator('.lt-card .side').evaluateAll((els) => els.findIndex((el) => /Rework/.test(el.textContent ?? '')));
  await laptop.keyboard.press(String(rework + 1));
  await expect(toast(laptop)).toContainText('Pick saved');
  await laptop.keyboard.press('Control+1');
  await expect(laptop.locator('[data-sync-cards]')).toHaveCount(0);
  await laptop.keyboard.press('Control+2');
  await laptop.getByRole('textbox', { name: 'Search chips' }).fill('ICE-0136');
  await laptop.keyboard.press('Enter');
  await expect(laptop.locator('.lt-detail')).not.toContainText('Sync card · provisional');
  await expect(laptop.locator('.lt-detail .ev.cf')).toContainText('PASS');
  await expectNoUppercaseMu(laptop);
});

test('a phone file: Export changes on the phone, Import a phone file on the laptop, and the summary names what it did', async ({ browser }) => {
  test.setTimeout(180_000);
  const phone = await newPage(browser, PHONE);
  await openApp(phone, '?demo=1');
  const file = await exportChanges(phone);
  await expect(file.panel.getByRole('button', { name: /EXPORT CHANGES/ })).toContainText('0 ROWS'); // the saved rows are no longer new
  const total = Number((await file.panel.getByRole('button', { name: /EXPORT EVERYTHING/ }).innerText()).match(/(\d+) ROWS/)![1]);
  expect(total).toBeGreaterThan(1000);
  await shoot(phone, '24-phone-export-for-the-laptop');

  const laptop = await newPage(browser);
  await openApp(laptop);
  await laptop.keyboard.press('Control+4');
  await laptop.getByRole('button', { name: 'Phone files', exact: true }).click();
  // No shared folder, no way to pick one, and nothing on the screen points at Box.
  for (const name of [/CHANGE/, /OPEN FOLDER/, /PUBLISH/, /SYNC NOW/]) await expect(laptop.getByRole('button', { name })).toHaveCount(0);
  await expect(laptop.locator('.lt-sync')).not.toContainText(/Box|shared folder/i);
  await expect(laptop.locator('.lt-sync')).toContainText('Nothing missing.');
  await shoot(laptop, '14-setup-phone-files');
  await importFile(laptop, file.path);
  const side = laptop.locator('.lt-side', { hasText: 'Import a phone file' });
  await expect(side).toContainText('✓ Imported');
  await expect(side).toContainText(file.name);
  await expect(side).toContainText('File checked · whole and readable');
  await expect(side).toContainText('Kept on this laptop · not copied anywhere');
  await expect(side.locator('.stat').first()).toContainText(`Rows 1 to ${total}`);
  await expect(side.locator('.stat').nth(1)).toContainText('+0');
  await expect(side.locator('.stat').nth(2)).toContainText('0');
  await shoot(laptop, '23-import-a-phone-file');
  await laptop.keyboard.press('Escape');

  // The same file again: nothing to do, and it says so.
  await importFile(laptop, file.path);
  await expect(laptop.locator('.lt-side')).toContainText('✓ Already imported');
  await laptop.keyboard.press('Escape');
  await laptop.keyboard.press('Control+2');
  await expect(laptop.locator('.lt-chips')).toContainText('83 chips');
});
