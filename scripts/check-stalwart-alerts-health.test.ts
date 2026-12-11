import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { evaluateStalwartAlertsHealth } from './check-stalwart-alerts-health.ts';

test('evaluateStalwartAlertsHealth reports missing, stale, healthy, and one-shot sunset states', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jw-alerts-health-'));
  try {
    const now = 1_800_000_000;

    // 1. Missing state -> fail
    const missing = evaluateStalwartAlertsHealth({
      stateDir: dir,
      maxAgeSeconds: 172_800,
      sunsetDays: 14,
      unitName: 'job-workbench-stalwart-alerts.service',
      skipSystemdCheck: true,
      nowSeconds: now,
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.exitCode, 1);

    // 2. Fresh success + recent alert -> ok
    writeFileSync(join(dir, 'last-success.ts'), `${now - 3600}\n`, 'utf8');
    writeFileSync(join(dir, 'last-alert-seen.ts'), `${now - 86_400}\n`, 'utf8');
    const healthy = evaluateStalwartAlertsHealth({
      stateDir: dir,
      maxAgeSeconds: 172_800,
      sunsetDays: 14,
      unitName: 'job-workbench-stalwart-alerts.service',
      skipSystemdCheck: true,
      nowSeconds: now,
    });
    assert.equal(healthy.ok, true);
    assert.equal(healthy.exitCode, 0);

    // 3. Stale success -> fail
    writeFileSync(join(dir, 'last-success.ts'), `${now - 200_000}\n`, 'utf8');
    const stale = evaluateStalwartAlertsHealth({
      stateDir: dir,
      maxAgeSeconds: 172_800,
      sunsetDays: 14,
      unitName: 'job-workbench-stalwart-alerts.service',
      skipSystemdCheck: true,
      nowSeconds: now,
    });
    assert.equal(stale.ok, false);
    assert.match(stale.message, /stale/i);

    // 4. Fresh success + 15d without alerts -> one-shot sunset failure, then ok on repeat
    writeFileSync(join(dir, 'last-success.ts'), `${now - 600}\n`, 'utf8');
    writeFileSync(join(dir, 'last-alert-seen.ts'), `${now - 15 * 86_400}\n`, 'utf8');
    const sunsetFirst = evaluateStalwartAlertsHealth({
      stateDir: dir,
      maxAgeSeconds: 172_800,
      sunsetDays: 14,
      unitName: 'job-workbench-stalwart-alerts.service',
      skipSystemdCheck: true,
      nowSeconds: now,
    });
    assert.equal(sunsetFirst.ok, false);
    assert.match(sunsetFirst.message, /SUNSET NOTICE/);
    assert.equal(existsSync(join(dir, 'sunset-notified')), true);

    const sunsetSecond = evaluateStalwartAlertsHealth({
      stateDir: dir,
      maxAgeSeconds: 172_800,
      sunsetDays: 14,
      unitName: 'job-workbench-stalwart-alerts.service',
      skipSystemdCheck: true,
      nowSeconds: now,
    });
    assert.equal(sunsetSecond.ok, true);
    assert.equal(sunsetSecond.exitCode, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
