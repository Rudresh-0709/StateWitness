import {
  ApplyRevertRequestSchema,
  type FlagChange,
  type FlagValue,
  type Receipt,
  type RevertProposal,
  type Selection,
  type TestCase,
} from '../../shared/types.ts';
import { isSimulatedChangeId } from './analysis.ts';
import {
  FlagsmithAuthError,
  StaleChangeError,
  UnsupportedVersioningModeError,
  flagValuesEqual,
  type ApplyChangeResult,
  type DetailedSnapshot,
  type FlagRecordMeta,
  type VersioningInfo,
  type VersioningMode,
} from './flagsmith.ts';
import { selectTestsDeterministic } from './selector.ts';

export interface RevertFlagsmithClientLike {
  snapshotDetailed(): Promise<DetailedSnapshot>;
  detectVersioningMode(): Promise<VersioningInfo>;
  buildWriteRequestPreview(params: {
    versioning: VersioningInfo;
    record: FlagRecordMeta;
    revertTo: FlagValue;
  }): {
    httpMethod: 'PUT' | 'PATCH';
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  };
  applyChange(params: {
    flagName: string;
    revertTo: FlagValue;
    confirmation: { confirmed: true; expectedCurrentValue: FlagValue };
  }): Promise<ApplyChangeResult>;
}

export interface RevertRunnerLike {
  getManifest(): TestCase[];
  runTest(req: {
    testId: string;
    identity: string;
    trigger?: 'change' | 'manual' | 'seed';
    changeId?: string;
  }): Promise<Receipt>;
}

export interface RevertProposalResponse extends RevertProposal {
  versioningMode: VersioningMode | 'simulated';
  simulated: boolean;
  alreadyReverted: boolean;
  blockedReason?: string;
}

export interface ApplyRevertResponse {
  reverted: true;
  changeId: string;
  flagName: string;
  method: 'API';
  versioningMode: 'v1' | 'v2';
  before: FlagValue;
  after: FlagValue;
  readBackValue: FlagValue;
  verificationReceipts: Receipt[];
  verificationPassed: boolean;
  verificationReason?: string;
}

