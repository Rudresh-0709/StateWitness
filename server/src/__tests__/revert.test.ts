import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { FlagChange, FlagValue, Receipt } from '../../../shared/types.ts';
import {
  FlagsmithClient,
  type FetchLike,
  type FlagsmithConfig,
} from '../flagsmith.ts';
import {
  applyApprovedRevert,
  buildRevertProposal,
  RevertValidationError,
} from '../revert.ts';
import { loadTestManifest } from '../runner.ts';

const MANIFEST = loadTestManifest(path.resolve(process.cwd(), 'tests/manifest.json'));

const TEST_CONFIG: FlagsmithConfig = {
  apiKey: 'test-management-key',
  envKey: 'test-env-key',
  projectId: '42',
  environmentId: 'test-env-key',
  adminApiBase: 'https://api.flagsmith.com',
  edgeApiBase: 'https://edge.api.flagsmith.com',
  timeoutMs: 3000,
  maxRetries: 0,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const REAL_CHECKOUT_CHANGE: FlagChange = {
  id: 'chg_live_001',
  detectedAt: '2026-11-22T18:00:00.000Z',
  flagName: 'new_checkout',
  kind: 'toggle',
  before: { enabled: false, value: null },
  after: { enabled: true, value: null },
  source: 'poll',
};

const SIMULATED_CHECKOUT_CHANGE: FlagChange = {
  ...REAL_CHECKOUT_CHANGE,
  id: 'chg_sim_checkout_on',
};

function makeMockFlagsmith(initialEnabled: boolean) {
  let liveEnabled = initialEnabled;
  const writes: Array<{ method: string; url: string; body: unknown }> = [];

  const fetchMock: FetchLike = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';

    if (url.includes('/projects/42/features/')) {
      return jsonResponse({
        results: [{ id: 101, name: 'new_checkout' }],
      });
    }
    if (url.includes('/environments/test-env-key/featurestates/')) {
      return jsonResponse({
        results: [
          {
            id: 501,
            feature: 101,
            enabled: liveEnabled,
            feature_state_value: null,
            feature_segment: null,
            identity: null,
          },
        ],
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
    if (
      url.includes('/api/__future__/environments/test-env-key/features/101/') &&
      method === 'PATCH'
    ) {
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      writes.push({ method, url, body: parsedBody });
      liveEnabled = Boolean(parsedBody?.environment_default?.enabled);
      return jsonResponse({ ok: true });
    }
    return jsonResponse({}, 404);
  };

  return {
    client: new FlagsmithClient(TEST_CONFIG, fetchMock),
    writes,
    setLiveEnabled: (val: boolean) => {
      liveEnabled = val;
    },
  };
}

function makeMockRunner() {
  const runTest = vi.fn(
    async (req: {
      testId: string;
      identity: string;
      trigger?: 'change' | 'manual' | 'seed';
      changeId?: string;
    }): Promise<Receipt> => ({
      id: `rcpt_verify_${req.testId}_${req.identity}`,
      changeId: req.changeId,
      startedAt: new Date().toISOString(),
      identity: req.identity,
      testId: req.testId,
      flagStateServer: { new_checkout: { enabled: false, value: null } },
      flagStateObserved: { new_checkout: { enabled: false, value: null } },
      stateMismatch: false,
      passed: true,
      errors: [],
      durationMs: 950,
      trigger: req.trigger ?? 'change',
      simulated: false,
    })
  );

  return {
    runner: { getManifest: () => MANIFEST, runTest },
    runTest,
  };
}

describe('Phase 5 Revert Proposal & Approval Safety Gate', () => {
  it('GET proposal returns exact redacted request, live expectedCurrentValue, and revertTo without mutating Flagsmith', async () => {
    const { client, writes } = makeMockFlagsmith(true);

    const proposal = await buildRevertProposal({
      change: REAL_CHECKOUT_CHANGE,
      flagsmithClient: client,
    });

    expect(proposal.changeId).toBe('chg_live_001');
    expect(proposal.flagName).toBe('new_checkout');
    expect(proposal.method).toBe('API');
    expect(proposal.versioningMode).toBe('v2');
    expect(proposal.simulated).toBe(false);
    expect(proposal.expectedCurrentValue).toEqual({ enabled: true, value: null });
    expect(proposal.revertTo).toEqual({ enabled: false, value: null });
    expect(JSON.stringify(proposal.request)).not.toContain('test-management-key');
    expect(writes).toHaveLength(0);
  });

  it('REJECTS apply without human confirmation (missing confirmed or confirmed: false) with HTTP 400 and zero writes', async () => {
    const { client, writes } = makeMockFlagsmith(true);
    const { runner, runTest } = makeMockRunner();

    for (const badBody of [
      {},
      { expectedCurrentValue: { enabled: true, value: null } },
      { confirmed: false, expectedCurrentValue: { enabled: true, value: null } },
    ]) {
      try {
        await applyApprovedRevert({
          change: REAL_CHECKOUT_CHANGE,
          rawBody: badBody,
          flagsmithClient: client,
          runner,
          existingSelection: null,
        });
        expect.unreachable('Expected RevertValidationError');
      } catch (err) {
        expect(err).toBeInstanceOf(RevertValidationError);
        expect((err as RevertValidationError).statusCode).toBe(400);
      }
    }

    expect(writes).toHaveLength(0);
    expect(runTest).not.toHaveBeenCalled();
  });

  it('REFUSES apply with HTTP 409 when live Flagsmith value changed meanwhile (stale-change guard)', async () => {
    const { client, writes, setLiveEnabled } = makeMockFlagsmith(true);
    const { runner, runTest } = makeMockRunner();

    // Operator opened modal when flag was ON, then someone else flipped it OFF before click
    const expectedWhenModalOpened: FlagValue = { enabled: true, value: null };
    setLiveEnabled(false);

    try {
      await applyApprovedRevert({
        change: REAL_CHECKOUT_CHANGE,
        rawBody: {
          confirmed: true,
          expectedCurrentValue: expectedWhenModalOpened,
        },
        flagsmithClient: client,
        runner,
        existingSelection: null,
      });
      expect.unreachable('Expected stale-change 409 rejection');
    } catch (err) {
      expect(err).toBeInstanceOf(RevertValidationError);
      const revErr = err as RevertValidationError;
      expect(revErr.statusCode).toBe(409);
      expect(revErr.details?.code).toBe('STALE_CHANGE');
      expect(revErr.details?.actual).toEqual({ enabled: false, value: null });
    }

    expect(writes).toHaveLength(0);
    expect(runTest).not.toHaveBeenCalled();
  });

  it('REFUSES applying a live revert for SIMULATED seed changes', async () => {
    const { client, writes } = makeMockFlagsmith(true);
    const { runner } = makeMockRunner();

    await expect(
      applyApprovedRevert({
        change: SIMULATED_CHECKOUT_CHANGE,
        rawBody: {
          confirmed: true,
          expectedCurrentValue: { enabled: true, value: null },
        },
        flagsmithClient: client,
        runner,
        existingSelection: null,
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(writes).toHaveLength(0);
  });

  it('APPLIES confirmed revert when live state matches, reads back reverted state, and runs verification tests', async () => {
    const { client, writes } = makeMockFlagsmith(true);
    const { runner, runTest } = makeMockRunner();

    const result = await applyApprovedRevert({
      change: REAL_CHECKOUT_CHANGE,
      rawBody: {
        confirmed: true,
        expectedCurrentValue: { enabled: true, value: null },
      },
      flagsmithClient: client,
      runner,
      existingSelection: null,
    });

    expect(writes).toHaveLength(1);
    expect(writes[0].method).toBe('PATCH');
    expect(result.reverted).toBe(true);
    expect(result.before.enabled).toBe(true);
    expect(result.after.enabled).toBe(false);
    expect(result.readBackValue.enabled).toBe(false);
    expect(result.verificationReceipts.length).toBe(4);
    expect(result.verificationPassed).toBe(true);
    expect(runTest).toHaveBeenCalledTimes(4);
  });

  it('marks verificationPassed as false when post-revert verification runs fail to start', async () => {
    const { client } = makeMockFlagsmith(true);
    const runner = {
      getManifest: () => MANIFEST,
      runTest: vi.fn(async () => {
        throw new Error('Runner capacity exceeded');
      }),
    };

    const result = await applyApprovedRevert({
      change: REAL_CHECKOUT_CHANGE,
      rawBody: {
        confirmed: true,
        expectedCurrentValue: { enabled: true, value: null },
      },
      flagsmithClient: client,
      runner,
      existingSelection: null,
    });

    expect(result.reverted).toBe(true);
    expect(result.verificationReceipts).toHaveLength(0);
    expect(result.verificationPassed).toBe(false);
    expect(result.verificationReason).toMatch(/not verified/i);
  });

  it('marks verificationPassed as false with a not-verified reason when no dependent tests are selected', async () => {
    const fetchMock: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/projects/42/features/')) {
        return jsonResponse({ results: [{ id: 103, name: 'promo_banner' }] });
      }
      if (url.includes('/environments/test-env-key/featurestates/')) {
        return jsonResponse({
          results: [
            {
              id: 503,
              feature: 103,
              enabled: true,
              feature_state_value: null,
              feature_segment: null,
              identity: null,
            },
          ],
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
      if (
        url.includes('/api/__future__/environments/test-env-key/features/103/') &&
        method === 'PATCH'
      ) {
        return jsonResponse({ ok: true });
      }
      return jsonResponse({}, 404);
    };

    const client = new FlagsmithClient(TEST_CONFIG, fetchMock);
    const { runner, runTest } = makeMockRunner();

    const promoChange: FlagChange = {
      id: 'chg_live_promo_001',
      detectedAt: '2026-11-22T18:05:00.000Z',
      flagName: 'promo_banner',
      kind: 'toggle',
      before: { enabled: false, value: null },
      after: { enabled: true, value: null },
      source: 'poll',
    };

    const result = await applyApprovedRevert({
      change: promoChange,
      rawBody: {
        confirmed: true,
        expectedCurrentValue: { enabled: true, value: null },
      },
      flagsmithClient: client,
      runner,
      existingSelection: null,
    });

    expect(result.reverted).toBe(true);
    expect(result.verificationReceipts).toHaveLength(0);
    expect(result.verificationPassed).toBe(false);
    expect(result.verificationReason).toMatch(/not verified/i);
    expect(runTest).not.toHaveBeenCalled();
  });
});
