import { useMemo } from 'react';
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { FlagChange, Receipt } from '../../../shared/types.ts';
import { formatShortTime, isSimulatedChange } from '../api.ts';

export type DataScope = 'all' | 'real' | 'simulated';
export type IdentityFilter = 'all' | 'free_tier_user' | 'beta_user';

interface TimelinePoint {
  x: number;
  y: number;
  receipt: Receipt;
}

interface TimelineChartProps {
  changes: FlagChange[];
  receipts: Receipt[];
  selectedChangeId: string | null;
  selectedReceiptId: string | null;
  dataScope: DataScope;
  identityFilter: IdentityFilter;
  onDataScopeChange: (scope: DataScope) => void;
  onIdentityFilterChange: (id: IdentityFilter) => void;
  onSelectChange: (changeId: string) => void;
  onSelectReceipt: (receipt: Receipt) => void;
}

interface ShapeProps {
  cx?: number;
  cy?: number;
  payload?: TimelinePoint;
}

function renderRunPoint(
  props: ShapeProps,
  selectedReceiptId: string | null,
  onSelectReceipt: (receipt: Receipt) => void
) {
  const { cx, cy, payload } = props;
  if (cx === undefined || cy === undefined || !payload) {
    return <g />;
  }

  const { receipt } = payload;
  const fill = receipt.passed ? '#22C55E' : '#EF4444';
  const isSelected = receipt.id === selectedReceiptId;
  const stroke = isSelected ? '#F8FAFC' : receipt.stateMismatch ? '#F59E0B' : '#0F172A';
  const strokeWidth = isSelected ? 2.5 : receipt.stateMismatch ? 2 : 1.5;

  // Shape by identity: circle = free_tier_user, diamond = beta_user
  if (receipt.identity === 'beta_user') {
    const r = isSelected ? 8 : 6.5;
    const d = `M ${cx} ${cy - r} L ${cx + r} ${cy} L ${cx} ${cy + r} L ${cx - r} ${cy} Z`;
    return (
      <path
        d={d}
        fill={fill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={receipt.simulated ? '2 1.5' : undefined}
        style={{ cursor: 'pointer' }}
        onClick={() => onSelectReceipt(receipt)}
      />
    );
  }

  return (
    <circle
      cx={cx}
      cy={cy}
      r={isSelected ? 7.5 : 6}
      fill={fill}
      stroke={stroke}
      strokeWidth={strokeWidth}
      strokeDasharray={receipt.simulated ? '2 1.5' : undefined}
      style={{ cursor: 'pointer' }}
      onClick={() => onSelectReceipt(receipt)}
    />
  );
}

interface TooltipContentProps {
  active?: boolean;
  payload?: Array<{ payload?: TimelinePoint }>;
}

function TimelineTooltip({ active, payload }: TooltipContentProps) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }

  const { receipt } = payload[0].payload;
  const flagEntries = Object.entries(receipt.flagStateObserved);

  return (
    <div className="rounded-md border border-slate-700 bg-[#0B1120] p-3.5 text-xs text-slate-200 shadow-lg max-w-xs space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono font-semibold text-white truncate">
          {receipt.testId}
        </span>
        <span
          className={`font-mono font-semibold shrink-0 ${
            receipt.passed ? 'text-emerald-400' : 'text-red-400'
          }`}
        >
          {receipt.passed ? 'PASS' : 'FAIL'}
        </span>
      </div>

      <div className="text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span>{receipt.identity}</span>
        <span aria-hidden="true">·</span>
        <span>{formatShortTime(receipt.startedAt)}</span>
        <span aria-hidden="true">·</span>
        <span>{receipt.durationMs} ms</span>
      </div>

      <div className="text-slate-400 font-mono flex flex-wrap items-center gap-x-2">
        <span>trigger={receipt.trigger}</span>
        {receipt.simulated && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-amber-400 font-semibold">SIMULATED</span>
          </>
        )}
        {receipt.stateMismatch && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-amber-400 font-semibold">STATE MISMATCH</span>
          </>
        )}
      </div>

      {flagEntries.length > 0 && (
        <div className="pt-1.5 border-t border-slate-800 space-y-0.5 font-mono text-[11px]">
          <div className="text-slate-500">Observed window.__flags:</div>
          {flagEntries.map(([name, val]) => (
            <div key={name} className="flex justify-between gap-3">
              <span className="text-slate-300">{name}</span>
              <span className={val.enabled ? 'text-emerald-400' : 'text-slate-500'}>
                {val.enabled ? 'ON' : 'OFF'}
              </span>
            </div>
          ))}
        </div>
      )}

      {receipt.errors.length > 0 && (
        <div className="pt-1.5 border-t border-slate-800 text-red-300 font-mono text-[11px] line-clamp-2 break-words">
          {receipt.errors[0]}
        </div>
      )}
    </div>
  );
}

