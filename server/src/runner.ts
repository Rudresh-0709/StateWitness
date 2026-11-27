import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { z } from 'zod';
import {
  FlagValueSchema,
  type FlagValue,
  type Receipt,
  type ReceiptTrigger,
  type TestCase,
} from '../../shared/types.ts';
import { TEST_SCENARIOS } from '../../tests/scenarios.ts';
import { flagValuesEqual } from './flagsmith.ts';
import type { ReceiptStore } from './receipts.ts';

const TestCaseSchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  tags: z.array(z.string().min(1)),
  identities: z.array(z.string().min(1)),
});

const TestManifestSchema = z.array(TestCaseSchema).min(1);

export class UnknownTestError extends Error {
  constructor(testId: string) {
    super(`Unknown testId "${testId}". Check GET /api/tests for available tests.`);
    this.name = 'UnknownTestError';
  }
}

export class RunnerCapacityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunnerCapacityError';
  }
}

export class TransientBrowserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransientBrowserError';
  }
}

export function loadTestManifest(manifestPath: string): TestCase[] {
  const raw = fs.readFileSync(path.resolve(manifestPath), 'utf8');
  return TestManifestSchema.parse(JSON.parse(raw));
}

/**
 * Returns the sorted list of flag names whose state differs between server-side
 * Flagsmith evaluation and browser-observed `window.__flags`.
 *
 * A flag missing from one map is compared against `{ enabled: false, value: null }`
 * so unconfigured default-false flags do not trigger spurious mismatches, while
 * any enabled flag or non-null value discrepancy is always flagged.
 */
export function findStateMismatches(
  flagStateServer: Record<string, FlagValue>,
  flagStateObserved: Record<string, FlagValue>
): string[] {
  const allNames = new Set([
    ...Object.keys(flagStateServer),
    ...Object.keys(flagStateObserved),
  ]);
  const mismatches: string[] = [];

  for (const name of Array.from(allNames).sort()) {
    const serverVal: FlagValue = flagStateServer[name] ?? {
      enabled: false,
      value: null,
    };
    const observedVal: FlagValue = flagStateObserved[name] ?? {
      enabled: false,
      value: null,
    };
    if (!flagValuesEqual(serverVal, observedVal)) {
      mismatches.push(name);
    }
  }

  return mismatches;
}

export function detectStateMismatch(
  flagStateServer: Record<string, FlagValue>,
  flagStateObserved: Record<string, FlagValue>
): boolean {
  return findStateMismatches(flagStateServer, flagStateObserved).length > 0;
}

/**
 * Resolves a runnable Chromium binary across both local developer machines
 * (`npx playwright install chromium`) and container images with preinstalled
 * `chrome-headless-shell` binaries under `PLAYWRIGHT_BROWSERS_PATH`.
 */
export function resolveChromiumExecutablePath(): string | undefined {
  const envOverride = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (envOverride && fs.existsSync(envOverride)) {
    return envOverride;
  }

  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) {
      return undefined;
    }
  } catch {
    // Fall through to preinstalled browser scan
  }

  const browsersRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() || '/ms-playwright';

  const directHeadlessShell = path.join(
    browsersRoot,
    'chrome-headless-shell-linux64',
    'chrome-headless-shell'
  );
  if (fs.existsSync(directHeadlessShell)) {
    return directHeadlessShell;
  }

  try {
    if (fs.existsSync(browsersRoot)) {
      const entries = fs.readdirSync(browsersRoot).sort().reverse();
      for (const entry of entries) {
        const candidates = [
          path.join(
            browsersRoot,
            entry,
            'chrome-headless-shell-linux64',
            'chrome-headless-shell'
          ),
          path.join(browsersRoot, entry, 'chrome-linux64', 'chrome'),
          path.join(browsersRoot, entry, 'chrome-linux', 'chrome'),
        ];
        for (const candidate of candidates) {
          if (fs.existsSync(candidate)) {
            return candidate;
          }
        }
      }
    }
  } catch {
    // Ignore scan failure and let Playwright report the missing binary clearly
  }

  return undefined;
}

function normalizeObservedFlags(raw: unknown): Record<string, FlagValue> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, FlagValue> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = FlagValueSchema.safeParse(val);
    if (parsed.success) {
      result[key] = {
        enabled: parsed.data.enabled,
        value: parsed.data.value ?? null,
        ...(parsed.data.rolloutPct !== undefined
          ? { rolloutPct: parsed.data.rolloutPct }
          : {}),
      };
    }
  }
  return result;
}

function isTransientBrowserError(err: unknown): boolean {
  if (err instanceof TransientBrowserError) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('Target page, context or browser has been closed') ||
    msg.includes('browserType.launch') ||
    msg.includes('net::ERR_CONNECTION_REFUSED') ||
    msg.includes('net::ERR_CONNECTION_RESET') ||
    msg.includes('Protocol error')
  );
}

export interface BrowserAttemptParams {
  receiptId: string;
  testId: string;
  identity: string;
  targetAppUrl: string;
  screenshotsDir: string;
  timeoutMs: number;
}

