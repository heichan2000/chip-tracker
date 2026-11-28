import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rule 5: a release APK must not let anyone with adb read the app's pages and data through the
 * WebView devtools socket. wry turns WebView debugging on only with debug_assertions or tauri's
 * `devtools` feature, and Android turns it on for a debuggable app. Keep all three off for release.
 * (An emulator on a google_apis image is a userdebug build, which opens the socket for every app;
 * that is the emulator, not the APK.)
 */
const root = join(import.meta.dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('release build keeps WebView devtools off', () => {
  it('tauri is built without the devtools feature and release has no debug assertions', () => {
    const cargo = read('src-tauri/Cargo.toml');
    const tauriLine = cargo.split('\n').find((l) => /^tauri\s*=/.test(l))!;
    expect(tauriLine).toBeDefined();
    expect(tauriLine).not.toMatch(/devtools/);
    expect(cargo).not.toMatch(/devtools/);
    const release = cargo.slice(cargo.indexOf('[profile.release]'));
    expect(release).not.toMatch(/debug-assertions\s*=\s*true/);
  });

  it('the Android release build type and manifest are not debuggable', () => {
    const gradle = read('src-tauri/gen/android/app/build.gradle.kts');
    const release = gradle.slice(gradle.indexOf('getByName("release")'));
    expect(release.slice(0, release.indexOf('\n        }'))).not.toMatch(/isDebuggable\s*=\s*true/);
    expect(read('src-tauri/gen/android/app/src/main/AndroidManifest.xml')).not.toMatch(/android:debuggable="true"/);
  });
});
