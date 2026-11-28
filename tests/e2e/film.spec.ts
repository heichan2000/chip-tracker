import { expect, test, type Page } from '@playwright/test';
import { expectScreen, openApp } from './helpers';

/** On a fresh install there are no films; Jin adds one where it is used. */

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });

async function freshRun(page: Page) {
  await openApp(page);
  await button(page, 'CREATE FIRST CHIP TYPE').click();
  await button(page, 'Create LPDN2 from its template').click();
  await button(page, '+ CHECK-IN').click();
  const barcode = page.getByRole('textbox', { name: 'Chip barcode' });
  await barcode.fill('FILM-0001');
  await barcode.press('Enter');
  await button(page, 'SAVE · NEXT CHIP').click();
  await expect(page.getByRole('heading', { name: 'This session · 1' })).toBeVisible();
  await button(page, 'Back').click();
  await button(page, /^Mount: /).click();
  await button(page, 'Place FILM-0001').click();
  await button(page, /^START RUN/).click();
  await expectScreen(page, 'FixtureRun');
}

async function readingAndSave(page: Page, passNo: number, reading: string) {
  await button(page, 'NEXT · READINGS →').click();
  for (const ch of reading) await page.locator('.keypad').getByRole('button', { name: ch === '.' ? 'Decimal point' : ch, exact: true }).click();
  await button(page, 'LAST · DONE').click();
  await button(page, `SAVE PASS ${passNo}`).click();
  await expectScreen(page, 'FixtureRun');
}

test('Pass entry: add a film on a fresh install, use it, and pick it again next pass', async ({ page }) => {
  await freshRun(page);
  await button(page, '+ NEW PASS 1').click();
  await expectScreen(page, 'PassEntry');
  const film = page.getByLabel('Film used');
  await expect(film).toHaveValue('No 9 µm film yet');

  await button(page, '+ ADD FILM').click();
  await page.getByRole('textbox', { name: 'New film label' }).fill('F9-008');
  await button(page, 'ADD').click();
  await expect(page.locator('.toast')).toHaveText('F9-008 added as a 9 µm film.');
  await expect(film.locator('option:checked')).toHaveText('F9-008 · 0 uses');
  await readingAndSave(page, 1, '120');
  await button(page, /^Pass 1 · 9 µm/).click();
  await expectScreen(page, 'PassView');
  await expect(page.locator('.kv').filter({ hasText: 'Film used' })).toContainText('F9-008');
  await button(page, 'Back').click();

  // Next pass: the film carries over, now with one use.
  await button(page, '+ NEW PASS 2').click();
  await expect(page.getByLabel('Film used').locator('option:checked')).toHaveText('F9-008 · 1 use');
});

test('Pass entry: scanning a film label that is not in the app offers to add it', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __cameraScan: () => Promise<string> }).__cameraScan = async () => 'F9-011';
  });
  await freshRun(page);
  await button(page, '+ NEW PASS 1').click();
  await button(page, 'Scan film label').click();
  await expect(page.getByText('F9-011 is not in the app yet. Add it as a 9 µm film?')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'New film label' })).toHaveValue('F9-011');
  await button(page, 'ADD').click();
  await expect(page.getByLabel('Film used').locator('option:checked')).toHaveText('F9-011 · 0 uses');
});

test('Polish one at a time: add the 0.5 µm film there', async ({ page }) => {
  await freshRun(page);
  // One line under the fixture name; the polish action says it skips 3 µm from 9 µm.
  const sub = page.locator('.bar .sub');
  await expect(sub).toHaveText(/^LPDN2 · Grind & Polish · v\d+$/);
  expect(await sub.evaluate((el) => el.getClientRects().length === 1 && el.scrollHeight <= parseFloat(getComputedStyle(el).lineHeight) * 1.5)).toBe(true);
  await expect(button(page, /POLISH · ONE AT A TIME/)).toHaveText('SKIP TO 0.5 µm POLISH · ONE AT A TIME');
  await button(page, /POLISH · ONE AT A TIME/).click();
  await expectScreen(page, 'PolishOne');
  const film = page.getByLabel('Film used');
  await expect(film).toHaveValue('No 0.5 µm film yet');
  await button(page, '+ ADD FILM').click();
  const label = page.getByRole('textbox', { name: 'New film label' });
  await label.fill('F05-003');
  await label.press('Enter');
  await expect(film.locator('option:checked')).toHaveText('F05-003');
  await button(page, 'DONE · NEXT →').click();
  await expect(page.getByRole('heading', { name: 'Polish complete' })).toBeVisible();
});