export class RevertValidationError extends Error {
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'RevertValidationError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * Builds the exact Flagsmith revert proposal displayed in the Phase 5 human Approval Modal.
 * Never mutates Flagsmith.
 */
export async function buildRevertProposal(params: {
  change: FlagChange;
  flagsmithClient: RevertFlagsmithClientLike | null;
}): Promise<RevertProposalResponse> {
  const { change, flagsmithClient } = params;
  const simulated = isSimulatedChangeId(change.id);

  if (simulated) {
    return {
      changeId: change.id,
      flagName: change.flagName,
      method: 'API',
      versioningMode: 'simulated',
      simulated: true,
      alreadyReverted: false,
      blockedReason:
        'This change is SIMULATED seed history. Live Flagsmith reverts are only permitted for real Flagsmith changes.',
      expectedCurrentValue: change.after,
      revertTo: change.before,
      request: {
        httpMethod: 'PATCH',
        url: 'https://api.flagsmith.com/api/__future__/environments/<environment-key>/features/<feature-id>/',
        headers: {
          Authorization: 'Api-Key <redacted-server-key>',
          'Content-Type': 'application/json',
        },
        body: {
          environment_default: {
            enabled: change.before.enabled,
            value:
              change.before.value === undefined || change.before.value === null
                ? null
                : { type: 'string', value: change.before.value },
          },
        },
      },
    };
  }

  if (!flagsmithClient) {
    throw new RevertValidationError(
      'Flagsmith credentials are not configured on the server. Cannot build live revert proposal.',
      503
    );
  }

  const [detailed, versioning] = await Promise.all([
    flagsmithClient.snapshotDetailed(),
    flagsmithClient.detectVersioningMode(),
  ]);

  const record = detailed.meta[change.flagName];
  if (!record) {
    throw new RevertValidationError(
      `Flag "${change.flagName}" was not found in the current Flagsmith environment.`,
      404
    );
  }

  let blockedReason: string | undefined;
  if (detailed.sourceApi !== 'admin' || versioning.adminAuthStatus === 'auth_failed') {
    blockedReason =
      versioning.adminAuthWarning ??
      'Flagsmith Management API authentication failed; read-only Edge fallback is active so direct reverts are blocked.';
  } else if (versioning.mode === 'change_requests_required') {
    blockedReason =
      'This Flagsmith environment requires Change Requests for edits; direct API revert writes are refused.';
  } else if (versioning.mode === 'unknown') {
    blockedReason =
      'Flagsmith environment versioning mode could not be verified; refusing direct write for safety.';
  }

  const alreadyReverted = flagValuesEqual(record.value, change.before);
  const requestPreview = flagsmithClient.buildWriteRequestPreview({
    versioning,
    record,
    revertTo: change.before,
  });

  return {
    changeId: change.id,
    flagName: change.flagName,
    method: 'API',
    versioningMode: versioning.mode,
    simulated: false,
    alreadyReverted,
    ...(blockedReason ? { blockedReason } : {}),
    expectedCurrentValue: record.value,
    revertTo: change.before,
    request: requestPreview,
  };
}

/**
 * Safely executes a human-approved Flagsmith revert:
 * 1. Validates `confirmed: true` + `expectedCurrentValue` via Zod (rejects unconfirmed requests).
 * 2. Refuses simulated changes so fake history never mutates Flagsmith.
 * 3. Delegates to `flagsmithClient.applyChange()` which enforces stale-change guard
 *    (re-read immediately before write), versioning-mode safety, and mandatory post-write readback.
 * 4. Automatically re-runs the relevant Playwright tests to verify recovery.
 */
export async function applyApprovedRevert(params: {
  change: FlagChange;
  rawBody: unknown;
  flagsmithClient: RevertFlagsmithClientLike | null;
  runner: RevertRunnerLike;
  existingSelection: Selection | null;
  onPostWritePoll?: () => Promise<void>;
}): Promise<ApplyRevertResponse> {
  const {
    change,
    rawBody,
    flagsmithClient,
    runner,
    existingSelection,
    onPostWritePoll,
  } = params;

  // 1. Strict human confirmation gate (AGENTS.md core invariant)
  const parsedConfirmation = ApplyRevertRequestSchema.safeParse(rawBody);
  if (!parsedConfirmation.success) {
    throw new RevertValidationError(
      'Explicit human confirmation (`confirmed: true`) and `expectedCurrentValue` are required to apply a Flagsmith revert.',
      400,
      { issues: parsedConfirmation.error.issues }
    );
  }

  // 2. Never allow a simulated change to mutate live Flagsmith
  if (isSimulatedChangeId(change.id)) {
    throw new RevertValidationError(
      'Cannot apply a live Flagsmith revert for a SIMULATED seeded change.',
      400
    );
  }

  if (!flagsmithClient) {
    throw new RevertValidationError(
      'Flagsmith credentials are not configured on the server.',
      503
    );
  }

  // 3. Stale-change guard + write + mandatory readback inside FlagsmithClient
  let applied: ApplyChangeResult;
  try {
    applied = await flagsmithClient.applyChange({
      flagName: change.flagName,
      revertTo: change.before,
      confirmation: parsedConfirmation.data,
    });
  } catch (err) {
    if (err instanceof StaleChangeError) {
      throw new RevertValidationError(err.message, 409, {
        code: 'STALE_CHANGE',
        expected: err.expected,
        actual: err.actual,
      });
    }
    if (err instanceof UnsupportedVersioningModeError) {
      throw new RevertValidationError(err.message, 409, {
        code: 'UNSUPPORTED_VERSIONING_MODE',
      });
    }
    if (err instanceof FlagsmithAuthError) {
      throw new RevertValidationError(err.message, 403, {
        code: 'ADMIN_AUTH_REQUIRED',
      });
    }
    throw err;
  }

  // Refresh watcher snapshot if available (non-blocking if it errors)
  if (onPostWritePoll) {
    await onPostWritePoll().catch(() => {});
  }

  // 4. Automatic post-revert verification re-run of relevant tests
  const selection =
    existingSelection && existingSelection.selected.length > 0
      ? existingSelection
      : selectTestsDeterministic(change, runner.getManifest(), 'post-revert verification');

  const verificationReceipts: Receipt[] = [];
  let verificationStartFailures = 0;
  for (const target of selection.selected) {
    try {
      const receipt = await runner.runTest({
        testId: target.testId,
        identity: target.identity,
        trigger: 'change',
        changeId: change.id,
      });
      verificationReceipts.push(receipt);
    } catch (err) {
      verificationStartFailures += 1;
      console.error(
        `[revert] Verification run failed to start for ${target.testId} (${target.identity}):`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  let verificationPassed = false;
  let verificationReason: string | undefined;

  if (verificationReceipts.length === 0) {
    verificationPassed = false;
    verificationReason =
      selection.selected.length === 0
        ? 'Not verified: no dependent Playwright tests were selected for this flag.'
        : 'Not verified: no verification receipts were produced (all verification runs failed to start).';
  } else if (verificationStartFailures > 0) {
    verificationPassed = false;
    verificationReason = `Not verified: ${verificationStartFailures} verification run(s) failed to start.`;
  } else if (!verificationReceipts.every((r) => r.passed)) {
    verificationPassed = false;
    verificationReason =
      'Verification failed: one or more post-revert Playwright runs did not pass.';
  } else {
    verificationPassed = true;
  }

  return {
    reverted: true,
    changeId: change.id,
    flagName: applied.flagName,
    method: applied.method,
    versioningMode: applied.versioningMode,
    before: applied.before,
    after: applied.after,
    readBackValue: applied.readBackValue,
    verificationReceipts,
    verificationPassed,
    ...(verificationReason ? { verificationReason } : {}),
  };
}
