import { useEffect, useState } from 'react';
import type { FlagChange, FlagValue } from '../../../shared/types.ts';
import {
  ApiError,
  type ApplyRevertResult,
  type RevertProposalDetail,
  api,
  formatFlagValue,
} from '../api.ts';

interface ApprovalModalProps {
  change: FlagChange | null;
  onClose: () => void;
  onRevertApplied: (result: ApplyRevertResult) => void;
}

export function ApprovalModal({
  change,
  onClose,
  onRevertApplied,
}: ApprovalModalProps) {
  const [loading, setLoading] = useState(false);
  const [proposal, setProposal] = useState<RevertProposalDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [confirmedChecked, setConfirmedChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [staleConflict, setStaleConflict] = useState<{
    expected?: FlagValue;
    actual?: FlagValue;
  } | null>(null);
  const [result, setResult] = useState<ApplyRevertResult | null>(null);

  useEffect(() => {
    if (!change) return;

    let cancelled = false;
    setLoading(true);
    setProposal(null);
    setLoadError(null);
    setConfirmedChecked(false);
    setSubmitting(false);
    setSubmitError(null);
    setStaleConflict(null);
    setResult(null);

    api
      .getRevertProposal(change.id)
      .then((data) => {
        if (!cancelled) {
          setProposal(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Failed to load revert proposal.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [change]);

  useEffect(() => {
    if (!change) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [change, submitting, onClose]);

  if (!change) return null;

  const canApply =
    Boolean(proposal) &&
    !proposal?.simulated &&
    !proposal?.blockedReason &&
    !proposal?.alreadyReverted &&
    confirmedChecked &&
    !submitting &&
    !result;

  async function handleApproveAndApply() {
    if (!change || !proposal || !confirmedChecked) return;

    setSubmitting(true);
    setSubmitError(null);
    setStaleConflict(null);

    try {
      const applied = await api.applyRevert(change.id, {
        confirmed: true,
        expectedCurrentValue: proposal.expectedCurrentValue,
      });
      setResult(applied);
      onRevertApplied(applied);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setSubmitError(err.message);
        if (err.details) {
          setStaleConflict({
            expected: err.details.expected as FlagValue | undefined,
            actual: err.details.actual as FlagValue | undefined,
          });
        }
      } else {
        setSubmitError(
          err instanceof Error ? err.message : 'Failed to apply revert.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="approval-modal-title"
      data-testid="approval-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4 overflow-y-auto"
    >
      <div className="w-full max-w-2xl rounded-lg border border-slate-700 bg-[#131C31] shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-slate-800">
          <div className="space-y-1">
            <h2
              id="approval-modal-title"
              className="font-display text-lg font-semibold text-white"
            >
              Human Approval Required: Revert Flag
            </h2>
            <p className="text-xs text-slate-400">
              StateWitness never modifies Flagsmith without your explicit confirmation and a server-side stale-change check.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="text-slate-400 hover:text-white text-sm font-mono px-2 py-1 rounded hover:bg-slate-800 cursor-pointer shrink-0"
          >
            ESC
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-5 max-h-[75vh] overflow-y-auto">
          {loading && (
            <div className="py-10 text-center text-sm text-slate-400">
              Re-reading live Flagsmith value and preparing exact revert request...
            </div>
          )}

          {loadError && (
            <div
              role="alert"
              className="rounded-md bg-red-500/10 border border-red-500/30 p-4 text-sm text-red-200"
            >
              {loadError}
            </div>
          )}

          {proposal && (
            <>
              {/* Value Comparison */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-md bg-[#0B1120] p-4">
                <div className="space-y-1">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400">
                    Flag &amp; Method
                  </div>
                  <div className="font-mono text-sm font-semibold text-white">
                    {proposal.flagName}
                  </div>
                  <div className="font-mono text-[11px] text-slate-400">
                    {proposal.method} · {proposal.versioningMode}
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400">
                    Current Live Value
                  </div>
                  <div
                    data-testid="proposal-current-value"
                    className="font-mono text-sm font-semibold text-amber-300"
                  >
                    {formatFlagValue(proposal.expectedCurrentValue)}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Verified on submit (stale guard)
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] uppercase tracking-wider text-slate-400">
                    Revert To Value
                  </div>
                  <div
                    data-testid="proposal-revert-to"
                    className="font-mono text-sm font-semibold text-emerald-400"
                  >
                    {formatFlagValue(proposal.revertTo)}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Followed by readback + re-test
                  </div>
                </div>
              </div>

              {/* Guard Notices */}
              {proposal.simulated && (
                <div
                  data-testid="proposal-simulated-block"
                  className="rounded-md border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200 leading-relaxed"
                >
                  <strong className="font-semibold text-amber-300">
                    SIMULATED CHANGE:
                  </strong>{' '}
                  {proposal.blockedReason ||
                    'This is a seeded demo change. Live Flagsmith writes are disabled for simulated changes, while the exact API request preview is shown below for inspection.'}
                </div>
              )}

              {!proposal.simulated && proposal.blockedReason && (
                <div className="rounded-md border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-200 leading-relaxed">
                  {proposal.blockedReason}
                </div>
              )}

              {!proposal.simulated &&
                !proposal.blockedReason &&
                proposal.alreadyReverted && (
                  <div className="rounded-md border border-sky-500/30 bg-sky-500/10 p-4 text-xs text-sky-200 leading-relaxed">
                    The live Flagsmith flag already matches the target revert value (
                    {formatFlagValue(proposal.revertTo)}). No write is needed.
                  </div>
                )}

              {/* Exact Redacted Request Preview */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold uppercase tracking-wider text-slate-400">
                    Exact Flagsmith Request Preview
                  </span>
                  <span className="font-mono text-slate-400">
                    Credentials redacted
                  </span>
                </div>
                <pre
                  data-testid="proposal-request-preview"
                  className="rounded-md bg-[#0B1120] border border-slate-800 p-4 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed"
                >
                  {JSON.stringify(proposal.request, null, 2)}
                </pre>
              </div>

              {/* Stale-change 409 or general error */}
              {submitError && (
                <div
                  role="alert"
                  data-testid="revert-error-banner"
                  className="rounded-md border border-red-500/40 bg-red-500/10 p-4 space-y-2 text-xs text-red-200"
                >
                  <div className="font-semibold text-red-300">
                    Revert Refused
                  </div>
                  <p>{submitError}</p>
                  {staleConflict && (
                    <div className="font-mono text-[11px] text-red-100 pt-1">
                      Expected: {formatFlagValue(staleConflict.expected)} · Live
                      actual: {formatFlagValue(staleConflict.actual)}
                    </div>
                  )}
                </div>
              )}

              {/* Success + Readback + Verification Re-run Result */}
              {result && (
                <div
                  data-testid="revert-success-banner"
                  className={`rounded-md border p-4 space-y-2.5 text-xs ${
                    result.verificationPassed
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                  }`}
                >
                  <div
                    className={`font-semibold ${
                      result.verificationPassed
                        ? 'text-emerald-300'
                        : 'text-amber-300'
                    }`}
                  >
                    {result.verificationPassed
                      ? 'Revert Applied, Verified via Readback & Re-tested'
                      : result.verificationReceipts.length === 0
                        ? 'Revert Applied & Read Back (Not Verified)'
                        : 'Revert Applied & Read Back (Verification Failures)'}
                  </div>
                  <div className="font-mono text-[11px] space-y-1">
                    <div>
                      Readback value: {formatFlagValue(result.readBackValue)}
                    </div>
                    <div>
                      Verification Playwright runs:{' '}
                      {result.verificationReceipts.filter((r) => r.passed).length}/
                      {result.verificationReceipts.length} passed (
                      {result.verificationPassed
                        ? 'ALL PASS'
                        : result.verificationReceipts.length === 0
                          ? 'NOT VERIFIED'
                          : 'CHECK FAILURES'}
                      )
                    </div>
                    {result.verificationReason && (
                      <div data-testid="revert-verification-reason">
                        {result.verificationReason}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Explicit Human Confirmation Checkbox */}
              {!proposal.simulated &&
                !proposal.blockedReason &&
                !proposal.alreadyReverted &&
                !result && (
                  <label className="flex items-start gap-3 rounded-md bg-[#0B1120] p-3.5 text-xs text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      data-testid="confirm-revert-checkbox"
                      checked={confirmedChecked}
                      onChange={(e) => setConfirmedChecked(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-500 focus:ring-blue-500"
                    />
                    <span>
                      I have reviewed the current live value and exact Flagsmith API request above, and approve reverting{' '}
                      <strong className="font-mono text-white">
                        {proposal.flagName}
                      </strong>{' '}
                      to{' '}
                      <strong className="font-mono text-emerald-300">
                        {formatFlagValue(proposal.revertTo)}
                      </strong>
                      .
                    </span>
                  </label>
                )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-800 bg-[#0F172A]/60">
          <button
            type="button"
            data-testid="cancel-revert-btn"
            onClick={onClose}
            className="px-4 py-2 rounded-md border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {result ? 'Close' : 'Cancel'}
          </button>

          {!result && (
            <button
              type="button"
              data-testid="approve-apply-revert-btn"
              disabled={!canApply}
              onClick={handleApproveAndApply}
              className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              {submitting ? 'Applying & Verifying...' : 'Approve & Apply Revert'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
