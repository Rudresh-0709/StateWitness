import { describe, expect, it } from 'vitest';
import type { FlagChange, Receipt } from '../../../shared/types.ts';
import {
  computeAllInsights,
  computeConfidence,
  computeInsightForChange,
  detectFlakyTests,
} from '../analysis.ts';

function makeReceipt(overrides: Partial<Receipt> & { id: string; startedAt: string }): Receipt {
  return {
    identity: 'beta_user',
    testId: 'checkout-pro-upgrade',
    flagStateServer: { new_checkout: { enabled: false, value: null } },
    flagStateObserved: { new_checkout: { enabled: false, value: null } },
    stateMismatch: false,
    passed: true,
    errors: [],
    durationMs: 1200,
    trigger: 'change',
    simulated: false,
    ...overrides,
  };
}

const CHANGE_CHECKOUT_ON: FlagChange = {
  id: 'chg_real_001',
  detectedAt: '2026-11-22T12:00:00.000Z',
  flagName: 'new_checkout',
  kind: 'toggle',
  before: { enabled: false, value: null },
  after: { enabled: true, value: null },
  source: 'poll',
};

describe('analysis.ts (pure code-computed insights)', () => {
  it('computes passRateBefore, passRateAfter, and firstFailureAfterChange accurately', () => {
    const receipts: Receipt[] = [
      makeReceipt({ id: 'r1', startedAt: '2026-11-22T11:30:00.000Z', passed: true }),
      makeReceipt({ id: 'r2', startedAt: '2026-11-22T11:45:00.000Z', passed: true }),
      makeReceipt({
        id: 'r3',
        changeId: 'chg_real_001',
        startedAt: '2026-11-22T12:01:00.000Z',
        identity: 'free_tier_user',
        passed: true,
      }),
      makeReceipt({
        id: 'r4',
        changeId: 'chg_real_001',
        startedAt: '2026-11-22T12:02:00.000Z',
        identity: 'beta_user',
        passed: false,
        errors: ['TypeError: betaTierPriceCents'],
      }),
      makeReceipt({
        id: 'r5',
        changeId: 'chg_real_001',
        startedAt: '2026-11-22T12:03:00.000Z',
        identity: 'beta_user',
        passed: false,
      }),
      makeReceipt({
        id: 'r6',
        changeId: 'chg_real_001',
        startedAt: '2026-11-22T12:04:00.000Z',
        identity: 'free_tier_user',
        passed: true,
      }),
      makeReceipt({
        id: 'r7',
        changeId: 'chg_real_001',
        startedAt: '2026-11-22T12:05:00.000Z',
        identity: 'beta_user',
        passed: false,
      }),
    ];

    const detail = computeInsightForChange(CHANGE_CHECKOUT_ON, [CHANGE_CHECKOUT_ON], receipts);

    expect(detail.simulated).toBe(false);
    expect(detail.insight.runsBefore).toBe(2);
    expect(detail.insight.runsAfter).toBe(5);
    expect(detail.insight.passRateBefore).toBe(1);
    expect(detail.insight.passRateAfter).toBe(0.4);
    expect(detail.insight.firstFailureAfterChange).toContain('checkout-pro-upgrade [beta_user]');
    expect(detail.insight.firstFailureAfterChange).toContain('r4');
    expect(detail.insight.flakyTests).toEqual([]);
    expect(detail.insight.confidence).toBe('medium');
  });

  it('detects flaky tests (pass/fail flips without intervening change) and links nearest change', () => {
    const receipts: Receipt[] = [
      makeReceipt({
        id: 'r1',
        changeId: 'chg_real_001',
        startedAt: '2026-11-22T12:01:00.000Z',
        testId: 'checkout-starter-upgrade',
        identity: 'beta_user',
        passed: true,
      }),
      makeReceipt({
        id: 'r2',
        changeId: 'chg_real_001',
        startedAt: '2026-11-22T12:02:00.000Z',
        testId: 'checkout-starter-upgrade',
        identity: 'beta_user',
        passed: false,
      }),
      makeReceipt({
        id: 'r3',
        changeId: 'chg_real_001',
        startedAt: '2026-11-22T12:03:00.000Z',
        testId: 'checkout-starter-upgrade',
        identity: 'beta_user',
        passed: true,
      }),
    ];

    const flaky = detectFlakyTests(receipts, [CHANGE_CHECKOUT_ON]);
    expect(flaky).toHaveLength(1);
    expect(flaky[0]).toMatchObject({
      testId: 'checkout-starter-upgrade',
      identity: 'beta_user',
      passCount: 2,
      failCount: 1,
      nearestChangeId: 'chg_real_001',
      nearestChangeFlag: 'new_checkout',
    });

    const detail = computeInsightForChange(CHANGE_CHECKOUT_ON, [CHANGE_CHECKOUT_ON], receipts);
    expect(detail.insight.flakyTests).toEqual(['checkout-starter-upgrade']);
  });

  it('does NOT misclassify a deterministic pass->fail across a flag change as flaky', () => {
    const receipts: Receipt[] = [
      makeReceipt({
        id: 'before_pass',
        startedAt: '2026-11-22T11:55:00.000Z',
        testId: 'checkout-pro-upgrade',
        identity: 'beta_user',
        passed: true,
      }),
      makeReceipt({
        id: 'after_fail',
        changeId: 'chg_real_001',
        startedAt: '2026-11-22T12:05:00.000Z',
        testId: 'checkout-pro-upgrade',
        identity: 'beta_user',
        passed: false,
      }),
    ];

    expect(detectFlakyTests(receipts, [CHANGE_CHECKOUT_ON])).toEqual([]);
  });

  it('enforces exact SPEC.md section 8 confidence heuristic thresholds', () => {
    expect(
      computeConfidence({
        runsAfter: 4,
        passRateBefore: 1,
        passRateAfter: 0,
        flakyTestCount: 0,
      })
    ).toBe('low');

    expect(
      computeConfidence({
        runsAfter: 5,
        passRateBefore: 1,
        passRateAfter: 0,
        flakyTestCount: 0,
      })
    ).toBe('medium');

    expect(
      computeConfidence({
        runsAfter: 14,
        passRateBefore: 1,
        passRateAfter: 0,
        flakyTestCount: 0,
      })
    ).toBe('medium');

    expect(
      computeConfidence({
        runsAfter: 15,
        passRateBefore: 1,
        passRateAfter: 0.5,
        flakyTestCount: 0,
      })
    ).toBe('high');

    // >= 15 runs but flaky -> stays medium instead of high
    expect(
      computeConfidence({
        runsAfter: 18,
        passRateBefore: 1,
        passRateAfter: 0.5,
        flakyTestCount: 1,
      })
    ).toBe('medium');
  });

  it('never silently mixes simulated receipts into real FlagChange insights', () => {
    const simulatedChange: FlagChange = {
      id: 'chg_sim_checkout_on',
      detectedAt: '2026-11-22T12:00:00.000Z',
      flagName: 'new_checkout',
      kind: 'toggle',
      before: { enabled: false, value: null },
      after: { enabled: true, value: null },
      source: 'poll',
    };

    const receipts: Receipt[] = [
      // Real run: passed
      makeReceipt({
        id: 'real_1',
        changeId: 'chg_real_001',
        startedAt: '2026-11-22T12:01:00.000Z',
        passed: true,
        simulated: false,
        trigger: 'change',
      }),
      // Simulated runs: failed
      makeReceipt({
        id: 'sim_1',
        changeId: 'chg_sim_checkout_on',
        startedAt: '2026-11-22T12:02:00.000Z',
        passed: false,
        simulated: true,
        trigger: 'seed',
      }),
      makeReceipt({
        id: 'sim_2',
        startedAt: '2026-11-22T12:03:00.000Z',
        passed: false,
        simulated: true,
        trigger: 'seed',
      }),
    ];

    const all = computeAllInsights([CHANGE_CHECKOUT_ON, simulatedChange], receipts);
    const realInsight = all.find((d) => d.insight.changeId === 'chg_real_001')!;
    const simInsight = all.find((d) => d.insight.changeId === 'chg_sim_checkout_on')!;

    expect(realInsight.simulated).toBe(false);
    expect(realInsight.insight.runsAfter).toBe(1);
    expect(realInsight.insight.passRateAfter).toBe(1);

    expect(simInsight.simulated).toBe(true);
    expect(simInsight.insight.runsAfter).toBe(2);
    expect(simInsight.insight.passRateAfter).toBe(0);
  });
});
