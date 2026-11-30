// Builds the sync mockup page with the laptop v1 generator.
//   node design/2026-11-28-sync-v1/src/build.mjs && node design/2026-11-28-sync-v1/src/shoot.mjs
import { readFileSync } from 'node:fs';
import { laptopCss, writeSite } from '../../2026-11-24-laptop-v1/src/build.mjs';
import { BOARDS } from './boards.mjs';

const here = new URL('../', import.meta.url);
writeSite(here, {
  boards: BOARDS,
  css: laptopCss + '\n' + readFileSync(new URL('src/sync.css', here), 'utf8'),
  title: 'Sync screens v1',
  heading: 'Chip Tracker · sync screens',
  intro: `Mockups for the sync screens on the shared laptops and Jin's phone, built on the laptop v1 frame. ${BOARDS.length} boards: ${BOARDS.filter((b) => !b.size).length} laptop boards at 1366 × 768 scaled to the page, one phone board at actual size. Every number is computed from synthetic data shaped like the sync engine's own records. A dashed <b>G</b> tag marks a field the engine does not provide yet; the note under each board lists those gaps. Nothing here is built yet.`,
});
