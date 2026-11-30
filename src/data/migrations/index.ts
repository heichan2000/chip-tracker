import type { Native, SnapshotInfo } from '../../platform/native';
import { ensureOutboxSeeded } from '../sync/outbox';
import type { SqlTransport, Statement } from '../transport';
import { migration001 } from './001-init';
import { migration002 } from './002-operators';
import { migration003 } from './003-sync';
import { migration004 } from './004-devices';
import { planMigration003, type RekeyReport } from './003-rekey';

export interface Migration {
  version: number;
  name: string;
  statements: string[];
  /** Planned from the rows before the transaction starts (TypeScript computes ids and backfills); runs after `statements`. */
  prepare?: (t: SqlTransport) => Promise<{ statements: Statement[]; report: RekeyReport }>;
}

/** Append only. A migration never drops or rewrites logged values. */
export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'init', statements: migration001 },
  { version: 2, name: 'operators', statements: migration002 },
  { version: 3, name: 'sync', statements: migration003, prepare: planMigration003 },
  { version: 4, name: 'devices', statements: migration004 },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

export interface MigrateResult {
  from: number;
  to: number;
  snapshot: SnapshotInfo | null;
  /** What the re-key of migration 003 did, when it ran. */
  rekey?: RekeyReport;
}

/**
 * Brings the database to the latest schema, keyed by PRAGMA user_version.
 * A database that already holds data (user_version > 0) is snapshotted first.
 * Each migration and its user_version bump run in one transaction, then the database is checked.
 */
export async function migrate(transport: SqlTransport, native: Pick<Native, 'snapshot'>, migrations = MIGRATIONS): Promise<MigrateResult> {
  const from = await userVersion(transport);
  const pending = migrations.filter((m) => m.version > from).sort((a, b) => a.version - b.version);
  if (pending.length === 0) {
    if (from >= 3) await ensureOutboxSeeded(transport);
    return { from, to: from, snapshot: null };
  }
  const snapshot = from > 0 ? await native.snapshot('pre-migration') : null;
  let rekey: RekeyReport | undefined;
  for (const m of pending) {
    const planned = m.prepare ? await m.prepare(transport) : null;
    if (planned && from > 0) rekey = planned.report;
    await transport.tx([...m.statements.map((sql) => ({ sql })), ...(planned?.statements ?? []), { sql: `PRAGMA user_version = ${m.version}` }]);
    await checkDatabase(transport, m, snapshot);
  }
  const to = pending[pending.length - 1]!.version;
  if (to >= 3) await ensureOutboxSeeded(transport);
  return { from, to, snapshot, ...(rekey ? { rekey } : {}) };
}

/** Deferred foreign keys are checked at commit; this checks the file and every reference once more. */
async function checkDatabase(t: SqlTransport, m: Migration, snapshot: SnapshotInfo | null): Promise<void> {
  const integrity = (await t.query('PRAGMA integrity_check'))[0]?.['integrity_check'];
  const fk = await t.query('PRAGMA foreign_key_check');
  if (integrity !== 'ok' || fk.length) {
    throw new Error(`migration ${m.version} (${m.name}) left a damaged database: integrity ${String(integrity)}, ${fk.length} broken references. Restore ${snapshot?.name ?? 'the last snapshot'}.`);
  }
}

export async function userVersion(transport: SqlTransport): Promise<number> {
  const rows = await transport.query('PRAGMA user_version');
  const v = rows[0]?.['user_version'];
  return typeof v === 'number' ? v : 0;
}
