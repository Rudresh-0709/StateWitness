import { test } from '@playwright/test';
import { openTargetAppForIdentity } from './helpers.ts';
import { TEST_SCENARIOS } from './scenarios.ts';

test('export-free-tier-gate: free_tier_user sees Pro Export locked', async ({ page }) => {
  await openTargetAppForIdentity(page, 'free_tier_user');
  await TEST_SCENARIOS['export-free-tier-gate'](page, { identity: 'free_tier_user' });
});
