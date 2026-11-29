/**
 * Databases logged by the v2 app (commit 2952ef1, before sync), for migration 003's tests. Made once by
 * running the v2 data layer's own commands (see README.md); synthetic data only (rule 5).
 */
import { readFileSync } from 'node:fs';
import { MIGRATIONS, migrate } from '../../migrations';
import { createSqlJsTransport, type SqlJsTransport } from '../../sqljs-transport';
import { testNative } from '../../test-helpers';
import type { SqlValue, Statement } from '../../transport';

interface Dump {
  userVersion: number;
  tables: { name: string; rowid: boolean; columns: string[]; rows: SqlValue[][] }[];
}

export type Fixture = 'v2-sample' | 'v2-list-three-times' | 'v2-clock-back' | 'v2-twins-and-delete' | 'v2-laptop-a' | 'v2-laptop-b' | 'v2-laptop-c' | 'v2-typed-reasons';

/**
 * A v2 database with the fixture's rows at their rowids. `asV1Phone`: the phone as it is after migration 002
 * ran on its v1 database: no operators, every operator_id NULL.
 */
export async function loadFixture(name: Fixture, opts: { asV1Phone?: boolean } = {}): Promise<SqlJsTransport> {
  const dump = JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8')) as Dump;
  const t = await createSqlJsTransport();
  await migrate(t, testNative(), MIGRATIONS.filter((m) => m.version <= dump.userVersion));
  const statements: Statement[] = [{ sql: 'PRAGMA defer_foreign_keys = ON' }];
  for (const tbl of dump.tables) {
    const cols = tbl.rowid ? ['rowid', ...tbl.columns] : tbl.columns;
    for (const row of tbl.rows) statements.push({ sql: `INSERT INTO ${tbl.name} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, params: row });
  }
  if (opts.asV1Phone) {
    for (const tbl of dump.tables) if (tbl.columns.includes('operator_id')) statements.push({ sql: `UPDATE ${tbl.name} SET operator_id = NULL` });
    statements.push({ sql: 'DELETE FROM operators' }, { sql: "DELETE FROM app_meta WHERE key = 'operator_id'" });
  }
  await t.tx(statements);
  return t;
}
