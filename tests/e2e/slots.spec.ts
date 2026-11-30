import { expect, test, type Locator, type Page } from '@playwright/test';
import { join } from 'node:path';
import { expectScreen, openApp } from './helpers';

/** Long chip IDs stay inside their slot cell and show their end; the full ID stays in the label. */

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name });

async function checkIn(page: Page, codes: string[], type?: string) {
  await tab(page, 'HOME').click();
  await button(page, '+ CHECK-IN').click();
  await expectScreen(page, 'CheckIn');
  if (type) await page.getByRole('radiogroup', { name: 'Chip type' }).getByRole('radio', { name: type }).click();
  const barcode = page.getByRole('textbox', { name: 'Chip barcode' });
  for (const [i, code] of codes.entries()) {
    await barcode.fill(code);
    await barcode.press('Enter');
    await button(page, /^SAVE · NEXT CHIP|^SAVED/).click();
    await expect(page.getByRole('heading', { name: `This session · ${i + 1}` })).toBeVisible();
  }
}

/** Every slot cell's text stays inside the cell: nothing spills into a neighbour. */
async function expectNoOverflow(slots: Locator) {
  const spills = await slots.evaluateAll((cells) =>
    cells.flatMap((cell) => {
      const box = cell.getBoundingClientRect();
      return [...cell.querySelectorAll('span')]
        .filter((s) => s.scrollWidth > s.clientWidth + 1 || s.getBoundingClientRect().right > box.right + 0.5)
        .map((s) => `${cell.getAttribute('aria-label')}: "${s.textContent}"`);
    }),
  );
  expect(spills).toEqual([]);
}

test('Mount and Fixture run: a 21-character chip ID shows its end inside the cell', async ({ page }) => {
  await openApp(page);
  await button(page, 'CREATE FIRST CHIP TYPE').click();
  await button(page, 'Create LPDN2 from its template').click();
  await expectScreen(page, 'Home');
  const codes = ['LPDN2-W24A-118-0047-R', 'LPDN2-W24A-118-0048-R', 'LPDN2-W24A-118-0049-R'];
  await checkIn(page, codes);

  await tab(page, 'HOME').click();
  await button(page, /^Mount: /).click();
  await expectScreen(page, 'Mount');
  for (const c of codes) await button(page, `Place ${c}`).click();
  const slots = page.locator('.slots .slot');
  await expect(slots.nth(0)).toHaveAccessibleName('Slot 1, LPDN2-W24A-118-0047-R');
  await expect(slots.nth(0).locator('.v')).toHaveText('…18-0047-R');
  await expect(slots.nth(1).locator('.v')).toHaveText('…18-0048-R');
  await expectNoOverflow(slots);
  await slots.nth(0).click();
  await expect(page.getByText('Slot 1 · LPDN2-W24A-118-0047-R')).toBeVisible();
  const dir = process.env.EVIDENCE_DIR;
  if (dir) await page.screenshot({ path: join(dir, 'F5-mount-long-ids-390x844.png'), animations: 'disabled' });

  await button(page, /^START RUN/).click();
  await expectScreen(page, 'FixtureRun');
  const run = page.locator('.slots .slot');
  await expect(run.nth(0)).toHaveAccessibleName(/^Slot 1, LPDN2-W24A-118-0047-R/);
  await expect(run.nth(0).locator('.c')).toHaveText('…18-0047-R');
  await expectNoOverflow(run);
  if (dir) await page.screenshot({ path: join(dir, 'F5-fixture-run-long-ids-390x844.png'), animations: 'disabled' });
});

test('16-slot fixtures (4 columns) keep long IDs inside their cells too', async ({ page }) => {
  await openApp(page);
  await button(page, 'CREATE FIRST CHIP TYPE').click();
  await button(page, 'Create Iceman from its template').click();
  await expectScreen(page, 'Home');
  const codes = ['ICEMAN-W24A-118-0047-R', 'ICEMAN-W24A-118-0048-R'];
  await checkIn(page, codes);
  await tab(page, 'HOME').click();
  await button(page, /^Mount: /).click();
  for (const c of codes) await button(page, `Place ${c}`).click();
  const slots = page.locator('.slots .slot');
  await expect(slots.nth(0).locator('.v')).toHaveText('…047-R');
  await expectNoOverflow(slots);
  const dir = process.env.EVIDENCE_DIR;
  if (dir) await page.screenshot({ path: join(dir, 'F5-mount-16-slots-390x844.png'), animations: 'disabled' });
  await button(page, /^START RUN/).click();
  await expectScreen(page, 'FixtureRun');
  await expectNoOverflow(page.locator('.slots .slot'));
});
