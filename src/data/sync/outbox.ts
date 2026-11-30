/**
 * Design section 8, step 8: a database that logged before sync copies every synced row into the outbox,
 * parents first, so its first file holds everything it has logged. Idempotent: it runs once per database,
 * marked in app_meta, in one transaction; a crash before the commit leaves nothing and it runs again.
 */
import type { SqlTransport, Statement } from '../transport';
import { lineOf } from './capture';
import { TABLE_ORDER } from './registry';

export const SEEDED = 'sync.outbox_seeded';

/** A field_values row that only caches a correction (its first value was blank) is not a fact. */
export const isCacheOnlyValue = (r: Record<string, unknown>) => r['first_num'] == null && r['first_text'] == null && r['first_ref'] == null;

export async function ensureOutboxSeeded(t: SqlTransport): Promise<number> {
  if ((await t.query('SELECT value FROM app_meta WHERE key = ?', [SEEDED])).length) return 0;
  const statements: Statement[] = [{ sql: 'DELETE FROM sync_outbox' }];
  const tables = new Set((await t.query("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => String(r['name'])));
  for (const tbl of TABLE_ORDER.filter((x) => tables.has(x))) {
    const order = tbl === 'field_values' ? 'record_id, field_def_id' : 'rowid';
    for (const r of await t.query(`SELECT * FROM ${tbl} ORDER BY ${order}`)) {
      if (tbl === 'field_values' && isCacheOnlyValue(r)) continue;
      statements.push({ sql: 'INSERT INTO sync_outbox (tbl, line, hlc) VALUES (?, ?, ?)', params: [tbl, lineOf(tbl, r), Number(r['hlc'] ?? 0)] });
    }
  }
  statements.push({ sql: "INSERT INTO app_meta (key, value) VALUES (?, '1')", params: [SEEDED] });
  await t.tx(statements);
  return statements.length - 2;
}
