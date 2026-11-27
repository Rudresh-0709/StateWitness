import { useEffect, useMemo, useState } from 'react';
import {
  TEST_IDENTITIES,
  type Receipt,
  type TestCase,
} from '../../../shared/types.ts';
import { formatFlagValue, formatShortTime, resolveAssetUrl } from '../api.ts';
import type { DataScope, IdentityFilter } from './TimelineChart.tsx';

interface ReceiptsGalleryProps {
  receipts: Receipt[];
  tests: TestCase[];
  dataScope: DataScope;
  identityFilter: IdentityFilter;
  selectedReceipt: Receipt | null;
  runningManualTest: boolean;
  manualRunError: string | null;
  onSelectReceipt: (receipt: Receipt | null) => void;
  onRunManualTest: (testId: string, identity: string) => void;
}

export function ReceiptsGallery({
  receipts,
  tests,
  dataScope,
  identityFilter,
  selectedReceipt,
  runningManualTest,
  manualRunError,
  onSelectReceipt,
  onRunManualTest,
}: ReceiptsGalleryProps) {
  const [manualTestId, setManualTestId] = useState<string>(
    tests[0]?.id ?? ''
  );
  const [manualIdentity, setManualIdentity] = useState<string>(
    TEST_IDENTITIES[0]
  );

  const effectiveTestId =
    tests.some((t) => t.id === manualTestId)
      ? manualTestId
      : (tests[0]?.id ?? manualTestId);

  const filtered = useMemo(() => {
    return receipts.filter((r) => {
      if (dataScope === 'real' && r.simulated) return false;
      if (dataScope === 'simulated' && !r.simulated) return false;
      if (identityFilter !== 'all' && r.identity !== identityFilter) return false;
      return true;
    });
  }, [receipts, dataScope, identityFilter]);

  useEffect(() => {
    if (!selectedReceipt) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onSelectReceipt(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedReceipt, onSelectReceipt]);

  return (
    <section
      data-testid="receipts-gallery"
      className="rounded-lg border border-slate-800 bg-[#131C31] p-6 space-y-5"
    >
      {/* Header + Compact Manual Playwright Run Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold text-white">
            Verification Receipts &amp; Screenshots
          </h2>
          <p className="text-xs text-slate-400 tabular-nums">
            Showing {filtered.length} automated Playwright receipt
            {filtered.length === 1 ? '' : 's'} (click any row to inspect server vs. observed browser flags)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Select Playwright test"
            value={effectiveTestId}
            onChange={(e) => setManualTestId(e.target.value)}
            className="rounded-md border border-slate-700 bg-[#0B1120] px-2.5 py-1.5 text-xs font-mono text-slate-200 focus:border-blue-500 focus:outline-none"
          >
            {tests.map((t) => (
              <option key={t.id} value={t.id}>
                {t.id}
              </option>
            ))}
          </select>

          <select
            aria-label="Select test identity"
            value={manualIdentity}
            onChange={(e) => setManualIdentity(e.target.value)}
            className="rounded-md border border-slate-700 bg-[#0B1120] px-2.5 py-1.5 text-xs font-mono text-slate-200 focus:border-blue-500 focus:outline-none"
          >
            {TEST_IDENTITIES.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>

          <button
            type="button"
            data-testid="manual-run-btn"
            disabled={runningManualTest || !effectiveTestId}
            onClick={() => onRunManualTest(effectiveTestId, manualIdentity)}
            className="px-3.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {runningManualTest ? 'Running Playwright...' : 'Run Test'}
          </button>
        </div>
      </div>

      {manualRunError && (
        <div
          role="alert"
          className="rounded-md border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {manualRunError}
        </div>
      )}

      {/* High-density Table */}
      {filtered.length === 0 ? (
        <div className="rounded-md bg-[#0B1120] py-10 px-6 text-center text-xs text-slate-400">
          No receipts match the current filter. Trigger a manual Playwright test above or switch to All Data.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                <th className="py-2.5 pr-4 font-semibold">Result</th>
                <th className="py-2.5 pr-4 font-semibold">Test &amp; Identity</th>
                <th className="py-2.5 pr-4 font-semibold">Source</th>
                <th className="py-2.5 pr-4 font-semibold">Flags &amp; Parity</th>
                <th className="py-2.5 pr-4 font-semibold">Time</th>
                <th className="py-2.5 text-right font-semibold">Snapshot</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 text-xs">
              {filtered.map((r) => {
                const isSelected = selectedReceipt?.id === r.id;
                const screenshotUrl = r.screenshot
                  ? resolveAssetUrl(r.screenshot)
                  : null;
                return (
                  <tr
                    key={r.id}
                    data-testid={`receipt-row-${r.id}`}
                    onClick={() => onSelectReceipt(r)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-500/10'
                        : 'hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-3 pr-4 align-middle whitespace-nowrap">
                      <span
                        className={`font-mono font-semibold ${
                          r.passed ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {r.passed ? 'PASS' : 'FAIL'}
                      </span>
                    </td>

                    <td className="py-3 pr-4 align-middle">
                      <div className="font-mono text-white">{r.testId}</div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {r.identity}
                      </div>
                    </td>

                    <td className="py-3 pr-4 align-middle whitespace-nowrap font-mono text-[11px]">
                      <span className="text-slate-300">{r.trigger}</span>
                      {r.simulated && (
                        <span className="ml-2 font-semibold text-amber-400">
                          SIMULATED
                        </span>
                      )}
                    </td>

                    <td className="py-3 pr-4 align-middle">
                      {r.stateMismatch ? (
                        <span className="font-mono text-[11px] font-semibold text-amber-400">
                          STATE MISMATCH
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-slate-400">
                          Server = Browser
                        </span>
                      )}
                      {r.errors.length > 0 && (
                        <div className="text-[11px] text-red-300 truncate max-w-[260px] mt-0.5">
                          {r.errors[0]}
                        </div>
                      )}
                    </td>

                    <td className="py-3 pr-4 align-middle whitespace-nowrap font-mono text-[11px] text-slate-400 tabular-nums">
                      <div>{formatShortTime(r.startedAt)}</div>
                      <div>{r.durationMs} ms</div>
                    </td>

                    <td className="py-3 align-middle text-right">
                      {screenshotUrl ? (
                        <img
                          src={screenshotUrl}
                          alt={`Playwright screenshot for ${r.testId} (${r.identity})`}
                          referrerPolicy="no-referrer"
                          className="inline-block h-10 w-16 rounded object-cover border border-slate-700 bg-slate-900"
                        />
                      ) : (
                        <span className="inline-flex items-center justify-center h-10 w-16 rounded bg-[#0B1120] border border-slate-800 text-[10px] font-mono text-slate-500">
                          {r.simulated ? 'SEED' : 'NO IMG'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Receipt Inspector Modal */}
      {selectedReceipt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-inspector-title"
          data-testid="receipt-inspector-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onSelectReceipt(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4 overflow-y-auto"
        >
          <div className="w-full max-w-3xl rounded-lg border border-slate-700 bg-[#131C31] shadow-2xl overflow-hidden my-auto">
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-800">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3
                    id="receipt-inspector-title"
                    className="font-mono text-base font-semibold text-white"
                  >
                    {selectedReceipt.testId}
                  </h3>
                  <span
                    className={`font-mono text-xs font-semibold ${
                      selectedReceipt.passed
                        ? 'text-emerald-400'
                        : 'text-red-400'
                    }`}
                  >
                    {selectedReceipt.passed ? 'PASS' : 'FAIL'}
                  </span>
                  {selectedReceipt.simulated && (
                    <span className="font-mono text-xs font-semibold text-amber-400">
                      SIMULATED
                    </span>
                  )}
                  {selectedReceipt.stateMismatch && (
                    <span className="font-mono text-xs font-semibold text-amber-400">
                      STATE MISMATCH
                    </span>
                  )}
                </div>
                <div className="font-mono text-xs text-slate-400 flex flex-wrap items-center gap-x-2 tabular-nums">
                  <span>{selectedReceipt.identity}</span>
                  <span aria-hidden="true">·</span>
                  <span>trigger={selectedReceipt.trigger}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatShortTime(selectedReceipt.startedAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedReceipt.durationMs} ms</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectReceipt(null)}
                className="text-slate-400 hover:text-white text-xs font-mono px-2.5 py-1 rounded hover:bg-slate-800 cursor-pointer shrink-0"
              >
                Close
              </button>
            </div>

            <div className="px-6 py-5 space-y-5 max-h-[75vh] overflow-y-auto">
              {/* Screenshot */}
              {selectedReceipt.screenshot ? (
                <div className="rounded-md overflow-hidden border border-slate-800 bg-[#0B1120]">
                  <img
                    src={resolveAssetUrl(selectedReceipt.screenshot)}
                    alt={`Full Playwright screenshot for ${selectedReceipt.testId} as ${selectedReceipt.identity}`}
                    referrerPolicy="no-referrer"
                    className="w-full max-h-[340px] object-contain bg-[#0B1120]"
                  />
                </div>
              ) : (
                <div className="rounded-md bg-[#0B1120] p-4 text-xs text-slate-400 font-mono">
                  {selectedReceipt.simulated
                    ? 'Seeded (SIMULATED) receipt — no live browser screenshot captured.'
                    : 'No screenshot recorded for this run.'}
                </div>
              )}

              {/* Server vs Observed Flag Parity Table */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Server vs. Observed Browser Flag State (window.__flags)
                </h4>
                <div className="rounded-md bg-[#0B1120] overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs font-mono">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                        <th className="py-2 px-3">Flag</th>
                        <th className="py-2 px-3">Flagsmith Server</th>
                        <th className="py-2 px-3">Observed in Browser</th>
                        <th className="py-2 px-3">Parity</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {Array.from(
                        new Set([
                          ...Object.keys(selectedReceipt.flagStateServer),
                          ...Object.keys(selectedReceipt.flagStateObserved),
                        ])
                      )
                        .sort()
                        .map((flagName) => {
                          const srv = selectedReceipt.flagStateServer[flagName];
                          const obs =
                            selectedReceipt.flagStateObserved[flagName];
                          const match =
                            Boolean(srv?.enabled) === Boolean(obs?.enabled) &&
                            (srv?.value ?? null) === (obs?.value ?? null);
                          return (
                            <tr key={flagName}>
                              <td className="py-2 px-3 text-white">
                                {flagName}
                              </td>
                              <td className="py-2 px-3 text-slate-300">
                                {formatFlagValue(srv)}
                              </td>
                              <td className="py-2 px-3 text-slate-300">
                                {formatFlagValue(obs)}
                              </td>
                              <td className="py-2 px-3">
                                <span
                                  className={
                                    match
                                      ? 'text-emerald-400'
                                      : 'text-amber-400 font-semibold'
                                  }
                                >
                                  {match ? 'MATCH' : 'MISMATCH'}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Errors */}
              {selectedReceipt.errors.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-red-400">
                    Recorded Errors ({selectedReceipt.errors.length})
                  </h4>
                  <ul className="rounded-md bg-red-950/30 border border-red-500/30 p-3.5 space-y-2 font-mono text-xs text-red-200">
                    {selectedReceipt.errors.map((errMsg, idx) => (
                      <li key={idx} className="break-words">
                        {errMsg}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
