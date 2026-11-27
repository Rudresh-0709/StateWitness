import { describe, expect, it, vi } from 'vitest';
import {
  FlagsmithAuthError,
  FlagsmithClient,
  StaleChangeError,
  UnsupportedVersioningModeError,
  type FetchLike,
  type FlagsmithConfig,
} from '../flagsmith.ts';

const TEST_CONFIG: FlagsmithConfig = {
  apiKey: 'test-management-key',
  envKey: 'test-env-key',
  projectId: '42',
  environmentId: 'test-env-key',
  adminApiBase: 'https://api.flagsmith.com',
  edgeApiBase: 'https://edge.api.flagsmith.com',
  timeoutMs: 3000,
  maxRetries: 1,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('FlagsmithClient (mocked HTTP)', () => {
  it('snapshot() lists features + environment feature states and excludes segment overrides', async () => {
    const calls: Array<{ url: string; auth: string | null }> = [];
    const fetchMock: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, auth: headers.get('Authorization') });

      if (url.includes('/projects/42/features/')) {
        return jsonResponse({
          results: [
            { id: 101, name: 'new_checkout' },
            { id: 102, name: 'pro_export' },
            { id: 103, name: 'promo_banner' },
          ],
        });
      }
      if (url.includes('/environments/test-env-key/featurestates/')) {
        return jsonResponse({
          results: [
            { id: 1, feature: 101, enabled: false, feature_state_value: null, feature_segment: null, identity: null },
            { id: 2, feature: 102, enabled: false, feature_state_value: null, feature_segment: null, identity: null },
            // Segment override row should be ignored in environment default snapshot
            { id: 3, feature: 102, enabled: true, feature_state_value: null, feature_segment: 99, identity: null },
            { id: 4, feature: 103, enabled: true, feature_state_value: 'Launch', feature_segment: null, identity: null },
          ],
        });
      }
      return jsonResponse({}, 404);
    };

    const client = new FlagsmithClient(TEST_CONFIG, fetchMock);
    const snap = await client.snapshot();

    expect(calls.every((c) => c.auth === 'Api-Key test-management-key')).toBe(true);
    expect(snap.flags).toEqual({
      new_checkout: { enabled: false, value: null },
      pro_export: { enabled: false, value: null },
      promo_banner: { enabled: true, value: 'Launch' },
    });
  });

  it('evaluateIdentity() hits Edge Identities API and returns distinct states for free_tier_user vs beta_user', async () => {
    const fetchMock: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      expect(headers.get('X-Environment-Key')).toBe('test-env-key');

      if (url.includes('identifier=beta_user')) {
        return jsonResponse({
          flags: [
            { feature: { id: 101, name: 'new_checkout' }, enabled: false, feature_state_value: null },
            { feature: { id: 102, name: 'pro_export' }, enabled: true, feature_state_value: null },
          ],
        });
      }

      return jsonResponse({
        flags: [
          { feature: { id: 101, name: 'new_checkout' }, enabled: false, feature_state_value: null },
          { feature: { id: 102, name: 'pro_export' }, enabled: false, feature_state_value: null },
        ],
      });
    };

    const client = new FlagsmithClient(TEST_CONFIG, fetchMock);
    const free = await client.evaluateIdentity('free_tier_user');
    const beta = await client.evaluateIdentity('beta_user');

    expect(free.pro_export.enabled).toBe(false);
    expect(beta.pro_export.enabled).toBe(true);
  });

  it('detectVersioningMode() distinguishes v1, v2, and change_requests_required', async () => {
    const makeClient = (envBody: unknown) =>
      new FlagsmithClient(TEST_CONFIG, async () => jsonResponse(envBody));

    const v1 = await makeClient({
      name: 'Staging',
      api_key: 'test-env-key',
      use_v2_feature_versioning: false,
      minimum_change_request_approvals: null,
    }).detectVersioningMode();
    expect(v1.mode).toBe('v1');

    const v2 = await makeClient({
      name: 'Staging',
      api_key: 'test-env-key',
      use_v2_feature_versioning: true,
      minimum_change_request_approvals: null,
    }).detectVersioningMode();
    expect(v2.mode).toBe('v2');

    const cr = await makeClient({
      name: 'Staging',
      api_key: 'test-env-key',
      use_v2_feature_versioning: true,
      minimum_change_request_approvals: 1,
    }).detectVersioningMode();
    expect(cr.mode).toBe('change_requests_required');
  });

  it('applyChange() enforces stale-change guard and refuses writes when live state drifted', async () => {
    const writeSpy = vi.fn();
    const fetchMock: FetchLike = async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT' || init?.method === 'PATCH') {
        writeSpy(url);
      }
      if (url.includes('/projects/42/features/')) {
        return jsonResponse({ results: [{ id: 101, name: 'new_checkout' }] });
      }
      if (url.includes('/featurestates/')) {
        // Live state is already false, while caller expected true
        return jsonResponse({
          results: [{ id: 1, feature: 101, enabled: false, feature_state_value: null }],
        });
      }
      return jsonResponse({}, 404);
    };

    const client = new FlagsmithClient(TEST_CONFIG, fetchMock);
    await expect(
      client.applyChange({
        flagName: 'new_checkout',
        revertTo: { enabled: false, value: null },
        confirmation: {
          confirmed: true,
          expectedCurrentValue: { enabled: true, value: null },
        },
      })
    ).rejects.toBeInstanceOf(StaleChangeError);

    expect(writeSpy).not.toHaveBeenCalled();
  });

  it('applyChange() refuses direct write on change_requests_required environments', async () => {
    const fetchMock: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('/projects/42/features/')) {
        return jsonResponse({ results: [{ id: 101, name: 'new_checkout' }] });
      }
      if (url.includes('/featurestates/')) {
        return jsonResponse({
          results: [{ id: 1, feature: 101, enabled: true, feature_state_value: null }],
        });
      }
      if (url.endsWith('/environments/test-env-key/')) {
        return jsonResponse({
          name: 'Staging',
          api_key: 'test-env-key',
          use_v2_feature_versioning: true,
          minimum_change_request_approvals: 2,
        });
      }
      return jsonResponse({}, 404);
    };

    const client = new FlagsmithClient(TEST_CONFIG, fetchMock);
    await expect(
      client.applyChange({
        flagName: 'new_checkout',
        revertTo: { enabled: false, value: null },
        confirmation: {
          confirmed: true,
          expectedCurrentValue: { enabled: true, value: null },
        },
      })
    ).rejects.toBeInstanceOf(UnsupportedVersioningModeError);
  });

  it('applyChange() writes via v2 PATCH endpoint and reads back verified state', async () => {
    let liveEnabled = true;
    let patchCalled = false;

    const fetchMock: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes('/projects/42/features/')) {
        return jsonResponse({ results: [{ id: 101, name: 'new_checkout' }] });
      }
      if (url.includes('/featurestates/')) {
        return jsonResponse({
          results: [{ id: 1, feature: 101, enabled: liveEnabled, feature_state_value: null }],
        });
      }
      if (url.endsWith('/environments/test-env-key/')) {
        return jsonResponse({
          name: 'Staging',
          api_key: 'test-env-key',
          use_v2_feature_versioning: true,
          minimum_change_request_approvals: null,
        });
      }
      if (url.includes('/api/__future__/environments/test-env-key/features/101/') && init?.method === 'PATCH') {
        patchCalled = true;
        liveEnabled = false;
        return jsonResponse({ ok: true });
      }
      return jsonResponse({}, 404);
    };

    const client = new FlagsmithClient(TEST_CONFIG, fetchMock);
    const res = await client.applyChange({
      flagName: 'new_checkout',
      revertTo: { enabled: false, value: null },
      confirmation: {
        confirmed: true,
        expectedCurrentValue: { enabled: true, value: null },
      },
    });

    expect(patchCalled).toBe(true);
    expect(res.versioningMode).toBe('v2');
    expect(res.readBackValue.enabled).toBe(false);
  });

  it('automatically retries Admin API with Authorization: Token when Api-Key returns 401', async () => {
    const authHeadersSeen: Array<string | null> = [];
    const fetchMock: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');
      authHeadersSeen.push(auth);

      if (auth?.startsWith('Api-Key ')) {
        return jsonResponse({ detail: 'Valid Master API Key not found.' }, 401);
      }

      if (url.includes('/projects/42/features/')) {
        return jsonResponse({ results: [{ id: 101, name: 'new_checkout' }] });
      }
      if (url.includes('/environments/test-env-key/featurestates/')) {
        return jsonResponse({
          results: [{ id: 1, feature: 101, enabled: true, feature_state_value: null }],
        });
      }
      return jsonResponse({}, 404);
    };

    const client = new FlagsmithClient(TEST_CONFIG, fetchMock);
    const detailed = await client.snapshotDetailed();

    expect(authHeadersSeen.some((h) => h === 'Api-Key test-management-key')).toBe(true);
    expect(authHeadersSeen.some((h) => h === 'Token test-management-key')).toBe(true);
    expect(detailed.sourceApi).toBe('admin');
    expect(detailed.snapshot.flags.new_checkout).toEqual({ enabled: true, value: null });
    expect(client.getAdminAuthStatus()).toMatchObject({
      scheme: 'Token',
      failed: false,
      warning: null,
    });
  });

  it('falls back to Edge API read-only snapshots on Admin 401 and refuses applyChange() writes', async () => {
    const writeSpy = vi.fn();
    const fetchMock: FetchLike = async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT' || init?.method === 'PATCH') {
        writeSpy(url);
      }
      if (url.startsWith('https://api.flagsmith.com/')) {
        return jsonResponse({ detail: 'Valid Master API Key not found.' }, 401);
      }
      if (url === 'https://edge.api.flagsmith.com/api/v1/flags/') {
        const headers = new Headers(init?.headers);
        expect(headers.get('X-Environment-Key')).toBe('test-env-key');
        return jsonResponse([
          { feature: { id: 101, name: 'new_checkout' }, enabled: true, feature_state_value: null },
          { feature: { id: 103, name: 'promo_banner' }, enabled: true, feature_state_value: 'Launch' },
        ]);
      }
      return jsonResponse({}, 404);
    };

    const client = new FlagsmithClient(
      { ...TEST_CONFIG, apiKey: 'ser.example-server-sdk-key' },
      fetchMock
    );

    const versioning = await client.detectVersioningMode();
    expect(versioning.mode).toBe('unknown');
    expect(versioning.adminAuthStatus).toBe('auth_failed');
    expect(versioning.adminAuthWarning).toContain('Server-side SDK key');

    const detailed = await client.snapshotDetailed();
    expect(detailed.sourceApi).toBe('edge');
    expect(detailed.snapshot.flags).toEqual({
      new_checkout: { enabled: true, value: null },
      promo_banner: { enabled: true, value: 'Launch' },
    });

    await expect(
      client.applyChange({
        flagName: 'new_checkout',
        revertTo: { enabled: false, value: null },
        confirmation: {
          confirmed: true,
          expectedCurrentValue: { enabled: true, value: null },
        },
      })
    ).rejects.toBeInstanceOf(FlagsmithAuthError);

    expect(writeSpy).not.toHaveBeenCalled();
  });
});

