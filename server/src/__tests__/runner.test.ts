import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FlagValue } from '../../../shared/types.ts';
import { ReceiptStore } from '../receipts.ts';
import {
  detectStateMismatch,
  findStateMismatches,
  loadTestManifest,
  RunnerCapacityError,
  TestRunner,
  TransientBrowserError,
  UnknownTestError,
} from '../runner.ts';

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'statewitness-runner-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const MANIFEST_PATH = path.resolve(process.cwd(), 'tests/manifest.json');

describe('tests/manifest.json', () => {
  it('contains 5-6 valid tests and leaves promo_banner with zero dependent tests', () => {
    const manifest = loadTestManifest(MANIFEST_PATH);
    expect(manifest.length).toBeGreaterThanOrEqual(5);
    expect(manifest.length).toBeLessThanOrEqual(6);

    const promoTagged = manifest.filter((t) =>
      t.tags.some((tag) => tag.includes('promo_banner') || tag.includes('banner'))
    );
    expect(promoTagged).toHaveLength(0);
  });
});

describe('detectStateMismatch & findStateMismatches', () => {
  it('returns false when server and browser flag states match', () => {
    const server: Record<string, FlagValue> = {
      new_checkout: { enabled: false, value: null },
      pro_export: { enabled: true, value: null },
      promo_banner: { enabled: false, value: null },
    };
    const observed: Record<string, FlagValue> = {
      new_checkout: { enabled: false, value: null },
      pro_export: { enabled: true, value: null },
      promo_banner: { enabled: false, value: null },
    };

    expect(detectStateMismatch(server, observed)).toBe(false);
    expect(findStateMismatches(server, observed)).toEqual([]);
  });

  it('detects enabled mismatch between server Flagsmith state and window.__flags', () => {
    const server: Record<string, FlagValue> = {
      new_checkout: { enabled: true, value: null },
      pro_export: { enabled: false, value: null },
    };
    const observed: Record<string, FlagValue> = {
      new_checkout: { enabled: false, value: null },
      pro_export: { enabled: false, value: null },
    };

    expect(detectStateMismatch(server, observed)).toBe(true);
    expect(findStateMismatches(server, observed)).toEqual(['new_checkout']);
  });

  it('detects value mismatch and missing-on-server enabled flag (e.g. stale cache or fallback)', () => {
    const server: Record<string, FlagValue> = {
      promo_banner: { enabled: true, value: 'Launch V2' },
    };
    const observed: Record<string, FlagValue> = {
      promo_banner: { enabled: true, value: 'Launch V1' },
      pro_export: { enabled: true, value: null },
    };

    expect(detectStateMismatch(server, observed)).toBe(true);
    expect(findStateMismatches(server, observed)).toEqual([
      'pro_export',
      'promo_banner',
    ]);
  });

  it('does not flag mismatch when server is empty and browser only holds default-false flags', () => {
    const server: Record<string, FlagValue> = {};
    const observed: Record<string, FlagValue> = {
      new_checkout: { enabled: false, value: null },
      pro_export: { enabled: false, value: null },
      promo_banner: { enabled: false, value: null },
    };

    expect(detectStateMismatch(server, observed)).toBe(false);
  });
});

describe('ReceiptStore', () => {
  it('persists receipts atomically across reloads and filters accurately', () => {
    const dir = makeTempDir();
    const storeFile = path.join(dir, 'receipts.json');
    const store1 = new ReceiptStore(storeFile);

    store1.add({
      id: 'rcpt_1',
      startedAt: '2026-11-22T10:00:00.000Z',
      identity: 'free_tier_user',
      testId: 'smoke-dashboard-loads',
      flagStateServer: { new_checkout: { enabled: false, value: null } },
      flagStateObserved: { new_checkout: { enabled: false, value: null } },
      stateMismatch: false,
      passed: true,
      errors: [],
      durationMs: 920,
      trigger: 'manual',
      simulated: false,
    });

    store1.add({
      id: 'rcpt_2',
      startedAt: '2026-11-22T10:05:00.000Z',
      identity: 'beta_user',
      testId: 'checkout-pro-upgrade',
      flagStateServer: { new_checkout: { enabled: true, value: null } },
      flagStateObserved: { new_checkout: { enabled: true, value: null } },
      stateMismatch: false,
      passed: false,
      errors: ['TypeError: betaTierPriceCents'],
      durationMs: 1350,
      trigger: 'manual',
      simulated: false,
    });

    const store2 = new ReceiptStore(storeFile);
    expect(store2.count()).toBe(2);
    expect(store2.list().map((r) => r.id)).toEqual(['rcpt_2', 'rcpt_1']);
    expect(store2.list({ identity: 'beta_user' })).toHaveLength(1);
    expect(store2.getById('rcpt_1')?.passed).toBe(true);
  });
});

