import { test } from '@playwright/test';
import { openTargetAppForIdentity } from './helpers.ts';
import { TEST_SCENARIOS } from './scenarios.ts';

test.describe('export-basic-summary', () => {
  for (const identity of ['free_tier_user', 'beta_user'] as const) {
    test(`generates basic summary CSV for ${identity}`, async ({ page }) => {
      await openTargetAppForIdentity(page, identity);
      await TEST_SCENARIOS['export-basic-summary'](page, { identity });
    });
  }
});
