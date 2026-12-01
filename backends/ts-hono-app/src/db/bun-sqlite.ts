import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { applyConnectionPragmasAndMigrate, type DbAdapter, type DbStatement } from './adapter.ts';

export async function openBunSqlite(dbPath: string, migrationSqlPath: string): Promise<DbAdapter> {
  mkdirSync(dirname(dbPath), { recursive: true });
  // @ts-expect-error bun:sqlite is resolved at runtime under Bun 1.4
  const mod = await import('bun:sqlite');
  const db = new mod.Database(dbPath, { create: true });
  const adapter: DbAdapter = {
    exec(sql: string) {
      db.exec(sql);
    },
    prepare(sql: string): DbStatement {
      const stmt = db.query(sql);
      return {
        get(...params: unknown[]) {
          const row = stmt.get(...params);
          return row === null || row === undefined ? undefined : (row as Record<string, unknown>);
        },
        all(...params: unknown[]) {
          return stmt.all(...params) as Array<Record<string, unknown>>;
        },
        run(...params: unknown[]) {
          const res = stmt.run(...params);
          return {
            changes: Number(res?.changes ?? 0),
            lastInsertRowid: res?.lastInsertRowid ?? 0,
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