describe('TestRunner guardrails (mocked browser executor)', () => {
  it('produces a receipt with stateMismatch=true when observed flags diverge from server flags', async () => {
    const dir = makeTempDir();
    const store = new ReceiptStore(path.join(dir, 'receipts.json'));

    const runner = new TestRunner({
      targetAppUrl: 'http://localhost:5174',
      manifestPath: MANIFEST_PATH,
      screenshotsDir: path.join(dir, 'screenshots'),
      receiptStore: store,
      evaluateServerFlags: async () => ({
        new_checkout: { enabled: true, value: null },
        pro_export: { enabled: true, value: null },
      }),
      executeBrowserAttempt: async () => ({
        passed: true,
        flagStateObserved: {
          new_checkout: { enabled: false, value: null },
          pro_export: { enabled: true, value: null },
        },
        errors: [],
        screenshot: '/api/screenshots/rcpt_mock.png',
      }),
    });

    const receipt = await runner.runTest({
      testId: 'checkout-pro-upgrade',
      identity: 'beta_user',
    });

    expect(receipt.stateMismatch).toBe(true);
    expect(receipt.trigger).toBe('manual');
    expect(receipt.simulated).toBe(false);
    expect(receipt.flagStateServer.new_checkout.enabled).toBe(true);
    expect(receipt.flagStateObserved.new_checkout.enabled).toBe(false);
    expect(store.count()).toBe(1);
  });

  it('retries once on transient browser crash and succeeds without leaking failures', async () => {
    const dir = makeTempDir();
    const store = new ReceiptStore(path.join(dir, 'receipts.json'));
    let attempts = 0;

    const runner = new TestRunner({
      targetAppUrl: 'http://localhost:5174',
      manifestPath: MANIFEST_PATH,
      screenshotsDir: path.join(dir, 'screenshots'),
      receiptStore: store,
      maxRetries: 1,
      evaluateServerFlags: async () => ({}),
      executeBrowserAttempt: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new TransientBrowserError('Target page, context or browser has been closed');
        }
        return {
          passed: true,
          flagStateObserved: { new_checkout: { enabled: false, value: null } },
          errors: [],
        };
      },
    });

    const receipt = await runner.runTest({
      testId: 'smoke-dashboard-loads',
      identity: 'free_tier_user',
    });

    expect(attempts).toBe(2);
    expect(receipt.passed).toBe(true);
  });

  it('aborts a stuck browser run when runTimeoutMs is exceeded', async () => {
    const dir = makeTempDir();
    const store = new ReceiptStore(path.join(dir, 'receipts.json'));

    const runner = new TestRunner({
      targetAppUrl: 'http://localhost:5174',
      manifestPath: MANIFEST_PATH,
      screenshotsDir: path.join(dir, 'screenshots'),
      receiptStore: store,
      runTimeoutMs: 2000,
      maxRetries: 0,
      evaluateServerFlags: async () => ({}),
      executeBrowserAttempt: () => new Promise(() => {}), // never resolves
    });

    const receipt = await runner.runTest({
      testId: 'smoke-dashboard-loads',
      identity: 'free_tier_user',
    });

    expect(receipt.passed).toBe(false);
    expect(receipt.errors[0]).toContain('exceeded per-run timeout');
    expect(runner.getStatus().activeRuns).toBe(0);
  });

  it('rejects unknown testId and enforces concurrency queue capacity limit', async () => {
    const dir = makeTempDir();
    const store = new ReceiptStore(path.join(dir, 'receipts.json'));
    const gate: { release: (() => void) | null } = { release: null };

    const runner = new TestRunner({
      targetAppUrl: 'http://localhost:5174',
      manifestPath: MANIFEST_PATH,
      screenshotsDir: path.join(dir, 'screenshots'),
      receiptStore: store,
      maxConcurrentRuns: 1,
      maxQueueSize: 1,
      evaluateServerFlags: async () => ({}),
      executeBrowserAttempt: async () => {
        if (!gate.release) {
          await new Promise<void>((resolve) => {
            gate.release = resolve;
          });
        }
        return { passed: true, flagStateObserved: {}, errors: [] };
      },
    });

    await expect(
      runner.runTest({ testId: 'does-not-exist', identity: 'beta_user' })
    ).rejects.toBeInstanceOf(UnknownTestError);

    const run1 = runner.runTest({
      testId: 'smoke-dashboard-loads',
      identity: 'free_tier_user',
    });
    const run2 = runner.runTest({
      testId: 'smoke-dashboard-loads',
      identity: 'beta_user',
    });

    // Third run exceeds maxConcurrentRuns (1) + maxQueueSize (1)
    await expect(
      runner.runTest({
        testId: 'smoke-dashboard-loads',
        identity: 'beta_user',
      })
    ).rejects.toBeInstanceOf(RunnerCapacityError);

    gate.release?.();
    await Promise.all([run1, run2]);
    expect(runner.getStatus().activeRuns).toBe(0);
  });
});
