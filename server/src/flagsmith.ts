import { z } from 'zod';
import {
  ApplyRevertRequestSchema,
  type ApplyRevertRequest,
  type FlagSnapshot,
  type FlagValue,
} from '../../shared/types.ts';

const DEFAULT_ADMIN_API_BASE = 'https://api.flagsmith.com';
const DEFAULT_EDGE_API_BASE = 'https://edge.api.flagsmith.com';
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_RETRIES = 2;

export type VersioningMode =
  | 'v1'
  | 'v2'
  | 'change_requests_required'
  | 'unknown';

export type AdminAuthScheme = 'Api-Key' | 'Token';

export type VersioningInfo = {
  mode: VersioningMode;
  useV2FeatureVersioning: boolean;
  changeRequestsRequired: boolean;
  environmentApiKey: string;
  environmentName?: string;
  adminAuthStatus: 'verified' | 'auth_failed' | 'unverified';
  adminAuthWarning?: string;
};

export type FlagRecordMeta = {
  featureId: number;
  featureStateId: number | null;
  flagName: string;
  value: FlagValue;
};

export type DetailedSnapshot = {
  snapshot: FlagSnapshot;
  meta: Record<string, FlagRecordMeta>;
  sourceApi: 'admin' | 'edge';
};

export type ApplyChangeResult = {
  applied: true;
  flagName: string;
  method: 'API';
  versioningMode: 'v1' | 'v2';
  before: FlagValue;
  after: FlagValue;
  readBackValue: FlagValue;
};

export class FlagsmithConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlagsmithConfigError';
  }
}

export class FlagsmithAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlagsmithAuthError';
  }
}

export class StaleChangeError extends Error {
  public readonly expected: FlagValue;
  public readonly actual: FlagValue;

  constructor(flagName: string, expected: FlagValue, actual: FlagValue) {
    super(
      `Stale change refused for "${flagName}": expected ${JSON.stringify(expected)}, but Flagsmith currently has ${JSON.stringify(actual)}.`
    );
    this.name = 'StaleChangeError';
    this.expected = expected;
    this.actual = actual;
  }
}

export class UnsupportedVersioningModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedVersioningModeError';
  }
}

export const FlagsmithConfigSchema = z.object({
  apiKey: z.string().min(1),
  envKey: z.string().min(1),
  projectId: z.string().min(1),
  environmentId: z.string().min(1),
  adminApiBase: z.string().url().default(DEFAULT_ADMIN_API_BASE),
  edgeApiBase: z.string().url().default(DEFAULT_EDGE_API_BASE),
  timeoutMs: z.number().int().min(500).max(30000).default(DEFAULT_TIMEOUT_MS),
  maxRetries: z.number().int().min(0).max(5).default(DEFAULT_MAX_RETRIES),
});

export type FlagsmithConfig = z.infer<typeof FlagsmithConfigSchema>;

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

const AdminFeatureSchema = z.object({
  id: z.number(),
  name: z.string(),
});

const AdminFeatureStateSchema = z.object({
  id: z.number(),
  feature: z.number(),
  enabled: z.boolean(),
  feature_state_value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  feature_segment: z.number().nullable().optional(),
  identity: z.number().nullable().optional(),
});

const AdminEnvironmentSchema = z.object({
  id: z.number().optional(),
  name: z.string().optional(),
  api_key: z.string(),
  use_v2_feature_versioning: z.boolean().optional().default(false),
  minimum_change_request_approvals: z.number().nullable().optional().default(null),
});

const EdgeFlagEntrySchema = z.object({
  enabled: z.boolean(),
  feature_state_value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  feature: z.object({
    id: z.number().optional(),
    name: z.string(),
  }),
});

const EdgeIdentityResponseSchema = z.object({
  flags: z.array(EdgeFlagEntrySchema),
});

function sanitizeSecretInput(raw: string): string {
  return raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^(Api-Key|Token|Bearer)\s+/i, '')
    .trim();
}

function normalizeRawValue(raw: string | number | boolean | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  return String(raw);
}

