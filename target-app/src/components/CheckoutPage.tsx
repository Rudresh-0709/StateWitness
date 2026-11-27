import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Lock } from 'lucide-react';
import { useTargetFlags } from '../flags.tsx';
import {
  evaluateCheckoutAttempt,
  type CheckoutSuccess,
  type PlanId,
} from '../utils/behavior.ts';

export function CheckoutPage() {
  const { identity, getFlagEnabled } = useTargetFlags();
  const newCheckoutEnabled = getFlagEnabled('new_checkout');

  const [plan, setPlan] = useState<PlanId>('pro');
  const [billingEmail, setBillingEmail] = useState(`${identity}@staging.pulsedesk.test`);
  const [result, setResult] = useState<CheckoutSuccess | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setBillingEmail(`${identity}@staging.pulsedesk.test`);
    setResult(null);
    setErrorMessage(null);
  }, [identity, newCheckoutEnabled]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setResult(null);
    setErrorMessage(null);

    try {
      const outcome = evaluateCheckoutAttempt({
        identity,
        newCheckoutEnabled,
        plan,
        billingEmail,
      });
      setResult(outcome);
    } catch (err) {
      const errorObj = err instanceof Error ? err : new Error('Checkout failed');
      console.error('[target-app:checkout]', errorObj);
      setErrorMessage(`${errorObj.name}: ${errorObj.message}`);
      // Surface deterministic TypeError to pageerror listeners without unmounting the UI
      if (errorObj instanceof TypeError) {
        window.setTimeout(() => {
          throw errorObj;
        }, 0);
      }
    }
  };

  const seatPrice = plan === 'pro' ? 79 : 29;

  return (
    <div className="space-y-8" data-testid="page-checkout">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            {newCheckoutEnabled ? 'Express Seat Checkout' : 'Standard Seat Checkout'}
          </h1>
          <p className="text-sm text-slate-600">
            Upgrade your PulseDesk staging workspace plan.
          </p>
        </div>

        <span
          data-testid="checkout-mode"
          className="font-mono text-xs text-slate-500"
        >
          new_checkout: {newCheckoutEnabled ? 'ON (express)' : 'OFF (classic)'}
        </span>
      </div>

      <form
        onSubmit={handleSubmit}
        className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
      >
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6 space-y-6">
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-slate-900">
              Select Plan
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                data-testid="plan-starter"
                onClick={() => setPlan('starter')}
                className={`p-4 rounded-md border text-left transition-colors cursor-pointer ${
                  plan === 'starter'
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="text-sm font-semibold text-slate-900">Starter</div>
                <div className="font-mono text-sm tabular-nums text-slate-700 mt-1">
                  $29 / month
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Up to 10 seats · Standard reports
                </div>
              </button>

              <button
                type="button"
                data-testid="plan-pro"
                onClick={() => setPlan('pro')}
                className={`p-4 rounded-md border text-left transition-colors cursor-pointer ${
                  plan === 'pro'
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="text-sm font-semibold text-slate-900">Pro Seat</div>
                <div className="font-mono text-sm tabular-nums text-slate-700 mt-1">
                  $79 / month
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Unlimited seats · Pro CSV/JSON export
                </div>
              </button>
            </div>
          </fieldset>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Billing Email</span>
            <input
              type="email"
              required
              data-testid="billing-email"
              value={billingEmail}
              onChange={(e) => setBillingEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-md border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </label>

          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>
              Staging billing identity: <code className="font-mono text-slate-700">{identity}</code>
            </span>
          </div>

          {result && (
            <div
              data-testid="checkout-success"
              className="rounded-md border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-2.5 text-xs text-emerald-900"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Upgrade confirmed — Invoice {result.invoiceId}
                </p>
                <p className="font-mono tabular-nums">
                  {result.plan.toUpperCase()} (${result.amountUsd}/mo) · flow: {result.checkoutMode}
                </p>
              </div>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              data-testid="checkout-error"
              className="rounded-md border border-red-200 bg-red-50 p-4 flex items-start gap-2.5 text-xs text-red-900"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Express Checkout Error</p>
                <p className="font-mono break-all">{errorMessage}</p>
              </div>
            </div>
          )}
        </div>

        <aside className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-6 space-y-5">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Billing Summary
          </h2>

          <dl className="space-y-2.5 text-sm">
            <div className="flex justify-between text-slate-600">
              <dt>Selected Plan</dt>
              <dd className="font-medium text-slate-900 capitalize">{plan}</dd>
            </div>
            <div className="flex justify-between text-slate-600">
              <dt>Identity</dt>
              <dd className="font-mono text-xs text-slate-900">{identity}</dd>
            </div>
            <div className="flex justify-between text-slate-600">
              <dt>Billing Flow</dt>
              <dd className="font-mono text-xs text-slate-900">
                {newCheckoutEnabled ? 'new_checkout' : 'classic'}
              </dd>
            </div>
            <div className="pt-3 border-t border-slate-200 flex justify-between text-base font-semibold text-slate-900">
              <dt>Monthly Total</dt>
              <dd data-testid="checkout-total" className="font-mono tabular-nums">
                ${seatPrice}.00
              </dd>
            </div>
          </dl>

          <button
            type="submit"
            data-testid="checkout-submit"
            className="w-full px-4 py-2.5 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 transition-colors whitespace-nowrap cursor-pointer"
          >
            Complete Upgrade (${seatPrice}/mo)
          </button>
        </aside>
      </form>
    </div>
  );
}
