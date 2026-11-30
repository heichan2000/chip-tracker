import { expect, test } from '@playwright/test';
import { openApp } from './helpers';

/** The phone is Jin's alone: a pick from yesterday saves today without asking "Still …?". */
test('the phone never asks "Still <name>?"', async ({ page }) => {
  await page.clock.setSystemTime(new Date(2026, 10, 27, 16, 0));
  await openApp(page, '?demo=1');
  await page.clock.setSystemTime(new Date(2026, 10, 28, 8, 0));
  await page.getByRole('button', { name: '+ CHECK-IN' }).click();
  const barcode = page.getByRole('textbox', { name: 'Chip barcode' });
  await barcode.fill('E2E-0101');
  await barcode.press('Enter');
  await page.keyboard.type('150');
  await page.getByRole('button', { name: 'SAVE · NEXT CHIP' }).click();
  await expect(page.locator('.row').filter({ hasText: 'E2E-0101' })).toContainText('ACCEPTED');
  await expect(page.locator('[data-picker="still"]')).toHaveCount(0);
});