export interface BrowserAttemptOutcome {
  passed: boolean;
  flagStateObserved: Record<string, FlagValue>;
  errors: string[];
  screenshot?: string;
}

export type BrowserExecutor = (
  params: BrowserAttemptParams
) => Promise<BrowserAttemptOutcome>;

export type ServerFlagEvaluator = (
  identity: string
) => Promise<Record<string, FlagValue>>;

export interface TestRunnerOptions {
  targetAppUrl: string;
  manifestPath: string;
  screenshotsDir: string;
  receiptStore: ReceiptStore;
  evaluateServerFlags: ServerFlagEvaluator;
  runTimeoutMs?: number;
  maxRetries?: number;
  maxConcurrentRuns?: number;
  maxQueueSize?: number;
  executeBrowserAttempt?: BrowserExecutor;
}

export interface RunTestRequest {
  testId: string;
  identity: string;
  trigger?: ReceiptTrigger;
  changeId?: string;
}

export class TestRunner {
  private readonly targetAppUrl: string;
  private readonly screenshotsDir: string;
  private readonly receiptStore: ReceiptStore;
  private readonly evaluateServerFlags: ServerFlagEvaluator;
  private readonly runTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxConcurrentRuns: number;
  private readonly maxQueueSize: number;
  private readonly executeBrowserAttempt: BrowserExecutor;
  private readonly manifest: TestCase[];

  private activeRuns = 0;
  private readonly waitQueue: Array<() => void> = [];

  constructor(options: TestRunnerOptions) {
    const validatedUrl = new URL(options.targetAppUrl);
    if (validatedUrl.protocol !== 'http:' && validatedUrl.protocol !== 'https:') {
      throw new Error('TARGET_APP_URL must use http or https protocol');
    }

    this.targetAppUrl = validatedUrl.toString().replace(/\/$/, '');
    this.screenshotsDir = path.resolve(options.screenshotsDir);
    this.receiptStore = options.receiptStore;
    this.evaluateServerFlags = options.evaluateServerFlags;
    this.runTimeoutMs = Math.max(2000, options.runTimeoutMs ?? 20_000);
    this.maxRetries = Math.max(0, Math.min(3, options.maxRetries ?? 1));
    this.maxConcurrentRuns = Math.max(1, options.maxConcurrentRuns ?? 2);
    this.maxQueueSize = Math.max(1, options.maxQueueSize ?? 10);
    this.manifest = loadTestManifest(options.manifestPath);
    this.executeBrowserAttempt =
      options.executeBrowserAttempt ?? ((p) => this.runPlaywrightAttempt(p));
  }

  public getManifest(): TestCase[] {
    return [...this.manifest];
  }

  public getStatus(): {
    activeRuns: number;
    queuedRuns: number;
    maxConcurrentRuns: number;
    maxQueueSize: number;
    runTimeoutMs: number;
    testCount: number;
  } {
    return {
      activeRuns: this.activeRuns,
      queuedRuns: this.waitQueue.length,
      maxConcurrentRuns: this.maxConcurrentRuns,
      maxQueueSize: this.maxQueueSize,
      runTimeoutMs: this.runTimeoutMs,
      testCount: this.manifest.length,
    };
  }

  private async acquireSlot(): Promise<void> {
    if (this.activeRuns < this.maxConcurrentRuns) {
      this.activeRuns += 1;
      return;
    }

    if (this.waitQueue.length >= this.maxQueueSize) {
      throw new RunnerCapacityError(
        `Runner queue is full (${this.activeRuns} active, ${this.waitQueue.length} queued). Retry shortly.`
      );
    }

    await new Promise<void>((resolve) => {
      this.waitQueue.push(resolve);
    });
    this.activeRuns += 1;
  }

  private releaseSlot(): void {
    this.activeRuns = Math.max(0, this.activeRuns - 1);
    const next = this.waitQueue.shift();
    if (next) {
      next();
    }
  }

