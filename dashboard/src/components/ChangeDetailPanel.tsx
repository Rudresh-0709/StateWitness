import type { FlagChange, Selection } from '../../../shared/types.ts';
import { formatFlagValue, formatShortTime, isSimulatedChange } from '../api.ts';

interface ChangeDetailPanelProps {
  change: FlagChange | null;
  selection: Selection | null;
  reselecting: boolean;
  reselectError: string | null;
  onReselect: (changeId: string) => void;
  onProposeRevert: (change: FlagChange) => void;
}

export function ChangeDetailPanel({
  change,
  selection,
  reselecting,
  reselectError,
  onReselect,
  onProposeRevert,
}: ChangeDetailPanelProps) {
  if (!change) {
    return (
      <section
        data-testid="change-detail-panel"
        className="rounded-lg border border-slate-800 bg-[#131C31] p-6 flex flex-col justify-center min-h-[260px]"
      >
        <h2 className="font-display text-base font-semibold text-white">
          Change &amp; Agent Selection
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Select a flag change from the sidebar or timeline markers to inspect the agent&apos;s test selection reasoning and revert options.
        </p>
      </section>
    );
  }

  const simulated = isSimulatedChange(change);

  return (
    <section
      data-testid="change-detail-panel"
      className="rounded-lg border border-slate-800 bg-[#131C31] p-6 space-y-5"
    >
      {/* Header + Actions */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="font-display text-lg font-semibold text-white font-mono truncate">
              {change.flagName}
            </h2>
            {simulated && (
              <span
                data-testid="change-simulated-label"
                className="text-xs font-mono font-semibold text-amber-400"
              >
                SIMULATED
              </span>
            )}
          </div>
          <div className="text-xs font-mono text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
            <span className="text-slate-200">
              {formatFlagValue(change.before)} -&gt; {formatFlagValue(change.after)}
            </span>
            <span aria-hidden="true">·</span>
            <span>kind={change.kind}</span>
            <span aria-hidden="true">·</span>
            <span>source={change.source}</span>
            <span aria-hidden="true">·</span>
            <span>{formatShortTime(change.detectedAt)}</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="reselect-btn"
            disabled={reselecting}
            onClick={() => onReselect(change.id)}
            className="px-3 py-1.5 rounded-md border border-slate-700 bg-slate-900/70 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {reselecting ? 'Re-evaluating...' : 'Re-evaluate Selection'}
          </button>
          <button
            type="button"
            data-testid="propose-revert-btn"
            onClick={() => onProposeRevert(change)}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Propose Revert...
          </button>
        </div>
      </div>

      {reselectError && (
        <div
          role="alert"
          className="rounded-md bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-200"
        >
          {reselectError}
        </div>
      )}

      {/* Agent Selection Output */}
      <div className="pt-4 border-t border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Agent Test Selection
          </h3>
          {selection && (
            <span className="text-xs font-mono text-slate-400">
              {selection.usedFallback
                ? 'Deterministic tag-match fallback'
                : 'Gemini structured selector'}
            </span>
          )}
        </div>

        {!selection ? (
          <div className="rounded-md bg-[#0B1120] p-4 text-xs text-slate-400">
            No selection record found for this change yet. Click{' '}
            <strong className="text-slate-200">Re-evaluate Selection</strong> to choose targeted Playwright tests.
          </div>
        ) : selection.selected.length === 0 ? (
          <div
            data-testid="no-run-callout"
            className="rounded-md bg-[#0B1120] p-4 space-y-2"
          >
            <div className="text-sm font-semibold text-sky-300">
              No Tests Selected (Zero-Run Decision)
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {selection.noRunReason ||
                `No tests in the manifest depend on "${change.flagName}". StateWitness intentionally avoided running unrelated suites.`}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="text-xs text-slate-400 tabular-nums">
              Selected{' '}
              <span className="text-slate-200 font-semibold">
                {selection.selected.length}
              </span>{' '}
              test execution{selection.selected.length === 1 ? '' : 's'}
            </div>
            <ul className="divide-y divide-slate-800/80 rounded-md bg-[#0B1120] px-4">
              {selection.selected.map((item, idx) => (
                <li
                  key={`${item.testId}-${item.identity}-${idx}`}
                  className="py-3 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1.5"
                >
                  <div className="flex items-center gap-2 font-mono text-xs shrink-0">
                    <span className="text-emerald-400 font-semibold">RUN</span>
                    <span className="text-white">{item.testId}</span>
                    <span className="text-slate-500" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-sky-300">{item.identity}</span>
                  </div>
                  <p className="text-xs text-slate-400 sm:text-right">
                    {item.reason}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Skipped Tests */}
        {selection && selection.skipped.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs text-slate-400 tabular-nums">
              Skipped{' '}
              <span className="text-slate-200 font-semibold">
                {selection.skipped.length}
              </span>{' '}
              unrelated test{selection.skipped.length === 1 ? '' : 's'}
            </div>
            <ul className="divide-y divide-slate-800/60 rounded-md bg-[#0B1120]/70 px-4">
              {selection.skipped.map((item, idx) => (
                <li
                  key={`${item.testId}-${idx}`}
                  className="py-2.5 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1"
                >
                  <div className="flex items-center gap-2 font-mono text-xs shrink-0">
                    <span className="text-slate-500">SKIP</span>
                    <span className="text-slate-300">{item.testId}</span>
                  </div>
                  <p className="text-xs text-slate-400 sm:text-right">
                    {item.reason}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
