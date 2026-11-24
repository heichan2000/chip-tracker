import { createTauriNative, createTauriTransport } from './tauri';

export interface SelfTestResult {
  name: string;
  ok: boolean;
  detail: string;
}

// A 2x2 red JPEG, 633 bytes.
const TEST_JPEG_B64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDiqKKK8A/Wz//Z';

const MIN_SQLITE = [3, 51, 2];

function newerThan(version: string, min: number[]): boolean {
  const v = version.split('.').map(Number);
  for (let i = 0; i < min.length; i++) {
    const a = v[i] ?? 0;
    const b = min[i] ?? 0;
    if (a !== b) return a > b;
  }
  return false;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`<img> could not load ${src}`));
    img.src = src;
  });
}

/** Checks the native layer end to end. Settings shows this as "Diagnostics". */
export async function runNativeSelfTest(): Promise<SelfTestResult[]> {
  const sql = createTauriTransport();
  const native = createTauriNative();

  const checks: [string, () => Promise<string>][] = [
    [
      'SQLite version',
      async () => {
        const v = await native.sqliteVersion();
        if (!newerThan(v, MIN_SQLITE)) throw new Error(`${v} is not newer than ${MIN_SQLITE.join('.')}`);
        return v;
      },
    ],
    [
      'Connection settings',
      async () => {
        const [r] = await sql.query(
          'SELECT journal_mode, synchronous, foreign_keys FROM pragma_journal_mode, pragma_synchronous, pragma_foreign_keys',
        );
        const detail = `journal_mode=${r?.journal_mode} synchronous=${r?.synchronous} foreign_keys=${r?.foreign_keys}`;
        if (r?.journal_mode !== 'wal' || r.synchronous !== 2 || r.foreign_keys !== 1) throw new Error(detail);
        return detail;
      },
    ],
    [
      'Atomic write',
      async () => {
        await sql.tx([{ sql: 'CREATE TEMP TABLE IF NOT EXISTS selftest_tx(id INTEGER PRIMARY KEY, v TEXT NOT NULL)' }]);
        await sql.tx([{ sql: 'DELETE FROM selftest_tx' }]);
        let error = '';
        try {
          await sql.tx([
            { sql: 'INSERT INTO selftest_tx(v) VALUES (?)', params: ['a'] },
            { sql: 'INSERT INTO selftest_tx(v) VALUES (?)', params: ['b'] },
            { sql: 'INSERT INTO selftest_tx(v) VALUES (?)', params: [null] },
          ]);
        } catch (e) {
          error = String(e);
        }
        const [r] = await sql.query('SELECT count(*) AS n FROM selftest_tx');
        await sql.tx([{ sql: 'DROP TABLE selftest_tx' }]);
        if (!error) throw new Error('the failing statement did not reject');
        if (r?.n !== 0) throw new Error(`${r?.n} rows survived a failed transaction`);
        return `3rd statement failed, 0 rows kept (${error})`;
      },
    ],
    [
      'Snapshot',
      async () => {
        const s = await native.snapshot('selftest');
        if (!s) throw new Error('snapshot unavailable');
        if (!s.integrityOk) throw new Error(`${s.name} failed integrity_check`);
        const listed = (await native.listSnapshots()).some((x) => x.name === s.name);
        if (!listed) throw new Error(`${s.name} missing from the list`);
        return `${s.name}, ${s.bytes} bytes, integrity ok`;
      },
    ],
    [
      'Photo save',
      async () => {
        const jpeg = Uint8Array.from(atob(TEST_JPEG_B64), (c) => c.charCodeAt(0));
        const saved = await native.savePhoto(jpeg);
        const expected = await sha256Hex(jpeg);
        if (saved.sha256 !== expected) throw new Error(`sha256 ${saved.sha256} != ${expected}`);
        if (saved.bytes !== jpeg.length) throw new Error(`${saved.bytes} bytes saved, expected ${jpeg.length}`);
        const src = await native.photoSrc(saved.relPath);
        const img = await loadImage(src);
        if (img.naturalWidth !== 2) throw new Error(`decoded width ${img.naturalWidth}`);
        return `${saved.relPath} shown via ${src.split('/').slice(0, 3).join('/')}`;
      },
    ],
  ];

  const results: SelfTestResult[] = [];
  for (const [name, check] of checks) {
    try {
      results.push({ name, ok: true, detail: await check() });
    } catch (e) {
      results.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return results;
}
