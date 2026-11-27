import { test } from '@playwright/test';
import { openTargetAppForIdentity } from './helpers.ts';
import { TEST_SCENARIOS } from './scenarios.ts';

test.describe('checkout-starter-upgrade', () => {
  for (const identity of ['free_tier_user', 'beta_user'] as const) {
    test(`completes Starter checkout for ${identity}`, async ({ page }) => {
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await openTargetAppForIdentity(page, identity);
      await TEST_SCENARIOS['checkout-starter-upgrade'](page, { identity });

      if (pageErrors.length > 0) {
        throw new Error(`Uncaught pageerror(s): ${pageErrors.join('; ')}`);
      }
    });
  }
});
