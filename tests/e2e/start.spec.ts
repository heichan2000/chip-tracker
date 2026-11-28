import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { expectNoUppercaseMu, expectScreen, openApp } from './helpers';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const toast = (page: Page) => page.locator('.toast');

test('from an empty app: first run, LPDN2 from its template, check in two chips, mount one, start the run', async ({ page }) => {
  await openApp(page);
  await expectScreen(page, 'FirstRun');
  await expect(page.getByText('NO CHIP TYPES YET')).toBeVisible();
  await expect(page.locator('.fab')).toHaveCount(0);

  await button(page, 'CREATE FIRST CHIP TYPE').click();
  await button(page, 'Create LPDN2 from its template').click();
  await expectScreen(page, 'Home');
  for (const step of ['Check-In', 'Mount', 'Final inspection', 'Check-Out']) await expect(button(page, `${step}: 0 chips waiting`)).toBeVisible();
  await expect(button(page, 'Grind & Polish: 0 chips on the machine')).toBeVisible();
  await expect(page.getByText('Failed chips')).toHaveCount(0);
  await expect(page.getByText('0 fixtures running')).toBeVisible();

  // ---- Check-In: one accepted, one rejected, typed like the USB scanner (code + Enter)
  await button(page, '+ CHECK-IN').click();
  await expectScreen(page, 'CheckIn');
  await expect(page.getByText('LPDN2 · no expected list')).toBeVisible();
  const barcode = page.getByRole('textbox', { name: 'Chip barcode' });
  await expect(barcode).toBeFocused();
  await expect(page.getByText('● USB SCANNER READY')).toBeVisible();
  await barcode.pressSequentially('E2E-0001');
  await barcode.press('Enter');
  await expect(page.getByLabel(/Above square/)).toBeFocused();
  await page.keyboard.type('152.5');
  // The inspection team checks chips before they arrive: no checks panel, no ALL OK, no thickness.
  await expect(page.getByRole('radio', { name: 'OK' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Set every check to OK' })).toHaveCount(0);
  await expect(page.getByLabel(/Thickness/)).toHaveCount(0);
  await button(page, 'SAVE · NEXT CHIP').click();
  await expect(page.getByRole('heading', { name: 'This session · 1' })).toBeVisible();
  const first = page.locator('.row').filter({ hasText: 'E2E-0001' });
  await expect(first).toContainText('152.5 µm above square');
  await expect(first).toContainText('ACCEPTED');
  await expect(barcode).toBeFocused();
  await expect(barcode).toHaveValue('');

  await barcode.pressSequentially('E2E-0002');
  await barcode.press('Enter');
  await page.getByRole('radio', { name: 'REJECT' }).click();
  await button(page, 'SAVE · NEXT CHIP').click();
  await expect(toast(page)).toHaveText('Type the reject reason.');
  // Free text, not preset buttons; reasons used before come back as suggestions.
  const reason = page.getByRole('combobox', { name: 'Reject reason' });
  await reason.fill('   ');
  await button(page, 'SAVE · NEXT CHIP').click();
  await expect(toast(page)).toHaveText('Type the reject reason.');
  await reason.fill('Edge chip near pad');
  await button(page, 'SAVE · NEXT CHIP').click();
  await expect(page.getByRole('heading', { name: 'This session · 2' })).toBeVisible();
  const rows = page.locator('.panel').filter({ hasText: 'This session' }).locator('.row');
  await expect(rows.first()).toContainText('E2E-0002');
  await expect(rows.first()).toContainText('Edge chip near pad');
  await expect(rows.first()).toContainText('REJECTED');
  await page.getByRole('radio', { name: 'REJECT' }).click();
  await expect(page.locator('datalist option')).toHaveCount(1);
  await expect(page.locator('datalist option')).toHaveAttribute('value', 'Edge chip near pad');
  await page.getByRole('radio', { name: /^ACCEPT/ }).click();
  await expectNoUppercaseMu(page);

  // ---- Home counts follow the data
  await button(page, 'Back').click();
  await expectScreen(page, 'Home');
  await expect(button(page, 'Mount: 1 chip waiting')).toBeVisible();
  await expect(button(page, 'Check-In: 0 chips waiting')).toBeVisible();

  // ---- Mount: slot 1, Start run, Back goes to Grind & Polish
  await button(page, 'Mount: 1 chip waiting').click();
  await expectScreen(page, 'Mount');
  await expect(button(page, 'Slot 1, empty')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Place E2E-0001').click();
  await expect(button(page, 'Slot 1, E2E-0001')).toBeVisible();
  await expect(page.getByText('Nothing waiting for LPDN2.').or(page.getByText('Every waiting chip is placed.'))).toBeVisible();
  await button(page, 'START RUN · 1/6').click();
  await expectScreen(page, 'FixtureRun');
  await button(page, 'Back').click();
  await expectScreen(page, 'GrindPolish');
  await button(page, 'Back').click();
  await expectScreen(page, 'Home');
  await expect(button(page, 'Grind & Polish: 1 chip on the machine')).toBeVisible();
  await expect(page.getByText('1 fixture running')).toBeVisible();

  // ---- The typed reject reason reads back on the chip
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'CHIPS' }).click();
  await page.getByPlaceholder('Search chip ID').pressSequentially('E2E-0002');
  await page.keyboard.press('Enter');
  await expectScreen(page, 'ChipDetail');
  await expect(page.locator('.kv').filter({ hasText: 'Now' })).toContainText('Rejected at Check-In · Edge chip near pad');
});

test('Check-In walks the expected list and warns about chips already checked in', async ({ page }) => {
  await openApp(page, '?demo=1');
  await button(page, '+ CHECK-IN').click();
  await expectScreen(page, 'CheckIn');
  const barcode = page.getByRole('textbox', { name: 'Chip barcode' });
  const next = await barcode.inputValue();
  expect(next).not.toBe('');
  const sub = page.locator('.bar .sub');
  const progress = (await sub.textContent())!.match(/(\d+) of (\d+) expected/)!;
  await button(page, 'SAVE · NEXT CHIP').click();
  await expect(sub).toContainText(`${Number(progress[1]) + 1} of ${progress[2]} expected`);
  await expect(page.locator('.row.new')).toContainText(next);
  await expect(barcode).not.toHaveValue(next);

  await barcode.fill(next);
  await barcode.press('Enter');
  await expect(toast(page)).toContainText(`${next} is already checked in`);

  await page.getByRole('button', { name: 'IMPORT EXPECTED LIST' }).click();
  await expect(toast(page)).toHaveText('Excel import works on the phone');
});

test('Mount never loses a chip: busy fixtures, swap, back to waiting, scanner', async ({ page }) => {
  await openApp(page, '?demo=1');
  await button(page, /^Mount: /).click();
  await expectScreen(page, 'Mount');
  await expect(page.getByText('LPDN2 · only LPDN2 fixtures shown')).toBeVisible();

  const busy = page.locator('.seg .chip.off');
  if (await busy.count()) {
    await busy.first().click();
    await expect(page.getByText(/is on the machine right now/)).toBeVisible();
  }
  const waiting = page.locator('.panel').filter({ hasText: 'Waiting · tap to place' }).locator('button.row');
  const codes = (await waiting.locator('.t').allTextContents()).slice(0, 2);
  expect(codes.length).toBe(2);

  await button(page, `Place ${codes[0]}`).click();
  await expect(button(page, `Slot 1, ${codes[0]}`)).toBeVisible();
  await button(page, `Slot 1, ${codes[0]}`).click();
  await button(page, `Place ${codes[1]}`).click();
  await expect(page.getByText(`${codes[1]} in slot 1. ${codes[0]} is back in the waiting list.`)).toBeVisible();
  await expect(button(page, `Place ${codes[0]}`)).toBeVisible();

  await button(page, `Slot 1, ${codes[1]}`).click();
  await button(page, 'BACK TO WAITING').click();
  await expect(page.getByText(`${codes[1]} is back in the waiting list.`)).toBeVisible();
  await expect(button(page, 'Slot 1, empty')).toBeVisible();

  // USB scanner: types the code + Enter with no text field focused
  await page.keyboard.type(codes[0]!);
  await page.keyboard.press('Enter');
  await expect(button(page, `Slot 1, ${codes[0]}`)).toBeVisible();
  await expectNoUppercaseMu(page);
});

test('Setup lists chip types with a summary and the library', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'SETUP' }).click();
  await expectScreen(page, 'Setup');
  await button(page, /^LPDN2/).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('Setup v1');
  await expect(sheet).toContainText('Grind & Polish');
  await expect(sheet).toContainText('FX-LP-01');
  await expect(sheet).toContainText('Above square');
  await expectNoUppercaseMu(page);
  await page.keyboard.press('Escape');
  await button(page, /^Recipes/).click();
  await expect(toast(page)).toHaveText('Coming in v1.1');
  await button(page, '+ NEW CHIP TYPE').click();
  await expect(page.getByRole('dialog')).toContainText('Already set up');
});

