import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openApp } from './helpers';

/**
 * The Excel file the main laptop keeps (Jin, 2026-11-29): UPDATE NOW, and the end-of-day switch. A stand-in
 * for the Rust writer keeps each save; `window.__excelOpen = true` fails it as when Excel holds the file.
 */

const shots = process.env.EXCEL_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shoot = async (page: Page, name: string) => {
  if (!shots) return;
  await page.waitForTimeout(600); // after the screen and panel transitions
  await page.screenshot({ path: `${shots}/${name}.png` });
};

type Win = { __saves: { name: string; rows: unknown[][] }[][]; __excelOpen?: boolean };
const saves = (page: Page) => page.evaluate(() => (window as unknown as Win).__saves.length);
const panel = (page: Page) => page.locator('.panel', { hasText: 'Excel file' }).filter({ has: page.getByRole('button', { name: 'UPDATE NOW' }) });

async function openLaptop(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Win & { __saveWorkbook: (s: Win['__saves'][number]) => Promise<void> };
    w.__saves = [];
    w.__saveWorkbook = async (sheets) => {
      if (w.__excelOpen) throw new Error("Couldn't replace the Excel file. If it's open in Excel, close it.");
      w.__saves.push(sheets);
    };
  });
  await openApp(page, '?demo=1');
}

async function openBackup(page: Page) {
  await page.keyboard.press('Control+4');
  await page.getByRole('button', { name: 'Backup', exact: true }).click();
  await expect(panel(page)).toBeVisible();
}

test('UPDATE NOW saves every sheet; the switch starts off at 5:00 PM', async ({ page }) => {
  await openLaptop(page);
  await openBackup(page);
  const p = panel(page);
  await expect(p.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  await expect(p.getByLabel('End of day', { exact: true })).toHaveValue('17:00');
  await p.getByRole('button', { name: 'UPDATE NOW' }).click();
  await expect(page.locator('.toast')).toContainText('Excel file updated');
  await expect(p).toContainText('Today');
  expect(await saves(page)).toBe(1);
  const names = await page.evaluate(() => (window as unknown as Win).__saves[0]!.map((s) => s.name));
  expect(names).toEqual(expect.arrayContaining(['LPDN2', 'LPDN2 passes', 'Events', 'Edits', 'Raw values', 'Field definitions']));
  for (const b of await p.getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await p.getByLabel('End of day', { exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await p.scrollIntoViewIfNeeded();
  await shoot(page, 'excel-file');

  // A failed update by hand says why, and promises no retry: no end-of-day update is waiting.
  await page.evaluate(() => ((window as unknown as Win).__excelOpen = true));
  await p.getByRole('button', { name: 'UPDATE NOW' }).click();
  await expect(p).toContainText('The last good file is still there.');
  await expect(p).not.toContainText('tries again');
});

test('the end-of-day save runs at the set time, shows a failure on Home, and works once Excel lets go', async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 10, 30, 16, 0) });
  await openLaptop(page);
  await openBackup(page);
  const p = panel(page);
  await p.getByRole('switch').click();
  await expect(p.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  await p.getByLabel('End of day', { exact: true }).fill('16:30');
  await p.getByLabel('End of day', { exact: true }).blur();
  await page.clock.runFor(20 * 60_000);
  expect(await saves(page)).toBe(0); // 16:20

  await page.evaluate(() => ((window as unknown as Win).__excelOpen = true));
  await page.clock.runFor(12 * 60_000); // past 16:30
  await expect(p).toContainText("If it's open in Excel, close it.");
  await expect(p).toContainText('tries again every 5 minutes');
  expect(await saves(page)).toBe(0);
  await page.keyboard.press('Control+1');
  await expect(page.locator('[data-excel-banner]')).toContainText('Excel file not updated');
  await page.clock.runFor(1000);
  await shoot(page, 'excel-banner');

  await page.evaluate(() => ((window as unknown as Win).__excelOpen = false));
  await page.clock.runFor(7 * 60_000); // the retry
  await expect(page.locator('[data-excel-banner]')).toHaveCount(0);
  expect(await saves(page)).toBe(1);
  await page.clock.runFor(60 * 60_000);
  expect(await saves(page)).toBe(1); // once that day
});
