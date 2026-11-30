/**
 * The only way the domain layer touches SQLite.
 * Tauri: Rust commands over one rusqlite connection (WAL, synchronous=FULL, foreign_keys=ON).
 * Browser/tests: sql.js in memory, same SQL.
 */
export type SqlValue = string | number | null;

export interface Statement {
  sql: string;
  params?: SqlValue[];
}

export type Row = Record<string, SqlValue>;

export interface SqlTransport {
  query(sql: string, params?: SqlValue[]): Promise<Row[]>;
  /** Runs every statement in one transaction. All rows land or none do. */
  tx(statements: Statement[]): Promise<void>;
}
