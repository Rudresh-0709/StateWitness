import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { chromium } from 'playwright';

function findChromiumExecutable(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const defaultPath = chromium.executablePath();
  if (defaultPath && fs.existsSync(defaultPath)) {
    return undefined;
  }
  const browsersDir = process.env.PLAYWRIGHT_BROWSERS_PATH || '/ms-playwright';
  const directCandidate = path.join(
    browsersDir,
    'chrome-headless-shell-linux64',
    'chrome-headless-shell'
  );
  if (fs.existsSync(directCandidate)) {
    return directCandidate;
  }
  return undefined;
}

const executablePath = findChromiumExecutable();

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  timeout: 20_000,
  retries: 1,
  workers: 2,
  reporter: 'list',
  use: {
    baseURL: process.env.TARGET_APP_URL || 'http://localhost:5174',
    headless: true,
    viewport: { width: 1280, height: 800 },
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
  },
});
