import { expect, test, type Page } from '@playwright/test';
import { expectScreen, openApp } from './helpers';

/** Every way a scanned chip reaches Check-In fills the chip ID and moves on to the first field. */

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const barcode = (page: Page) => page.getByRole('textbox', { name: 'Chip barcode' });
const firstField = (page: Page) => page.getByLabel(/Above square/);

async function openCheckIn(page: Page, query = '?demo=1') {
  await openApp(page, query);
  await button(page, '+ CHECK-IN').click();
  await expectScreen(page, 'CheckIn');
  await expect(barcode(page)).toBeVisible();
}

async function scanOnScanScreen(page: Page, code: string) {
  await openApp(page, '?demo=1');
  await page.locator('.fab').click();
  await expectScreen(page, 'Scan');
  const input = page.getByRole('textbox', { name: 'Chip ID' });
  await input.pressSequentially(code);
  await input.press('Enter');
}

test('Scan › unknown code › Check in this chip: Check-In shows the code and moves on', async ({ page }) => {
  await scanOnScanScreen(page, 'LP-X999');
  await expect(page.getByText('Not in the app yet.')).toBeVisible();
  await button(page, 'CHECK IN THIS CHIP').click();
  await expectScreen(page, 'CheckIn');
  await expect(barcode(page)).toHaveValue('LP-X999');
  await expect(firstField(page)).toBeFocused();
  await expect(page.locator('.panel').filter({ hasText: 'Result' })).toBeVisible();
});

test('Scan › chip on the expected list › Start Check-In: Check-In shows that chip, not the next expected one', async ({ page }) => {
  await scanOnScanScreen(page, 'LPDN2-0050');
  await expect(page.locator('.result')).toContainText('EXPECTED');
  await button(page, 'START CHECK-IN').click();
  await expectScreen(page, 'CheckIn');
  await expect(barcode(page)).toHaveValue('LPDN2-0050');
  await expect(firstField(page)).toBeFocused();
});

for (const end of ['Enter', 'Tab'] as const) {
  test(`USB scanner ending in ${end}, with nothing focused, fills the chip ID`, async ({ page }) => {
    await openCheckIn(page);
    await barcode(page).evaluate((el) => (el as HTMLInputElement).blur());
    await expect(page.locator('input:focus')).toHaveCount(0);
    await page.keyboard.type('LPDN2-0051');
    await expect(barcode(page)).toHaveValue('LPDN2-0051');
    await page.keyboard.press(end);
    await expect(barcode(page)).toHaveValue('LPDN2-0051');
    await expect(firstField(page)).toBeFocused();
  });

  test(`USB scanner ending in ${end}, into the focused chip ID, moves on`, async ({ page }) => {
    await openCheckIn(page);
    await barcode(page).focus();
    await page.keyboard.type('LPDN2-0052');
    await page.keyboard.press(end);
    await expect(barcode(page)).toHaveValue('LPDN2-0052');
    await expect(firstField(page)).toBeFocused();
  });
}

test('USB scanner with focus on a button (after tapping Reject) still fills the chip ID', async ({ page }) => {
  await openCheckIn(page);
  await page.getByRole('radio', { name: 'REJECT' }).click();
  await page.keyboard.type('LPDN2-0049');
  await page.keyboard.press('Enter');
  await expect(barcode(page)).toHaveValue('LPDN2-0049');
});

test('the camera button beside the chip ID fills it and moves on like Enter', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __cameraScan: () => Promise<string> }).__cameraScan = async () => 'LPDN2-0050';
  });
  await openCheckIn(page);
  await button(page, 'Scan chip with camera').click();
  await expect(barcode(page)).toHaveValue('LPDN2-0050');
  await expect(firstField(page)).toBeFocused();
});

test('without a camera (browser) the button says so', async ({ page }) => {
  await openCheckIn(page);
  await button(page, 'Scan chip with camera').click();
  await expect(page.locator('.toast')).toHaveText('Camera scan works on the phone.');
});

test('Final inspection has the same camera button beside its chip ID', async ({ page }) => {
  await openApp(page, '?demo=1');
  await button(page, /^Final inspection: /).click();
  await expectScreen(page, 'FinalInspection');
  await expect(button(page, 'Scan chip with camera')).toBeVisible();
});
