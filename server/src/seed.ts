import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FlagChange, FlagValue, Receipt, Selection } from '../../shared/types.ts';
import { ReceiptStore } from './receipts.ts';
import { loadTestManifest } from './runner.ts';
import { SelectionStore, selectTestsDeterministic } from './selector.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SIMULATED_CHANGES_FILENAME = 'simulated-changes.json';

export interface SimulatedSeedBundle {
  changes: FlagChange[];
  selections: Selection[];
  receipts: Receipt[];
}

function isoMinutesAgo(baseMs: number, minutesAgo: number): string {
  return new Date(baseMs - minutesAgo * 60_000).toISOString();
}

/**
 * Builds deterministic, clearly labeled SIMULATED history (`simulated: true`,
 * `trigger: "seed"`, `chg_sim_*` IDs) for timeline charts and analysis testing.
 *
 * Never mixes silently with real runs: stored separately in `simulated-changes.json`
 * and isolated by `simulated: true` in `receipts.json` and `analysis.ts`.
 */
export function buildSimulatedSeedBundle(
  manifestPath: string,
  nowMs = Date.now()
): SimulatedSeedBundle {
  const manifest = loadTestManifest(manifestPath);

  const changePromoOn: FlagChange = {
    id: 'chg_sim_promo_on',
    detectedAt: isoMinutesAgo(nowMs, 42),
    flagName: 'promo_banner',
    kind: 'toggle',
    before: { enabled: false, value: null },
    after: { enabled: true, value: 'Launch Promo' },
    source: 'poll',
  };

  const changeCheckoutOn: FlagChange = {
    id: 'chg_sim_checkout_on',
    detectedAt: isoMinutesAgo(nowMs, 18),
    flagName: 'new_checkout',
    kind: 'toggle',
    before: { enabled: false, value: null },
    after: { enabled: true, value: null },
    source: 'poll',
  };

  const selPromo = selectTestsDeterministic(
    changePromoOn,
    manifest,
    'SIMULATED seed history'
  );
  const selCheckout = selectTestsDeterministic(
    changeCheckoutOn,
    manifest,
    'SIMULATED seed history'
  );

  const baselineFlagsFree: Record<string, FlagValue> = {
    new_checkout: { enabled: false, value: null },
    pro_export: { enabled: false, value: null },
    promo_banner: { enabled: false, value: null },
  };
  const baselineFlagsBeta: Record<string, FlagValue> = {
    new_checkout: { enabled: false, value: null },
    pro_export: { enabled: true, value: null },
    promo_banner: { enabled: false, value: null },
  };
  const afterCheckoutFlagsFree: Record<string, FlagValue> = {
    new_checkout: { enabled: true, value: null },
    pro_export: { enabled: false, value: null },
    promo_banner: { enabled: true, value: 'Launch Promo' },
  };
  const afterCheckoutFlagsBeta: Record<string, FlagValue> = {
    new_checkout: { enabled: true, value: null },
    pro_export: { enabled: true, value: null },
    promo_banner: { enabled: true, value: 'Launch Promo' },
  };

  const receipts: Receipt[] = [
    // Baseline passing runs before new_checkout was enabled
    {
      id: 'rcpt_sim_base_01',
      startedAt: isoMinutesAgo(nowMs, 55),
      identity: 'free_tier_user',
      testId: 'checkout-pro-upgrade',
      flagStateServer: baselineFlagsFree,
      flagStateObserved: baselineFlagsFree,
      stateMismatch: false,
      passed: true,
      errors: [],
      durationMs: 1420,
      trigger: 'seed',
      simulated: true,
    },
    {
      id: 'rcpt_sim_base_02',
      startedAt: isoMinutesAgo(nowMs, 50),
      identity: 'beta_user',
      testId: 'checkout-pro-upgrade',
      flagStateServer: baselineFlagsBeta,
      flagStateObserved: baselineFlagsBeta,
      stateMismatch: false,
      passed: true,
      errors: [],
      durationMs: 1510,
      trigger: 'seed',
      simulated: true,
    },
    {
      id: 'rcpt_sim_base_03',
      startedAt: isoMinutesAgo(nowMs, 35),
      identity: 'beta_user',
      testId: 'checkout-starter-upgrade',
      flagStateServer: baselineFlagsBeta,
      flagStateObserved: baselineFlagsBeta,
      stateMismatch: false,
      passed: true,
      errors: [],
      durationMs: 1380,
      trigger: 'seed',
      simulated: true,
    },
    {
      id: 'rcpt_sim_base_04',
      startedAt: isoMinutesAgo(nowMs, 30),
      identity: 'beta_user',
      testId: 'export-pro-access',
      flagStateServer: baselineFlagsBeta,
      flagStateObserved: baselineFlagsBeta,
      stateMismatch: false,
      passed: true,
      errors: [],
      durationMs: 1290,
      trigger: 'seed',
      simulated: true,
    },
    {
      id: 'rcpt_sim_base_05',
      startedAt: isoMinutesAgo(nowMs, 24),
      identity: 'free_tier_user',
      testId: 'checkout-starter-upgrade',
      flagStateServer: baselineFlagsFree,
      flagStateObserved: baselineFlagsFree,
      stateMismatch: false,
      passed: true,
      errors: [],
      durationMs: 1310,
      trigger: 'seed',
      simulated: true,
    },
    // Post-change runs after new_checkout turned ON (medium confidence: 6 runs after change)
    {
      id: 'rcpt_sim_post_01',
      changeId: changeCheckoutOn.id,
      startedAt: isoMinutesAgo(nowMs, 17),
      identity: 'free_tier_user',
      testId: 'checkout-pro-upgrade',
      flagStateServer: afterCheckoutFlagsFree,
      flagStateObserved: afterCheckoutFlagsFree,
      stateMismatch: false,
      passed: true,
      errors: [],
      durationMs: 1490,
      trigger: 'seed',
      simulated: true,
    },
    {
      id: 'rcpt_sim_post_02',
      changeId: changeCheckoutOn.id,
      startedAt: isoMinutesAgo(nowMs, 16),
      identity: 'beta_user',
      testId: 'checkout-pro-upgrade',
      flagStateServer: afterCheckoutFlagsBeta,
      flagStateObserved: afterCheckoutFlagsBeta,
      stateMismatch: false,
      passed: false,
      errors: [
        'pageerror: Express checkout pricing failed for beta_user: Cannot read properties of undefined (reading "betaTierPriceCents")',
      ],
      durationMs: 1620,
      trigger: 'seed',
      simulated: true,
    },
    {
      id: 'rcpt_sim_post_03',
      changeId: changeCheckoutOn.id,
      startedAt: isoMinutesAgo(nowMs, 15),
      identity: 'free_tier_user',
      testId: 'checkout-starter-upgrade',
      flagStateServer: afterCheckoutFlagsFree,
      flagStateObserved: afterCheckoutFlagsFree,
      stateMismatch: false,
      passed: true,
      errors: [],
      durationMs: 1360,
      trigger: 'seed',
      simulated: true,
    },
    {
      id: 'rcpt_sim_post_04',
      changeId: changeCheckoutOn.id,
      startedAt: isoMinutesAgo(nowMs, 14),
      identity: 'beta_user',
      testId: 'checkout-starter-upgrade',
      flagStateServer: afterCheckoutFlagsBeta,
      flagStateObserved: afterCheckoutFlagsBeta,
      stateMismatch: false,
      passed: false,
      errors: [
        'pageerror: Express checkout pricing failed for beta_user: Cannot read properties of undefined (reading "betaTierPriceCents")',
      ],
      durationMs: 1580,
      trigger: 'seed',
      simulated: true,
    },
    {
      id: 'rcpt_sim_post_05',
      changeId: changeCheckoutOn.id,
      startedAt: isoMinutesAgo(nowMs, 10),
      identity: 'beta_user',
      testId: 'checkout-pro-upgrade',
      flagStateServer: afterCheckoutFlagsBeta,
      flagStateObserved: afterCheckoutFlagsBeta,
      stateMismatch: false,
      passed: false,
      errors: [
        'pageerror: Express checkout pricing failed for beta_user: Cannot read properties of undefined (reading "betaTierPriceCents")',
      ],
      durationMs: 1640,
      trigger: 'seed',
      simulated: true,
    },
    {
      id: 'rcpt_sim_post_06',
      changeId: changeCheckoutOn.id,
      startedAt: isoMinutesAgo(nowMs, 6),
      identity: 'free_tier_user',
      testId: 'checkout-pro-upgrade',
      flagStateServer: afterCheckoutFlagsFree,
      flagStateObserved: afterCheckoutFlagsFree,
      stateMismatch: false,
      passed: true,
      errors: [],
      durationMs: 1410,
      trigger: 'seed',
      simulated: true,
    },
  ];

  return {
    changes: [changePromoOn, changeCheckoutOn],
    selections: [selPromo, selCheckout],
    receipts,
  };
}

