import { expect, test, type Page } from '@playwright/test';
import { expectNoUppercaseMu, expectStatusTagsReadable, openApp, pickOperator } from './helpers';

/**
 * The laptop layout at 1366 × 768, driven like the microscope desk: keyboard, mouse and a USB scanner
 * that types fast and ends with Enter. Jin's decisions of 2026-11-28 (design/2026-11-24-laptop-v1).
 */

const toast = (page: Page) => page.locator('.toast');
const reading = (page: Page, slot: number) => page.getByRole('textbox', { name: `Slot ${slot} reading` });
/** A USB scanner: every key within a few milliseconds, then Enter. */
const scan = async (page: Page, code: string) => {
  await page.keyboard.type(code, { delay: 0 });
  await page.keyboard.press('Enter');
};
/** A person at the keyboard. */
const typeSlow = (page: Page, text: string) => page.keyboard.type(text, { delay: 70 });

async function openRun(page: Page) {
  await openApp(page, '?demo=1');
  // Scanner rule 2: with no field focused, the scan goes to the global scan box.
  await scan(page, 'LPDN2-0041');
  await expect(page.locator('.res-pop')).toContainText('LPDN2-0041');
  await page.keyboard.press('Enter');
  await expect(page.locator('.scr[data-screen="FixtureRun"]')).toBeVisible();
  await expect(reading(page, 1)).toBeFocused();
}

test('the laptop frame: rail with live counts, Ctrl+1-4, the operator in the top bar', async ({ page }) => {
  await openApp(page, '?demo=1');
  await expect(page.locator('.lt-rail')).toBeVisible();
  await expect(page.locator('.tabbar, .fab')).toHaveCount(0);
  await expect(page.locator('[data-operator]')).toHaveText('Mina');
  await expect(page.locator('[data-step="check_in"] .c')).toHaveText('5');
  await page.keyboard.press('Control+2');
  await expect(page.locator('.scr[data-screen="Chips"]')).toBeVisible();
  await page.keyboard.press('Control+1');
  await expect(page.locator('.scr[data-screen="Home"]')).toBeVisible();
  await expectNoUppercaseMu(page);
});

test("Who's logging? at first start, then Switch: every row carries who saved it", async ({ page }) => {
  await openApp(page); // empty app: the helper answers the picker as "Test operator"
  await expect(page.locator('[data-operator]')).toHaveText('Test operator');
  await page.getByRole('button', { name: 'CREATE FIRST CHIP TYPE' }).click();
  await page.getByRole('button', { name: 'Create LPDN2 from its template' }).click();
  await expect(page.locator('.scr[data-screen="Home"] .lt-bar')).toBeVisible();

  await page.getByRole('button', { name: 'SWITCH', exact: true }).click();
  await pickOperator(page, 'Arjun');
  await expect(page.locator('[data-operator]')).toHaveText('Arjun');

  await page.locator('[data-step="check_in"]').click();
  await page.getByRole('textbox', { name: 'Chip barcode' }).focus();
  await scan(page, 'NEW-0001');
  await typeSlow(page, '150');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('.lt-checkin .lt-tbl')).toContainText('NEW-0001');
  await page.locator('.lt-checkin .lt-tbl tbody tr').first().click();
  await expect(page.locator('.lt-detail')).toContainText('· Arjun');
  // The picker remembers names: Switch shows both, and 1 picks the first.
  await page.getByRole('button', { name: 'SWITCH', exact: true }).click();
  await expect(page.locator('.who-card')).toHaveCount(2);
});

test('Check-In: scan, type, Enter saves as Accept; R rejects with a typed reason', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.locator('[data-step="check_in"]').click();
  const barcode = page.getByRole('textbox', { name: 'Chip barcode' });
  await expect(barcode).toHaveValue('LPDN2-0048');
  await barcode.focus();
  await scan(page, 'LPDN2-0048');
  // The reading is typed straight after the scan: the cursor is already in the field, so no digit lands in the chip ID.
  await page.keyboard.type('151.5', { delay: 20 });
  await expect(barcode).toHaveValue('LPDN2-0048');
  await page.keyboard.press('Enter'); // next field
  await page.keyboard.press('Enter'); // last field: saves as Accept, no confirm
  const session = page.locator('.lt-checkin .lt-tbl tbody tr');
  await expect(session.first()).toContainText('LPDN2-0048');
  await expect(session.first()).toContainText('accepted');
  await expect(session.first()).toContainText('151.5');
  await expect(barcode).toHaveValue('LPDN2-0049');
  await expect(page.locator('[data-step="check_in"] .c')).toHaveText('4');

  await scan(page, 'LPDN2-0049');
  await page.keyboard.press('r');
  await expect(page.getByRole('radio', { name: /Reject/ })).toHaveAttribute('aria-checked', 'true');
  await typeSlow(page, 'Crack at the corner');
  await page.keyboard.press('Enter');
  await expect(session.first()).toContainText('LPDN2-0049');
  await expect(session.first()).toContainText('rejected');
  await expect(session.first()).toContainText('Crack at the corner');
});