export function flagValuesEqual(a: FlagValue, b: FlagValue): boolean {
  return (
    a.enabled === b.enabled &&
    (a.value ?? null) === (b.value ?? null) &&
    (a.rolloutPct ?? null) === (b.rolloutPct ?? null)
  );
}

function extractResultsArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (
    payload !== null &&
    typeof payload === 'object' &&
    'results' in payload &&
    Array.isArray((payload as { results: unknown }).results)
  ) {
    return (payload as { results: unknown[] }).results;
  }
  return [];
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function redactPathForError(urlStr: string): string {
  try {
    const pathname = new URL(urlStr).pathname;
    return pathname.replace(/(\/environments\/)[^/]+(\/)/, '$1<env>$2');
  } catch {
    return '<flagsmith-url>';
  }
}

export function readFlagsmithConfigFromEnv(
  env: Record<string, string | undefined> = process.env
): FlagsmithConfig | null {
  const apiKey = sanitizeSecretInput(env.FLAGSMITH_API_KEY ?? '');
  const envKey = sanitizeSecretInput(env.FLAGSMITH_ENV_KEY ?? env.VITE_FLAGSMITH_ENV_KEY ?? '');
  const projectId = (env.FLAGSMITH_PROJECT_ID ?? '').trim();
  const environmentId = sanitizeSecretInput(env.FLAGSMITH_ENVIRONMENT_ID ?? envKey);

  if (!apiKey || !envKey || !projectId || !environmentId) {
    return null;
  }

  return FlagsmithConfigSchema.parse({
    apiKey,
    envKey,
    projectId,
    environmentId,
    adminApiBase: env.FLAGSMITH_ADMIN_API_BASE?.trim() || DEFAULT_ADMIN_API_BASE,
    edgeApiBase: env.FLAGSMITH_EDGE_API_BASE?.trim() || DEFAULT_EDGE_API_BASE,
  });
}

export class FlagsmithClient {
  private readonly config: FlagsmithConfig;
  private readonly fetchImpl: FetchLike;
  private resolvedEnvironmentApiKey: string | null = null;
  private adminAuthScheme: AdminAuthScheme = 'Api-Key';
  private adminAuthFailed = false;
  private adminAuthWarning: string | null = null;

  constructor(config: FlagsmithConfig, fetchImpl: FetchLike = fetch) {
    const parsed = FlagsmithConfigSchema.parse(config);
    this.config = {
      ...parsed,
      apiKey: sanitizeSecretInput(parsed.apiKey),
      envKey: sanitizeSecretInput(parsed.envKey),
      environmentId: sanitizeSecretInput(parsed.environmentId),
    };
    this.fetchImpl = fetchImpl;
  }

  public getAdminAuthStatus(): {
    scheme: AdminAuthScheme;
    failed: boolean;
    warning: string | null;
  } {
    return {
      scheme: this.adminAuthScheme,
      failed: this.adminAuthFailed,
      warning: this.adminAuthWarning,
    };
  }

  private async requestJson(url: string, init: RequestInit): Promise<unknown> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

