import { useEffect, useState } from 'react';
import { Download, Lock } from 'lucide-react';
import { useTargetFlags } from '../flags.tsx';
import {
  generateExportPayload,
  type ExportFormat,
  type ExportResult,
} from '../utils/behavior.ts';

export function ExportPage() {
  const { identity, getFlagEnabled } = useTargetFlags();
  const proExportEnabled = getFlagEnabled('pro_export');

  const [format, setFormat] = useState<ExportFormat>('csv');
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);

  useEffect(() => {
    setExportResult(null);
  }, [identity, proExportEnabled]);

  const handleRunExport = (mode: 'pro' | 'basic') => {
    const output = generateExportPayload({
      identity,
      proExportEnabled,
      format,
      mode,
    });
    setExportResult(output);
  };

  return (
    <div className="space-y-8" data-testid="page-export">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Workspace Data Export
          </h1>
          <p className="text-sm text-slate-600">
            Export staging usage snapshots. Pro CSV/JSON exports are controlled by the <code className="font-mono text-xs text-slate-800">pro_export</code> segment flag.
          </p>
        </div>

        <span data-testid="export-flag-status" className="font-mono text-xs text-slate-500">
          pro_export: {proExportEnabled ? 'ON' : 'OFF'}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Pro Export Panel */}
        <section className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Pro Structured Export
            </h2>
            <p className="text-xs text-slate-600">
              Includes active seat counts, job throughput, and median latency metrics in full CSV or JSON schema.
            </p>
          </div>

          {proExportEnabled ? (
            <div data-testid="pro-export-unlocked" className="space-y-4">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
                <button
                  type="button"
                  data-testid="export-format-csv"
                  onClick={() => setFormat('csv')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    format === 'csv'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  CSV Format
                </button>
                <button
                  type="button"
                  data-testid="export-format-json"
                  onClick={() => setFormat('json')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    format === 'json'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  JSON Format
                </button>
              </div>

              <button
                type="button"
                data-testid="pro-export-btn"
                onClick={() => handleRunExport('pro')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Generate Pro {format.toUpperCase()} Export</span>
              </button>
            </div>
          ) : (
            <div
              data-testid="pro-export-locked"
              className="rounded-md border border-slate-200 bg-slate-50 p-4 flex items-start gap-3 text-xs text-slate-700"
            >
              <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-slate-900">
                  Pro Export is locked for {identity}
                </p>
                <p className="leading-relaxed">
                  The <code className="font-mono">pro_export</code> flag is currently OFF for this identity. Switch to <code className="font-mono">beta_user</code> (or enable the segment override in Flagsmith) to unlock Pro exports.
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Basic Export Panel (always available) */}
        <section className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-6 space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Basic Summary Export
            </h2>
            <p className="text-xs text-slate-600">
              Available on all tiers regardless of the <code className="font-mono">pro_export</code> flag.
            </p>
          </div>

          <button
            type="button"
            data-testid="basic-export-btn"
            onClick={() => handleRunExport('basic')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-900 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Generate Basic Summary CSV</span>
          </button>
        </section>
      </div>

      {/* Export Output Preview */}
      {exportResult && exportResult.ok && (
        <section
          data-testid="export-output"
          className="rounded-lg border border-slate-200 bg-white overflow-hidden"
        >
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600 font-mono">
            <span>{exportResult.filename}</span>
            <span>
              {exportResult.mode.toUpperCase()} · {exportResult.format.toUpperCase()}
            </span>
          </div>
          <pre className="p-4 text-xs font-mono text-slate-800 overflow-x-auto leading-relaxed">
            {exportResult.content}
          </pre>
        </section>
      )}
    </div>
  );
}
