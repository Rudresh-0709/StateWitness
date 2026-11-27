import type {
  FlagChange,
  Receipt,
  Selection,
  TestCase,
} from '../../shared/types.ts';
import type { SelectionStore } from './selector.ts';
import { selectTestsForChange, type SelectTestsOptions } from './selector.ts';

export interface PipelineRunnerLike {
  getManifest(): TestCase[];
  runTest(req: {
    testId: string;
    identity: string;
    trigger?: 'change' | 'manual' | 'seed';
    changeId?: string;
  }): Promise<Receipt>;
}

export interface ProcessChangeResult {
  change: FlagChange;
  selection: Selection;
  receipts: Receipt[];
}

/**
 * Core Phase 4 automation pipeline: FlagChange -> Agent Selector -> Playwright Runner.
 *
 * When a Flagsmith flag changes:
 * 1. Ask the selector agent (Gemini with deterministic tag-match fallback) which tests
 *    and identities to run, or legitimately decide to run nothing with a reason.
 * 2. Persist the Selection so the dashboard can show every selected/skipped reason.
 * 3. Automatically execute each selected (testId, identity) via TestRunner with
 *    `trigger: "change"` and `changeId: change.id`.
 */
export async function processFlagChange(params: {
  change: FlagChange;
  selectionStore: SelectionStore;
  runner: PipelineRunnerLike;
  selectorOptions?: SelectTestsOptions;
}): Promise<ProcessChangeResult> {
  const { change, selectionStore, runner, selectorOptions } = params;
  const manifest = runner.getManifest();

  const selection = await selectTestsForChange(change, manifest, selectorOptions);
  selectionStore.save(selection);

  if (selection.selected.length === 0) {
    console.log(
      `[pipeline] No tests selected for "${change.flagName}" (${change.id}): ${selection.noRunReason ?? 'no dependent tests'}`
    );
    return { change, selection, receipts: [] };
  }

  console.log(
    `[pipeline] Selected ${selection.selected.length} test run(s) for "${change.flagName}" (${change.id}, fallback=${selection.usedFallback})`
  );

  const receipts: Receipt[] = [];
  for (const item of selection.selected) {
    try {
      const receipt = await runner.runTest({
        testId: item.testId,
        identity: item.identity,
        trigger: 'change',
        changeId: change.id,
      });
      receipts.push(receipt);
    } catch (err) {
      console.error(
        `[pipeline] Auto-run failed for ${item.testId} (${item.identity}) on change ${change.id}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return { change, selection, receipts };
}
