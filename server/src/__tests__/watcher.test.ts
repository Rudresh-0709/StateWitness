import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FlagSnapshot } from '../../../shared/types.ts';
import {
  classifyChangeKind,
  diffSnapshots,
  FlagWatcher,
} from '../watcher.ts';

const tempDirs: string[] = [];

function createTempStorePath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'statewitness-watcher-'));
  tempDirs.push(dir);
  return path.join(dir, 'watcher-state.json');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('classifyChangeKind', () => {
  it('classifies enabled flips as toggle', () => {
    expect(
      classifyChangeKind(
        { enabled: false, value: null },
        { enabled: true, value: null }
      )
    ).toBe('toggle');
  });

  it('classifies rolloutPct updates as rollout', () => {
    expect(
      classifyChangeKind(
        { enabled: true, value: null, rolloutPct: 10 },
        { enabled: true, value: null, rolloutPct: 50 }
      )
    ).toBe('rollout');
  });

  it('classifies string value updates as value', () => {
    expect(
      classifyChangeKind(
        { enabled: true, value: 'v1' },
        { enabled: true, value: 'v2' }
      )
    ).toBe('value');
  });

  it('returns unknown when values are identical', () => {
    expect(
      classifyChangeKind(
        { enabled: true, value: 'same' },
        { enabled: true, value: 'same' }
      )
    ).toBe('unknown');
  });
});

describe('diffSnapshots', () => {
  it('produces no changes for identical snapshots', () => {
    const prev: FlagSnapshot = {
      takenAt: '2026-11-22T00:00:00.000Z',
      flags: {
        new_checkout: { enabled: false, value: null },
        pro_export: { enabled: false, value: null },
      },
    };
    const next: FlagSnapshot = {
      takenAt: '2026-11-22T00:00:30.000Z',
      flags: {
        new_checkout: { enabled: false, value: null },
        pro_export: { enabled: false, value: null },
      },
    };

    expect(diffSnapshots(prev, next)).toEqual([]);
  });

  it('detects toggles, value updates, and newly added flags in sorted order', () => {
    const prev: FlagSnapshot = {
      takenAt: '2026-11-22T00:00:00.000Z',
      flags: {
        new_checkout: { enabled: false, value: null },
        promo_banner: { enabled: true, value: 'Save 10%' },
      },
    };
    const next: FlagSnapshot = {
      takenAt: '2026-11-22T00:00:30.000Z',
      flags: {
        new_checkout: { enabled: true, value: null },
        pro_export: { enabled: true, value: null },
        promo_banner: { enabled: true, value: 'Save 20%' },
      },
    };

    const changes = diffSnapshots(prev, next, 'poll');
    expect(changes).toHaveLength(3);
    expect(changes.map((c) => [c.flagName, c.kind, c.source])).toEqual([
      ['new_checkout', 'toggle', 'poll'],
      ['pro_export', 'toggle', 'poll'],
      ['promo_banner', 'value', 'poll'],
    ]);
    expect(changes[0].before.enabled).toBe(false);
    expect(changes[0].after.enabled).toBe(true);
    expect(changes[2].before.value).toBe('Save 10%');
    expect(changes[2].after.value).toBe('Save 20%');
  });
});

describe('FlagWatcher persistence and polling', () => {
  it('stores baseline on first poll, emits FlagChange on second poll, and persists across restarts', async () => {
    const storeFilePath = createTempStorePath();
    const snapshots: FlagSnapshot[] = [
      {
        takenAt: '2026-11-22T01:00:00.000Z',
        flags: {
          new_checkout: { enabled: false, value: null },
          promo_banner: { enabled: false, value: null },
        },
      },
      {
        takenAt: '2026-11-22T01:00:30.000Z',
        flags: {
          new_checkout: { enabled: true, value: null },
          promo_banner: { enabled: false, value: null },
        },
      },
    ];

    let index = 0;
    const provider = vi.fn(async () => snapshots[Math.min(index++, snapshots.length - 1)]);
    const listener = vi.fn();

    const watcher = new FlagWatcher({
      getSnapshot: provider,
      pollIntervalSeconds: 30,
      storeFilePath,
    });
    watcher.onChanges(listener);

    // First poll establishes baseline — zero changes emitted
    const first = await watcher.pollOnce();
    expect(first).toHaveLength(0);
    expect(listener).not.toHaveBeenCalled();

    // Second poll detects toggle on new_checkout
    const second = await watcher.pollOnce();
    expect(second).toHaveLength(1);
    expect(second[0].flagName).toBe('new_checkout');
    expect(second[0].kind).toBe('toggle');
    expect(listener).toHaveBeenCalledTimes(1);

    // Reloading a new FlagWatcher instance reads persisted changes from disk
    const reloaded = new FlagWatcher({
      getSnapshot: provider,
      pollIntervalSeconds: 30,
      storeFilePath,
    });
    expect(reloaded.getChanges()).toHaveLength(1);
    expect(reloaded.getChanges()[0].flagName).toBe('new_checkout');
    expect(reloaded.getLatestSnapshot()?.flags.new_checkout.enabled).toBe(true);
  });
});
