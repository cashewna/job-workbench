import { serve } from '@hono/node-server';
import { createWorkbenchApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openNodeSqlite } from './db/node-sqlite.ts';
import { WorkbenchRepository } from './db/repository.ts';

const config = loadConfig('node-hono');
const db = openNodeSqlite(config.dbPath, config.migrationSqlPath);
const repo = new WorkbenchRepository(db, config.profile);
const app = createWorkbenchApp(repo, config);

const server = serve(
  {
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  },
  (info) => {
    console.log(`[${config.runtimeName}] listening on http://${info.address}:${info.port} (db=${config.dbPath})`);
  },
);

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