export function loadSimulatedChanges(dataDir: string): FlagChange[] {
  const filePath = path.join(dataDir, SIMULATED_CHANGES_FILENAME);
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
      changes?: FlagChange[];
    };
    return Array.isArray(parsed.changes) ? parsed.changes : [];
  } catch {
    return [];
  }
}

export function writeSimulatedHistory(params: {
  dataDir: string;
  manifestPath: string;
}): { changes: number; selections: number; receipts: number } {
  fs.mkdirSync(params.dataDir, { recursive: true });
  const bundle = buildSimulatedSeedBundle(params.manifestPath);

  const simChangesPath = path.join(params.dataDir, SIMULATED_CHANGES_FILENAME);
  const tmpPath = `${simChangesPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify({ changes: bundle.changes }, null, 2), 'utf8');
  fs.renameSync(tmpPath, simChangesPath);

  const selectionStore = new SelectionStore(path.join(params.dataDir, 'selections.json'));
  selectionStore.removeByPrefix('chg_sim_');
  for (const sel of bundle.selections) {
    selectionStore.save(sel);
  }

  const receiptStore = new ReceiptStore(path.join(params.dataDir, 'receipts.json'));
  const savedReceipts = receiptStore.replaceSimulated(bundle.receipts);

  return {
    changes: bundle.changes.length,
    selections: bundle.selections.length,
    receipts: savedReceipts,
  };
}

export function clearSimulatedHistory(dataDir: string): {
  changesRemoved: number;
  selectionsRemoved: number;
  receiptsRemoved: number;
} {
  const simChangesPath = path.join(dataDir, SIMULATED_CHANGES_FILENAME);
  const existingChanges = loadSimulatedChanges(dataDir);
  if (fs.existsSync(simChangesPath)) {
    fs.unlinkSync(simChangesPath);
  }

  const selectionStore = new SelectionStore(path.join(dataDir, 'selections.json'));
  const selectionsRemoved = selectionStore.removeByPrefix('chg_sim_');

  const receiptStore = new ReceiptStore(path.join(dataDir, 'receipts.json'));
  const receiptsRemoved = receiptStore.clearSimulated();

  return {
    changesRemoved: existingChanges.length,
    selectionsRemoved,
    receiptsRemoved,
  };
}

async function triggerRealRunPath(serverUrl: string): Promise<void> {
  const base = serverUrl.replace(/\/$/, '');
  const pairs: Array<{ testId: string; identity: string }> = [
    { testId: 'smoke-dashboard-loads', identity: 'free_tier_user' },
    { testId: 'checkout-pro-upgrade', identity: 'beta_user' },
  ];

  console.log(`[seed:real] Triggering ${pairs.length} real Playwright runs against ${base}/api/runs...`);
  for (const pair of pairs) {
    const res = await fetch(`${base}/api/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pair),
    });
    const body = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(`POST /api/runs failed (${res.status}): ${JSON.stringify(body)}`);
    }
    console.log(
      `[seed:real] Receipt ${String(body.id)}: ${pair.testId} (${pair.identity}) -> passed=${String(body.passed)}, simulated=${String(body.simulated)}, durationMs=${String(body.durationMs)}`
    );
  }
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isCliEntry) {
  const args = new Set(process.argv.slice(2));
  const dataDir = path.resolve(__dirname, '../data');
  const manifestPath = path.resolve(__dirname, '../../tests/manifest.json');

  if (args.has('--clear')) {
    const cleared = clearSimulatedHistory(dataDir);
    console.log('[seed] Cleared SIMULATED history (real runs untouched):', cleared);
  } else if (args.has('--real')) {
    const serverUrl = process.env.VITE_SERVER_URL || 'http://127.0.0.1:4000';
    triggerRealRunPath(serverUrl).catch((err) => {
      console.error('[seed:real] Failed:', err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
  } else {
    const seeded = writeSimulatedHistory({ dataDir, manifestPath });
    console.log(
      '[seed] Wrote clearly labeled SIMULATED history (trigger="seed", simulated=true):',
      seeded
    );
  }
}
