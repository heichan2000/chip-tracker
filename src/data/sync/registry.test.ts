import { describe, expect, it } from 'vitest';
import { migrate } from '../migrations';
import { createSqlJsTransport } from '../sqljs-transport';
import { testNative } from '../test-helpers';
import { LOCAL_TABLES, SYNCED, TABLE_ORDER } from './registry';

async function schema() {
  const t = await createSqlJsTransport();
  await migrate(t, testNative());
  const tables = (await t.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map((r) => String(r['name']));
  const cols = new Map<string, string[]>();
  const fks = new Map<string, { from: string; table: string }[]>();
  for (const name of tables) {
    cols.set(name, (await t.query(`PRAGMA table_info(${name})`)).map((c) => String(c['name'])));
    fks.set(name, (await t.query(`PRAGMA foreign_key_list(${name})`)).map((f) => ({ from: String(f['from']), table: String(f['table']) })));
  }
  return { tables, cols, fks };
}

describe('the sync registry', () => {
  it('names every table of the schema, synced or local, and every synced table exists', async () => {
    const { tables } = await schema();
    expect([...tables].sort()).toEqual([...Object.keys(SYNCED), ...LOCAL_TABLES].sort());
    expect([...TABLE_ORDER].sort()).toEqual(Object.keys(SYNCED).sort());
  });

  it('gives every column of a synced table exactly one role, and names no column the table lacks', async () => {
    const { cols } = await schema();
    for (const [tbl, spec] of Object.entries(SYNCED)) {
      const roles = [...spec.file, ...spec.stamps, ...spec.registers.filter((r) => !r.virtual).map((r) => r.col), ...spec.caches, ...spec.local];
      expect([...roles].sort(), tbl).toEqual([...cols.get(tbl)!].sort());
      for (const p of spec.pk) expect(spec.file, `${tbl} key ${p} is in its file`).toContain(p);
    }
  });

  it('declares every foreign key of a file column or stamp as a parent, so a row never goes in before its parent', async () => {
    const { fks } = await schema();
    for (const [tbl, spec] of Object.entries(SYNCED)) {
      for (const fk of fks.get(tbl)!) {
        if (spec.file.includes(fk.from) || spec.stamps.includes(fk.from)) expect(spec.parents[fk.from], `${tbl}.${fk.from}`).toBe(fk.table);
      }
      for (const [col, parent] of Object.entries(spec.parents)) {
        expect([...spec.file, ...spec.stamps], `${tbl}.${col}`).toContain(col);
        expect(SYNCED[parent], `${tbl}.${col} -> ${parent}`).toBeDefined();
      }
      for (const r of spec.registers) if (r.ref) expect(SYNCED[r.ref], `${tbl}.${r.col}`).toBeDefined();
    }
  });
});
