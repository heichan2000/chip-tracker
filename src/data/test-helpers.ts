import type { Native, SnapshotInfo } from '../platform/native';
import { adapterInternals, createDataAdapter } from './adapter';
import { createSqlJsTransport } from './sqljs-transport';
import type { SqlTransport, Statement } from './transport';
import type { DataAdapter, FieldDef, FieldInput, FieldValue, SetupView } from './types';

export interface TestNative extends Native {
  snapshots: string[];
}

/** device and name: a laptop named DESK-1, a phone (no computer name), or a browser tab (the default). */
export function testNative(opts: { device?: Native['device']; name?: string | null } = {}): TestNative {
  const snapshots: string[] = [];
  return {
    kind: 'browser',
    device: opts.device ?? 'browser',
    snapshots,
    async sqliteVersion() {
      return 'test';
    },
    async deviceName() {
      return opts.name ?? null;
    },
    async pickSyncFile() {
      return null;
    },
    async saveSyncFile() {
      return false;
    },
    async snapshot(reason: string): Promise<SnapshotInfo> {
      snapshots.push(reason);
      return { name: `snap-${snapshots.length}-${reason}.db`, reason, createdAt: '', bytes: 0, integrityOk: true };
    },
    async listSnapshots() {
      return [];
    },
    async restoreSnapshot() {},
    async exportSnapshot() {
      return false;
    },
    async savePhoto(jpeg: Uint8Array) {
      const sha256 = `sha-${jpeg.length}-${snapshots.length}-${Math.random().toString(16).slice(2, 10)}`;
      return { sha256, relPath: `photos/${sha256}.jpg`, bytes: jpeg.length };
    },
    async photoSrc(relPath: string) {
      return relPath;
    },
    async scanBarcode() {
      return null;
    },
    cameraScanAvailable: false,
    async exportXlsx() {
      return false;
    },
    async importXlsxFirstSheet() {
      return null;
    },
    xlsxAvailable: false,
    async saveWorkbook() {},
    async workbookPath() {
      return '';
    },
    async openWorkbookFolder() {},
    workbookAvailable: false,
    vibrate() {},
  };
}

/** A transport whose next tx gets a failing statement appended, to prove atomicity. */
export function sabotage(t: SqlTransport): SqlTransport & { failNext(): void } {
  let armed = false;
  return {
    query: (sql, params) => t.query(sql, params),
    async tx(statements: Statement[]) {
      if (armed) {
        armed = false;
        return t.tx([...statements, { sql: 'INSERT INTO no_such_table (x) VALUES (1)' }]);
      }
      return t.tx(statements);
    },
    failNext() {
      armed = true;
    },
  };
}

/** An empty app with `operator` picked (null: none picked, so the first write logs as the owner). */
export async function freshAdapter(start = '2026-11-23T07:00:00Z', opts: { operator?: string | null } = {}) {
  const raw = await createSqlJsTransport();
  const transport = sabotage(raw);
  const native = testNative();
  let now = new Date(start);
  const adapter = await createDataAdapter({ transport, native, deviceId: 'test-device', now: () => now });
  const operator = opts.operator === undefined ? 'Test operator' : opts.operator;
  if (operator) {
    const i = adapterInternals(adapter);
    await i.setOperator(await i.addOperator(operator));
  }
  return {
    adapter,
    transport,
    native,
    tick(minutes = 1) {
      now = new Date(now.getTime() + minutes * 60_000);
    },
    setNow(iso: string) {
      now = new Date(iso);
    },
  };
}

export function field(setup: SetupView | { fields: FieldDef[] }, stableKey: string): FieldDef {
  const f = setup.fields.find((x) => x.stableKey === stableKey);
  if (!f) throw new Error(`no field ${stableKey}`);
  return f;
}

/** Builds FieldInput[] from stable keys. */
export function values(setup: { fields: FieldDef[] }, v: Record<string, FieldValue>): FieldInput[] {
  return Object.entries(v).map(([k, value]) => ({ fieldDefId: field(setup, k).id, value }));
}

export async function count(t: SqlTransport, sql: string, params: (string | number | null)[] = []): Promise<number> {
  const rows = await t.query(sql, params);
  return Number(rows[0]?.['n'] ?? 0);
}

export type { DataAdapter };
