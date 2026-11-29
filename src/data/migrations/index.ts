import type { Native, SnapshotInfo } from '../../platform/native';
import type { SqlTransport } from '../transport';
import { migration001 } from './001-init';
import { migration002 } from './002-operators';
import { migration003 } from './003-sync';

export interface Migration {
  version: number;
  name: string;
  statements: string[];
}

/** Append only. A migration never drops or rewrites logged values. */
export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'init', statements: migration001 },
  { version: 2, name: 'operators', statements: migration002 },
  { version: 3, name: 'sync', statements: migration003 },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

export interface MigrateResult {
  from: number;
  to: number;
  snapshot: SnapshotInfo | null;
}

/**
 * Brings the database to the latest schema, keyed by PRAGMA user_version.
 * A database that already holds data (user_version > 0) is snapshotted first.
 * Each migration and its user_version bump run in one transaction.
 */
export async function migrate(transport: SqlTransport, native: Pick<Native, 'snapshot'>, migrations = MIGRATIONS): Promise<MigrateResult> {
  const from = await userVersion(transport);
  const pending = migrations.filter((m) => m.version > from).sort((a, b) => a.version - b.version);
  if (pending.length === 0) return { from, to: from, snapshot: null };
  const snapshot = from > 0 ? await native.snapshot('pre-migration') : null;
  for (const m of pending) {
    await transport.tx([...m.statements.map((sql) => ({ sql })), { sql: `PRAGMA user_version = ${m.version}` }]);
  }
  return { from, to: pending[pending.length - 1]!.version, snapshot };
}

export async function userVersion(transport: SqlTransport): Promise<number> {
  const rows = await transport.query('PRAGMA user_version');
  const v = rows[0]?.['user_version'];
  return typeof v === 'number' ? v : 0;
}
