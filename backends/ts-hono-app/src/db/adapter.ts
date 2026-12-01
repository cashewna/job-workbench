import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface DbStatement {
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
}

export interface DbAdapter {
  exec(sql: string): void;
  prepare(sql: string): DbStatement;
  transaction<T>(fn: () => T): T;
  close(): void;
}

export function applyConnectionPragmasAndMigrate(db: DbAdapter, dbPath: string, migrationSqlPath: string): void {
  mkdirSync(dirname(dbPath), { recursive: true });
  db.exec('PRAGMA journal_mode=WAL;');
  db.exec('PRAGMA foreign_keys=ON;');
  db.exec('PRAGMA busy_timeout=5000;');
  db.exec('PRAGMA synchronous=NORMAL;');

  const existing = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='jobs'").get();
  if (!existing) {
    if (!existsSync(migrationSqlPath)) {
      throw new Error(`Migration SQL file not found: ${migrationSqlPath}`);
    }
    const ddl = readFileSync(migrationSqlPath, 'utf8');
    db.transaction(() => {
      db.exec(ddl);
    });
  }
}
