import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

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

export function applyConnectionPragmasAndMigrate(db: DbAdapter, dbPath: string, migrationPath: string): void {
  mkdirSync(dirname(dbPath), { recursive: true });
  db.exec('PRAGMA journal_mode=WAL;');
  db.exec('PRAGMA foreign_keys=ON;');
  db.exec('PRAGMA busy_timeout=5000;');
  db.exec('PRAGMA synchronous=NORMAL;');

  if (!existsSync(migrationPath)) {
    throw new Error(`Migration SQL path not found: ${migrationPath}`);
  }

  const files = statSync(migrationPath).isDirectory()
    ? readdirSync(migrationPath)
        .filter((f) => /^V\d+__.*\.sql$/i.test(f))
        .sort()
        .map((f) => join(migrationPath, f))
    : [migrationPath];

  const hasJobs = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='jobs'").get();
  const hasSettings = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='profile_settings'")
    .get();

  db.transaction(() => {
    for (const file of files) {
      if (file.endsWith('V1__init.sql') && hasJobs) continue;
      if (file.endsWith('V2__profile_settings.sql') && hasSettings) continue;
      db.exec(readFileSync(file, 'utf8'));
    }
  });
}
