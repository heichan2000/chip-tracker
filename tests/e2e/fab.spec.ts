import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { expectScreen, openApp } from './helpers';

/** The scan FAB never sits on a control: it hides while typing, and every list scrolls clear of it. */

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const fab = (page: Page) => page.locator('.fab');

/** Scrolls the screen to its end and returns the controls the FAB still covers. */
async function coveredAtEnd(page: Page): Promise<string[]> {
  await page.locator('.body').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForTimeout(50);
  return page.evaluate(() => {
    const f = document.querySelector('.fab')?.getBoundingClientRect();
    if (!f) return ['no FAB'];
    const controls = [...document.querySelectorAll('.body button, .body input, .body select, .body [role="switch"]')];
    return controls
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.left < f.right && r.right > f.left && r.top < f.bottom && r.bottom > f.top;
      })
      .map((el) => el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName);
  });
}

test('Check-In: the FAB hides while a field has focus and comes back after', async ({ page }) => {
  await openApp(page, '?demo=1');
  await button(page, '+ CHECK-IN').click();
  await expectScreen(page, 'CheckIn');
  await page.getByLabel(/Above square/).focus();
  await expect(fab(page)).toHaveCount(0);
  await page.getByLabel(/Above square/).blur();
  await expect(fab(page)).toBeVisible();
  expect(await coveredAtEnd(page)).toEqual([]);
  const dir = process.env.EVIDENCE_DIR;
  if (dir) await page.screenshot({ path: join(dir, 'B5-check-in-end-390x844.png'), animations: 'disabled' });
});

test('Final inspection: Check out now and the last controls scroll clear of the FAB', async ({ page }) => {
  await openApp(page, '?demo=1');
  await button(page, /^Final inspection: /).click();
  await expectScreen(page, 'FinalInspection');
  await page.getByRole('textbox', { name: 'Chip barcode' }).blur();
  await expect(page.getByRole('switch', { name: /Check out now/ })).toBeVisible();
  expect(await coveredAtEnd(page)).toEqual([]);
  const dir = process.env.EVIDENCE_DIR;
  if (dir) await page.screenshot({ path: join(dir, 'B5-final-inspection-end-390x844.png'), animations: 'disabled' });
});

test('every screen with the FAB scrolls its last control clear of it', async ({ page }) => {
  await openApp(page, '?demo=1');
  expect(await coveredAtEnd(page), 'Home').toEqual([]);
  await button(page, /^Grind & Polish/).first().click();
  await expectScreen(page, 'GrindPolish');
  expect(await coveredAtEnd(page), 'Grind & Polish').toEqual([]);
  for (const t of ['CHIPS', 'ANALYZE']) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: t }).click();
    await page.locator('.body').first().waitFor();
    if (t === 'CHIPS') await page.getByPlaceholder('Search chip ID').blur();
    expect(await coveredAtEnd(page), t).toEqual([]);
  }
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'CHIPS' }).click();
  await page.locator('.list button.row').first().click();
  await expectScreen(page, 'ChipDetail');
  expect(await coveredAtEnd(page), 'Chip detail').toEqual([]);
});
