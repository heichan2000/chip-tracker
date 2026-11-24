import { describe, expect, it } from 'vitest';
import { createSqlJsTransport } from './sqljs-transport';

describe('sql.js transport', () => {
  it('runs a tx atomically: a failing statement leaves nothing behind', async () => {
    const t = await createSqlJsTransport();
    await t.tx([{ sql: 'CREATE TABLE a (id TEXT PRIMARY KEY, n INTEGER)' }]);
    await expect(
      t.tx([
        { sql: 'INSERT INTO a (id, n) VALUES (?, ?)', params: ['x', 1] },
        { sql: 'INSERT INTO a (id, n) VALUES (?, ?)', params: ['x', 2] },
      ]),
    ).rejects.toThrow();
    expect(await t.query('SELECT * FROM a')).toEqual([]);
  });

  it('enforces foreign keys', async () => {
    const t = await createSqlJsTransport();
    await t.tx([
      { sql: 'CREATE TABLE p (id TEXT PRIMARY KEY)' },
      { sql: 'CREATE TABLE c (id TEXT PRIMARY KEY, p TEXT REFERENCES p(id))' },
    ]);
    await expect(t.tx([{ sql: 'INSERT INTO c (id, p) VALUES (?, ?)', params: ['c1', 'nope'] }])).rejects.toThrow(/FOREIGN KEY/);
  });

  it('returns rows as plain objects with numbers, text and null', async () => {
    const t = await createSqlJsTransport();
    const rows = await t.query("SELECT 1.5 AS a, 'µm' AS b, NULL AS c, ? AS d", [7]);
    expect(rows).toEqual([{ a: 1.5, b: 'µm', c: null, d: 7 }]);
  });
});
