import initSqlJs, { type Database } from 'sql.js';
import type { Row, SqlTransport, SqlValue, Statement } from './transport';

export interface SqlJsTransport extends SqlTransport {
  /** The raw database, for exporting bytes in dev tools. */
  readonly db: Database;
}

/**
 * In-memory SQLite for the browser and tests. Same SQL as the phone.
 * Browser: pass `wasmUrl` (import it with `sql.js/dist/sql-wasm.wasm?url`).
 * Node: leave it out; sql.js loads the wasm from node_modules.
 */
export async function createSqlJsTransport(opts: { wasmUrl?: string; data?: Uint8Array } = {}): Promise<SqlJsTransport> {
  const { wasmUrl } = opts;
  const SQL = await initSqlJs({ useOldExtensionFunctions: false, ...(wasmUrl ? { locateFile: () => wasmUrl } : {}) });
  const db = new SQL.Database(opts.data);
  db.run('PRAGMA foreign_keys = ON');

  const run = (s: Statement) => {
    const stmt = db.prepare(s.sql);
    try {
      stmt.bind(s.params ?? []);
      stmt.step();
    } finally {
      stmt.free();
    }
  };

  return {
    db,
    async query(sql: string, params: SqlValue[] = []): Promise<Row[]> {
      const stmt = db.prepare(sql);
      try {
        stmt.bind(params);
        const rows: Row[] = [];
        while (stmt.step()) rows.push(stmt.getAsObject() as Row);
        return rows;
      } finally {
        stmt.free();
      }
    },
    async tx(statements: Statement[]): Promise<void> {
      db.run('BEGIN');
      try {
        for (const s of statements) run(s);
        db.run('COMMIT');
      } catch (e) {
        db.run('ROLLBACK');
        throw e;
      }
    },
  };
}
