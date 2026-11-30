import { expect, test, type Page } from '@playwright/test';
import { openApp, pickOperator } from './helpers';

/**
 * The team shares one Windows login, so yesterday's pick would stamp today's work. The first save of
 * each local day waits for "Still <name>?" (docs/2026-11-24-sync-and-operators-design.md, assumption 6).
 */

const YESTERDAY = new Date(2026, 10, 27, 16, 0); // local wall times
const TODAY = new Date(2026, 10, 28, 8, 0);
const still = (page: Page) => page.locator('[data-picker="still"]');
const reading = (page: Page, slot: number) => page.getByRole('textbox', { name: `Slot ${slot} reading` });
/** The same field while a modal hides the page from the accessibility tree. */
const typed = (page: Page, slot: number) => page.locator(`input[aria-label="Slot ${slot} reading"]`);
const history =(page: Page) => page.locator('.lt-run .lt-tbl').first().locator('tbody tr').first();

/** The demo picked Mina yesterday; today someone types a pass on LPDN2-0041's run and saves it. */
async function typePassNextDay(page: Page) {
  await page.clock.setSystemTime(YESTERDAY);
  await openApp(page, '?demo=1');
  await page.clock.setSystemTime(TODAY);
  await page.keyboard.type('LPDN2-0041', { delay: 0 });
  await page.keyboard.press('Enter');
  await expect(page.locator('.res-pop')).toContainText('LPDN2-0041');
  await page.keyboard.press('Enter');
  await expect(reading(page, 1)).toBeFocused();
  // A person's typing speed: a fast burst ending in Enter reads as a scan (scanner rule 3).
  for (const v of ['41.0', '36.5', '60.9']) {
    await page.keyboard.type(v, { delay: 70 });
    await page.keyboard.press('Enter');
  }
  await page.keyboard.type('28.8', { delay: 70 });
  await expect(page.locator('.lt-step').last()).toContainText('4 of 4 entered');
  await page.keyboard.press('Control+Enter');
  await expect(still(page)).toBeVisible();
  await expect(still(page)).toContainText('Still Mina?');
  // The pass waits behind the question: nothing saved, nothing typed lost.
  await expect(typed(page, 1)).toHaveValue('41.0');
  await expect(page.locator('.toast')).toHaveCount(0);
}

test('the first save of a new day asks "Still Mina?"; Enter saves it as Mina, and the next save does not ask', async ({ page }) => {
  await typePassNextDay(page);
  const dir = process.env.EVIDENCE_DIR;
  await page.screenshot({ path: dir ? `${dir}/still-mina-1366x768.png` : test.info().outputPath('still.png') });
  await page.keyboard.press('Enter');
  await expect(still(page)).toBeHidden();
  await expect(page.locator('.toast')).toContainText('Pass 5 logged for 4 chips');
  await expect(history(page)).toContainText('Pass 5');
  await expect(history(page)).toContainText('Mina');

  await page.keyboard.type('40.0', { delay: 70 });
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.toast')).toContainText('Pass 6 logged');
  await expect(still(page)).toHaveCount(0);
});

/** The dialog fits without a scrollbar: WebView2 draws one for even a pixel of overflow. */
async function expectNoScroll(page: Page) {
  const box = await still(page).evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth }));
  expect(box.sh, 'scrollHeight <= clientHeight').toBeLessThanOrEqual(box.ch);
  expect(box.sw, 'scrollWidth <= clientWidth').toBeLessThanOrEqual(box.cw);
}

for (const { width, height } of [
  { width: 1280, height: 720 }, // the installed Windows window
  { width: 1024, height: 640 }, // the narrowest laptop layout
]) {
  test(`at ${width}x${height} "Still Mina?" fits without scrolling, keeps 44px targets, and Enter on Yes saves`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await typePassNextDay(page);
    await expectNoScroll(page);
    for (const b of await still(page).getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // It opened over the focused Slot 4 reading; focus moved to Yes, so Enter answers it.
    await expect(still(page).getByRole('button', { name: /YES, IT'S ME/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(still(page)).toBeHidden();
    await expect(page.locator('.toast')).toContainText('Pass 5 logged for 4 chips');
    await expect(history(page)).toContainText('Mina');
  });
}

test('Switch opens the picker; the pass is stamped with the new name', async ({ page }) => {
  await typePassNextDay(page);
  await still(page).getByRole('button', { name: 'SWITCH' }).click();
  await pickOperator(page, 'Arjun');
  await expect(page.locator('.toast')).toContainText('Pass 5 logged for 4 chips');
  await expect(still(page)).toHaveCount(0);
  await expect(page.locator('[data-operator]')).toHaveText('Arjun');
  await expect(history(page)).toContainText('Arjun');
});

test('closing the picker without a pick asks again; the pass still waits', async ({ page }) => {
  await typePassNextDay(page);
  await still(page).getByRole('button', { name: 'SWITCH' }).click();
  await expect(page.locator('[data-picker="operator"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(still(page)).toBeVisible();
  await expect(typed(page, 1)).toHaveValue('41.0');
});
