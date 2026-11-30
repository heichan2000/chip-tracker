import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { expectNoUppercaseMu, expectScreen, openApp } from './helpers';

const tab = (page: import('@playwright/test').Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name });

test('shell renders Home with hazard stripe, title bar, tab bar and scan FAB', async ({ page }) => {
  await openApp(page, '?demo=1');
  await expectScreen(page, 'Home');
  await expect(page.locator('.hz')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await expect(tab(page, 'HOME')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button')).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Scan a chip barcode' })).toBeVisible();
  const bar = await page.locator('.tabbar').boundingBox();
  expect(await page.locator('.tabbar').evaluate((el) => el.clientHeight)).toBe(72); // + 1px top rule, as in hud.css
  expect(bar!.y + bar!.height).toBe(844);
  const fab = await page.locator('.fab').boundingBox();
  expect([fab?.width, fab?.height]).toEqual([60, 60]);
});

test('tab switching keeps each tab its own stack', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.getByRole('button', { name: 'Grind & Polish' }).click();
  await expectScreen(page, 'GrindPolish');

  await tab(page, 'CHIPS').click();
  await expectScreen(page, 'Chips');
  await expect(tab(page, 'CHIPS')).toHaveAttribute('aria-current', 'page');

  await tab(page, 'ANALYZE').click();
  await expect(page.getByText('Coming in v1.1')).toBeVisible();

  await tab(page, 'HOME').click();
  await expectScreen(page, 'GrindPolish');
  await tab(page, 'HOME').click(); // tapping the current tab pops to its root
  await expectScreen(page, 'Home');
});

test('push and back, from the title bar and from the system back', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.getByRole('button', { name: '+ CHECK-IN' }).click();
  await expectScreen(page, 'CheckIn');
  await expect(tab(page, 'HOME')).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Back' }).click();
  await expectScreen(page, 'Home');

  await page.getByRole('button', { name: 'Mount' }).first().click();
  await expectScreen(page, 'Mount');
  await page.goBack(); // Android back / browser back
  await expectScreen(page, 'Home');

  await tab(page, 'SETUP').click();
  await page.getByRole('button', { name: /Settings/ }).click();
  await expectScreen(page, 'Settings');
  await page.goBack();
  await expectScreen(page, 'Setup');
  await page.goBack(); // root of another tab goes Home
  await expectScreen(page, 'Home');
});

test('full-screen tasks hide the tab bar and FAB', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.getByRole('button', { name: 'Scan a chip barcode' }).click();
  await expectScreen(page, 'Scan');
  await expect(page.locator('.tabbar')).toHaveCount(0);
  await expect(page.locator('.fab')).toHaveCount(0);
  await expect(page.locator('.body')).toHaveClass(/\bnt\b/);
  await page.getByRole('button', { name: 'Close' }).click();
  await expectScreen(page, 'Home');
  await expect(page.locator('.tabbar')).toBeVisible();
});

test('no uppercased µ anywhere in the shell or the gallery', async ({ page }) => {
  await openApp(page, '?demo=1');
  await expectNoUppercaseMu(page);
  await page.goto('/?gallery=1');
  await expect(page.getByRole('heading', { name: 'Gallery' })).toBeVisible();
  await expectNoUppercaseMu(page);
  await page.getByRole('button', { name: 'OPEN SHEET' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectNoUppercaseMu(page);
});

test('the helper catches an uppercased µm', async ({ page }) => {
  await openApp(page, '?demo=1');
  await page.evaluate(() => {
    const el = document.createElement('div');
    el.style.textTransform = 'uppercase';
    el.textContent = 'distance (µm)';
    document.body.append(el);
  });
  await expect(expectNoUppercaseMu(page)).rejects.toThrow(/uppercased/);
});

test('reduced motion turns every animation off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openApp(page, '?demo=1');
  await expect(page.locator('.app')).toHaveClass(/\bnomotion\b/);
  await expect(page.locator('.sweep')).toBeHidden();
  const anim = await page.locator('.panel').first().evaluate((el) => getComputedStyle(el).animationName);
  expect(anim).toBe('none');
});

test('the Motion setting turns animation off without the OS asking', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openApp(page, '?demo=1');
  await expect(page.locator('.app')).not.toHaveClass(/\bnomotion\b/);
  await tab(page, 'SETUP').click();
  await page.getByRole('button', { name: /Settings/ }).click();
  await page.getByRole('switch', { name: /Motion/ }).click();
  await expect(page.locator('.app')).toHaveClass(/\bnomotion\b/);
});

test('sheet opens over a scrim and closes with Back', async ({ page }) => {
  await page.goto('/?gallery=1');
  await page.getByRole('button', { name: 'OPEN SHEET' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('.scrim')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('save button sweeps, then runs onDone once', async ({ page }) => {
  await page.goto('/?gallery=1');
  const save = page.getByRole('button', { name: 'SAVE PASS' });
  await save.click();
  await save.click(); // a double tap must not save twice
  await expect(page.getByRole('status')).toHaveText('Saved after the sweep');
});

// Visual evidence for the reviewer. Writes outside the repo only when EVIDENCE_DIR is set.
test('screenshots', async ({ page }) => {
  const dir = process.env.EVIDENCE_DIR;
  test.skip(!dir, 'set EVIDENCE_DIR to write screenshots');
  await openApp(page, '?demo=1');
  await expectScreen(page, 'Home');
  await page.screenshot({ path: join(dir!, 'shell-home.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Scan a chip barcode' }).click();
  await page.screenshot({ path: join(dir!, 'shell-fullscreen-scan.png'), animations: 'disabled' });

  await page.goto('/?gallery=1');
  const body = page.locator('.body');
  const pages = await body.evaluate((el) => Math.ceil(el.scrollHeight / el.clientHeight));
  for (let i = 0; i < pages; i++) {
    await body.evaluate((el, i) => el.scrollTo(0, i * el.clientHeight), i);
    await page.screenshot({ path: join(dir!, `gallery-${String(i + 1).padStart(2, '0')}.png`), animations: 'disabled' });
  }
  await page.getByRole('button', { name: 'OPEN SHEET' }).click();
  await page.screenshot({ path: join(dir!, 'gallery-sheet.png'), animations: 'disabled' });
});
