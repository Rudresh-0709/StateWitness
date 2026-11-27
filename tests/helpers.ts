import type { Page } from '@playwright/test';

export async function openTargetAppForIdentity(page: Page, identity: string): Promise<void> {
  await page.goto(`/?identity=${encodeURIComponent(identity)}`, {
    waitUntil: 'domcontentloaded',
  });
  await page.getByTestId('page-dashboard').waitFor({ state: 'visible', timeout: 8000 });
  await page
    .getByTestId('flags-loading')
    .waitFor({ state: 'hidden', timeout: 8000 })
    .catch(() => {});
  await page.waitForFunction(
    (expectedId) =>
      Boolean(window.__flags && Object.keys(window.__flags).length > 0) &&
      window.__statewitnessIdentity === expectedId,
    identity,
    { timeout: 8000 }
  );
}