export function TimelineChart({
  changes,
  receipts,
  selectedChangeId,
  selectedReceiptId,
  dataScope,
  identityFilter,
  onDataScopeChange,
  onIdentityFilterChange,
  onSelectChange,
  onSelectReceipt,
}: TimelineChartProps) {
  const filteredChanges = useMemo(() => {
    return changes
      .filter((c) => {
        const sim = isSimulatedChange(c);
        if (dataScope === 'real') return !sim;
        if (dataScope === 'simulated') return sim;
        return true;
      })
      .sort((a, b) => a.detectedAt.localeCompare(b.detectedAt));
  }, [changes, dataScope]);

  const filteredReceipts = useMemo(() => {
    return receipts.filter((r) => {
      if (dataScope === 'real' && r.simulated) return false;
      if (dataScope === 'simulated' && !r.simulated) return false;
      if (identityFilter !== 'all' && r.identity !== identityFilter) return false;
      return true;
    });
  }, [receipts, dataScope, identityFilter]);

  const { points, domain, hasSimulatedVisible } = useMemo(() => {
    const timestamps: number[] = [];

    for (const c of filteredChanges) {
      const t = Date.parse(c.detectedAt);
      if (!Number.isNaN(t)) timestamps.push(t);
    }

    // Spread points cleanly inside Pass (0.72..0.92) and Fail (0.12..0.32) lanes by identity
    const pts: TimelinePoint[] = [];
    const sorted = [...filteredReceipts].sort((a, b) =>
      a.startedAt.localeCompare(b.startedAt)
    );

    sorted.forEach((receipt, idx) => {
      const t = Date.parse(receipt.startedAt);
      if (Number.isNaN(t)) return;
      timestamps.push(t);
      const jitter = ((idx % 3) - 1) * 0.04;
      const baseLane = receipt.passed
        ? receipt.identity === 'beta_user'
          ? 0.86
          : 0.74
        : receipt.identity === 'beta_user'
          ? 0.26
          : 0.14;
      pts.push({
        x: t,
        y: Math.max(0.06, Math.min(0.95, baseLane + jitter)),
        receipt,
      });
    });

    if (timestamps.length === 0) {
      const now = Date.now();
      return {
        points: pts,
        domain: [now - 60 * 60_000, now] as [number, number],
        hasSimulatedVisible: false,
      };
    }

    const minTs = Math.min(...timestamps);
    const maxTs = Math.max(...timestamps);
    const span = Math.max(maxTs - minTs, 10 * 60_000);
    const pad = Math.round(span * 0.08);

    return {
      points: pts,
      domain: [minTs - pad, maxTs + pad] as [number, number],
      hasSimulatedVisible:
        filteredReceipts.some((r) => r.simulated) ||
        filteredChanges.some((c) => isSimulatedChange(c)),
    };
  }, [filteredChanges, filteredReceipts]);

  return (
    <section
      data-testid="timeline-hero"
      className="rounded-lg border border-slate-800 bg-[#131C31] p-6 space-y-5"
    >
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-white [text-wrap:balance]">
            Flag Changes vs. Automated Test Results
          </h1>
          <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Circle = free_tier_user</span>
            <span aria-hidden="true">·</span>
            <span>Diamond = beta_user</span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-400">Green = PASS</span>
            <span aria-hidden="true">·</span>
            <span className="text-red-400">Red = FAIL</span>
            <span aria-hidden="true">·</span>
            <span>Dashed vertical lines = Flagsmith changes</span>
          </div>
        </div>

        {/* Interactive filter controls (segmented buttons) */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Filter data source"
            className="flex items-center gap-1 p-1 rounded-md bg-slate-900/90 border border-slate-800"
          >
            {(
              [
                { id: 'all', label: 'All Data' },
                { id: 'real', label: 'Real Only' },
                { id: 'simulated', label: 'SIMULATED' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`scope-filter-${opt.id}`}
                onClick={() => onDataScopeChange(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  dataScope === opt.id
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Filter identity"
            className="flex items-center gap-1 p-1 rounded-md bg-slate-900/90 border border-slate-800"
          >
            {(
              [
                { id: 'all', label: 'All Identities' },
                { id: 'free_tier_user', label: 'free_tier_user' },
                { id: 'beta_user', label: 'beta_user' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`identity-filter-${opt.id}`}
                onClick={() => onIdentityFilterChange(opt.id)}
                className={`px-3 py-1.5 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  identityFilter === opt.id
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {hasSimulatedVisible && (
        <div
          data-testid="simulated-timeline-notice"
          className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            <strong className="font-semibold text-amber-300">SIMULATED</strong> seed history is currently visible on this timeline (dashed outlines). Switch to <strong>Real Only</strong> to view exclusively live Flagsmith changes and Playwright runs.
          </span>
        </div>
      )}

      {/* Flag change quick-select row */}
      {filteredChanges.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400 shrink-0">Flag markers:</span>
          {filteredChanges.map((chg) => {
            const active = chg.id === selectedChangeId;
            const sim = isSimulatedChange(chg);
            return (
              <button
                key={chg.id}
                type="button"
                data-testid={`timeline-marker-btn-${chg.id}`}
                onClick={() => onSelectChange(chg.id)}
                className={`px-2.5 py-1 rounded border text-xs font-mono transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-blue-500 bg-blue-500/15 text-blue-200'
                    : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-600'
                }`}
              >
                {chg.flagName}: {chg.before.enabled ? 'ON' : 'OFF'} -&gt;{' '}
                {chg.after.enabled ? 'ON' : 'OFF'}
                {sim ? ' · SIMULATED' : ''}
              </button>
            );
          })}
        </div>
      )}

      {/* Recharts Hero Canvas */}
      <div className="h-[320px] w-full rounded-md border border-slate-800/90 bg-[#0B1120] p-3">
        {points.length === 0 && filteredChanges.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-2">
            <p className="text-sm font-medium text-slate-200">
              No runs or flag changes match this filter
            </p>
            <p className="text-xs text-slate-400 max-w-md">
              Toggle a flag in Flagsmith staging, trigger a manual Playwright run below, or switch to All Data to inspect seeded timeline history.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 28, right: 24, bottom: 12, left: 8 }}>
              <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" vertical={false} />
              <XAxis
                type="number"
                dataKey="x"
                domain={domain}
                scale="time"
                tickFormatter={(val: number) =>
                  new Date(val).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                }
                stroke="#64748B"
                tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
              />
              <YAxis
                type="number"
                dataKey="y"
                domain={[0, 1]}
                ticks={[0.2, 0.8]}
                tickFormatter={(val: number) => (val >= 0.5 ? 'PASS' : 'FAIL')}
                stroke="#64748B"
                width={48}
                tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
              />
              <Tooltip
                cursor={{ strokeDasharray: '3 3', stroke: '#475569' }}
                content={<TimelineTooltip />}
              />

              {filteredChanges.map((chg) => {
                const ts = Date.parse(chg.detectedAt);
                if (Number.isNaN(ts)) return null;
                const isSelected = chg.id === selectedChangeId;
                const sim = isSimulatedChange(chg);
                const labelText = `${chg.flagName} ${chg.after.enabled ? 'ON' : 'OFF'}${
                  sim ? ' (SIM)' : ''
                }`;

                return (
                  <ReferenceLine
                    key={chg.id}
                    x={ts}
                    stroke={isSelected ? '#60A5FA' : sim ? '#D97706' : '#38BDF8'}
                    strokeWidth={isSelected ? 2 : 1.5}
                    strokeDasharray="4 4"
                    label={{
                      value: labelText,
                      position: 'top',
                      fill: isSelected ? '#93C5FD' : sim ? '#FBBF24' : '#7DD3FC',
                      fontSize: 11,
                      fontFamily: 'JetBrains Mono',
                    }}
                  />
                );
              })}

              <Scatter
                name="Test Runs"
                data={points}
                isAnimationActive={false}
                shape={(shapeProps: ShapeProps) =>
                  renderRunPoint(shapeProps, selectedReceiptId, onSelectReceipt)
                }
              />
            </ScatterChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
