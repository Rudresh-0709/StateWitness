import { z } from 'zod';

/**
 * Shared TypeScript contracts for StateWitness (SPEC.md Section 8).
 * Used across target-app, server, dashboard, and tests workspaces.
 */

export type TestIdentity = 'free_tier_user' | 'beta_user';

export const TEST_IDENTITIES: readonly TestIdentity[] = [
  'free_tier_user',
  'beta_user',
] as const;

export type TargetFlagName = 'new_checkout' | 'pro_export' | 'promo_banner';

export const TARGET_FLAG_NAMES: readonly TargetFlagName[] = [
  'new_checkout',
  'pro_export',
  'promo_banner',
] as const;

export const FlagValueSchema = z.object({
  enabled: z.boolean(),
  value: z.string().nullable().optional(),
  rolloutPct: z.number().min(0).max(100).nullable().optional(),
});

export type FlagValue = z.infer<typeof FlagValueSchema>;

export type FlagSnapshot = {
  takenAt: string;
  flags: Record<string, FlagValue>;
};

export type FlagChangeKind = 'toggle' | 'value' | 'rollout' | 'rule' | 'unknown';

export type FlagChangeSource = 'poll' | 'webhook' | 'audit';

export type FlagChange = {
  id: string;
  detectedAt: string;
  flagName: string;
  kind: FlagChangeKind;
  before: FlagValue;
  after: FlagValue;
  source: FlagChangeSource;
};

export type TestCase = {
  id: string;
  file: string;
  tags: string[];
  identities: string[];
};

export type Selection = {
  changeId: string;
  selected: { testId: string; identity: string; reason: string }[];
  skipped: { testId: string; reason: string }[];
  noRunReason?: string;
  usedFallback: boolean;
};

export type ReceiptTrigger = 'change' | 'manual' | 'seed';

export type Receipt = {
  id: string;
  changeId?: string;
  startedAt: string;
  identity: string;
  testId: string;
  flagStateServer: Record<string, FlagValue>;
  flagStateObserved: Record<string, FlagValue>;
  stateMismatch: boolean;
  passed: boolean;
  errors: string[];
  screenshot?: string;
  durationMs: number;
  trigger: ReceiptTrigger;
  simulated: boolean;
};

export type ConfidenceLevel = 'low' | 'medium' | 'high';

export type Insight = {
  changeId: string;
  flagName: string;
  runsBefore: number;
  runsAfter: number;
  passRateBefore: number | null;
  passRateAfter: number | null;
  firstFailureAfterChange?: string;
  flakyTests: string[];
  confidence: ConfidenceLevel;
  explanation?: string;
};

export type FlagsmithWriteMethod = 'MCP' | 'CLI' | 'API';

export type RevertProposal = {
  changeId: string;
  flagName: string;
  method: FlagsmithWriteMethod;
  request: unknown;
  expectedCurrentValue: FlagValue;
  revertTo: FlagValue;
};

/**
 * Safety invariant schema (AGENTS.md):
 * Applying a Flagsmith revert MUST carry explicit human confirmation (`confirmed: true`)
 * AND the `expectedCurrentValue` for the server-side stale-change guard.
 */
export const ApplyRevertRequestSchema = z.object({
  confirmed: z.literal(true),
  expectedCurrentValue: FlagValueSchema,
});

export type ApplyRevertRequest = z.infer<typeof ApplyRevertRequestSchema>;

export type HealthResponse = {
  status: 'ok';
  service: 'statewitness-server';
  phase: number;
  timestamp: string;
};
