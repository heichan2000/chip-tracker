import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { expectNoUppercaseMu, expectScreen, openApp } from './helpers';

// A tiny PNG standing in for a camera shot (the file input takes any image).
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const shot = { name: 'shot.png', mimeType: 'image/png', buffer: PNG };

const sub = (page: Page) => page.locator('.bar .sub');
const check = (page: Page, label: string, v: 'OK' | 'NG') => page.getByRole('radiogroup', { name: label }).getByRole('radio', { name: v }).click();
const checkOutPanel = (page: Page) => page.locator('.panel').filter({ has: page.getByRole('heading', { name: /^Check-Out · \d+$/ }) });

async function openFinal(page: Page) {
  await openApp(page, '?demo=1');
  await page.getByRole('button', { name: /^Final inspection/ }).click();
  await expectScreen(page, 'FinalInspection');
}

test('final inspection: scan a chip, pass it, then tick it off the Check-Out list', async ({ page }) => {
  await openFinal(page);
  // demo data: ICE-0136 and ICE-0143 on Stand By; LPDN2-0036 and ICE-0127 passed, not ticked
  await expect(sub(page)).toHaveText('2 waiting · 2 to check out');
  const code = page.getByRole('textbox', { name: 'Chip barcode' });
  await expect(code).toBeFocused();
  await expect(code).toHaveValue('ICE-0136'); // the oldest waiting chip is ready

  await code.fill('ice-0143'); // the USB scanner types the code, then Enter
  await code.press('Enter');
  await expect(code).toHaveValue('ICE-0143');

  for (const c of ['Surface finish', 'Edge chipping', 'At polish square']) await check(page, c, 'OK');
  await page.getByRole('textbox', { name: /Final thickness/ }).fill('412.5');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '+ PHOTO' }).click();
  await (await chooser).setFiles(shot);
  await expect(page.getByRole('button', { name: '1 PHOTO · + ANOTHER' })).toBeVisible();

  await expect(page.getByRole('switch', { name: /Check out now/ })).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('radiogroup', { name: 'Result' }).getByRole('radio', { name: 'PASS' }).click();
  await page.getByRole('button', { name: 'SAVE · PASS', exact: true }).click();

  await expect(page.getByRole('status')).toHaveText('ICE-0143 · on the Check-Out list');
  await expect(sub(page)).toHaveText('1 waiting · 3 to check out');
  await expect(code).toHaveValue('ICE-0136'); // next chip up
  await expect(checkOutPanel(page).getByText('ICE-0143')).toBeVisible();
  await expectNoUppercaseMu(page);

  await page.getByRole('button', { name: 'Check out ICE-0143' }).click();
  await expect(checkOutPanel(page).getByText('ICE-0143')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Check-Out · 2' })).toBeVisible();
  await expect(sub(page)).toHaveText('1 waiting · 2 to check out');
});

test('final inspection: Rework needs a reason and sends the chip back to Mount', async ({ page }) => {
  await openFinal(page);
  await page.getByRole('radiogroup', { name: 'Result' }).getByRole('radio', { name: 'REWORK' }).click();
  await page.getByRole('button', { name: 'SAVE · REWORK' }).click();
  await expect(page.getByRole('status')).toHaveText('Pick a reason for Rework.');
  await expect(sub(page)).toHaveText('2 waiting · 2 to check out'); // nothing saved

  await page.getByRole('radiogroup', { name: 'Reason' }).getByRole('radio', { name: 'Skew over tolerance' }).click();
  await page.getByRole('button', { name: 'SAVE · REWORK' }).click();
  await expect(page.getByRole('status')).toHaveText('ICE-0136 · back to Mount · REWORK ×1');
  await expect(sub(page)).toHaveText('1 waiting · 2 to check out');
});

test('final inspection: a code that is not waiting explains where the chip is', async ({ page }) => {
  await openFinal(page);
  const code = page.getByRole('textbox', { name: 'Chip barcode' });
  await code.fill('LPDN2-0041');
  await code.press('Enter');
  await expect(page.getByRole('status')).toHaveText('LPDN2-0041 is not waiting for Final inspection · IN PROGRESS');
  await code.fill('NOPE-1');
  await code.press('Enter');
  await expect(page.getByRole('status')).toHaveText('No chip NOPE-1');
});

test('final inspection: nothing to inspect, check out with the toggle on', async ({ page }) => {
  await openFinal(page);
  for (let i = 0; i < 2; i++) {
    await page.getByRole('switch', { name: /Check out now/ }).click();
    await page.getByRole('radiogroup', { name: 'Result' }).getByRole('radio', { name: 'PASS' }).click();
    await page.getByRole('button', { name: 'SAVE · PASS · CHECK OUT' }).click();
    await expect(page.getByRole('status')).toContainText('checked out');
  }
  await expect(page.getByRole('heading', { name: 'Nothing to inspect' })).toBeVisible();
  await expect(sub(page)).toHaveText('0 waiting · 2 to check out');
});

