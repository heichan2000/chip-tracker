import { expect, test, type Browser, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { expectNoUppercaseMu, openApp, pickOperator } from './helpers';

/**
 * Sync between laptops and from the phone (design/2026-11-28-sync-v1, boards 13 to 24), on synthetic data.
 * Two tabs of one browser opened with ?tabs=1 are two laptops: each keeps its own in-memory database, and both
 * use one stand-in folder in storage the tabs share. The installed app has no shared folder and no way to pick one.
 */

const shots = process.env.SYNC_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shoot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const line = (page: Page) => page.locator('[data-sync-line]');
const toast = (page: Page) => page.locator('.toast');

/** Setup › Sync: give this laptop its label. */
async function nameLaptop(page: Page, label: string) {
  await page.keyboard.press('Control+4');
  await page.getByRole('button', { name: 'Sync', exact: true }).click();
  await page.locator('#sync-label').fill(label);
  await page.keyboard.press('Enter');
  await expect(page.locator('.lt-brand small')).toContainText(label);
}

/** F5: publish this laptop's rows, then read every file not read yet; waits until that run has finished. */
async function syncNow(page: Page) {
  const n = Number(await line(page).getAttribute('data-runs'));
  await page.keyboard.press('F5');
  await expect(line(page)).toHaveAttribute('data-runs', String(n + 1), { timeout: 30_000 });
}

async function laptops(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  return { ctx, A: await ctx.newPage(), B: await ctx.newPage() };
}

test('two laptops log different results: both show the card with labels and operators, and a pick on one closes it on the other', async ({ browser }) => {
  test.setTimeout(180_000);
  const { A, B } = await laptops(browser);
  await openApp(A, '?demo=1&tabs=1'); // Mina, on the 83-chip sample
  await nameLaptop(A, 'DESK-1');
  await syncNow(A);
  await openApp(B, '?tabs=1'); // a new laptop: reads everything DESK-1 published
  await B.getByRole('button', { name: 'SWITCH', exact: true }).click();
  await pickOperator(B, 'Sofia');
  await nameLaptop(B, 'DESK-3');
  await syncNow(B);
  await syncNow(A); // reads DESK-3's label

  // Board 14: each laptop lists the other by its label.
  await expect(B.locator('[data-device="DESK-1"]')).toContainText('shared folder');
  await expect(B.locator('[data-device="DESK-3"]')).toContainText('this laptop');
  await shoot(B, '14-setup-sync');

  // The same chip at Final inspection: Pass on DESK-1, Rework on DESK-3, before they sync.
  for (const [page, key, reason] of [[A, 'p', null], [B, 'w', 'Edge chipping']] as const) {
    await page.keyboard.press('Control+1');
    await page.locator('[data-step="final"]').click();
    await expect(page.locator('#lt-fi-code')).toHaveValue('ICE-0136');
    await page.locator('.lt-bar h1').click();
    await page.keyboard.press(key);
    if (reason) await page.getByPlaceholder('Type or pick a reason').fill(reason);
    await page.keyboard.press('Control+Enter');
    await expect(toast(page)).toContainText('ICE-0136');
  }
  await syncNow(A);
  await syncNow(B);
  await syncNow(A);

  // Boards 13, 15, 16: the count in the top bar and on Home, and the card, on both laptops.
  for (const page of [A, B]) {
    await expect(line(page)).toContainText('1 sync card');
    await page.keyboard.press('Control+1');
    await page.locator('[data-sync-cards]').click();
    const card = page.locator('.lt-card');
    await expect(card).toContainText('ICE-0136');
    await expect(card).toContainText('Final inspection · Pass');
    await expect(card).toContainText('Final inspection · Rework');
    await expect(card).toContainText('Reason · Edge chipping');
    for (const who of ['DESK-1', 'Mina', 'DESK-3', 'Sofia']) await expect(card).toContainText(who);
    await expect(card.locator('.side.win')).toContainText('Pass'); // the earliest stands until a pick
    // The card scrolls itself, so a corner hung outside its box would draw a sideways scrollbar.
    const { sw, cw } = await card.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    expect(sw, 'sync card overflows sideways').toBeLessThanOrEqual(cw);
  }
  await shoot(A, '16-sync-card-two-outcomes');
  await A.locator('[data-sync-line]').click();
  await expect(A.locator('.lt-side')).toContainText('DESK-1 · Shared folder found · 1 other device');
  await shoot(A, '13-sync-status-top-bar-and-panel');
  await A.keyboard.press('Escape');
  await expect(A.locator('.lt-side')).toHaveCount(0);

  // Board 22 on DESK-3: the chip's history keeps both sides, marked; the badge and next step follow the provisional Pass.
  await B.keyboard.press('Control+2');
  await B.getByRole('textbox', { name: 'Search chips' }).fill('ICE-0136');
  await B.keyboard.press('Enter');
  const detail = B.locator('.lt-detail');
  await expect(detail).toContainText('Sync card · provisional');
  await expect(detail).toContainText('Provisional');
  await expect(detail).toContainText('Conflict');
  await expect(detail.locator('.ev.cf')).toContainText('Sofia · DESK-3');
  await shoot(B, '22-chip-detail-timeline-marks');

  // Mina keeps Rework on DESK-1; once DESK-3 merges the pick, its card is closed too.
  await A.keyboard.press('Control+1');
  await A.locator('[data-sync-cards]').click();
  await A.keyboard.press('2');
  await expect(toast(A)).toContainText('Pick saved');
  await syncNow(A);
  await syncNow(B);
  await expect(line(B)).not.toContainText('sync card');
  await B.keyboard.press('Control+1');
  await expect(B.locator('[data-sync-cards]')).toHaveCount(0);
  await B.keyboard.press('Control+2');
  await B.getByRole('textbox', { name: 'Search chips' }).fill('ICE-0136');
  await B.keyboard.press('Enter');
  await expect(B.locator('.lt-detail')).not.toContainText('Sync card · provisional');
  await expect(B.locator('.lt-detail .ev.cf')).toContainText('PASS'); // the side not kept stays in the history
  await expectNoUppercaseMu(B);
});

test('a phone file: Export changes on the phone, Import a phone file on a laptop, and the summary names what it did', async ({ browser }) => {
  test.setTimeout(180_000);
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const phone = await phoneCtx.newPage();
  await openApp(phone, '?demo=1');
  await phone.locator('.tabbar').getByText('Setup').click();
  await phone.getByText('Settings', { exact: true }).first().click();
  const panel = phone.locator('.panel', { hasText: 'Sync with the laptops' });
  await expect(panel).toContainText('Last export');
  const rows = Number((await panel.getByRole('button', { name: /EXPORT CHANGES/ }).innerText()).match(/(\d+) ROWS/)![1]);
  expect(rows).toBeGreaterThan(1000);
  const download = phone.waitForEvent('download');
  await panel.getByRole('button', { name: /EXPORT CHANGES/ }).click();
  const file = await download;
  await expect(phone.locator('.toast')).toContainText(`Saved ${file.suggestedFilename()}`);
  await expect(panel.getByRole('button', { name: /EXPORT CHANGES/ })).toContainText('0 ROWS'); // the saved rows are no longer new
  // Everything this phone wrote went in the file (its first file also carries the phone's label).
  const total = Number((await panel.getByRole('button', { name: /EXPORT EVERYTHING/ }).innerText()).match(/(\d+) ROWS/)![1]);
  expect(total).toBeGreaterThanOrEqual(rows);
  await shoot(phone, '24-phone-export-for-the-laptops');
  const path = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(path);

  const { A } = await laptops(browser);
  await openApp(A);
  await nameLaptop(A, 'DESK-2');
  // As installed: no shared folder, no way to pick one, and nothing on the screen tells anyone to use Box.
  await expect(line(A)).toContainText('sync off');
  for (const name of [/CHANGE/, /OPEN FOLDER/, /PUBLISH/, /SYNC NOW/]) await expect(A.getByRole('button', { name })).toHaveCount(0);
  await expect(A.locator('.lt-sync')).not.toContainText(/Box/);
  await shoot(A, '14-setup-sync-off');
  const chooser = A.waitForEvent('filechooser');
  await A.getByRole('button', { name: 'IMPORT A PHONE FILE…' }).click();
  await (await chooser).setFiles(path);
  const side = A.locator('.lt-side', { hasText: 'Import a phone file' });
  await expect(side).toContainText('✓ Imported');
  await expect(side).toContainText(file.suggestedFilename());
  await expect(side).toContainText('File checked · whole and readable');
  await expect(side).toContainText('Kept on this laptop · not copied anywhere');
  await expect(side.locator('.stat').first()).toContainText(`Rows 1 to ${total}`);
  await expect(side.locator('.stat').nth(1)).toContainText('+0');
  await expect(side.locator('.stat').nth(2)).toContainText('0');
  await shoot(A, '23-import-a-phone-file');
  await A.keyboard.press('Escape');
  await expect(A.locator('.lt-sync [data-device]')).toHaveCount(2); // this laptop and the phone, by file
  await expect(A.locator('.lt-sync')).toContainText(`Imported on DESK-2`);

  // The same file again: nothing to do, and it says so.
  const again = A.waitForEvent('filechooser');
  await A.getByRole('button', { name: 'IMPORT A PHONE FILE…' }).click();
  await (await again).setFiles(path);
  await expect(A.locator('.lt-side')).toContainText('✓ Already imported');
  await A.keyboard.press('Escape');
  await A.keyboard.press('Control+2');
  await expect(A.locator('.lt-chips')).toContainText('83 chips');
});
