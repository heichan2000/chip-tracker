// Builds the laptop v1 mockup page.
//   node design/2026-11-24-laptop-v1/src/build.mjs
// Writes index.html (fonts linked from ../2026-11-23-phone-v1/fonts/) and index.standalone.html
// (fonts inlined as base64), then lints both: no colour literal outside the :root token block,
// no rounded corners, no external URLs, no off-glossary words.
// The sync mockups (design/2026-11-28-sync-v1) reuse writeSite() with their own boards and CSS.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BOARDS } from './boards.mjs';

const here = new URL('../', import.meta.url);
const repo = new URL('../../', here);
const phoneFonts = new URL('2026-11-23-phone-v1/fonts/', new URL('../', here));

// ---- tokens.json -> :root (same names as scripts/build-tokens.mjs, so classes map 1:1 to the app) ----
function tokensRoot() {
  const src = JSON.parse(readFileSync(new URL('design/tokens.json', repo), 'utf8'));
  const out = [];
  const add = (name, value) => out.push(`  --${name}: ${value};`);
  for (const t of src.color.tokens) add(t.name, t.value.dark);
  add('font-display', src.type.families.display);
  add('font-mono', src.type.families.mono);
  for (const g of src.type.groups) {
    const fam = g.family === 'display' ? 'var(--font-display)' : 'var(--font-mono)';
    for (const s of g.styles) {
      add(`font-${s.name}`, `${s.fontWeight} ${s.fontSize}/${s.lineHeight} ${fam}`);
      add(`tracking-${s.name}`, s.letterSpacing ?? 'normal');
    }
  }
  for (const fam of ['spacing', 'radius', 'cut', 'size', 'motion']) for (const t of src[fam].tokens) add(t.name, t.value);
  for (const t of src.shadow.tokens) add(`shadow-${t.name}`, t.value);
  return `/* tokens: generated from design/tokens.json */\n:root {\n${out.join('\n')}\n}`;
}

const FONTS = [
  ['Chakra Petch', 500, 'chakra-petch-latin-500-normal.woff2'],
  ['Chakra Petch', 600, 'chakra-petch-latin-600-normal.woff2'],
  ['Chakra Petch', 700, 'chakra-petch-latin-700-normal.woff2'],
  ['IBM Plex Mono', 400, 'ibm-plex-mono-latin-400-normal.woff2'],
  ['IBM Plex Mono', 500, 'ibm-plex-mono-latin-500-normal.woff2'],
  ['IBM Plex Mono', 600, 'ibm-plex-mono-latin-600-normal.woff2'],
];
const fontFaces = (inline) => FONTS.map(([fam, w, file]) => {
  const url = inline ? `data:font/woff2;base64,${readFileSync(new URL(file, phoneFonts)).toString('base64')}` : `../2026-11-23-phone-v1/fonts/${file}`;
  return `@font-face{font-family:'${fam}';font-weight:${w};font-display:block;src:url(${url}) format('woff2')}`;
}).join('\n');

export const laptopCss = readFileSync(new URL('src/laptop.css', here), 'utf8');

const SCALE_JS = `
(function(){
  var q = new URLSearchParams(location.search).get('board');
  if (q) { document.body.classList.add('single'); var b = document.getElementById('b' + q); if (b) b.classList.add('show'); return; }
  function fit(){ document.querySelectorAll('.stage:not(.fixed)').forEach(function(s){ var k = s.clientWidth / 1366; var f = s.querySelector('.frame'); f.style.transform = 'scale(' + k + ')'; s.style.height = (768 * k) + 'px'; }); }
  addEventListener('resize', fit); fit();
})();`;

/** A board is 1366 × 768 and scaled to the page, unless it sets `size` (the phone): then it shows at actual size. */
function page({ boards, css, title, heading, intro }, inline) {
  const toc = boards.map((b) => `<a href="#b${b.id}"><b>${b.id}</b>${b.title}</a>`).join('');
  const list = (label, items) => (items?.length ? `<span class="lb" style="margin-top:10px">${label}</span><ul>${items.map((k) => `<li>${k}</li>`).join('')}</ul>` : '');
  const sections = boards.map((b) => `
<section class="board" id="b${b.id}">
  <header class="board-h"><span class="bn">${b.id}</span><h2>${b.title}</h2><span class="tag">${b.size ? `${b.size[0]} × ${b.size[1]} · actual size` : '1366 × 768 · scaled to fit'}</span></header>
  <div class="stage${b.size ? ' fixed' : ''}"><div class="frame">${b.html}</div></div>
  <div class="note"><div>${b.note.what}</div><div><div class="repl"><span class="lb">${b.note.sideLabel ?? 'Replaces on the phone'}</span>${b.note.replaces}</div>${list('Keyboard', b.note.keys)}${list('Engine gaps', b.note.gaps)}</div></div>
</section>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
${fontFaces(inline)}
${tokensRoot()}
${css}
</style></head>
<body>
<div class="page-hz"></div>
<div class="page">
  <header class="page-h"><div><h1>${heading}</h1><p>${intro}</p></div><span class="tag">Sample data · for review</span></header>
  <nav class="toc">${toc}</nav>
  ${sections}
</div>
<script>${SCALE_JS}</script>
</body></html>`;
}

// ---- lint the output ----
function lint(name, html) {
  const errors = [];
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n') + '\n' + [...html.matchAll(/style="([^"]*)"/g)].map((m) => m[1]).join('\n');
  const outsideRoot = styles.replace(/\/\* tokens: generated[\s\S]*?\n\}/, '').replace(/@font-face\{[^}]*\}/g, '');
  for (const m of outsideRoot.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g)) errors.push(`colour literal outside :root: ${m[0]}`);
  for (const m of styles.matchAll(/border-radius\s*:\s*([^;}"]+)/g)) if (!/^(0|var\(--radius-0\))$/.test(m[1].trim())) errors.push(`rounded corner: ${m[0]}`);
  for (const m of html.matchAll(/(?:src|href)=["'](https?:)?\/\/[^"']+/g)) errors.push(`external URL: ${m[0]}`);
  if (/url\(\s*["']?https?:/.test(styles)) errors.push('external url() in CSS');
  const text = html.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>|<[^>]+>/g, ' ');
  for (const w of ['Intake', 'Floor', 'Scrap', 'LDPN2', 'Passed out', 'Log in MES', 'Distance above square']) if (text.includes(w)) errors.push(`off-glossary word: ${w}`);
  if (errors.length) { console.error(`${name}: ${errors.length} lint errors\n  ` + errors.join('\n  ')); process.exitCode = 1; }
  else console.log(`${name}: lint ok (${(html.length / 1024).toFixed(0)} KB)`);
}

/** Writes index.html and index.standalone.html into `dir` and lints both. */
export function writeSite(dir, site) {
  for (const [file, inline] of [['index.html', false], ['index.standalone.html', true]]) {
    const html = page(site, inline);
    writeFileSync(new URL(file, dir), html);
    lint(file, html);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeSite(here, {
    boards: BOARDS,
    css: laptopCss,
    title: 'Laptop layout v1',
    heading: 'Chip Tracker · laptop v1',
    intro: `Mockups for the shared Windows laptops at the microscope desk: keyboard, mouse and a USB barcode scanner. ${BOARDS.length} boards at 1366 × 768, each scaled to the page width. All data is synthetic, from the phone sample dataset; chip IDs are shown in a long synthetic form to prove long IDs fit. Nothing here is built yet.`,
  });
}
