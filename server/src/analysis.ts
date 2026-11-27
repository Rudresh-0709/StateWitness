import type {
  ConfidenceLevel,
  FlagChange,
  Insight,
  Receipt,
} from '../../shared/types.ts';

export interface FlakyTestDetail {
  testId: string;
  identity: string;
  passCount: number;
  failCount: number;
  nearestChangeId: string | null;
  nearestChangeFlag: string | null;
}

export interface ComputedInsightDetail {
  insight: Insight;
  flakyDetails: FlakyTestDetail[];
  simulated: boolean;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function isSimulatedChangeId(changeId: string): boolean {
  return changeId.startsWith('chg_sim_');
}

/**
 * Confidence heuristic (SPEC.md §8 — heuristic from run counts, NOT a statistical test):
 * - `low`    if runsAfter < 5
 * - `medium` if 5 <= runsAfter <= 14
 * - `high`   if runsAfter >= 15 AND the pass-rate change is consistent
 *            (measurable pass-rate shift or steady outcome without flaky flips)
 */
export function computeConfidence(params: {
  runsAfter: number;
  passRateBefore: number | null;
  passRateAfter: number | null;
  flakyTestCount: number;
}): ConfidenceLevel {
  const { runsAfter, passRateBefore, passRateAfter, flakyTestCount } = params;
  if (runsAfter < 5) {
    return 'low';
  }
  if (runsAfter < 15) {
    return 'medium';
  }

  const hasFlakyNoise = flakyTestCount > 0;
  const consistentShift =
    passRateAfter !== null &&
    (passRateBefore === null
      ? passRateAfter === 0 || passRateAfter === 1
      : Math.abs(passRateAfter - passRateBefore) >= 0.15 ||
        (passRateBefore === 1 && passRateAfter === 1));

  if (!hasFlakyNoise && consistentShift) {
    return 'high';
  }
  return 'medium';
}

function findNearestChangeForTimestamp(
  timestampIso: string,
  changes: FlagChange[]
): FlagChange | null {
  if (changes.length === 0) return null;
  const targetMs = Date.parse(timestampIso);
  if (Number.isNaN(targetMs)) return changes[0] ?? null;

  let nearest: FlagChange | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const chg of changes) {
    const chgMs = Date.parse(chg.detectedAt);
    if (Number.isNaN(chgMs)) continue;
    const distance = Math.abs(targetMs - chgMs);
    if (distance < bestDistance) {
      bestDistance = distance;
      nearest = chg;
    }
  }
  return nearest;
}

/**
 * Detects flaky tests (both pass and fail outcomes for the same `testId` + `identity`
 * under the same flag window) and associates each flaky test with its nearest `FlagChange`.
 */
export function detectFlakyTests(
  receipts: Receipt[],
  changes: FlagChange[]
): FlakyTestDetail[] {
  const byKey = new Map<string, Receipt[]>();

  for (const receipt of receipts) {
    const key = `${receipt.testId}::${receipt.identity}`;
    const list = byKey.get(key) ?? [];
    list.push(receipt);
    byKey.set(key, list);
  }

  const results: FlakyTestDetail[] = [];

  for (const group of byKey.values()) {
    const sorted = [...group].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    const passCount = sorted.filter((r) => r.passed).length;
    const failCount = sorted.length - passCount;

    if (passCount > 0 && failCount > 0) {
      // Check for a flip without an intervening flag change
      let flipTimestamp: string | null = null;
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        if (prev.passed !== curr.passed) {
          const prevMs = Date.parse(prev.startedAt);
          const currMs = Date.parse(curr.startedAt);
          const hasInterveningChange = changes.some((chg) => {
            const chgMs = Date.parse(chg.detectedAt);
            return chgMs > prevMs && chgMs <= currMs;
          });
          if (!hasInterveningChange) {
            flipTimestamp = curr.startedAt;
            break;
          }
        }
      }

      if (flipTimestamp) {
        const nearest = findNearestChangeForTimestamp(flipTimestamp, changes);
        results.push({
          testId: sorted[0].testId,
          identity: sorted[0].identity,
          passCount,
          failCount,
          nearestChangeId: nearest?.id ?? null,
          nearestChangeFlag: nearest?.flagName ?? null,
        });
      }
    }
  }

  return results.sort((a, b) =>
    `${a.testId}:${a.identity}`.localeCompare(`${b.testId}:${b.identity}`)
  );
}

