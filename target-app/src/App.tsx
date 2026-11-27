import { useState } from 'react';
import {
  ArrowUpRight,
  CreditCard,
  Download,
  LayoutDashboard,
  X,
} from 'lucide-react';
import { TEST_IDENTITIES } from '../../shared/types.ts';
import { TargetFlagsProvider, useTargetFlags } from './flags.tsx';
import { DashboardPage } from './components/DashboardPage.tsx';
import { CheckoutPage } from './components/CheckoutPage.tsx';
import { ExportPage } from './components/ExportPage.tsx';
import { SimulatedFlagDock } from './components/SimulatedFlagDock.tsx';

type Page = 'dashboard' | 'checkout' | 'export';

function PulseDeskShell() {
  const { identity, source, loading, error, switchIdentity, getFlagEnabled } =
    useTargetFlags();
  const [page, setPage] = useState<Page>('dashboard');
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const promoBannerEnabled = getFlagEnabled('promo_banner');

  const dashboardHref =
    typeof window !== 'undefined' && window.location.port === '5174'
      ? 'http://localhost:5173/dashboard/'
      : '/dashboard/';

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      {/* Slim dismissible top strip controlled strictly by `promo_banner` flag */}
      {promoBannerEnabled && !bannerDismissed && (
        <div
          data-testid="promo-banner"
          className="h-10 bg-slate-900 text-slate-100 px-4 flex items-center justify-center relative text-xs"
        >
          <p className="truncate pr-6">
            Annual billing now includes 2 months complimentary on Pro Seat upgrades.
          </p>
          <button
            type="button"
            aria-label="Dismiss promotional banner"
            data-testid="dismiss-promo-banner"
            onClick={() => setBannerDismissed(true)}
            className="absolute right-3 p-1 text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 flex min-w-0">
        {/* 240px Sidebar Navigation */}
        <aside className="w-60 shrink-0 border-r border-slate-200 bg-white hidden md:flex flex-col justify-between p-5">
          <div className="space-y-8">
            <button
              type="button"
              data-testid="nav-brand-dashboard"
              onClick={() => setPage('dashboard')}
              className="font-display text-lg font-bold tracking-tight text-slate-900 text-left whitespace-nowrap cursor-pointer"
            >
              PulseDesk
            </button>

            <nav aria-label="Target app navigation" className="space-y-1 text-sm">
              <button
                type="button"
                data-testid="nav-dashboard"
                onClick={() => setPage('dashboard')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-left font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  page === 'dashboard'
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <LayoutDashboard className="w-4 h-4 shrink-0" />
                <span>Dashboard</span>
              </button>

              <button
                type="button"
                data-testid="nav-checkout"
                onClick={() => setPage('checkout')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-left font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  page === 'checkout'
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <CreditCard className="w-4 h-4 shrink-0" />
                <span>Checkout</span>
              </button>

              <button
                type="button"
                data-testid="nav-export"
                onClick={() => setPage('export')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-left font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  page === 'export'
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>Export</span>
              </button>
            </nav>
          </div>

          <div className="pt-5 border-t border-slate-200 space-y-2 text-xs text-slate-500">
            <div className="font-medium text-slate-700">StateWitness Target</div>
            <p className="leading-relaxed">
              Switch identities via <code className="font-mono text-[11px]">?identity=</code> to test Flagsmith segment overrides.
            </p>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Top Bar */}
          <header className="h-16 border-b border-slate-200 bg-white px-6 lg:px-8 flex items-center justify-between gap-6">
            <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
              <span className="font-medium text-slate-900 whitespace-nowrap">
                PulseDesk
              </span>
              <span aria-hidden="true">/</span>
              <span className="capitalize truncate">{page}</span>
            </div>

            <div className="flex items-center gap-4 shrink-0">
              {/* Identity segmented control (interactive functional buttons) */}
              <div
                aria-label="Switch active identity"
                className="hidden sm:flex items-center gap-1 p-1 bg-slate-100 rounded-md"
              >
                {TEST_IDENTITIES.map((id) => (
                  <button
                    key={id}
                    type="button"
                    data-testid={`switch-identity-${id}`}
                    onClick={() => switchIdentity(id)}
                    className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      identity === id
                        ? 'bg-white text-slate-900 shadow-xs font-medium'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {id}
                  </button>
                ))}
              </div>

              <a
                href={dashboardHref}
                data-testid="open-ops-dashboard"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <span>StateWitness Console</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </a>
            </div>
          </header>

          {/* Mobile page navigation row */}
          <nav
            aria-label="Mobile page navigation"
            className="md:hidden border-b border-slate-200 bg-white px-4 py-2 flex items-center gap-2 overflow-x-auto"
          >
            {(['dashboard', 'checkout', 'export'] as const).map((item) => (
              <button
                key={item}
                type="button"
                data-testid={`nav-mobile-${item}`}
                onClick={() => setPage(item)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                  page === item
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {item}
              </button>
            ))}
          </nav>

          <main className="flex-1 p-6 lg:p-8 max-w-5xl w-full">
            {loading && (
              <div
                data-testid="flags-loading"
                className="mb-6 rounded-md border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600"
              >
                Evaluating Flagsmith flags for <code className="font-mono">{identity}</code>...
              </div>
            )}

            {error && (
              <div
                data-testid="flags-error"
                className="mb-6 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
              >
                Flagsmith notice: {error}
              </div>
            )}

            {page === 'dashboard' && <DashboardPage onNavigate={setPage} />}
            {page === 'checkout' && <CheckoutPage />}
            {page === 'export' && <ExportPage />}
          </main>

          <footer className="border-t border-slate-200 bg-white px-6 lg:px-8 py-4 text-xs text-slate-500 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span>PulseDesk · StateWitness Demo Target App</span>
            <span className="font-mono">
              identity={identity} · {source === 'flagsmith' ? 'Flagsmith SDK' : 'SIMULATED fallback'}
            </span>
          </footer>
        </div>
      </div>

      <SimulatedFlagDock />
    </div>
  );
}

export default function App() {
  return (
    <TargetFlagsProvider>
      <PulseDeskShell />
    </TargetFlagsProvider>
  );
}
