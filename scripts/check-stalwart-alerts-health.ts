#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export interface HealthOptions {
  stateDir: string;
  maxAgeSeconds: number;
  sunsetDays: number;
  unitName: string;
  skipSystemdCheck: boolean;
  nowSeconds?: number;
}

export interface HealthResult {
  ok: boolean;
  exitCode: number;
  message: string;
}

function expandHome(p: string): string {
  if (p.startsWith('~/')) return resolve(homedir(), p.slice(2));
  return resolve(p);
}

export function parseHealthArgs(argv: readonly string[]): HealthOptions {
  let stateDir = expandHome('~/.local/state/job-workbench/stalwart-alerts');
  let maxAgeSeconds = 172_800; // 48h = 2x daily interval
  let sunsetDays = 14;
  let unitName = 'job-workbench-stalwart-alerts.service';
  let skipSystemdCheck = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--state-dir' && argv[i + 1]) stateDir = expandHome(argv[++i]!);
    else if (arg === '--max-age-seconds' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i]!, 10);
      if (Number.isFinite(n) && n > 0) maxAgeSeconds = n;
    } else if (arg === '--sunset-days' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i]!, 10);
      if (Number.isFinite(n) && n > 0) sunsetDays = n;
    } else if (arg === '--unit' && argv[i + 1]) {
      unitName = argv[++i]!.trim();
    } else if (arg === '--skip-systemd-check') {
      skipSystemdCheck = true;
    }
  }

  return { stateDir, maxAgeSeconds, sunsetDays, unitName, skipSystemdCheck };
}

function readTimestampFile(path: string): number | null {
  if (!existsSync(path)) return null;
  const raw = readFileSync(path, 'utf8').trim();
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function evaluateStalwartAlertsHealth(opts: HealthOptions): HealthResult {
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);

  if (!opts.skipSystemdCheck) {
    try {
      const state = execFileSync('systemctl', ['--user', 'is-failed', opts.unitName], {
        encoding: 'utf8',
      }).trim();
      if (state === 'failed') {
        return {
          ok: false,
          exitCode: 1,
          message: `Unit ${opts.unitName} is in failed state`,
        };
      }
    } catch {
      // `systemctl --user is-failed` exits non-zero for active/inactive/unknown (healthy unless literal "failed").
    }
  }

  const lastSuccess = readTimestampFile(join(opts.stateDir, 'last-success.ts'));
  if (lastSuccess === null) {
    return {
      ok: false,
      exitCode: 1,
      message: `No last-success timestamp in ${opts.stateDir}; job-workbench Stalwart alert sync has not completed successfully`,
    };
  }

  const ageSec = now - lastSuccess;
  if (ageSec > opts.maxAgeSeconds) {
    const hours = Math.round(ageSec / 3600);
    return {
      ok: false,
      exitCode: 1,
      message: `Stalwart job-alert sync is stale (${hours}h since last success; limit ${Math.round(opts.maxAgeSeconds / 3600)}h)`,
    };
  }

  const lastAlertSeen = readTimestampFile(join(opts.stateDir, 'last-alert-seen.ts'));
  const sunsetMarker = join(opts.stateDir, 'sunset-notified');
  if (lastAlertSeen !== null && now - lastAlertSeen > opts.sunsetDays * 86_400) {
    if (!existsSync(sunsetMarker)) {
      mkdirSync(opts.stateDir, { recursive: true });
      writeFileSync(sunsetMarker, `${now}\n`, 'utf8');
      return {
        ok: false,
        exitCode: 1,
        message: `SUNSET NOTICE: No job-alert emails seen in Stalwart for ${opts.sunsetDays}+ days; disable ${opts.unitName.replace(/\.service$/, '.timer')} if no longer needed`,
      };
    }
  }

  return {
    ok: true,
    exitCode: 0,
    message: `OK: last success ${Math.round(ageSec / 60)}m ago`,
  };
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const opts = parseHealthArgs(process.argv.slice(2));
  const res = evaluateStalwartAlertsHealth(opts);
  if (res.ok) {
    console.log(`[stalwart-alerts-health] ${res.message}`);
  } else {
    console.error(`[stalwart-alerts-health] ${res.message}`);
  }
  process.exit(res.exitCode);
}