  public async runTest(req: RunTestRequest): Promise<Receipt> {
    const testCase = this.manifest.find((t) => t.id === req.testId);
    if (!testCase) {
      throw new UnknownTestError(req.testId);
    }

    await this.acquireSlot();
    const startedAt = new Date().toISOString();
    const startTime = Date.now();
    const receiptId = `rcpt_${crypto.randomUUID().slice(0, 12)}`;

    try {
      // 1. Server-side Flagsmith evaluation for this identity
      let flagStateServer: Record<string, FlagValue> = {};
      const infraErrors: string[] = [];
      try {
        flagStateServer = await this.evaluateServerFlags(req.identity);
      } catch (err) {
        infraErrors.push(
          `Server-side Flagsmith evaluation error: ${err instanceof Error ? err.message : String(err)}`
        );
      }

      // 2. Execute Playwright browser run with hard per-run timeout + bounded retries on transient errors
      let outcome: BrowserAttemptOutcome | null = null;
      let lastError: unknown = null;

      for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
        try {
          outcome = await this.withHardTimeout(
            () =>
              this.executeBrowserAttempt({
                receiptId,
                testId: req.testId,
                identity: req.identity,
                targetAppUrl: this.targetAppUrl,
                screenshotsDir: this.screenshotsDir,
                timeoutMs: this.runTimeoutMs,
              }),
            this.runTimeoutMs
          );
          break;
        } catch (err) {
          lastError = err;
          if (isTransientBrowserError(err) && attempt < this.maxRetries) {
            await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
            continue;
          }
          outcome = {
            passed: false,
            flagStateObserved: {},
            errors: [err instanceof Error ? err.message : String(err)],
          };
          break;
        }
      }

      const finalOutcome: BrowserAttemptOutcome = outcome ?? {
        passed: false,
        flagStateObserved: {},
        errors: [
          lastError instanceof Error ? lastError.message : 'Browser test run failed',
        ],
      };

      const stateMismatch = detectStateMismatch(
        flagStateServer,
        finalOutcome.flagStateObserved
      );

      const receipt: Receipt = {
        id: receiptId,
        ...(req.changeId ? { changeId: req.changeId } : {}),
        startedAt,
        identity: req.identity,
        testId: req.testId,
        flagStateServer,
        flagStateObserved: finalOutcome.flagStateObserved,
        stateMismatch,
        passed: finalOutcome.passed,
        errors: [...infraErrors, ...finalOutcome.errors],
        ...(finalOutcome.screenshot ? { screenshot: finalOutcome.screenshot } : {}),
        durationMs: Math.max(1, Date.now() - startTime),
        trigger: req.trigger ?? 'manual',
        simulated: false,
      };

      return this.receiptStore.add(receipt);
    } finally {
      this.releaseSlot();
    }
  }

  private async withHardTimeout<T>(
    fn: () => Promise<T>,
    timeoutMs: number
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(
              new Error(
                `Playwright test run exceeded per-run timeout (${timeoutMs} ms) and was aborted.`
              )
            );
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async runPlaywrightAttempt(
    params: BrowserAttemptParams
  ): Promise<BrowserAttemptOutcome> {
    const scenario = TEST_SCENARIOS[params.testId];
    if (!scenario) {
      throw new UnknownTestError(params.testId);
    }

    const executablePath = resolveChromiumExecutablePath();
    let browser: Browser | null = null;
    let context: BrowserContext | null = null;

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    let flagStateObserved: Record<string, FlagValue> = {};
    let scenarioPassed = false;
    let screenshotUrl: string | undefined;

    try {
      browser = await chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
        timeout: Math.min(10_000, params.timeoutMs),
      });

      context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
      });
      const page = await context.newPage();
      const actionTimeout = Math.min(8_000, Math.floor(params.timeoutMs * 0.5));
      page.setDefaultTimeout(actionTimeout);
      page.setDefaultNavigationTimeout(actionTimeout);

      page.on('pageerror', (err) => {
        pageErrors.push(`pageerror: ${err.message}`);
      });
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(`console.error: ${msg.text()}`);
        }
      });

      const targetUrl = new URL(params.targetAppUrl);
      targetUrl.searchParams.set('identity', params.identity);

      await page.goto(targetUrl.toString(), {
        waitUntil: 'domcontentloaded',
        timeout: actionTimeout,
      });

      await page
        .getByTestId('page-dashboard')
        .waitFor({ state: 'visible', timeout: actionTimeout });

      await page
        .getByTestId('flags-loading')
        .waitFor({ state: 'hidden', timeout: actionTimeout })
        .catch(() => {});

      await page
        .waitForFunction(
          (expectedIdentity) =>
            Boolean(window.__flags && Object.keys(window.__flags).length > 0) &&
            window.__statewitnessIdentity === expectedIdentity,
          params.identity,
          { timeout: actionTimeout }
        )
        .catch(() => {});

      const rawFlags = await page.evaluate(() => window.__flags ?? {});
      flagStateObserved = normalizeObservedFlags(rawFlags);

      try {
        await scenario(page, { identity: params.identity });
        // Allow deferred deterministic errors (e.g. setTimeout throw in CheckoutPage) to surface
        await page.waitForTimeout(100);
        scenarioPassed = true;
      } catch (scenarioErr) {
        scenarioPassed = false;
        pageErrors.push(
          scenarioErr instanceof Error ? scenarioErr.message : String(scenarioErr)
        );
      }

      // Capture PNG evidence screenshot (on both pass and fail)
      try {
        fs.mkdirSync(params.screenshotsDir, { recursive: true });
        const filename = `${params.receiptId}.png`;
        const fullPath = path.resolve(params.screenshotsDir, filename);
        if (fullPath.startsWith(params.screenshotsDir + path.sep)) {
          await page.screenshot({ path: fullPath, fullPage: false, timeout: 4000 });
          screenshotUrl = `/api/screenshots/${filename}`;
        }
      } catch {
        // Screenshot capture failure must not discard receipt evidence
      }

      const allErrors = [...pageErrors, ...consoleErrors];
      const passed = scenarioPassed && pageErrors.length === 0;

      return {
        passed,
        flagStateObserved,
        errors: allErrors,
        ...(screenshotUrl ? { screenshot: screenshotUrl } : {}),
      };
    } finally {
      await context?.close().catch(() => {});
      await browser?.close().catch(() => {});
    }
  }
}
