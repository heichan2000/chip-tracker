#!/usr/bin/env node
// Builds release APKs into out/android/.
//
//   node scripts/build-android.mjs            phone (arm64) and emulator (x86_64)
//   node scripts/build-android.mjs phone      arm64 only, for the real phone
//   node scripts/build-android.mjs emulator   x86_64 only
//
// Release builds are signed when the keystore properties file exists (see
// src-tauri/gen/android/app/build.gradle.kts); otherwise they come out unsigned.
//
// Windows without Developer Mode cannot create the symlink `tauri android build`
// puts in jniLibs. When that is the only failure, this script copies the library
// instead and runs the same Gradle task the CLI would have run.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const tauriDir = join(root, 'src-tauri');
const androidDir = join(tauriDir, 'gen', 'android');
const isWindows = process.platform === 'win32';

const TARGETS = {
  phone: { target: 'aarch64', arch: 'arm64', abi: 'arm64-v8a', triple: 'aarch64-linux-android' },
  emulator: { target: 'x86_64', arch: 'x86_64', abi: 'x86_64', triple: 'x86_64-linux-android' },
};

const wanted = process.argv.slice(2);
for (const w of wanted) {
  if (!(w in TARGETS)) {
    console.error(`unknown target "${w}"; use ${Object.keys(TARGETS).join(' or ')}`);
    process.exit(2);
  }
}
const names = wanted.length ? wanted : Object.keys(TARGETS);

const env = { ...process.env };
env.ANDROID_HOME ??= isWindows ? join(env.LOCALAPPDATA ?? '', 'Android', 'Sdk') : join(env.HOME ?? '', 'Android', 'Sdk');
if (!env.NDK_HOME) {
  const ndkRoot = join(env.ANDROID_HOME, 'ndk');
  const versions = existsSync(ndkRoot) ? readdirSync(ndkRoot).sort() : [];
  if (versions.length) env.NDK_HOME = join(ndkRoot, versions.at(-1));
}

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, { env, stdio: opts.capture ? ['inherit', 'pipe', 'pipe'] : 'inherit', shell: isWindows, ...opts });
  if (opts.capture) {
    process.stdout.write(res.stdout ?? '');
    process.stderr.write(res.stderr ?? '');
  }
  return { status: res.status, output: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const version = JSON.parse(readFileSync(join(tauriDir, 'tauri.conf.json'), 'utf8')).version;

function writeConfigAsset() {
  // The Kotlin PluginManager reads only `plugins` from this asset.
  const conf = JSON.parse(readFileSync(join(tauriDir, 'tauri.conf.json'), 'utf8'));
  delete conf.$schema;
  conf.plugins ??= {};
  const dir = join(androidDir, 'app', 'src', 'main', 'assets');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'tauri.conf.json'), JSON.stringify(conf));
}

function buildOne(name) {
  const t = TARGETS[name];
  const apkDir = join(androidDir, 'app', 'build', 'outputs', 'apk', t.arch, 'release');
  rmSync(apkDir, { recursive: true, force: true });
  const cli = run('npx', ['tauri', 'android', 'build', '--ci', '--apk', '--split-per-abi', '--target', t.target], { capture: true, cwd: root });
  if (cli.status !== 0) {
    if (!/symbolic link is not allowed/i.test(cli.output)) {
      throw new Error(`tauri android build failed for ${name}`);
    }
    console.log('\n[build-android] symlink not permitted; copying the library and running Gradle directly');
    const so = join(tauriDir, 'target', t.triple, 'release', 'libchip_tracker_lib.so');
    const jni = join(androidDir, 'app', 'src', 'main', 'jniLibs', t.abi);
    mkdirSync(jni, { recursive: true });
    copyFileSync(so, join(jni, 'libchip_tracker_lib.so'));
    writeConfigAsset();
    const gradlew = join(androidDir, isWindows ? 'gradlew.bat' : 'gradlew');
    const g = run(gradlew, [`assemble${cap(t.arch)}Release`, '-x', `rustBuild${cap(t.arch)}Release`, '--warn'], { cwd: androidDir });
    if (g.status !== 0) throw new Error(`gradle failed for ${name}`);
  }

  const signed = join(apkDir, `app-${t.arch}-release.apk`);
  const unsigned = join(apkDir, `app-${t.arch}-release-unsigned.apk`);
  const apk = existsSync(signed) ? signed : unsigned;
  if (!existsSync(apk)) throw new Error(`no APK in ${apkDir}`);
  const outDir = join(root, 'out', 'android');
  mkdirSync(outDir, { recursive: true });
  const dest = join(outDir, `chip-tracker-${version}-${name}-${t.abi}${apk === unsigned ? '-unsigned' : ''}.apk`);
  copyFileSync(apk, dest);
  return dest;
}

const built = names.map(buildOne);
console.log('\n[build-android] done:');
for (const p of built) console.log(`  ${p}`);
