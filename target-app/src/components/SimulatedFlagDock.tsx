import { useState } from 'react';
import { ChevronDown, ChevronUp, SlidersHorizontal } from 'lucide-react';
import {
  TARGET_FLAG_NAMES,
  TEST_IDENTITIES,
  type TargetFlagName,
} from '../../../shared/types.ts';
import { useTargetFlags } from '../flags.tsx';

const FLAG_DESCRIPTIONS: Record<TargetFlagName, string> = {
  new_checkout: 'Express Checkout path (fails for beta_user when ON)',
  pro_export: 'Pro CSV/JSON export (default ON for beta_user)',
  promo_banner: 'Top announcement strip (no dependent tests)',
};

export function SimulatedFlagDock() {
  const { identity, flags, source, switchIdentity, setSimulatedFlag } =
    useTargetFlags();
  const [expanded, setExpanded] = useState(true);

  if (source !== 'simulated') {
    return null;
  }

  return (
    <aside
      data-testid="local-flag-dock"
      aria-label="Simulated local Flagsmith fallback controls"
      className="fixed bottom-4 right-4 z-40 w-84 max-w-[calc(100vw-2rem)] rounded-lg border border-amber-300 bg-white shadow-sm text-slate-900"
    >
      <button
        type="button"
        data-testid="local-flag-dock-toggle"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-semibold text-amber-900 bg-amber-50/70 rounded-t-lg cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 truncate">
          <SlidersHorizontal className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          <span className="truncate">SIMULATED · Local Flag Fallback</span>
        </span>
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-amber-700 shrink-0" />
        ) : (
          <ChevronUp className="w-3.5 h-3.5 text-amber-700 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="px-4 pb-3.5 pt-2.5 border-t border-amber-200 space-y-3">
          <p className="text-[11px] text-slate-600 leading-snug">
            Shown because <code className="font-mono text-slate-800">VITE_FLAGSMITH_ENV_KEY</code> is unset. Follow <code className="font-mono text-slate-800">docs/flagsmith-setup.md</code> to connect live Flagsmith.
          </p>

          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-600">
              Test Identity (?identity=)
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {TEST_IDENTITIES.map((id) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`sim-identity-${id}`}
                  onClick={() => switchIdentity(id)}
                  className={`px-2 py-1.5 text-[11px] font-mono rounded border transition-colors truncate cursor-pointer ${
                    identity === id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-300 hover:border-slate-400'
                  }`}
                >
                  {id}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-1 border-t border-slate-100">
            {TARGET_FLAG_NAMES.map((flagName) => {
              const enabled = Boolean(flags[flagName]?.enabled);
              return (
                <div
                  key={flagName}
                  className="flex items-start justify-between gap-3 pt-1.5 first:pt-0"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-mono text-xs font-medium text-slate-900">
                      {flagName}
                    </div>
                    <p className="text-[11px] text-slate-500 leading-snug">
                      {FLAG_DESCRIPTIONS[flagName]}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    data-testid={`sim-toggle-${flagName}`}
                    onClick={() => setSimulatedFlag(flagName, !enabled)}
                    className={`mt-0.5 px-2.5 py-1 text-[11px] font-mono font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      enabled
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-600 border-slate-300 hover:border-slate-400'
                    }`}
                  >
                    {enabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}
