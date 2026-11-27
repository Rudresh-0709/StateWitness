import type { EnrichedInsight } from '../api.ts';
import { formatShortTime } from '../api.ts';

interface InsightPanelProps {
  insight: EnrichedInsight | null;
}

function formatPassRate(rate: number | null): string {
  if (rate === null) return '—';
  return `${Math.round(rate * 100)}%`;
}

function confidenceStyle(level: 'low' | 'medium' | 'high'): {
  text: string;
  label: string;
  detail: string;
} {
  switch (level) {
    case 'high':
      return {
        text: 'text-emerald-400',
        label: 'HIGH',
        detail: '15+ consistent runs after change',
      };
    case 'medium':
      return {
        text: 'text-amber-300',
        label: 'MEDIUM',
        detail: '5–14 runs after change (or mixed outcomes)',
      };
    default:
      return {
        text: 'text-slate-300',
        label: 'LOW',
        detail: 'Fewer than 5 runs after change',
      };
  }
}

export function InsightPanel({ insight }: InsightPanelProps) {
  if (!insight) {
    return (
      <section
        data-testid="insight-panel"
        className="rounded-lg border border-slate-800 bg-[#131C31] p-6 flex flex-col justify-center min-h-[260px]"
      >
        <h2 className="font-display text-base font-semibold text-white">
          Computed Impact &amp; Explanation
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Select a flag change to inspect deterministic pass-rate shifts, flaky test detection, confidence scoring, and a hedged explanation.
        </p>
      </section>
    );
  }

  const conf = confidenceStyle(insight.confidence);
  const deltaPp =
    insight.passRateBefore !== null && insight.passRateAfter !== null
      ? Math.round((insight.passRateAfter - insight.passRateBefore) * 100)
      : null;

  return (
    <section
      data-testid="insight-panel"
      className="rounded-lg border border-slate-800 bg-[#131C31] p-6 space-y-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-white">
          Computed Impact
        </h2>
        <div className="text-xs font-mono text-slate-400 flex items-center gap-2">
          <span>Code-computed stats</span>
          {insight.simulated && (
            <>
              <span aria-hidden="true">·</span>
              <span
                data-testid="insight-simulated-label"
                className="text-amber-400 font-semibold"
              >
                SIMULATED
              </span>
            </>
          )}
        </div>
      </div>

      {/* Deterministic KPI Strip */}
      <dl className="grid grid-cols-3 gap-4 rounded-md bg-[#0B1120] p-4">
        <div className="space-y-1">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400">
            Before Change
          </dt>
          <dd className="font-mono text-xl font-semibold text-white tabular-nums">
            {formatPassRate(insight.passRateBefore)}
          </dd>
          <dd className="text-[11px] font-mono text-slate-400 tabular-nums">
            {insight.runsBefore} run{insight.runsBefore === 1 ? '' : 's'}
          </dd>
        </div>

        <div className="space-y-1">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400">
            After Change
          </dt>
          <dd
            className={`font-mono text-xl font-semibold tabular-nums ${
              insight.passRateAfter === null
                ? 'text-slate-300'
                : insight.passRateAfter < 0.8
                  ? 'text-red-400'
                  : 'text-emerald-400'
            }`}
          >
            {formatPassRate(insight.passRateAfter)}
          </dd>
          <dd className="text-[11px] font-mono text-slate-400 tabular-nums">
            {insight.runsAfter} run{insight.runsAfter === 1 ? '' : 's'}
            {deltaPp !== null ? ` (${deltaPp > 0 ? '+' : ''}${deltaPp} pp)` : ''}
          </dd>
        </div>

        <div className="space-y-1">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400">
            Confidence
          </dt>
          <dd
            data-testid="insight-confidence-value"
            className={`font-mono text-xl font-semibold ${conf.text}`}
          >
            {conf.label}
          </dd>
          <dd className="text-[11px] text-slate-400 leading-tight">
            {conf.detail}
          </dd>
        </div>
      </dl>

      {/* First Failure + Flaky Tests */}
      <div className="space-y-2.5 text-xs">
        <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-slate-800/80">
          <span className="text-slate-400">First failure after change</span>
          <span className="font-mono text-slate-200 tabular-nums">
            {insight.firstFailureAfterChange
              ? formatShortTime(insight.firstFailureAfterChange)
              : 'None recorded'}
          </span>
        </div>

        <div className="flex flex-col gap-1.5 py-1.5 border-b border-slate-800/80">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-slate-400">Flaky tests detected</span>
            <span className="font-mono text-slate-200 tabular-nums">
              {insight.flakyTests.length}
            </span>
          </div>
          {insight.flakyDetails && insight.flakyDetails.length > 0 && (
            <ul className="space-y-1 pt-1">
              {insight.flakyDetails.map((flaky) => (
                <li
                  key={`${flaky.testId}-${flaky.identity}`}
                  className="font-mono text-[11px] text-amber-300 flex flex-wrap items-center justify-between gap-2"
                >
                  <span>
                    {flaky.testId} ({flaky.identity})
                  </span>
                  <span className="text-slate-400 tabular-nums">
                    {flaky.passCount}P / {flaky.failCount}F
                    {flaky.nearestChangeFlag
                      ? ` · near ${flaky.nearestChangeFlag}`
                      : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Plain-English Hedged Explanation */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Explanation
          </h3>
          <span className="text-[11px] font-mono text-slate-400">
            {insight.explanationUsedFallback
              ? 'Rule-based fallback'
              : 'Gemini explanation'}
          </span>
        </div>
        <p
          data-testid="insight-explanation-text"
          className="rounded-md bg-[#0B1120] p-4 text-sm text-slate-200 leading-relaxed"
        >
          {insight.explanation ||
            'No explanation available for this change yet.'}
        </p>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          All pass rates and confidence labels are calculated deterministically from automated Playwright test receipts, never from production user traffic.
        </p>
      </div>
    </section>
  );
}
