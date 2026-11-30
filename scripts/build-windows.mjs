#!/usr/bin/env node
// Builds the Windows installers into out/windows/.
//
//   node scripts/build-windows.mjs
//
// Produces both, unsigned:
//   chip-tracker-<version>-x64-setup.exe   NSIS, per-user (no admin), installs to %LOCALAPPDATA%\Chip Tracker
//   chip-tracker-<version>-x64.msi         WiX, per-machine, for IT to deploy
//
// The first run downloads NSIS and WiX into %LOCALAPPDATA%\tauri. WiX needs the
// VBScript Windows feature.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

if (process.platform !== 'win32') {
  console.error('build-windows: run this on Windows');
  process.exit(2);
}

const root = resolve(import.meta.dirname, '..');
const tauriDir = join(root, 'src-tauri');
const triple = 'x86_64-pc-windows-msvc';
const version = JSON.parse(readFileSync(join(tauriDir, 'tauri.conf.json'), 'utf8')).version;
const bundleDir = join(tauriDir, 'target', triple, 'release', 'bundle');

rmSync(bundleDir, { recursive: true, force: true });
const cmd = `npx tauri build --ci --target ${triple} --bundles nsis,msi`;
console.log(`> ${cmd}`);
const res = spawnSync(cmd, { cwd: root, stdio: 'inherit', shell: true });
if (res.status !== 0) process.exit(res.status ?? 1);

const outDir = join(root, 'out', 'windows');
mkdirSync(outDir, { recursive: true });
const built = [
  ['nsis', '-setup.exe', `chip-tracker-${version}-x64-setup.exe`],
  ['msi', '.msi', `chip-tracker-${version}-x64.msi`],
].map(([dir, suffix, name]) => {
  const from = join(bundleDir, dir);
  const file = existsSync(from) ? readdirSync(from).find((f) => f.endsWith(suffix)) : undefined;
  if (!file) throw new Error(`no ${suffix} in ${from}`);
  const dest = join(outDir, name);
  copyFileSync(join(from, file), dest);
  return dest;
});

console.log('\n[build-windows] done:');
for (const p of built) console.log(`  ${p}  ${(statSync(p).size / 1048576).toFixed(1)} MB`);
