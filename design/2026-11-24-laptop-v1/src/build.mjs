// Builds the laptop v1 mockup page.
//   node design/2026-11-24-laptop-v1/src/build.mjs
// Writes index.html (fonts linked from ../2026-11-23-phone-v1/fonts/) and index.standalone.html
// (fonts inlined as base64), then lints both: no colour literal outside the :root token block,
// no rounded corners, no external URLs, no off-glossary words.
import { readFileSync, writeFileSync } from 'node:fs';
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

const css = readFileSync(new URL('src/laptop.css', here), 'utf8');

const SCALE_JS = `
(function(){
  var q = new URLSearchParams(location.search).get('board');
  if (q) { document.body.classList.add('single'); var b = document.getElementById('b' + q); if (b) b.classList.add('show'); return; }
  function fit(){ document.querySelectorAll('.stage').forEach(function(s){ var k = s.clientWidth / 1366; var f = s.querySelector('.frame'); f.style.transform = 'scale(' + k + ')'; s.style.height = (768 * k) + 'px'; }); }
  addEventListener('resize', fit); fit();
})();`;

function page(inline) {
  const toc = BOARDS.map((b) => `<a href="#b${b.id}"><b>${b.id}</b>${b.title}</a>`).join('');
  const boards = BOARDS.map((b) => `
<section class="board" id="b${b.id}">
  <header class="board-h"><span class="bn">${b.id}</span><h2>${b.title}</h2><span class="tag">1366 × 768 · scaled to fit</span></header>
  <div class="stage"><div class="frame">${b.html}</div></div>
  <div class="note"><div>${b.note.what}</div><div><div class="repl"><span class="lb">Replaces on the phone</span>${b.note.replaces}</div>${b.note.keys?.length ? `<span class="lb" style="margin-top:10px">Keyboard</span><ul>${b.note.keys.map((k) => `<li>${k}</li>`).join('')}</ul>` : ''}</div></div>
</section>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Laptop layout v1</title>
<style>
${fontFaces(inline)}
${tokensRoot()}
${css}
</style></head>
<body>
<div class="page-hz"></div>
<div class="page">
  <header class="page-h"><div><h1>Chip Tracker · laptop v1</h1><p>Mockups for the shared Windows laptops at the microscope desk: keyboard, mouse and a USB barcode scanner. ${BOARDS.length} boards at 1366 × 768, each scaled to the page width. All data is synthetic, from the phone sample dataset; chip IDs are shown in a long synthetic form to prove long IDs fit. Nothing here is built yet.</p></div><span class="tag">Sample data · for review</span></header>
  <nav class="toc">${toc}</nav>
  ${boards}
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

for (const [file, inline] of [['index.html', false], ['index.standalone.html', true]]) {
  const html = page(inline);
  writeFileSync(new URL(file, here), html);
  lint(file, html);
}
