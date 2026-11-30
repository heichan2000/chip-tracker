// Screenshots every sync board (laptop boards at 1366×768, the phone board at 390×844) with the laptop v1 render checks.
//   node design/2026-11-28-sync-v1/src/build.mjs && node design/2026-11-28-sync-v1/src/shoot.mjs
import { shootBoards } from '../../2026-11-24-laptop-v1/src/shoot.mjs';
import { BOARDS } from './boards.mjs';

if (await shootBoards(new URL('../', import.meta.url), BOARDS, [[1366, 768, 'screenshots/']])) process.exitCode = 1;
