import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProfile, type CompiledProfile } from './domain/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '../../..');

export interface WorkbenchConfig {
  host: string;
  port: number;
  dbPath: string;
  dataDir: string;
  profileDir: string | null;
  profile: CompiledProfile;
  seekBaseUrl: string;
  todayOverride: string;
  runtimeName: string;
  migrationSqlPath: string;
}

export function loadConfig(defaultRuntimeName: string): WorkbenchConfig {
  const dataDir = resolve(process.env.WORKBENCH_DATA_DIR || join(REPO_ROOT, 'data'));
  const rawProfileDir = (process.env.WORKBENCH_PROFILE_DIR || '').trim();
  const profileDir = rawProfileDir ? resolve(rawProfileDir) : null;
  const profile = loadProfile(profileDir);
  return {
    host: process.env.WORKBENCH_HOST || '127.0.0.1',
    port: Number.parseInt(process.env.WORKBENCH_PORT || '4325', 10),
    dbPath: resolve(process.env.WORKBENCH_DB_PATH || join(dataDir, 'workbench.db')),
    dataDir,
    profileDir,
    profile,
    seekBaseUrl: (process.env.WORKBENCH_SEEK_BASE_URL || 'https://au.seek.com/api/jobsearch/v5/search').trim(),
    todayOverride: (process.env.WORKBENCH_TODAY || '').trim(),
    runtimeName: (process.env.WORKBENCH_RUNTIME_NAME || defaultRuntimeName).trim(),
    migrationSqlPath: join(REPO_ROOT, 'db/migrations'),
  };
}

export function effectiveTodayIso(config: WorkbenchConfig, override?: string): string {
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override.trim())) {
    return override.trim();
  }
  if (config.todayOverride && /^\d{4}-\d{2}-\d{2}$/.test(config.todayOverride)) {
    return config.todayOverride;
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
