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

/**
 * Every visible status tag (`.res`) has text at WCAG AA contrast (4.5:1) against its own fill, read
 * from the computed colours. Returns the tones it checked, so a caller can make sure it saw them all.
 */
export async function expectStatusTagsReadable(page: Page): Promise<string[]> {
  const tags = await page.locator('.res').evaluateAll((els) => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const lum = (c: number[]) => {
      const ch = (i: number) => {
        const v = (c[i] ?? 0) / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * ch(0) + 0.7152 * ch(1) + 0.0722 * ch(2);
    };
    return els
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => {
        const s = getComputedStyle(el);
        const bg = rgb(s.backgroundColor);
        const fgL = lum(rgb(s.color));
        const bgL = lum(bg);
        const ratio = (Math.max(fgL, bgL) + 0.05) / (Math.min(fgL, bgL) + 0.05);
        return { text: el.textContent ?? '', tone: [...el.classList].filter((c) => c !== 'res').join(' '), opaque: bg.length === 3 || bg[3] === 1, ratio };
      });
  });
  const bad = tags.filter((t) => !t.opaque || t.ratio < 4.5).map((t) => `${t.text} (${t.tone}): ${t.opaque ? `${t.ratio.toFixed(2)}:1` : 'see-through fill'}`);
  expect(bad, bad.join('\n')).toEqual([]);
  return [...new Set(tags.map((t) => t.tone))].sort();
}