test('hiding a field in Setup takes it off Check-In; showing it brings it back', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'SETUP' }).click();
  await button(page, /^LPDN2/).click();
  const sheet = page.getByRole('dialog');
  const notes = sheet.getByRole('switch', { name: /^Notes/ });
  await expect(notes).toHaveAttribute('aria-checked', 'true');
  // Fields the app computes with have no switch.
  await expect(sheet.getByRole('switch', { name: /^Above square/ })).toHaveCount(0);
  await notes.click();
  await expect(notes).toHaveAttribute('aria-checked', 'false');
  await expect(sheet).toContainText('Setup v2');
  await expect(toast(page)).toContainText('Notes hidden · setup v2');
  await page.keyboard.press('Escape');
  await expect(button(page, /^LPDN2/)).toContainText('Setup v2');

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'HOME' }).click();
  await button(page, '+ CHECK-IN').click();
  await expectScreen(page, 'CheckIn');
  await expect(page.getByLabel(/Above square/)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Notes' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Set every check to OK' })).toHaveCount(0);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'SETUP' }).click();
  await button(page, /^LPDN2/).click();
  await page.getByRole('dialog').getByRole('switch', { name: /^Notes/ }).click();
  await expect(toast(page)).toContainText('Notes shown · setup v3');
});

// Visual evidence: EVIDENCE_DIR=... npx playwright test start -g screenshots
test('screenshots', async ({ page }) => {
  const dir = process.env.EVIDENCE_DIR;
  test.skip(!dir, 'set EVIDENCE_DIR to write screenshots');
  const shot = (name: string) => page.screenshot({ path: join(dir!, name), animations: 'disabled' });
  await openApp(page);
  await expectScreen(page, 'FirstRun');
  await shot('16-first-run.png');

  await openApp(page, '?demo=1');
  await expectScreen(page, 'Home');
  await expect(button(page, /^Check-In: /)).toBeVisible();
  await shot('01-home.png');
  await button(page, '+ CHECK-IN').click();
  await expect(page.getByRole('heading', { name: /This session/ })).toBeVisible();
  await page.getByRole('textbox', { name: 'Chip barcode' }).blur();
  await shot('02-check-in.png');
  await button(page, 'Back').click();
  await button(page, /^Mount: /).click();
  await expect(page.getByText('Waiting · tap to place')).toBeVisible();
  await shot('03-mount.png');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'SETUP' }).click();
  await expectScreen(page, 'Setup');
  await shot('17-setup.png');
});
