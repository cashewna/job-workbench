import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyConnectionPragmasAndMigrate, type DbAdapter, type DbStatement } from './adapter.ts';

export function openNodeSqlite(dbPath: string, migrationSqlPath: string): DbAdapter {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  const adapter: DbAdapter = {
    exec(sql: string) {
      db.exec(sql);
    },
    prepare(sql: string): DbStatement {
      const stmt = db.prepare(sql);
      return {
        get(...params: unknown[]) {
          return stmt.get(...(params as never[])) as Record<string, unknown> | undefined;
        },
        all(...params: unknown[]) {
          return stmt.all(...(params as never[])) as Array<Record<string, unknown>>;
        },
        run(...params: unknown[]) {
          const res = stmt.run(...(params as never[]));
          return {
            changes: Number(res.changes ?? 0),
            lastInsertRowid: res.lastInsertRowid ?? 0,
          };
        },
      };
    },
    transaction<T>(fn: () => T): T {
      db.exec('BEGIN IMMEDIATE;');
      try {
        const result = fn();
        db.exec('COMMIT;');
        return result;
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    },
    close() {
      db.close();
    },
  };
  applyConnectionPragmasAndMigrate(adapter, dbPath, migrationSqlPath);
  return adapter;
}
