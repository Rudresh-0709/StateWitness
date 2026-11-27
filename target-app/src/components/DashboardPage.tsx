import { ArrowRight, CreditCard, Download } from 'lucide-react';
import { TARGET_FLAG_NAMES } from '../../../shared/types.ts';
import { useTargetFlags } from '../flags.tsx';

interface DashboardPageProps {
  onNavigate: (page: 'dashboard' | 'checkout' | 'export') => void;
}

const WORKSPACE_METRICS = [
  { label: 'Active Seats', value: '24', context: 'Staging Core workspace' },
  { label: 'Scheduled Jobs', value: '195', context: 'Last 24 hours' },
  { label: 'Median API Latency', value: '187 ms', context: 'US-West staging' },
] as const;

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { identity, flags, source } = useTargetFlags();

  return (
    <div className="space-y-8" data-testid="page-dashboard">
      <section className="space-y-2">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 [text-wrap:balance]">
          Workspace Overview
        </h1>
        <p className="text-sm text-slate-600 max-w-2xl leading-relaxed">
          PulseDesk is the deterministic demo SaaS target app monitored by StateWitness. Every flag below is read through the Flagsmith SDK for the active identity and mirrored onto <code className="font-mono text-xs text-slate-800">window.__flags</code>.
        </p>
      </section>

      {/* High-level tabular metrics (flat hairline-bordered grid, zero nested cards) */}
      <section
        aria-label="Workspace Metrics"
        className="grid grid-cols-1 sm:grid-cols-3 gap-4"
      >
        {WORKSPACE_METRICS.map((metric) => (
          <div
            key={metric.label}
            className="rounded-lg border border-slate-200 bg-white p-5 space-y-1.5"
          >
            <div className="text-xs text-slate-500">{metric.label}</div>
            <div className="font-mono text-2xl font-semibold tabular-nums text-slate-900">
              {metric.value}
            </div>
            <div className="text-xs text-slate-500">{metric.context}</div>
          </div>
        ))}
      </section>

      {/* Observed Flag State Table */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Observed Flag State
          </h2>
          <div className="text-xs text-slate-500 font-mono">
            Identity:{' '}
            <span data-testid="active-identity" className="text-slate-900 font-medium">
              {identity}
            </span>{' '}
            · Source:{' '}
            <span
              data-testid="flag-source"
              className={
                source === 'flagsmith'
                  ? 'text-emerald-700 font-medium'
                  : 'text-amber-700 font-medium'
              }
            >
              {source === 'flagsmith' ? 'Live Flagsmith SDK' : 'SIMULATED (Local Fallback)'}
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <table
            data-testid="observed-flags-table"
            className="w-full text-left border-collapse text-sm"
          >
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                <th className="py-3 px-4 font-medium">Flag Key</th>
                <th className="py-3 px-4 font-medium">Role in Target App</th>
                <th className="py-3 px-4 font-medium text-right">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {TARGET_FLAG_NAMES.map((flagName) => {
                const enabled = Boolean(flags[flagName]?.enabled);
                const roleCopy =
                  flagName === 'new_checkout'
                    ? 'Switches Checkout to Express Billing (deterministic failure for beta_user when ON)'
                    : flagName === 'pro_export'
                      ? 'Unlocks Pro CSV/JSON export on Export page (segment: beta_user)'
                      : 'Shows top announcement bar (no dependent Playwright tests)';

                return (
                  <tr key={flagName} data-testid={`flag-row-${flagName}`}>
                    <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900">
                      {flagName}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{roleCopy}</td>
                    <td
                      data-testid={`flag-state-${flagName}`}
                      className={`py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums ${
                        enabled ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {enabled ? 'ON' : 'OFF'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Quick Route Actions */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 flex items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <CreditCard className="w-4 h-4 text-slate-500" />
              <span>Plan Checkout</span>
            </div>
            <p className="text-xs text-slate-600">
              Exercises the <code className="font-mono">new_checkout</code> flag path.
            </p>
          </div>
          <button
            type="button"
            data-testid="quick-go-checkout"
            onClick={() => onNavigate('checkout')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Open</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 flex items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Download className="w-4 h-4 text-slate-500" />
              <span>Data Export</span>
            </div>
            <p className="text-xs text-slate-600">
              Exercises the <code className="font-mono">pro_export</code> segment flag.
            </p>
          </div>
          <button
            type="button"
            data-testid="quick-go-export"
            onClick={() => onNavigate('export')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-900 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Open</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>
    </div>
  );
}