/** Home → Grind & Polish → FX-LP-01 → start the one-at-a-time polish (the Fixture run screen sets the phase). */
async function openPolish(page: Page) {
  await openApp(page, '?demo=1');
  const placeholder = page.getByRole('heading', { name: 'Not built yet' });
  const why = 'needs the Grind & Polish and Fixture run screens (other worker) to open Polish one at a time';
  await page.getByRole('button', { name: /^Grind & Polish/ }).click();
  await expectScreen(page, 'GrindPolish');
  test.skip(await placeholder.isVisible(), why);
  await page.getByRole('button', { name: /FX-LP-01/ }).first().click();
  await expectScreen(page, 'FixtureRun');
  test.skip(await placeholder.isVisible(), why);
  const start = page.getByRole('button', { name: /POLISH · ONE AT A TIME/ });
  await start.click();
  await expectScreen(page, 'PolishOne');
}

test('polish one at a time: two chips, timer, checks, then a photo', async ({ page }) => {
  await openPolish(page);
  // FX-LP-01 has slots 1, 3, 4 and 6 running
  await expect(sub(page)).toHaveText('FX-LP-01 · one at a time · 1 of 4');
  await expect(page.getByRole('listitem', { name: /^Slot 1, LPDN2-0041, NOW$/ })).toBeVisible();
  await expect(page.getByRole('listitem', { name: /^Slot 3, LPDN2-0043, STAND BY$/ })).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText('0:00');
  await expect(page.getByRole('combobox', { name: 'Film used' })).toHaveValue(/.+/); // the in-service 0.5 µm film

  await page.getByRole('button', { name: '▶ START' }).click();
  await expect(page.getByRole('timer')).toHaveText('0:01', { timeout: 3000 });
  await page.getByRole('button', { name: '■ STOP' }).click();
  await page.getByRole('textbox', { name: /^RPM/ }).fill('120');
  await check(page, 'At polish square', 'OK');
  await check(page, 'Surface finish', 'NG');
  await page.getByRole('button', { name: 'DONE · NEXT →' }).click();

  await expect(sub(page)).toHaveText('FX-LP-01 · one at a time · 2 of 4');
  await expect(page.getByRole('listitem', { name: /^Slot 1, LPDN2-0041, DONE$/ })).toBeVisible();
  await expect(page.getByRole('listitem', { name: /^Slot 3, LPDN2-0043, NOW$/ })).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText('0:00'); // the next chip starts blank
  await expect(page.getByRole('radiogroup', { name: 'At polish square' }).getByRole('radio', { checked: true })).toHaveCount(0);
  await check(page, 'At polish square', 'OK');
  await page.getByRole('button', { name: 'DONE · NEXT →' }).click();
  await expect(sub(page)).toHaveText('FX-LP-01 · one at a time · 3 of 4');
  await expectNoUppercaseMu(page);

  await page.getByRole('button', { name: 'Take a photo' }).click();
  await expectScreen(page, 'Photo');
  await expect(page.locator('.ph-tagline')).toContainText('LPDN2-0044 · slot 4');
  await expect(sub(page)).toHaveText('0 photos this chip');
  await page.getByRole('radiogroup', { name: 'Photo kind' }).getByRole('radio', { name: 'DEFECT' }).click();
  await page.getByRole('group', { name: 'Defect type' }).getByRole('button', { name: 'Chipping' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Take photo', exact: true }).click();
  await (await chooser).setFiles(shot);
  await expect(sub(page)).toHaveText('1 photo this chip');
  await page.getByRole('button', { name: 'DONE' }).click();
  await expectScreen(page, 'PolishOne');
});

test('polish one at a time: the last chip completes the polish and frees the fixture', async ({ page }) => {
  await openPolish(page);
  for (let i = 1; i <= 4; i++) {
    await expect(sub(page)).toHaveText(`FX-LP-01 · one at a time · ${i} of 4`);
    await page.getByRole('button', { name: 'DONE · NEXT →' }).click();
  }
  await expect(page.getByRole('heading', { name: 'Polish complete' })).toBeVisible();
  await expect(page.getByText('All 4 chips polished.')).toBeVisible();
  await page.getByRole('button', { name: 'UNMOUNT → FINAL INSPECTION' }).click();
  await expectScreen(page, 'FinalInspection');
  await expect(sub(page)).toHaveText('6 waiting · 2 to check out');
});

// Visual evidence for the reviewer. Writes outside the repo only when EVIDENCE_DIR is set.
test('screenshots', async ({ page }) => {
  const dir = process.env.EVIDENCE_DIR;
  test.skip(!dir, 'set EVIDENCE_DIR to write screenshots');
  await openFinal(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(dir!, '10-final-inspection.png'), animations: 'disabled' });
  await page.locator('.body').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.screenshot({ path: join(dir!, '10-final-inspection-checkout.png'), animations: 'disabled' });

  await openPolish(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(dir!, '08-polish-one-at-a-time.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Take a photo' }).click();
  await expectScreen(page, 'Photo');
  await page.getByRole('radiogroup', { name: 'Photo kind' }).getByRole('radio', { name: 'DEFECT' }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(dir!, '15-photo.png'), animations: 'disabled' });
});
