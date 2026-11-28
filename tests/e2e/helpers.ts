import { expect, type Page } from '@playwright/test';

/**
 * Fails if any µ renders uppercased. CSS uppercase turns µ (U+00B5) into Greek capital Mu (U+039C),
 * so "µm" reads "MM". Every µ text node must sit in an element whose text-transform is not uppercase
 * (wrap it in <Mu>), and no rendered text may contain capital Mu.
 */
export async function expectNoUppercaseMu(page: Page): Promise<void> {
  const problems = await page.evaluate(() => {
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.textContent ?? '';
      if (!/[µμ]/.test(t)) continue;
      const el = n.parentElement;
      if (el && getComputedStyle(el).textTransform === 'uppercase') found.push(`uppercased: "${t.trim()}" in <${el.tagName.toLowerCase()} class="${el.className}">`);
    }
    const rendered = document.body.innerText; // innerText applies text-transform
    const i = rendered.search(/Μ/);
    if (i >= 0) found.push(`renders capital Mu: "…${rendered.slice(Math.max(0, i - 20), i + 20)}…"`);
    return found;
  });
  expect(problems, problems.join('\n')).toEqual([]);
}

/** Waits until the shell shows the given screen. */
export async function expectScreen(page: Page, id: string): Promise<void> {
  await expect(page.locator(`.scr[data-screen="${id}"]`)).toBeVisible();
}

/**
 * Opens the app and waits for the first screen. Boot is async (sql.js wasm + migrations, and on a
 * cold dev server Vite's first dependency pass), so the first screen gets a longer wait.
 */
export async function openApp(page: Page, query = ''): Promise<void> {
  await page.goto(`/${query}`);
  await expect(page.locator('.scr[data-screen]').first()).toBeVisible({ timeout: 30_000 });
  // An empty app asks who is logging first; the demo seed has already picked Mina.
  if (!query.includes('demo')) await pickOperator(page, 'Test operator');
}

/** Answers Who's logging? by typing a name and pressing Enter (adds the name the first time). */
export async function pickOperator(page: Page, name: string): Promise<void> {
  const picker = page.locator('[data-picker="operator"]');
  await expect(picker).toBeVisible();
  await page.locator('#who-name').fill(name);
  await page.keyboard.press('Enter');
  await expect(picker).toBeHidden();
}
