import type {
  FlagChange,
  FlagValue,
  Insight,
  Receipt,
  RevertProposal,
  Selection,
  TestCase,
} from '../../shared/types.ts';

export interface ServerStatus {
  phase: number;
  flagsmithConfigured: boolean;
  geminiConfigured: boolean;
  geminiModel: string;
  geminiLastError: string | null;
  versioningMode: string;
  changeRequestsRequired: boolean;
  adminAuthStatus: string;
  adminAuthWarning: string | null;
  watcher: {
    running: boolean;
    pollIntervalSeconds: number;
    lastPollAt: string | null;
    lastError: string | null;
    changeCount: number;
  };
  simulatedChangeCount: number;
  runner: {
    activeRuns: number;
    queuedRuns: number;
    maxConcurrentRuns: number;
    maxQueueSize: number;
    runTimeoutMs: number;
    testCount: number;
  };
  selectionCount: number;
  receiptCount: number;
}

export interface FlakyTestDetail {
  testId: string;
  identity: string;
  passCount: number;
  failCount: number;
  nearestChangeId: string | null;
  nearestChangeFlag: string | null;
}

export interface EnrichedInsight extends Insight {
  explanationUsedFallback?: boolean;
  flakyDetails?: FlakyTestDetail[];
  simulated: boolean;
}

export interface RevertProposalDetail extends RevertProposal {
  versioningMode: string;
  simulated: boolean;
  alreadyReverted: boolean;
  blockedReason?: string;
}

export interface ApplyRevertResult {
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

export class ApiError extends Error {
  public readonly status: number;
  public readonly details?: Record<string, unknown>;

  constructor(message: string, status: number, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export function resolveApiBase(): string {
  if (typeof window !== 'undefined' && window.location.port === '5173') {
    const base = import.meta.env.VITE_SERVER_URL || 'http://localhost:4000';
    return base.replace(/\/$/, '');
  }
  return '';
}

export function resolveAssetUrl(assetPath: string): string {
  if (assetPath.startsWith('http://') || assetPath.startsWith('https://')) {
    return assetPath;
  }
  return `${resolveApiBase()}${assetPath}`;
}

export function resolveTargetAppUrl(identity: string): string {
  const base =
    typeof window !== 'undefined' && window.location.port === '5173'
      ? 'http://localhost:5174'
      : '';
  return `${base}/?identity=${encodeURIComponent(identity)}`;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${resolveApiBase()}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const message =
      (parsed && typeof parsed.error === 'string' && parsed.error) ||
      `Request failed with HTTP ${res.status}`;
    const details =
      parsed && typeof parsed.details === 'object' && parsed.details !== null
        ? (parsed.details as Record<string, unknown>)
        : undefined;
    throw new ApiError(message, res.status, details);
  }

  return (parsed ?? {}) as T;
}

export const api = {
  getStatus: () => fetchJson<ServerStatus>('/api/status'),
  getTests: () => fetchJson<TestCase[]>('/api/tests'),
  getChanges: (includeSimulated = true) =>
    fetchJson<FlagChange[]>(`/api/changes?includeSimulated=${includeSimulated}`),
  getSelections: () => fetchJson<Selection[]>('/api/selections'),
  getInsights: (includeSimulated = true) =>
    fetchJson<EnrichedInsight[]>(
      `/api/insights?includeSimulated=${includeSimulated}&explain=true`
    ),
  getReceipts: (limit = 100) => fetchJson<Receipt[]>(`/api/receipts?limit=${limit}`),
  triggerPoll: () => fetchJson<{ polledAt: string; detectedChanges: FlagChange[] }>('/api/poll', { method: 'POST' }),
  reselectChange: (changeId: string) =>
    fetchJson<Selection>(`/api/changes/${encodeURIComponent(changeId)}/select`, {
      method: 'POST',
    }),
  runManualTest: (payload: { testId: string; identity: string; changeId?: string }) =>
    fetchJson<Receipt>('/api/runs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getRevertProposal: (changeId: string) =>
    fetchJson<RevertProposalDetail>(
      `/api/changes/${encodeURIComponent(changeId)}/revert-proposal`
    ),
  applyRevert: (
    changeId: string,
    payload: { confirmed: true; expectedCurrentValue: FlagValue }
  ) =>
    fetchJson<ApplyRevertResult>(
      `/api/changes/${encodeURIComponent(changeId)}/revert`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
};

export function isSimulatedChange(change: FlagChange): boolean {
  return change.id.startsWith('chg_sim_');
}

export function formatFlagValue(val: FlagValue | undefined): string {
  if (!val) return 'OFF';
  const base = val.enabled ? 'ON' : 'OFF';
  const extras: string[] = [];
  if (val.value !== undefined && val.value !== null && val.value !== '') {
    extras.push(`"${val.value}"`);
  }
  if (val.rolloutPct !== undefined && val.rolloutPct !== null) {
    extras.push(`${val.rolloutPct}%`);
  }
  return extras.length > 0 ? `${base} (${extras.join(', ')})` : base;
}

export function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