      try {
        const response = await this.fetchImpl(url, {
          ...init,
          signal: controller.signal,
        });

        clearTimeout(timer);

        if (response.ok) {
          const text = await response.text();
          return text ? (JSON.parse(text) as unknown) : {};
        }

        const errorBody = await response.text().catch(() => '');
        const safePath = redactPathForError(url);
        const message = `Flagsmith HTTP ${response.status} on ${init.method ?? 'GET'} ${safePath}: ${errorBody.slice(0, 240)}`;

        if (response.status === 401 || response.status === 403) {
          throw new FlagsmithAuthError(message);
        }

        if (response.status === 409 && errorBody.includes('change_requests_enabled')) {
          throw new UnsupportedVersioningModeError(
            'Flagsmith environment has Change Requests enabled; direct publish writes are refused.'
          );
        }

        const httpError = new Error(message);
        if (isRetryableStatus(response.status) && attempt < this.config.maxRetries) {
          lastError = httpError;
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          continue;
        }

        throw httpError;
      } catch (err) {
        clearTimeout(timer);
        if (
          err instanceof UnsupportedVersioningModeError ||
          err instanceof FlagsmithAuthError
        ) {
          throw err;
        }
        const errorObj = err instanceof Error ? err : new Error(String(err));
        lastError = errorObj;

        const isAbortOrNetwork =
          errorObj.name === 'AbortError' ||
          errorObj.name === 'TypeError' ||
          errorObj.message.includes('fetch');

        if (isAbortOrNetwork && attempt < this.config.maxRetries) {
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          continue;
        }

        throw errorObj;
      }
    }

    throw lastError ?? new Error('Flagsmith request failed');
  }

  private adminHeaders(scheme: AdminAuthScheme = this.adminAuthScheme): Record<string, string> {
    return {
      Authorization: `${scheme} ${this.config.apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
  }

  private edgeHeaders(): Record<string, string> {
    return {
      'X-Environment-Key': this.config.envKey,
      Accept: 'application/json',
    };
  }

  /**
   * Executes an Admin Management API request. If `Authorization: Api-Key` fails with 401,
   * automatically tries `Authorization: Token` once (in case a user token was provided)
   * before marking Admin auth unavailable with an actionable warning.
   */
  private async requestAdminJson(url: string, init: Omit<RequestInit, 'headers'>): Promise<unknown> {
    if (this.adminAuthFailed) {
      throw new FlagsmithAuthError(
        this.adminAuthWarning ??
          'Flagsmith Admin API key was rejected (401). Set an Organisation Master API Key in FLAGSMITH_API_KEY.'
      );
    }

    try {
      return await this.requestJson(url, {
        ...init,
        headers: this.adminHeaders(this.adminAuthScheme),
      });
    } catch (err) {
      if (err instanceof FlagsmithAuthError && this.adminAuthScheme === 'Api-Key') {
        try {
          const result = await this.requestJson(url, {
            ...init,
            headers: this.adminHeaders('Token'),
          });
          this.adminAuthScheme = 'Token';
          this.adminAuthFailed = false;
          this.adminAuthWarning = null;
          return result;
        } catch (tokenErr) {
          if (tokenErr instanceof FlagsmithAuthError) {
            this.adminAuthFailed = true;
            const hint = this.config.apiKey.startsWith('ser.')
              ? 'FLAGSMITH_API_KEY appears to be a Server-side SDK key (ser.*). Management endpoints require an Organisation Master API Key; read-only polling has fallen back to the Flagsmith Edge API.'
              : 'Flagsmith Admin API rejected FLAGSMITH_API_KEY (401). Verify it is an Organisation Master API Key; read-only polling has fallen back to the Flagsmith Edge API.';
            this.adminAuthWarning = hint;
            throw new FlagsmithAuthError(hint);
          }
          throw tokenErr;
        }
      }
      throw err;
    }
  }

  /**
   * Resolves the environment API key needed for `/api/v1/environments/{api_key}/...`.
   */
  private async resolveEnvironmentApiKey(): Promise<string> {
    if (this.resolvedEnvironmentApiKey) {
      return this.resolvedEnvironmentApiKey;
    }

    if (/^\d+$/.test(this.config.environmentId)) {
      const envIdNum = Number(this.config.environmentId);
      const url = `${this.config.adminApiBase}/api/v1/projects/${encodeURIComponent(this.config.projectId)}/environments/`;
      const raw = await this.requestAdminJson(url, { method: 'GET' });
      const list = extractResultsArray(raw);
      for (const item of list) {
        const parsed = AdminEnvironmentSchema.safeParse(item);
        if (parsed.success && parsed.data.id === envIdNum) {
          this.resolvedEnvironmentApiKey = parsed.data.api_key;
          return parsed.data.api_key;
        }
      }
      this.resolvedEnvironmentApiKey = this.config.envKey;
      return this.config.envKey;
    }

    this.resolvedEnvironmentApiKey = this.config.environmentId;
    return this.resolvedEnvironmentApiKey;
  }

  /**
   * Detects the environment's feature versioning mode (`v1` vs `v2` vs `change_requests_required`).
   * Never crashes startup if Admin API auth fails — reports `unknown` + `adminAuthStatus: 'auth_failed'`.
   */
  public async detectVersioningMode(): Promise<VersioningInfo> {
    try {
      const envApiKey = await this.resolveEnvironmentApiKey();
      const url = `${this.config.adminApiBase}/api/v1/environments/${encodeURIComponent(envApiKey)}/`;
      const raw = await this.requestAdminJson(url, { method: 'GET' });

      const parsed = AdminEnvironmentSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          mode: 'unknown',
          useV2FeatureVersioning: false,
          changeRequestsRequired: false,
          environmentApiKey: envApiKey,
          adminAuthStatus: 'verified',
        };
      }

      const changeRequestsRequired =
        parsed.data.minimum_change_request_approvals !== null &&
        parsed.data.minimum_change_request_approvals !== undefined;
      const useV2 = Boolean(parsed.data.use_v2_feature_versioning);

      let mode: VersioningMode = useV2 ? 'v2' : 'v1';
      if (changeRequestsRequired) {
        mode = 'change_requests_required';
      }

      return {
        mode,
        useV2FeatureVersioning: useV2,
        changeRequestsRequired,
        environmentApiKey: parsed.data.api_key,
        environmentName: parsed.data.name,
        adminAuthStatus: 'verified',
      };
    } catch (err) {
      if (err instanceof FlagsmithAuthError) {
        return {
          mode: 'unknown',
          useV2FeatureVersioning: false,
          changeRequestsRequired: false,
          environmentApiKey: this.config.envKey,
          adminAuthStatus: 'auth_failed',
          adminAuthWarning: err.message,
        };
      }
      throw err;
    }
  }

  /**
   * Read-only snapshot fallback using the verified Flagsmith Edge Flags API (`X-Environment-Key`).
   * Used automatically when Admin Management API credentials return 401 so live flag polling
   * and change detection continue working seamlessly against Flagsmith Cloud.
   */
  private async snapshotViaEdgeApi(): Promise<DetailedSnapshot> {
    const url = `${this.config.edgeApiBase}/api/v1/flags/`;
    const raw = await this.requestJson(url, {
      method: 'GET',
      headers: this.edgeHeaders(),
    });

    const list = extractResultsArray(raw);
    const flags: Record<string, FlagValue> = {};
    const meta: Record<string, FlagRecordMeta> = {};

    for (const item of list) {
      const parsed = EdgeFlagEntrySchema.safeParse(item);
      if (!parsed.success) continue;

      const flagName = parsed.data.feature.name;
      const flagVal: FlagValue = {
        enabled: parsed.data.enabled,
        value: normalizeRawValue(parsed.data.feature_state_value),
      };

      flags[flagName] = flagVal;
      meta[flagName] = {
        featureId: parsed.data.feature.id ?? -1,
        featureStateId: null,
        flagName,
        value: flagVal,
      };
    }

    return {
      snapshot: {
        takenAt: new Date().toISOString(),
        flags,
      },
      meta,
      sourceApi: 'edge',
    };
  }

  /**
   * Captures a full snapshot of environment-level flag states.
   * Uses the Management API when authenticated, and falls back gracefully to the
   * Flagsmith Edge Flags API on Management API 401 auth errors.
   */
  public async snapshotDetailed(): Promise<DetailedSnapshot> {
    if (this.adminAuthFailed) {
      return this.snapshotViaEdgeApi();
    }

    try {
      const envApiKey = await this.resolveEnvironmentApiKey();
      const featuresUrl = `${this.config.adminApiBase}/api/v1/projects/${encodeURIComponent(this.config.projectId)}/features/?page_size=200`;
      const statesUrl = `${this.config.adminApiBase}/api/v1/environments/${encodeURIComponent(envApiKey)}/featurestates/?page_size=200`;

      const [featuresRaw, statesRaw] = await Promise.all([
        this.requestAdminJson(featuresUrl, { method: 'GET' }),
        this.requestAdminJson(statesUrl, { method: 'GET' }),
      ]);

      const featureNameById = new Map<number, string>();
      for (const item of extractResultsArray(featuresRaw)) {
        const parsed = AdminFeatureSchema.safeParse(item);
        if (parsed.success) {
          featureNameById.set(parsed.data.id, parsed.data.name);
        }
      }

      const flags: Record<string, FlagValue> = {};
      const meta: Record<string, FlagRecordMeta> = {};

      for (const item of extractResultsArray(statesRaw)) {
        const parsed = AdminFeatureStateSchema.safeParse(item);
        if (!parsed.success) continue;

        if (parsed.data.feature_segment !== null && parsed.data.feature_segment !== undefined) {
          continue;
        }
        if (parsed.data.identity !== null && parsed.data.identity !== undefined) {
          continue;
        }

        const flagName = featureNameById.get(parsed.data.feature);
        if (!flagName) continue;

        const flagVal: FlagValue = {
          enabled: parsed.data.enabled,
          value: normalizeRawValue(parsed.data.feature_state_value),
        };

        flags[flagName] = flagVal;
        meta[flagName] = {
          featureId: parsed.data.feature,
          featureStateId: parsed.data.id,
          flagName,
          value: flagVal,
        };
      }

      return {
        snapshot: {
          takenAt: new Date().toISOString(),
          flags,
        },
        meta,
        sourceApi: 'admin',
      };
    } catch (err) {
      if (err instanceof FlagsmithAuthError) {
        return this.snapshotViaEdgeApi();
      }
      throw err;
    }
  }

  /**
   * Returns a normalized FlagSnapshot of the configured Flagsmith environment.
   */
  public async snapshot(): Promise<FlagSnapshot> {
    const detailed = await this.snapshotDetailed();
    return detailed.snapshot;
  }

  /**
   * Evaluates feature flags server-side for a specific identity via the Flagsmith Edge Identities API.
   */
  public async evaluateIdentity(identity: string): Promise<Record<string, FlagValue>> {
    const cleanIdentity = z.string().trim().min(1).max(128).parse(identity);
    const url = `${this.config.edgeApiBase}/api/v1/identities/?identifier=${encodeURIComponent(cleanIdentity)}&transient=false`;
    const raw = await this.requestJson(url, {
      method: 'GET',
      headers: this.edgeHeaders(),
    });

    const parsed = EdgeIdentityResponseSchema.parse(raw);
    const evaluated: Record<string, FlagValue> = {};

    for (const entry of parsed.flags) {
      evaluated[entry.feature.name] = {
        enabled: entry.enabled,
        value: normalizeRawValue(entry.feature_state_value),
      };
    }

    return evaluated;
  }

  /**
   * Re-reads the current environment-default state of a single flag from Flagsmith.
   */
  public async readBack(flagName: string): Promise<FlagValue> {
    const cleanName = z.string().trim().min(1).parse(flagName);
    const { snapshot } = await this.snapshotDetailed();
    const value = snapshot.flags[cleanName];
    if (!value) {
      throw new Error(`Flag "${cleanName}" not found in Flagsmith environment.`);
    }
    return value;
  }

  /**
   * Builds a sanitized preview of the exact HTTP write request that `applyChange()`
   * will send for this flag, using the environment's detected versioning mode (`v1` vs `v2`).
   * Never includes the raw Management API key.
   */
  public buildWriteRequestPreview(params: {
    versioning: VersioningInfo;
    record: FlagRecordMeta;
    revertTo: FlagValue;
  }): {
    httpMethod: 'PUT' | 'PATCH';
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  } {
    const { versioning, record, revertTo } = params;
    const redactedEnv = '<environment-key>';

    if (versioning.mode === 'v1') {
      const stateId = record.featureStateId ?? '<feature-state-id>';
      return {
        httpMethod: 'PUT',
        url: `${this.config.adminApiBase}/api/v1/environments/${redactedEnv}/featurestates/${stateId}/`,
        headers: {
          Authorization: `${this.adminAuthScheme} <redacted-server-key>`,
          'Content-Type': 'application/json',
        },
        body: {
          enabled: revertTo.enabled,
          feature_state_value: revertTo.value ?? null,
          feature: record.featureId,
        },
      };
    }

    const typedValue =
      revertTo.value === undefined || revertTo.value === null
        ? null
        : { type: 'string', value: revertTo.value };

    return {
      httpMethod: 'PATCH',
      url: `${this.config.adminApiBase}/api/__future__/environments/${redactedEnv}/features/${record.featureId}/`,
      headers: {
        Authorization: `${this.adminAuthScheme} <redacted-server-key>`,
        'Content-Type': 'application/json',
      },
      body: {
        environment_default: {
          enabled: revertTo.enabled,
          value: typedValue,
        },
      },
    };
  }

  /**
   * Safely applies a revert/change to a Flagsmith flag.
   *
   * Safety invariants (AGENTS.md):
   * 1. Requires explicit human confirmation (`confirmed: true`) validated via Zod.
   * 2. Requires valid Management API authentication (never attempts writes in Edge read-only mode).
   * 3. Stale-change guard: re-reads current value immediately before write and refuses if it differs from `expectedCurrentValue`.
   * 4. Checks environment versioning mode; refuses unsupported modes (e.g. Change Requests required).
   * 5. Reads back the live Flagsmith value after writing.
   */
  public async applyChange(params: {
    flagName: string;
    revertTo: FlagValue;
    confirmation: ApplyRevertRequest;
  }): Promise<ApplyChangeResult> {
    const validatedConfirmation = ApplyRevertRequestSchema.parse(params.confirmation);
    const cleanName = z.string().trim().min(1).parse(params.flagName);

    if (this.adminAuthFailed) {
      throw new FlagsmithAuthError(
        this.adminAuthWarning ??
          'Cannot apply Flagsmith write: Management API key is not authenticated.'
      );
    }

    // 1. Stale-change guard: re-read immediately before writing
    const detailedBefore = await this.snapshotDetailed();
    if (detailedBefore.sourceApi !== 'admin') {
      throw new FlagsmithAuthError(
        this.adminAuthWarning ??
          'Cannot apply Flagsmith write in read-only Edge fallback mode. Configure an Organisation Master API Key in FLAGSMITH_API_KEY.'
      );
    }

    const record = detailedBefore.meta[cleanName];
    if (!record) {
      throw new Error(`Flag "${cleanName}" not found in Flagsmith environment.`);
    }

    if (!flagValuesEqual(record.value, validatedConfirmation.expectedCurrentValue)) {
      throw new StaleChangeError(
        cleanName,
        validatedConfirmation.expectedCurrentValue,
        record.value
      );
    }

    // 2. Detect environment versioning mode and refuse unsupported write modes
    const versioning = await this.detectVersioningMode();
    if (versioning.mode === 'change_requests_required') {
      throw new UnsupportedVersioningModeError(
        `Environment "${versioning.environmentName ?? versioning.environmentApiKey}" requires Change Requests; direct revert writes are refused.`
      );
    }
    if (versioning.mode === 'unknown') {
      throw new UnsupportedVersioningModeError(
        'Could not determine Flagsmith environment versioning mode; refusing write for safety.'
      );
    }

    // 3. Perform verified REST write for v1 or v2
    if (versioning.mode === 'v1') {
      if (record.featureStateId === null) {
        throw new Error(`Missing featureStateId for v1 write on "${cleanName}".`);
      }
      const url = `${this.config.adminApiBase}/api/v1/environments/${encodeURIComponent(versioning.environmentApiKey)}/featurestates/${record.featureStateId}/`;
      await this.requestAdminJson(url, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: params.revertTo.enabled,
          feature_state_value: params.revertTo.value ?? null,
          feature: record.featureId,
        }),
      });
    } else {
      const url = `${this.config.adminApiBase}/api/__future__/environments/${encodeURIComponent(versioning.environmentApiKey)}/features/${record.featureId}/`;
      const typedValue =
        params.revertTo.value === undefined || params.revertTo.value === null
          ? null
          : { type: 'string', value: params.revertTo.value };

      await this.requestAdminJson(url, {
        method: 'PATCH',
        body: JSON.stringify({
          environment_default: {
            enabled: params.revertTo.enabled,
            value: typedValue,
          },
        }),
      });
    }

    // 4. Mandatory read-back after every write
    const readBackValue = await this.readBack(cleanName);

    return {
      applied: true,
      flagName: cleanName,
      method: 'API',
      versioningMode: versioning.mode,
      before: record.value,
      after: params.revertTo,
      readBackValue,
    };
  }
}
