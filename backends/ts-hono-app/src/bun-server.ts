import { createWorkbenchApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openBunSqlite } from './db/bun-sqlite.ts';
import { WorkbenchRepository } from './db/repository.ts';

const config = loadConfig('bun-hono');
const db = await openBunSqlite(config.dbPath, config.migrationSqlPath);
const repo = new WorkbenchRepository(db, config.profile);
const app = createWorkbenchApp(repo, config);

// @ts-expect-error Bun global runtime
const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch: app.fetch,
});

console.log(`[${config.runtimeName}] listening on http://${server.hostname}:${server.port} (db=${config.dbPath})`);

function shutdown() {
  server.stop(true);
  db.close();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
