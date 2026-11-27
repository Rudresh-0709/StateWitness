import { test } from '@playwright/test';
import { openTargetAppForIdentity } from './helpers.ts';
import { TEST_SCENARIOS } from './scenarios.ts';

test.describe('smoke-dashboard-loads', () => {
  for (const identity of ['free_tier_user', 'beta_user'] as const) {
    test(`loads dashboard and window.__flags for ${identity}`, async ({ page }) => {
      await openTargetAppForIdentity(page, identity);
      await TEST_SCENARIOS['smoke-dashboard-loads'](page, { identity });
    });
  }
});
