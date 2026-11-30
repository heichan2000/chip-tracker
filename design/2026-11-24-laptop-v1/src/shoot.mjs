// Screenshots every board at 1366×768 (screenshots/) and 1920×1080 (screenshots/1920/), and checks
// each rendered board: fonts loaded, no "µm" turned into a capital Greek mu, no clipped text.
//   node design/2026-11-24-laptop-v1/src/build.mjs && node design/2026-11-24-laptop-v1/src/shoot.mjs
// The sync mockups (design/2026-11-28-sync-v1) reuse shootBoards(). A board with its own `size` (the phone)
// is shot once, at that size.
import { mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { BOARDS } from './boards.mjs';

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export async function shootBoards(here, boards, sizes = [[1366, 768, 'screenshots/'], [1920, 1080, 'screenshots/1920/']]) {
  const page = pathToFileURL(fileURLToPath(new URL('index.html', here))).href;
  const browser = await chromium.launch();
  let problems = 0;
  for (const [i, [w, h, dir]] of sizes.entries()) {
    mkdirSync(fileURLToPath(new URL(dir, here)), { recursive: true });
    const tab = await browser.newPage({ viewport: { width: w, height: h } });
    for (const b of boards) {
      if (b.size && i > 0) continue;
      const [bw, bh] = b.size ?? [w, h];
      await tab.setViewportSize({ width: bw, height: bh });
      await tab.goto(`${page}?board=${b.id}`);
      await tab.evaluate(() => document.fonts.ready);
      const report = await tab.evaluate(() => {
        const f = document.querySelector('.board.show .frame');
        const issues = [];
        const loaded = new Set([...document.fonts].filter((ff) => ff.status === 'loaded').map((ff) => ff.family.replaceAll('"', '').replaceAll("'", '')));
        const fontsOk = ['Chakra Petch', 'IBM Plex Mono'].every((fam) => loaded.has(fam));
        if (!fontsOk) issues.push('fonts not loaded');
        if (f.innerText.includes('Μ')) issues.push('µm rendered as capital mu (MM)');
        for (const el of f.querySelectorAll('*')) {
          const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
          if (!own) continue;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (el.closest('.scrim')) continue;
          const cs = getComputedStyle(el);
          if (cs.overflow !== 'visible' && el.scrollWidth > el.clientWidth + 1) issues.push(`truncated: "${el.textContent.trim().slice(0, 40)}"`);
          const panel = el.closest('.panel, .drawer, .dialog');
          if (panel && !el.closest('.scroll')) {
            const pr = panel.getBoundingClientRect();
            if (r.right > pr.right + 1 || r.bottom > pr.bottom + 1) issues.push(`spills out of its panel: "${el.textContent.trim().slice(0, 40)}"`);
          }
          let inScroll = false; // a .scroll container clips vertically on purpose: the list scrolls
          for (let a = el.parentElement; a && a !== f; a = a.parentElement) {
            const acs = getComputedStyle(a);
            if (acs.overflow === 'visible') continue;
            const ar = a.getBoundingClientRect();
            inScroll ||= a.classList.contains('scroll');
            if ((!inScroll && r.bottom > ar.bottom + 1) || r.right > ar.right + 1) { issues.push(`clipped by .${[...a.classList].join('.') || a.tagName}: "${el.textContent.trim().slice(0, 40)}"`); break; }
          }
        }
        return issues;
      });
      const file = `${dir}${b.id}-${slug(b.title)}.png`;
      await tab.screenshot({ path: fileURLToPath(new URL(file, here)) });
      if (report.length) { problems += report.length; console.log(`${bw}x${bh} ${b.id}: ${report.length} issues\n  ${[...new Set(report)].slice(0, 12).join('\n  ')}`); }
      else console.log(`${bw}x${bh} ${b.id}: ok`);
    }
    await tab.close();
  }
  await browser.close();
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (await shootBoards(new URL('../', import.meta.url), BOARDS)) process.exitCode = 1;
}
