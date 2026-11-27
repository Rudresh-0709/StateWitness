import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FlagChange, Insight, Receipt } from '../../../shared/types.ts';
import { explainInsight } from '../explain.ts';
import { processFlagChange } from '../pipeline.ts';
import { loadTestManifest } from '../runner.ts';
import { buildSimulatedSeedBundle, clearSimulatedHistory, writeSimulatedHistory } from '../seed.ts';
import { SelectionStore, selectTestsForChange } from '../selector.ts';

const MANIFEST_PATH = path.resolve(process.cwd(), 'tests/manifest.json');
const MANIFEST = loadTestManifest(MANIFEST_PATH);

const tmpDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'statewitness-p4-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

const CHECKOUT_CHANGE: FlagChange = {
  id: 'chg_checkout_1',
  detectedAt: '2026-11-22T14:00:00.000Z',
  flagName: 'new_checkout',
  kind: 'toggle',
  before: { enabled: false, value: null },
  after: { enabled: true, value: null },
  source: 'poll',
};

const PROMO_CHANGE: FlagChange = {
  id: 'chg_promo_1',
  detectedAt: '2026-11-22T14:05:00.000Z',
  flagName: 'promo_banner',
  kind: 'toggle',
  before: { enabled: false, value: null },
  after: { enabled: true, value: null },
  source: 'poll',
};

describe('selector.ts & explain.ts (Gemini + graceful fallback)', () => {
  it('validates Gemini structured JSON selection and marks usedFallback=false', async () => {
    const selection = await selectTestsForChange(CHECKOUT_CHANGE, MANIFEST, {
      generateSelectionJson: async () =>
        JSON.stringify({
          selected: [
            {
              testId: 'checkout-pro-upgrade',
              identity: 'beta_user',
              reason: 'new_checkout governs Pro checkout flow for beta_user.',
            },
            {
              testId: 'checkout-pro-upgrade',
              identity: 'free_tier_user',
              reason: 'Verify free_tier_user checkout remains healthy.',
            },
          ],
          skipped: [
            { testId: 'smoke-dashboard-loads', reason: 'Dashboard does not depend on checkout.' },
          ],
        }),
    });

    expect(selection.usedFallback).toBe(false);
    expect(selection.changeId).toBe('chg_checkout_1');
    expect(selection.selected).toHaveLength(2);
    // All remaining manifest tests must be accounted for in skipped
    expect(selection.skipped.length).toBe(MANIFEST.length - 1);
  });

  it('rejects hallucinated testIds from LLM output and falls back deterministically', async () => {
    const selection = await selectTestsForChange(CHECKOUT_CHANGE, MANIFEST, {
      generateSelectionJson: async () =>
        JSON.stringify({
          selected: [
            {
              testId: 'nonexistent-hallucinated-test',
              identity: 'beta_user',
              reason: 'Made up test',
            },
          ],
          skipped: [],
        }),
    });

    expect(selection.usedFallback).toBe(true);
    expect(selection.selected.map((s) => s.testId)).toContain('checkout-pro-upgrade');
    expect(selection.selected.map((s) => s.testId)).toContain('checkout-starter-upgrade');
  });

  it('falls back gracefully when GEMINI_API_KEY is missing/killed: selects checkout tests for new_checkout and runs nothing for promo_banner', async () => {
    const checkoutSel = await selectTestsForChange(CHECKOUT_CHANGE, MANIFEST, {
      apiKey: null,
    });
    expect(checkoutSel.usedFallback).toBe(true);
    expect(checkoutSel.selected.length).toBe(4); // 2 checkout tests x 2 identities
    expect(checkoutSel.selected.every((s) => s.reason.includes('new_checkout'))).toBe(true);
    expect(checkoutSel.noRunReason).toBeUndefined();

    const promoSel = await selectTestsForChange(PROMO_CHANGE, MANIFEST, {
      apiKey: null,
    });
    expect(promoSel.usedFallback).toBe(true);
    expect(promoSel.selected).toEqual([]);
    expect(promoSel.skipped).toHaveLength(MANIFEST.length);
    expect(promoSel.noRunReason).toContain('promo_banner');
  });

  it('explainInsight() uses Gemini when available, enforces hedged language, and falls back cleanly when Gemini key is killed', async () => {
    const insight: Insight = {
      changeId: 'chg_checkout_1',
      flagName: 'new_checkout',
      runsBefore: 4,
      runsAfter: 6,
      passRateBefore: 1,
      passRateAfter: 0.5,
      firstFailureAfterChange: 'checkout-pro-upgrade [beta_user] at 2026-11-22T14:01:00.000Z (r1)',
      flakyTests: [],
      confidence: 'medium',
    };

    const llmResult = await explainInsight(insight, CHECKOUT_CHANGE, {
      generateText: async () =>
        'Automated test pass rate dropped from 100% across 4 runs to 50% across 6 runs, which is likely associated with enabling new_checkout (medium confidence).',
    });
    expect(llmResult.usedFallback).toBe(false);
    expect(llmResult.explanation).toContain('likely');

    // Missing / killed Gemini key -> rule-based fallback
    const fallbackResult = await explainInsight(insight, CHECKOUT_CHANGE, {
      apiKey: null,
    });
    expect(fallbackResult.usedFallback).toBe(true);
    expect(fallbackResult.explanation).toContain('100%');
    expect(fallbackResult.explanation).toContain('50%');
    expect(fallbackResult.explanation).toContain('likely');
    expect(fallbackResult.explanation).toContain('medium');
  });
});

