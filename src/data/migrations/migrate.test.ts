import { describe, expect, it, vi } from 'vitest';
import { createSqlJsTransport } from '../sqljs-transport';
import { MIGRATIONS, SCHEMA_VERSION, migrate, userVersion } from './index';

const native = () => ({ snapshot: vi.fn(async (reason: string) => ({ name: `x-${reason}.db`, reason, createdAt: '', bytes: 0, integrityOk: true })) });

describe('migrations', () => {
  it('creates the schema on an empty database without a snapshot', async () => {
    const t = await createSqlJsTransport();
    const n = native();
    const r = await migrate(t, n);
    expect(r).toEqual({ from: 0, to: SCHEMA_VERSION, snapshot: null });
    expect(n.snapshot).not.toHaveBeenCalled();
    const tables = (await t.query("SELECT name FROM sqlite_master WHERE type = 'table'")).map((x) => x['name']);
    expect(tables).toEqual(expect.arrayContaining(['chips', 'records', 'field_values', 'value_edits', 'chip_events', 'runs', 'run_slots']));
  });

  it('every migration string is exactly one statement', () => {
    for (const m of MIGRATIONS) for (const s of m.statements) expect(s.trim().replace(/;$/, '')).not.toMatch(/;/);
  });

  it('snapshots before migrating a database that has data, and keeps logged values', async () => {
    const t = await createSqlJsTransport();
    await migrate(t, native());
    await t.tx([{ sql: "INSERT INTO app_meta (key, value) VALUES ('keep', 'me')" }]);
    const next = [...MIGRATIONS, { version: SCHEMA_VERSION + 1, name: 'test', statements: ['CREATE TABLE extra (id TEXT)'] }];
    const n = native();
    const r = await migrate(t, n, next);
    expect(n.snapshot).toHaveBeenCalledWith('pre-migration');
    expect(r.from).toBe(SCHEMA_VERSION);
    expect(await userVersion(t)).toBe(SCHEMA_VERSION + 1);
    expect(await t.query("SELECT value FROM app_meta WHERE key = 'keep'")).toEqual([{ value: 'me' }]);
  });

  it('is idempotent: a second run does nothing', async () => {
    const t = await createSqlJsTransport();
    await migrate(t, native());
    const n = native();
    expect(await migrate(t, n)).toEqual({ from: SCHEMA_VERSION, to: SCHEMA_VERSION, snapshot: null });
    expect(n.snapshot).not.toHaveBeenCalled();
  });
});
