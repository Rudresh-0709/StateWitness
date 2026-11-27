import type { FlagValue, TargetFlagName } from '../../../shared/types.ts';

export type PlanId = 'starter' | 'pro';
export type ExportFormat = 'csv' | 'json';

export type CheckoutSuccess = {
  ok: true;
  invoiceId: string;
  plan: PlanId;
  amountUsd: number;
  billingEmail: string;
  checkoutMode: 'classic' | 'new_checkout';
};

export type ExportResult =
  | {
      ok: true;
      mode: 'pro' | 'basic';
      format: ExportFormat;
      filename: string;
      content: string;
    }
  | {
      ok: false;
      reason: 'pro_export_disabled';
      message: string;
    };

/**
 * Deterministic local fallback flag presets used ONLY when `VITE_FLAGSMITH_ENV_KEY`
 * is unset. Mirrors the staging Flagsmith setup in `docs/flagsmith-setup.md` where
 * `pro_export` is targeted to segment `beta_user`.
 */
export function getSimulatedDefaultsForIdentity(
  identity: string
): Record<TargetFlagName, FlagValue> {
  const isBeta = identity === 'beta_user';
  return {
    new_checkout: { enabled: false, value: null },
    pro_export: { enabled: isBeta, value: null },
    promo_banner: { enabled: false, value: null },
  };
}

/**
 * Deterministic checkout behavior for the StateWitness demo target app (SPEC.md §10).
 *
 * Honesty note: This is our own demo app. When `new_checkout` is ON for `beta_user`,
 * we intentionally trigger a deterministic error so StateWitness can demonstrate
 * per-identity regression detection and safe Flagsmith reverts.
 */
export function evaluateCheckoutAttempt(params: {
  identity: string;
  newCheckoutEnabled: boolean;
  plan: PlanId;
  billingEmail: string;
}): CheckoutSuccess {
  const { identity, newCheckoutEnabled, plan, billingEmail } = params;
  const email = billingEmail.trim();
  if (!email || !email.includes('@')) {
    throw new Error('Enter a valid billing email address.');
  }

  if (newCheckoutEnabled && identity === 'beta_user') {
    throw new TypeError(
      'Express checkout pricing failed for beta_user: Cannot read properties of undefined (reading "betaTierPriceCents")'
    );
  }

  const amountUsd = plan === 'pro' ? 79 : 29;
  const prefix = newCheckoutEnabled ? 'EXP' : 'STD';
  return {
    ok: true,
    invoiceId: `${prefix}-${identity === 'beta_user' ? 'BETA' : 'FREE'}-2048`,
    plan,
    amountUsd,
    billingEmail: email,
    checkoutMode: newCheckoutEnabled ? 'new_checkout' : 'classic',
  };
}

const SAMPLE_REPORT_ROWS = [
  { date: '2026-11-18', workspace: 'Staging Core', activeSeats: 18, jobsRun: 142, latencyMs: 214 },
  { date: '2026-11-19', workspace: 'Staging Core', activeSeats: 21, jobsRun: 168, latencyMs: 198 },
  { date: '2026-11-20', workspace: 'Staging Core', activeSeats: 24, jobsRun: 195, latencyMs: 187 },
] as const;

export function generateExportPayload(params: {
  identity: string;
  proExportEnabled: boolean;
  format: ExportFormat;
  mode: 'pro' | 'basic';
}): ExportResult {
  const { identity, proExportEnabled, format, mode } = params;

  if (mode === 'pro' && !proExportEnabled) {
    return {
      ok: false,
      reason: 'pro_export_disabled',
      message: `Pro export requires the pro_export flag (currently OFF for ${identity}).`,
    };
  }

  if (mode === 'basic') {
    const summary = `date,active_seats\n${SAMPLE_REPORT_ROWS.map((r) => `${r.date},${r.activeSeats}`).join('\n')}`;
    return {
      ok: true,
      mode: 'basic',
      format: 'csv',
      filename: `pulsedesk-summary-${identity}.csv`,
      content: summary,
    };
  }

  if (format === 'json') {
    return {
      ok: true,
      mode: 'pro',
      format: 'json',
      filename: `pulsedesk-pro-report-${identity}.json`,
      content: JSON.stringify(
        {
          identity,
          exportedAt: '2026-11-20T00:00:00.000Z',
          tier: 'pro_export',
          rows: SAMPLE_REPORT_ROWS,
        },
        null,
        2
      ),
    };
  }

  const csv = [
    'date,workspace,active_seats,jobs_run,latency_ms',
    ...SAMPLE_REPORT_ROWS.map(
      (r) => `${r.date},${r.workspace},${r.activeSeats},${r.jobsRun},${r.latencyMs}`
    ),
  ].join('\n');

  return {
    ok: true,
    mode: 'pro',
    format: 'csv',
    filename: `pulsedesk-pro-report-${identity}.csv`,
    content: csv,
  };
}