/**
 * Computes a deterministic `Insight` for a single `FlagChange` strictly in code.
 *
 * Data integrity rule (AGENTS.md):
 * - Real changes NEVER mix in `simulated: true` receipts.
 * - Seeded/simulated changes (`chg_sim_*`) compute only over `simulated: true` receipts
 *   and return `simulated: true` so the UI labels them clearly as SIMULATED.
 */
export function computeInsightForChange(
  change: FlagChange,
  allChanges: FlagChange[],
  allReceipts: Receipt[]
): ComputedInsightDetail {
  const simulated = isSimulatedChangeId(change.id);

  // Strictly isolate real vs simulated cohorts
  const cohortReceipts = allReceipts.filter((r) => r.simulated === simulated);
  const cohortChanges = allChanges
    .filter((c) => isSimulatedChangeId(c.id) === simulated)
    .sort((a, b) => a.detectedAt.localeCompare(b.detectedAt));

  const sameFlagChanges = cohortChanges.filter((c) => c.flagName === change.flagName);
  const idx = sameFlagChanges.findIndex((c) => c.id === change.id);
  const prevSameFlagChange = idx > 0 ? sameFlagChanges[idx - 1] : null;
  const nextSameFlagChange =
    idx >= 0 && idx < sameFlagChanges.length - 1 ? sameFlagChanges[idx + 1] : null;

  const changeMs = Date.parse(change.detectedAt);
  const prevMs = prevSameFlagChange ? Date.parse(prevSameFlagChange.detectedAt) : null;
  const nextMs = nextSameFlagChange ? Date.parse(nextSameFlagChange.detectedAt) : null;

  const beforeReceipts = cohortReceipts.filter((r) => {
    if (r.changeId === change.id) return false;
    const ms = Date.parse(r.startedAt);
    if (Number.isNaN(ms) || Number.isNaN(changeMs)) return false;
    if (ms >= changeMs) return false;
    if (prevMs !== null && ms < prevMs) return false;
    return true;
  });

  const afterReceipts = cohortReceipts
    .filter((r) => {
      if (r.changeId === change.id) return true;
      const ms = Date.parse(r.startedAt);
      if (Number.isNaN(ms) || Number.isNaN(changeMs)) return false;
      if (ms < changeMs) return false;
      if (nextMs !== null && ms >= nextMs) return false;
      return true;
    })
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  const runsBefore = beforeReceipts.length;
  const runsAfter = afterReceipts.length;

  const passRateBefore =
    runsBefore > 0
      ? round4(beforeReceipts.filter((r) => r.passed).length / runsBefore)
      : null;
  const passRateAfter =
    runsAfter > 0
      ? round4(afterReceipts.filter((r) => r.passed).length / runsAfter)
      : null;

  const firstFailure = afterReceipts.find((r) => !r.passed);
  const firstFailureAfterChange = firstFailure
    ? `${firstFailure.testId} [${firstFailure.identity}] at ${firstFailure.startedAt} (${firstFailure.id})`
    : undefined;

  const flakyDetails = detectFlakyTests(afterReceipts, cohortChanges);
  const flakyTests = Array.from(new Set(flakyDetails.map((f) => f.testId)));

  const confidence = computeConfidence({
    runsAfter,
    passRateBefore,
    passRateAfter,
    flakyTestCount: flakyTests.length,
  });

  const insight: Insight = {
    changeId: change.id,
    flagName: change.flagName,
    runsBefore,
    runsAfter,
    passRateBefore,
    passRateAfter,
    ...(firstFailureAfterChange ? { firstFailureAfterChange } : {}),
    flakyTests,
    confidence,
  };

  return {
    insight,
    flakyDetails,
    simulated,
  };
}

export function computeAllInsights(
  changes: FlagChange[],
  receipts: Receipt[],
  options: { includeSimulated?: boolean } = {}
): ComputedInsightDetail[] {
  const includeSimulated = options.includeSimulated ?? true;
  const filteredChanges = includeSimulated
    ? changes
    : changes.filter((c) => !isSimulatedChangeId(c.id));

  return [...filteredChanges]
    .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt))
    .map((change) => computeInsightForChange(change, changes, receipts));
}