describe('pipeline.ts (watcher -> selector -> runner automation)', () => {
  it('automatically runs selected tests for new_checkout and runs zero tests for promo_banner', async () => {
    const dir = makeTempDir();
    const selectionStore = new SelectionStore(path.join(dir, 'selections.json'));
    const runSpy = vi.fn(
      async (req: {
        testId: string;
        identity: string;
        trigger?: 'change' | 'manual' | 'seed';
        changeId?: string;
      }): Promise<Receipt> => ({
        id: `rcpt_${req.testId}_${req.identity}`,
        changeId: req.changeId,
        startedAt: new Date().toISOString(),
        identity: req.identity,
        testId: req.testId,
        flagStateServer: { new_checkout: { enabled: true, value: null } },
        flagStateObserved: { new_checkout: { enabled: true, value: null } },
        stateMismatch: false,
        passed: req.identity !== 'beta_user',
        errors: req.identity === 'beta_user' ? ['TypeError: betaTierPriceCents'] : [],
        durationMs: 1100,
        trigger: req.trigger ?? 'change',
        simulated: false,
      })
    );

    const mockRunner = {
      getManifest: () => MANIFEST,
      runTest: runSpy,
    };

    const checkoutResult = await processFlagChange({
      change: CHECKOUT_CHANGE,
      selectionStore,
      runner: mockRunner,
      selectorOptions: { apiKey: null },
    });

    expect(checkoutResult.selection.selected.length).toBe(4);
    expect(checkoutResult.receipts.length).toBe(4);
    expect(checkoutResult.receipts.every((r) => r.trigger === 'change' && !r.simulated)).toBe(true);
    expect(selectionStore.getByChangeId(CHECKOUT_CHANGE.id)?.selected.length).toBe(4);

    runSpy.mockClear();

    const promoResult = await processFlagChange({
      change: PROMO_CHANGE,
      selectionStore,
      runner: mockRunner,
      selectorOptions: { apiKey: null },
    });

    expect(promoResult.selection.selected).toEqual([]);
    expect(promoResult.selection.noRunReason).toContain('promo_banner');
    expect(promoResult.receipts).toEqual([]);
    expect(runSpy).not.toHaveBeenCalled();
  });
});

describe('seed.ts (clearly labeled simulated history)', () => {
  it('marks every seeded receipt as trigger="seed" and simulated=true, and clears cleanly', () => {
    const dir = makeTempDir();
    const bundle = buildSimulatedSeedBundle(MANIFEST_PATH);
    expect(bundle.receipts.length).toBeGreaterThan(5);
    expect(bundle.receipts.every((r) => r.simulated === true && r.trigger === 'seed')).toBe(true);
    expect(bundle.changes.every((c) => c.id.startsWith('chg_sim_'))).toBe(true);

    const written = writeSimulatedHistory({ dataDir: dir, manifestPath: MANIFEST_PATH });
    expect(written.receipts).toBe(bundle.receipts.length);

    const cleared = clearSimulatedHistory(dir);
    expect(cleared.receiptsRemoved).toBe(bundle.receipts.length);
    expect(cleared.changesRemoved).toBe(bundle.changes.length);
  });
});
