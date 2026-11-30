import { expect, test, type Page } from '@playwright/test';
import { expectScreen, openApp } from './helpers';

/** Back (Android back = browser history back) never throws input away and closes a sheet before the screen. */

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name });

async function newPass(page: Page) {
  await openApp(page, '?demo=1');
  await button(page, /^Grind & Polish/).first().click();
  await button(page, /^FX-LP-01:/).click();
  await expectScreen(page, 'FixtureRun');
  await button(page, /^\+ NEW PASS/).click();
  await expectScreen(page, 'PassEntry');
}

test('Pass entry: Back with typed input asks; Keep editing keeps it; Discard leaves', async ({ page }) => {
  await newPass(page);
  // Nothing typed yet: Back leaves at once.
  await page.goBack();
  await expectScreen(page, 'FixtureRun');

  await button(page, /^\+ NEW PASS/).click();
  await expectScreen(page, 'PassEntry');
  await page.getByLabel('RPM').fill('333');
  await page.goBack();
  const ask = page.getByRole('dialog');
  await expect(ask).toContainText('Discard this pass?');
  await expectScreen(page, 'PassEntry');
  await ask.getByRole('button', { name: 'KEEP EDITING' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('RPM')).toHaveValue('333');

  // Android Back on the question is Keep editing too.
  await page.goBack();
  await expect(page.getByRole('dialog')).toContainText('Discard this pass?');
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('RPM')).toHaveValue('333');

  // The title-bar Back asks the same; Discard leaves, and history still lines up.
  await button(page, 'Back').click();
  await page.getByRole('dialog').getByRole('button', { name: 'DISCARD' }).click();
  await expectScreen(page, 'FixtureRun');
  await page.goBack();
  await expectScreen(page, 'GrindPolish');
  await page.goBack();
  await expectScreen(page, 'Home');
});

test('Pass entry: a saved pass leaves without asking', async ({ page }) => {
  await newPass(page);
  await page.getByLabel('RPM').fill('300');
  await button(page, 'NEXT · READINGS →').click();
  for (const _ of await page.locator('.dots .slot').all()) {
    await page.locator('.keypad').getByRole('button', { name: '5', exact: true }).click();
    await button(page, /NEXT SLOT →|LAST · DONE/).click();
  }
  await button(page, /^SAVE PASS/).click();
  await expectScreen(page, 'FixtureRun');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Check-In: Back with a half-filled chip asks first', async ({ page }) => {
  await openApp(page, '?demo=1');
  await button(page, '+ CHECK-IN').click();
  await expectScreen(page, 'CheckIn');
  await page.getByLabel(/Above square/).fill('150');
  await page.goBack();
  await expect(page.getByRole('dialog')).toContainText('Discard this check-in?');
  await page.getByRole('dialog').getByRole('button', { name: 'DISCARD' }).click();
  await expectScreen(page, 'Home');
});

test('Back with a sheet open on a tab root closes only the sheet', async ({ page }) => {
  await openApp(page, '?demo=1');
  await tab(page, 'SETUP').click();
  await expectScreen(page, 'Setup');
  await button(page, /^LPDN2/).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectScreen(page, 'Setup');
  // The sheet's own close keeps history in line: one more Back goes Home.
  await button(page, /^LPDN2/).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goBack();
  await expectScreen(page, 'Home');
});