test('Board 06: Enter and Tab move slot to slot, Shift+Tab back, Ctrl+Enter saves the pass', async ({ page }) => {
  await openRun(page);
  await typeSlow(page, '41.0');
  await page.keyboard.press('Enter');
  await expect(reading(page, 3)).toBeFocused();
  await typeSlow(page, '36.5');
  await page.keyboard.press('Tab');
  await expect(reading(page, 4)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(reading(page, 3)).toBeFocused();
  await page.keyboard.press('Tab');
  await typeSlow(page, '60.9');
  await page.keyboard.press('Enter');
  await expect(reading(page, 6)).toBeFocused();
  await typeSlow(page, '28.8');
  await expect(page.locator('.lt-step').last()).toContainText('4 of 4 entered');
  await page.keyboard.press('Control+Enter');
  await expect(toast(page)).toContainText('Pass 5 logged for 4 chips');
  await expect(page.locator('.lt-bar h1')).toContainText('New pass 6');
  const history = page.locator('.lt-run .lt-tbl').first().locator('tbody tr').first();
  await expect(history).toContainText('Pass 5');
  await expect(history).toContainText('Mina');
  await expect(reading(page, 1)).toHaveValue('');
});

test('Board 06: a scan inside a reading never lands in it (scanner rule 3)', async ({ page }) => {
  await openRun(page);
  await typeSlow(page, '41');
  await scan(page, 'LPDN2-0044');
  await expect(reading(page, 1)).toHaveValue('41');
  await expect(reading(page, 4)).toBeFocused();
  await expect(reading(page, 4)).toHaveValue('');
});

test('Remove slot: 2 picks Rework, the reason is typed, Ctrl+Enter removes', async ({ page }) => {
  await openRun(page);
  await page.getByRole('button', { name: 'REMOVE SLOT 1' }).click();
  const panel = page.locator('.sheet');
  await expect(panel).toBeVisible();
  await page.keyboard.press('2');
  await expect(panel.getByRole('radio', { name: /REWORK/ })).toHaveAttribute('aria-checked', 'true');
  await panel.getByPlaceholder('Type or pick a reason').fill('Chipped on the left edge');
  await page.keyboard.press('Control+Enter');
  await expect(toast(page)).toContainText('LPDN2-0041 removed · back in the rework queue');
  await expect(panel).toBeHidden();
  await page.keyboard.press('Control+2');
  await page.getByRole('textbox', { name: 'Search chips' }).fill('LPDN2-0041');
  await page.keyboard.press('Enter');
  await expect(page.locator('.lt-detail')).toContainText('REWORK · chipped on the left edge');
});

test('Final inspection: F fails the chip with a typed reason, Ctrl+Enter saves', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.locator('[data-step="final"]').click();
  await expect(page.locator('#lt-fi-code')).toHaveValue('ICE-0136');
  await page.locator('.lt-bar h1').click(); // no field focused: the letter keys pick the result
  await page.keyboard.press('f');
  await expect(page.getByRole('radio', { name: /Fail/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByPlaceholder('Type or pick a reason')).toBeFocused();
  await typeSlow(page, 'Edge chip after polish');
  await page.keyboard.press('Control+Enter');
  await expect(toast(page)).toContainText('ICE-0136 · FAIL');
  await page.keyboard.press('Control+2');
  await page.getByRole('textbox', { name: 'Search chips' }).fill('ICE-0136');
  await page.keyboard.press('Enter');
  await expect(page.locator('.lt-detail')).toContainText('FAIL · edge chip after polish');
});

test('Chips: every status tag reads at 4.5:1 against its fill', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.keyboard.press('Control+2');
  await expect(page.locator('.lt-chips .lt-tbl tbody tr').first()).toBeVisible();
  expect(await expectStatusTagsReadable(page)).toEqual(['fail', 'pass', 'rework', 'run', 'wait']);
});

test('tables and lists use 32px rows; buttons and inputs keep 44 and 48', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.keyboard.press('Control+2');
  const row = page.locator('.lt-chips .lt-tbl tbody tr').first();
  await expect(row).toBeVisible();
  expect((await row.boundingBox())!.height).toBeCloseTo(32, 0);
  await page.keyboard.press('Control+1');
  await page.locator('[data-step="check_in"]').click();
  const expected = page.locator('.lt-checkin .lt-list > button').first();
  expect((await expected.boundingBox())!.height).toBeCloseTo(32, 0);
  expect((await page.getByRole('textbox', { name: 'Chip barcode' }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
  for (const b of await page.locator('.lt-checkin button.chip, .lt-checkin .btn').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
