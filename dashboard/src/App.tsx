import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  FlagChange,
  Receipt,
  Selection,
  TestCase,
} from '../../shared/types.ts';
import {
  type ApplyRevertResult,
  type EnrichedInsight,
  api,
  formatShortTime,
  isSimulatedChange,
  resolveTargetAppUrl,
} from './api.ts';
import { ApprovalModal } from './components/ApprovalModal.tsx';
import { ChangeDetailPanel } from './components/ChangeDetailPanel.tsx';
import { InsightPanel } from './components/InsightPanel.tsx';
import { ReceiptsGallery } from './components/ReceiptsGallery.tsx';
import {
  type DataScope,
  type IdentityFilter,
  TimelineChart,
} from './components/TimelineChart.tsx';

type NavView = 'overview' | 'receipts';

export default function App() {
  const [activeView, setActiveView] = useState<NavView>('overview');
  const [changes, setChanges] = useState<FlagChange[]>([]);
  const [selections, setSelections] = useState<Selection[]>([]);
  const [insights, setInsights] = useState<EnrichedInsight[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [tests, setTests] = useState<TestCase[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pollNotice, setPollNotice] = useState<string | null>(null);

  const [dataScope, setDataScope] = useState<DataScope>('all');
  const [identityFilter, setIdentityFilter] = useState<IdentityFilter>('all');
  const [selectedChangeId, setSelectedChangeId] = useState<string | null>(null);
  const [selectedReceipt, setSelectedReceipt] = useState<Receipt | null>(null);
  const [revertModalChange, setRevertModalChange] = useState<FlagChange | null>(
    null
  );

  const [reselecting, setReselecting] = useState(false);
  const [reselectError, setReselectError] = useState<string | null>(null);
  const [runningManualTest, setRunningManualTest] = useState(false);
  const [manualRunError, setManualRunError] = useState<string | null>(null);

  const loadAll = useCallback(async (isInitial = false) => {
    if (isInitial) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setError(null);

    try {
      const [
        changesData,
        selectionsData,
        insightsData,
        receiptsData,
        testsData,
      ] = await Promise.all([
        api.getChanges(true),
        api.getSelections(),
        api.getInsights(true),
        api.getReceipts(120),
        api.getTests(),
      ]);

      setChanges(changesData);
      setSelections(selectionsData);
      setInsights(insightsData);
      setReceipts(receiptsData);
      setTests(testsData);

      setSelectedChangeId((prev) => {
        if (prev && changesData.some((c) => c.id === prev)) {
          return prev;
        }
        return changesData[0]?.id ?? null;
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach StateWitness server.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  // Keep selected change aligned if user switches scope filter
  const visibleChanges = useMemo(() => {
    return changes.filter((c) => {
      const sim = isSimulatedChange(c);
      if (dataScope === 'real') return !sim;
      if (dataScope === 'simulated') return sim;
      return true;
    });
  }, [changes, dataScope]);

  const activeChange = useMemo(() => {
    if (selectedChangeId) {
      const match = visibleChanges.find((c) => c.id === selectedChangeId);
      if (match) return match;
    }
    return visibleChanges[0] ?? null;
  }, [visibleChanges, selectedChangeId]);

  const activeSelection = useMemo(() => {
    if (!activeChange) return null;
    return selections.find((s) => s.changeId === activeChange.id) ?? null;
  }, [activeChange, selections]);

  const activeInsight = useMemo(() => {
    if (!activeChange) return null;
    return insights.find((i) => i.changeId === activeChange.id) ?? null;
  }, [activeChange, insights]);

  async function handleTriggerPoll() {
    setPolling(true);
    setPollNotice(null);
    setError(null);
    try {
      const res = await api.triggerPoll();
      const count = res.detectedChanges.length;
      setPollNotice(
        count > 0
          ? `Detected ${count} new Flagsmith change${count === 1 ? '' : 's'} and updated selection.`
          : 'Polled Flagsmith staging — no new flag changes detected.'
      );
      await loadAll(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Flagsmith poll request failed.'
      );
    } finally {
      setPolling(false);
    }
  }

  async function handleReselect(changeId: string) {
    setReselecting(true);
    setReselectError(null);
    try {
      const updated = await api.reselectChange(changeId);
      setSelections((prev) => {
        const filtered = prev.filter((s) => s.changeId !== updated.changeId);
        return [updated, ...filtered];
      });
    } catch (err) {
      setReselectError(
        err instanceof Error ? err.message : 'Failed to re-evaluate selection.'
      );
    } finally {
      setReselecting(false);
    }
  }

  async function handleRunManualTest(testId: string, identity: string) {
    setRunningManualTest(true);
    setManualRunError(null);
    try {
      const receipt = await api.runManualTest({
        testId,
        identity,
        changeId:
          activeChange && !isSimulatedChange(activeChange)
            ? activeChange.id
            : undefined,
      });
      setReceipts((prev) => [receipt, ...prev]);
      setSelectedReceipt(receipt);
      // Re-fetch computed insights so before/after counts stay fresh
      const updatedInsights = await api.getInsights(true);
      setInsights(updatedInsights);
    } catch (err) {
      setManualRunError(
        err instanceof Error ? err.message : 'Manual Playwright run failed.'
      );
    } finally {
      setRunningManualTest(false);
    }
  }

  function handleRevertApplied(_result: ApplyRevertResult) {
    void loadAll(false);
  }

  return (
    <div className="min-h-screen bg-[#0F172A] text-[#F8FAFC] flex flex-col lg:flex-row">
      {/* Left Navigation & Flag Change Rail */}
      <aside className="w-full lg:w-[260px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800 bg-[#0B1120] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-display text-base font-semibold tracking-tight text-white">
              StateWitness
            </div>
            <div className="text-[11px] text-slate-400">
              Flag Verification Console
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav aria-label="Dashboard views" className="p-3 space-y-1 border-b border-slate-800">
          {(
            [
              { id: 'overview', label: 'Timeline & Analysis' },
              { id: 'receipts', label: 'Receipts & Screenshots' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`nav-${item.id}`}
              onClick={() => setActiveView(item.id)}
              className={`w-full text-left px-3 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeView === item.id
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Flag Changes List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          <div className="px-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <span>Flag Changes</span>
            <span className="font-mono tabular-nums">{visibleChanges.length}</span>
          </div>

          {visibleChanges.length === 0 ? (
            <p className="px-2 py-3 text-xs text-slate-500">
              No flag changes recorded for this filter.
            </p>
          ) : (
            <ul className="space-y-1">
              {visibleChanges.map((chg) => {
                const isSelected = activeChange?.id === chg.id;
                const sim = isSimulatedChange(chg);
                return (
                  <li key={chg.id}>
                    <button
                      type="button"
                      data-testid={`sidebar-change-${chg.id}`}
                      onClick={() => {
                        setSelectedChangeId(chg.id);
                        setActiveView('overview');
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-md transition-colors cursor-pointer space-y-1 ${
                        isSelected
                          ? 'bg-blue-500/15 text-white border border-blue-500/40'
                          : 'text-slate-300 hover:bg-slate-900 border border-transparent'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-medium truncate">
                          {chg.flagName}
                        </span>
                        {sim && (
                          <span className="font-mono text-[10px] font-semibold text-amber-400 shrink-0">
                            SIMULATED
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 flex items-center justify-between gap-2 tabular-nums">
                        <span>
                          {chg.before.enabled ? 'ON' : 'OFF'} -&gt;{' '}
                          {chg.after.enabled ? 'ON' : 'OFF'}
                        </span>
                        <span>{formatShortTime(chg.detectedAt)}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Safety Promise Reminder */}
        <div className="p-4 border-t border-slate-800 text-[11px] text-slate-400 leading-relaxed">
          Every Flagsmith write requires explicit human approval, a live stale-change guard, and automatic post-write readback.
        </div>
      </aside>

      {/* Right Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky Top Bar */}
        <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#0F172A]/95 backdrop-blur px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-400 flex items-center gap-2 min-w-0">
            <span className="text-slate-200 font-medium">StateWitness</span>
            <span aria-hidden="true">/</span>
            <span className="truncate">
              {activeView === 'overview'
                ? 'Timeline & Analysis'
                : 'Receipts & Screenshots'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={resolveTargetAppUrl('free_tier_user')}
              className="px-3 py-1.5 rounded-md border border-slate-800 bg-slate-900/70 hover:bg-slate-800 text-xs font-mono text-slate-300 transition-colors whitespace-nowrap shrink-0"
            >
              PulseDesk (free)
            </a>
            <a
              href={resolveTargetAppUrl('beta_user')}
              className="px-3 py-1.5 rounded-md border border-slate-800 bg-slate-900/70 hover:bg-slate-800 text-xs font-mono text-slate-300 transition-colors whitespace-nowrap shrink-0"
            >
              PulseDesk (beta)
            </a>
            <button
              type="button"
              data-testid="poll-flagsmith-btn"
              disabled={polling}
              onClick={handleTriggerPoll}
              className="px-3 py-1.5 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {polling ? 'Polling...' : 'Poll Flagsmith'}
            </button>
            <button
              type="button"
              data-testid="refresh-dashboard-btn"
              disabled={refreshing}
              onClick={() => void loadAll(false)}
              className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {refreshing ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-6 py-6 space-y-6">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200 flex flex-wrap items-center justify-between gap-3"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadAll(false)}
                className="px-3 py-1 rounded bg-red-500/20 hover:bg-red-500/30 text-xs font-semibold text-red-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {pollNotice && (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-200 flex items-center justify-between gap-3">
              <span>{pollNotice}</span>
              <button
                type="button"
                onClick={() => setPollNotice(null)}
                className="text-sky-300 hover:text-white font-mono text-[11px] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {loading ? (
            <div className="space-y-6 animate-pulse">
              <div className="h-[380px] rounded-lg border border-slate-800 bg-[#131C31]" />
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-7 h-[280px] rounded-lg border border-slate-800 bg-[#131C31]" />
                <div className="xl:col-span-5 h-[280px] rounded-lg border border-slate-800 bg-[#131C31]" />
              </div>
            </div>
          ) : activeView === 'overview' ? (
            <>
              <TimelineChart
                changes={changes}
                receipts={receipts}
                selectedChangeId={activeChange?.id ?? null}
                selectedReceiptId={selectedReceipt?.id ?? null}
                dataScope={dataScope}
                identityFilter={identityFilter}
                onDataScopeChange={setDataScope}
                onIdentityFilterChange={setIdentityFilter}
                onSelectChange={(id) => setSelectedChangeId(id)}
                onSelectReceipt={(r) => setSelectedReceipt(r)}
              />

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                <div className="xl:col-span-7">
                  <ChangeDetailPanel
                    change={activeChange}
                    selection={activeSelection}
                    reselecting={reselecting}
                    reselectError={reselectError}
                    onReselect={handleReselect}
                    onProposeRevert={(chg) => setRevertModalChange(chg)}
                  />
                </div>
                <div className="xl:col-span-5">
                  <InsightPanel insight={activeInsight} />
                </div>
              </div>

              <ReceiptsGallery
                receipts={receipts}
                tests={tests}
                dataScope={dataScope}
                identityFilter={identityFilter}
                selectedReceipt={selectedReceipt}
                runningManualTest={runningManualTest}
                manualRunError={manualRunError}
                onSelectReceipt={(r) => setSelectedReceipt(r)}
                onRunManualTest={handleRunManualTest}
              />
            </>
          ) : (
            <ReceiptsGallery
              receipts={receipts}
              tests={tests}
              dataScope={dataScope}
              identityFilter={identityFilter}
              selectedReceipt={selectedReceipt}
              runningManualTest={runningManualTest}
              manualRunError={manualRunError}
              onSelectReceipt={(r) => setSelectedReceipt(r)}
              onRunManualTest={handleRunManualTest}
            />
          )}
        </main>
      </div>

      {/* Human-Gated Revert Approval Modal */}
      <ApprovalModal
        change={revertModalChange}
        onClose={() => setRevertModalChange(null)}
        onRevertApplied={handleRevertApplied}
      />
    </div>
  );
}
