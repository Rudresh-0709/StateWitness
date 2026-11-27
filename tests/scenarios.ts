import type { Page } from 'playwright';

export interface ScenarioContext {
  identity: string;
}

export type ScenarioFn = (page: Page, ctx: ScenarioContext) => Promise<void>;

async function assertVisible(page: Page, testId: string, label: string): Promise<void> {
  const locator = page.getByTestId(testId);
  await locator.waitFor({ state: 'visible', timeout: 7000 });
  const visible = await locator.isVisible();
  if (!visible) {
    throw new Error(`Expected ${label} ([data-testid="${testId}"]) to be visible`);
  }
}

async function assertHidden(page: Page, testId: string, label: string): Promise<void> {
  const count = await page.getByTestId(testId).count();
  if (count > 0 && (await page.getByTestId(testId).first().isVisible())) {
    const text = (await page.getByTestId(testId).first().textContent())?.trim() ?? '';
    throw new Error(
      `Expected ${label} ([data-testid="${testId}"]) NOT to be visible${text ? `: "${text}"` : ''}`
    );
  }
}

async function navigateToPage(page: Page, target: 'checkout' | 'export'): Promise<void> {
  const navBtn = page.getByTestId(`nav-${target}`);
  if ((await navBtn.count()) > 0 && (await navBtn.first().isVisible())) {
    await navBtn.first().click();
  } else {
    await page.getByTestId(`quick-go-${target}`).click();
  }
  await assertVisible(page, `page-${target}`, `${target} page`);
}

/**
 * Shared Playwright scenario implementations executed by both:
 * 1. Standalone Playwright Test specs (`tests/*.spec.ts`)
 * 2. The StateWitness server runner (`server/src/runner.ts`)
 *
 * Notice: `promo_banner` intentionally has NO dependent tests here (SPEC.md §11)
 * so the Phase 4 agent can legitimately decide to run nothing when `promo_banner` changes.
 */
export const TEST_SCENARIOS: Record<string, ScenarioFn> = {
  'smoke-dashboard-loads': async (page, { identity }) => {
    await assertVisible(page, 'page-dashboard', 'dashboard page');
    await assertVisible(page, 'observed-flags-table', 'observed flags table');

    const renderedIdentity = (
      await page.getByTestId('active-identity').textContent()
    )?.trim();
    if (renderedIdentity !== identity) {
      throw new Error(
        `Expected active identity "${identity}" on dashboard, found "${renderedIdentity ?? ''}"`
      );
    }

    const flagCount = await page.evaluate(() =>
      window.__flags ? Object.keys(window.__flags).length : 0
    );
    if (flagCount === 0) {
      throw new Error('Expected window.__flags to contain evaluated flags, but it was empty');
    }
  },

  'checkout-pro-upgrade': async (page) => {
    await navigateToPage(page, 'checkout');
    await page.getByTestId('plan-pro').click();

    const totalText = (await page.getByTestId('checkout-total').textContent())?.trim();
    if (totalText !== '$79.00') {
      throw new Error(`Expected Pro Seat checkout total "$79.00", got "${totalText ?? ''}"`);
    }

    await page.getByTestId('checkout-submit').click();

    // Give deterministic error banner / async pageerror a tick to surface if present
    await page.waitForTimeout(150);
    await assertHidden(page, 'checkout-error', 'checkout error alert');
    await assertVisible(page, 'checkout-success', 'checkout confirmation banner');
  },

  'checkout-starter-upgrade': async (page) => {
    await navigateToPage(page, 'checkout');
    await page.getByTestId('plan-starter').click();

    const totalText = (await page.getByTestId('checkout-total').textContent())?.trim();
    if (totalText !== '$29.00') {
      throw new Error(`Expected Starter checkout total "$29.00", got "${totalText ?? ''}"`);
    }

    await page.getByTestId('checkout-submit').click();
    await page.waitForTimeout(150);
    await assertHidden(page, 'checkout-error', 'checkout error alert');
    await assertVisible(page, 'checkout-success', 'checkout confirmation banner');
  },

  'export-pro-access': async (page) => {
    await navigateToPage(page, 'export');
    await assertVisible(page, 'pro-export-unlocked', 'unlocked Pro Export panel');

    await page.getByTestId('export-format-csv').click();
    await page.getByTestId('pro-export-btn').click();
    await assertVisible(page, 'export-output', 'Pro CSV export output');

    const outputText = (await page.getByTestId('export-output').textContent()) ?? '';
    if (!outputText.includes('date,workspace,active_seats')) {
      throw new Error('Expected Pro CSV export output to contain structured CSV columns');
    }
  },

  'export-free-tier-gate': async (page) => {
    await navigateToPage(page, 'export');
    await assertVisible(page, 'pro-export-locked', 'Pro Export locked notice');
    await assertHidden(page, 'pro-export-btn', 'Pro Export button');
  },

  'export-basic-summary': async (page) => {
    await navigateToPage(page, 'export');
    await page.getByTestId('basic-export-btn').click();
    await assertVisible(page, 'export-output', 'Basic Summary CSV output');

    const outputText = (await page.getByTestId('export-output').textContent()) ?? '';
    if (!outputText.includes('date,active_seats')) {
      throw new Error('Expected Basic Summary export output to contain date,active_seats header');
    }
  },
};

declare global {
  interface Window {
    __flags?: Record<string, { enabled: boolean; value?: string | null; rolloutPct?: number | null }>;
    __statewitnessIdentity?: string;
    __statewitnessSource?: 'flagsmith' | 'simulated';
  }
}
