import { test } from '@playwright/test';
import { openTargetAppForIdentity } from './helpers.ts';
import { TEST_SCENARIOS } from './scenarios.ts';

test('export-pro-access: beta_user unlocks and generates Pro CSV export', async ({ page }) => {
  await openTargetAppForIdentity(page, 'beta_user');
  await TEST_SCENARIOS['export-pro-access'](page, { identity: 'beta_user' });
});
