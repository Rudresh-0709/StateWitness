import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import { z } from 'zod';
import type { FlagChange, HealthResponse } from '../../shared/types.ts';
import {
  computeAllInsights,
  computeInsightForChange,
  isSimulatedChangeId,
} from './analysis.ts';
import {
  explainInsight,
  getLastExplainGeminiError,
  type ExplanationResult,
} from './explain.ts';
import {
  FlagsmithClient,
  readFlagsmithConfigFromEnv,
  type VersioningInfo,
} from './flagsmith.ts';
import { isGeminiConfigured, resolveGeminiModel } from './gemini.ts';
import { processFlagChange } from './pipeline.ts';
import { ReceiptStore } from './receipts.ts';
import {
  applyApprovedRevert,
  buildRevertProposal,
  RevertValidationError,
} from './revert.ts';
import {
  RunnerCapacityError,
  TestRunner,
  UnknownTestError,
} from './runner.ts';
import { loadSimulatedChanges } from './seed.ts';
import {
  getLastSelectorGeminiError,
  SelectionStore,
  selectTestsForChange,
} from './selector.ts';
import { FlagWatcher } from './watcher.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load root .env if present (never commit secrets)
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const EnvSchema = z.object({
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  POLL_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(3600).default(30),
  TARGET_APP_URL: z.string().url().default('http://localhost:5174'),
  RUN_TIMEOUT_MS: z.coerce.number().int().min(3000).max(60000).default(20000),
});

const IdentityParamSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9._-]{1,128}$/, 'Invalid identity format');

const TestIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9._-]{1,128}$/, 'Invalid testId format');

const ChangeIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9._-]{1,128}$/, 'Invalid changeId format');

const ReceiptIdSchema = z
  .string()
  .trim()
  .regex(/^rcpt_[a-zA-Z0-9_-]{4,64}$/, 'Invalid receipt ID format');

const ScreenshotFilenameSchema = z
  .string()
  .trim()
  .regex(/^rcpt_[a-zA-Z0-9_-]{4,64}\.png$/, 'Invalid screenshot filename');

const OptionalBoolQuerySchema = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

const ManualRunBodySchema = z.object({
  testId: TestIdSchema,
  identity: IdentityParamSchema,
  changeId: ChangeIdSchema.optional(),
});

const ReceiptsQuerySchema = z.object({
  identity: IdentityParamSchema.optional(),
  testId: TestIdSchema.optional(),
  changeId: ChangeIdSchema.optional(),
  trigger: z.enum(['change', 'manual', 'seed']).optional(),
  simulated: OptionalBoolQuerySchema,
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const ChangesQuerySchema = z.object({
  includeSimulated: OptionalBoolQuerySchema,
});

const InsightsQuerySchema = z.object({
  includeSimulated: OptionalBoolQuerySchema,
  explain: OptionalBoolQuerySchema,
});

const env = EnvSchema.parse(process.env);

const ALLOWED_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
]);

const app = express();
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_ORIGINS.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin not allowed by StateWitness CORS policy: ${origin}`));
    },
  })
);
app.use(express.json());

const flagsmithConfig = readFlagsmithConfigFromEnv(process.env);
const flagsmithClient = flagsmithConfig ? new FlagsmithClient(flagsmithConfig) : null;

const dataDir = path.resolve(__dirname, '../data');
const watcherStorePath = path.join(dataDir, 'watcher-state.json');
const receiptsStorePath = path.join(dataDir, 'receipts.json');
const selectionsStorePath = path.join(dataDir, 'selections.json');
const screenshotsDir = path.join(dataDir, 'screenshots');
const manifestPath = path.resolve(__dirname, '../../tests/manifest.json');

const receiptStore = new ReceiptStore(receiptsStorePath);
const selectionStore = new SelectionStore(selectionsStorePath);

const runner = new TestRunner({
  targetAppUrl: env.TARGET_APP_URL,
  manifestPath,
  screenshotsDir,
  receiptStore,
  runTimeoutMs: env.RUN_TIMEOUT_MS,
  maxRetries: 1,
  maxConcurrentRuns: 2,
  maxQueueSize: 10,
  evaluateServerFlags: async (identity) => {
    if (!flagsmithClient) return {};
    return flagsmithClient.evaluateIdentity(identity);
  },
});

const watcher = flagsmithClient
  ? new FlagWatcher({
      getSnapshot: () => flagsmithClient.snapshot(),
      pollIntervalSeconds: env.POLL_INTERVAL_SECONDS,
      storeFilePath: watcherStorePath,
    })
  : null;

const explanationCache = new Map<string, ExplanationResult>();
let detectedVersioning: VersioningInfo | null = null;

function getAllChanges(includeSimulated = true): FlagChange[] {
  const realChanges = watcher ? watcher.getChanges() : [];
  if (!includeSimulated) {
    return [...realChanges].sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
  }
  const simulatedChanges = loadSimulatedChanges(dataDir);
  return [...realChanges, ...simulatedChanges].sort((a, b) =>
    b.detectedAt.localeCompare(a.detectedAt)
  );
}

function insightSignature(
  changeId: string,
  runsBefore: number,
  runsAfter: number,
  passRateBefore: number | null,
  passRateAfter: number | null,
  firstFailure?: string,
  flakyCount = 0
): string {
  return `${changeId}:${runsBefore}:${runsAfter}:${passRateBefore}:${passRateAfter}:${firstFailure ?? ''}:${flakyCount}`;
}

async function getOrCreateExplanation(
  change: FlagChange,
  insight: ReturnType<typeof computeInsightForChange>['insight']
): Promise<ExplanationResult> {
  const key = insightSignature(
    insight.changeId,
    insight.runsBefore,
    insight.runsAfter,
    insight.passRateBefore,
    insight.passRateAfter,
    insight.firstFailureAfterChange,
    insight.flakyTests.length
  );
  const cached = explanationCache.get(key);
  if (cached) {
    return cached;
  }
  const result = await explainInsight(insight, change);
  explanationCache.set(key, result);
  return result;
}

if (flagsmithClient && watcher) {
  watcher.onChanges(async (changes) => {
    for (const change of changes) {
      console.log(
        `[watcher] Detected ${change.kind} on "${change.flagName}": ${JSON.stringify(change.before)} -> ${JSON.stringify(change.after)} (${change.id})`
      );
      try {
        const result = await processFlagChange({
          change,
          selectionStore,
          runner,
        });
        // Pre-warm computed insight & explanation after automatic runs finish
        const allChanges = getAllChanges(true);
        const detail = computeInsightForChange(change, allChanges, receiptStore.list());
        const explained = await getOrCreateExplanation(change, detail.insight);
        console.log(
          `[pipeline] Completed ${result.receipts.length} auto-run(s) for ${change.id} (confidence=${detail.insight.confidence}, explainFallback=${explained.usedFallback})`
        );
      } catch (err) {
        console.error(
          `[pipeline] Failed to process change ${change.id}:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  });

  void flagsmithClient
    .detectVersioningMode()
    .then((info) => {
      detectedVersioning = info;
      if (info.adminAuthStatus === 'auth_failed') {
        console.warn(
          `[server] Flagsmith Admin API auth notice: ${info.adminAuthWarning ?? 'Admin key rejected; Edge read-only polling active.'}`
        );
      } else {
        console.log(
          `[server] Flagsmith versioning mode detected: ${info.mode} (v2=${info.useV2FeatureVersioning}, changeRequests=${info.changeRequestsRequired})`
        );
      }
    })
    .catch((err: unknown) => {
      console.warn(
        '[server] Could not detect Flagsmith versioning mode:',
        err instanceof Error ? err.message : String(err)
      );
    });

  watcher.start();
} else {
  console.log(
    '[server] Flagsmith credentials not configured in .env; watcher idle until configured (see docs/flagsmith-setup.md).'
  );
}

app.get('/health', (_req: Request, res: Response<HealthResponse>) => {
  res.status(200).json({
    status: 'ok',
    service: 'statewitness-server',
    phase: 6,
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/status', (_req: Request, res: Response) => {
  receiptStore.reload();
  selectionStore.reload();
  const adminAuth = flagsmithClient?.getAdminAuthStatus() ?? null;
  const simulatedChanges = loadSimulatedChanges(dataDir);
  res.status(200).json({
    phase: 6,
    flagsmithConfigured: Boolean(flagsmithClient),
    geminiConfigured: isGeminiConfigured(process.env),
    geminiModel: resolveGeminiModel(process.env),
    geminiLastError: getLastSelectorGeminiError() ?? getLastExplainGeminiError(),
    versioningMode: detectedVersioning?.mode ?? (flagsmithClient ? 'detecting' : 'unconfigured'),
    changeRequestsRequired: detectedVersioning?.changeRequestsRequired ?? false,
    adminAuthStatus: adminAuth
      ? adminAuth.failed
        ? 'auth_failed_edge_readonly'
        : 'ok'
      : 'unconfigured',
    adminAuthWarning: adminAuth?.warning ?? null,
    watcher: watcher
      ? watcher.getStatus()
      : {
          running: false,
          pollIntervalSeconds: env.POLL_INTERVAL_SECONDS,
          lastPollAt: null,
          lastError: 'Flagsmith credentials not configured in .env',
          changeCount: 0,
        },
    simulatedChangeCount: simulatedChanges.length,
    runner: runner.getStatus(),
    selectionCount: selectionStore.count(),
    receiptCount: receiptStore.count(),
  });
});

app.get('/api/tests', (_req: Request, res: Response) => {
  res.status(200).json(runner.getManifest());
});

app.get('/api/changes', (req: Request, res: Response) => {
  const parsed = ChangesQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid changes query parameter' });
    return;
  }
  const includeSimulated = parsed.data.includeSimulated ?? true;
  res.status(200).json(getAllChanges(includeSimulated));
});

app.get('/api/selections', (req: Request, res: Response) => {
  selectionStore.reload();
  const changeIdRaw = typeof req.query.changeId === 'string' ? req.query.changeId : undefined;
  if (changeIdRaw !== undefined) {
    const parsedId = ChangeIdSchema.safeParse(changeIdRaw);
    if (!parsedId.success) {
      res.status(400).json({ error: 'Invalid changeId query parameter' });
      return;
    }
    const found = selectionStore.getByChangeId(parsedId.data);
    res.status(200).json(found ? [found] : []);
    return;
  }
  res.status(200).json(selectionStore.list());
});

app.get('/api/selections/:changeId', (req: Request, res: Response) => {
  selectionStore.reload();
  const parsedId = ChangeIdSchema.safeParse(req.params.changeId);
  if (!parsedId.success) {
    res.status(400).json({ error: parsedId.error.issues[0]?.message ?? 'Invalid changeId' });
    return;
  }
  const selection = selectionStore.getByChangeId(parsedId.data);
  if (!selection) {
    res.status(404).json({ error: `Selection for change "${parsedId.data}" not found` });
    return;
  }
  res.status(200).json(selection);
});

app.post('/api/changes/:changeId/select', async (req: Request, res: Response) => {
  const parsedId = ChangeIdSchema.safeParse(req.params.changeId);
  if (!parsedId.success) {
    res.status(400).json({ error: parsedId.error.issues[0]?.message ?? 'Invalid changeId' });
    return;
  }

  const change = getAllChanges(true).find((c) => c.id === parsedId.data);
  if (!change) {
    res.status(404).json({ error: `Flag change "${parsedId.data}" not found` });
    return;
  }

  try {
    const selection = await selectTestsForChange(change, runner.getManifest());
    selectionStore.save(selection);
    res.status(200).json(selection);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to run test selection',
    });
  }
});

app.get('/api/insights', async (req: Request, res: Response) => {
  receiptStore.reload();
  const parsed = InsightsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid insights query parameters' });
    return;
  }

  const includeSimulated = parsed.data.includeSimulated ?? true;
  const shouldExplain = parsed.data.explain ?? true;
  const allChanges = getAllChanges(true);
  const allReceipts = receiptStore.list();
  const computed = computeAllInsights(allChanges, allReceipts, { includeSimulated });

  const enriched = await Promise.all(
    computed.map(async (item) => {
      const change = allChanges.find((c) => c.id === item.insight.changeId);
      if (!shouldExplain || !change) {
        return {
          ...item.insight,
          flakyDetails: item.flakyDetails,
          simulated: item.simulated,
        };
      }
      const explained = await getOrCreateExplanation(change, item.insight);
      return {
        ...item.insight,
        explanation: explained.explanation,
        explanationUsedFallback: explained.usedFallback,
        flakyDetails: item.flakyDetails,
        simulated: item.simulated,
      };
    })
  );

  res.status(200).json(enriched);
});

app.get('/api/insights/:changeId', async (req: Request, res: Response) => {
  receiptStore.reload();
  const parsedId = ChangeIdSchema.safeParse(req.params.changeId);
  if (!parsedId.success) {
    res.status(400).json({ error: parsedId.error.issues[0]?.message ?? 'Invalid changeId' });
    return;
  }

  const allChanges = getAllChanges(true);
  const change = allChanges.find((c) => c.id === parsedId.data);
  if (!change) {
    res.status(404).json({ error: `Flag change "${parsedId.data}" not found` });
    return;
  }

  const detail = computeInsightForChange(change, allChanges, receiptStore.list());
  const explained = await getOrCreateExplanation(change, detail.insight);

  res.status(200).json({
    ...detail.insight,
    explanation: explained.explanation,
    explanationUsedFallback: explained.usedFallback,
    flakyDetails: detail.flakyDetails,
    simulated: isSimulatedChangeId(change.id),
  });
});

app.get('/api/flags', async (_req: Request, res: Response) => {
  if (!flagsmithClient || !watcher) {
    res.status(503).json({
      error:
        'Flagsmith credentials are not configured. Set FLAGSMITH_API_KEY, FLAGSMITH_ENV_KEY, FLAGSMITH_PROJECT_ID, and FLAGSMITH_ENVIRONMENT_ID in .env (see docs/flagsmith-setup.md).',
    });
    return;
  }

  try {
    const latest = watcher.getLatestSnapshot() ?? (await flagsmithClient.snapshot());
    res.status(200).json({
      snapshot: latest,
      versioningMode: detectedVersioning?.mode ?? 'unknown',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to fetch Flagsmith flags',
    });
  }
});

app.get('/api/evaluate/:identity', async (req: Request, res: Response) => {
  const parsedIdentity = IdentityParamSchema.safeParse(req.params.identity);
  if (!parsedIdentity.success) {
    res.status(400).json({
      error: parsedIdentity.error.issues[0]?.message ?? 'Invalid identity parameter',
    });
    return;
  }

  if (!flagsmithClient) {
    res.status(503).json({
      error:
        'Flagsmith credentials are not configured. Set FLAGSMITH_ENV_KEY in .env to evaluate identities server-side.',
    });
    return;
  }

  try {
    const flags = await flagsmithClient.evaluateIdentity(parsedIdentity.data);
    res.status(200).json({
      identity: parsedIdentity.data,
      flags,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to evaluate identity in Flagsmith',
    });
  }
});

app.post('/api/runs', async (req: Request, res: Response) => {
  const parsed = ManualRunBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid run request payload',
      details: parsed.error.issues,
    });
    return;
  }

  try {
    const receipt = await runner.runTest({
      testId: parsed.data.testId,
      identity: parsed.data.identity,
      changeId: parsed.data.changeId,
      trigger: 'manual',
    });
    res.status(201).json(receipt);
  } catch (err) {
    if (err instanceof UnknownTestError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof RunnerCapacityError) {
      res.status(429).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to execute Playwright test run',
    });
  }
});

app.get('/api/receipts', (req: Request, res: Response) => {
  receiptStore.reload();
  const parsed = ReceiptsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid receipts query parameters',
    });
    return;
  }

  res.status(200).json(receiptStore.list(parsed.data));
});

app.get('/api/receipts/:id', (req: Request, res: Response) => {
  receiptStore.reload();
  const parsedId = ReceiptIdSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({
      error: parsedId.error.issues[0]?.message ?? 'Invalid receipt ID',
    });
    return;
  }

  const receipt = receiptStore.getById(parsedId.data);
  if (!receipt) {
    res.status(404).json({ error: `Receipt "${parsedId.data}" not found` });
    return;
  }

  res.status(200).json(receipt);
});

app.get('/api/screenshots/:filename', (req: Request, res: Response) => {
  const parsedName = ScreenshotFilenameSchema.safeParse(req.params.filename);
  if (!parsedName.success) {
    res.status(400).json({
      error: parsedName.error.issues[0]?.message ?? 'Invalid screenshot filename',
    });
    return;
  }

  const resolvedPath = path.resolve(screenshotsDir, parsedName.data);
  if (!resolvedPath.startsWith(screenshotsDir + path.sep)) {
    res.status(400).json({ error: 'Invalid screenshot path' });
    return;
  }

  if (!fs.existsSync(resolvedPath)) {
    res.status(404).json({ error: 'Screenshot not found' });
    return;
  }

  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(resolvedPath);
});

app.post('/api/poll', async (_req: Request, res: Response) => {
  if (!watcher) {
    res.status(503).json({
      error: 'Flagsmith watcher is not active (configure Flagsmith credentials first).',
    });
    return;
  }

  try {
    const detected = await watcher.pollOnce();
    res.status(200).json({
      polledAt: new Date().toISOString(),
      detectedChanges: detected,
      watcher: watcher.getStatus(),
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Flagsmith poll failed',
    });
  }
});

app.get('/api/changes/:id/revert-proposal', async (req: Request, res: Response) => {
  const parsedId = ChangeIdSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({
      error: parsedId.error.issues[0]?.message ?? 'Invalid changeId parameter',
    });
    return;
  }

  const change = getAllChanges(true).find((c) => c.id === parsedId.data);
  if (!change) {
    res.status(404).json({ error: `Flag change "${parsedId.data}" not found` });
    return;
  }

  try {
    const proposal = await buildRevertProposal({
      change,
      flagsmithClient,
    });
    res.status(200).json(proposal);
  } catch (err) {
    if (err instanceof RevertValidationError) {
      res.status(err.statusCode).json({
        error: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to build revert proposal',
    });
  }
});

app.post('/api/changes/:id/revert', async (req: Request, res: Response) => {
  const parsedId = ChangeIdSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({
      error: parsedId.error.issues[0]?.message ?? 'Invalid changeId parameter',
    });
    return;
  }

  const change = getAllChanges(true).find((c) => c.id === parsedId.data);
  if (!change) {
    res.status(404).json({ error: `Flag change "${parsedId.data}" not found` });
    return;
  }

  selectionStore.reload();

  try {
    const result = await applyApprovedRevert({
      change,
      rawBody: req.body,
      flagsmithClient,
      runner,
      existingSelection: selectionStore.getByChangeId(change.id),
      onPostWritePoll: watcher
        ? async () => {
            await watcher.pollOnce();
          }
        : undefined,
    });
    res.status(200).json(result);
  } catch (err) {
    if (err instanceof RevertValidationError) {
      res.status(err.statusCode).json({
        error: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to apply Flagsmith revert',
    });
  }
});

app.use((_req: Request, res: Response) => {
  res.status(404).json({
    error: 'Route not found on StateWitness server (Phase 5)',
  });
});

const server = app.listen(env.SERVER_PORT, env.HOST, () => {
  console.log(`[server] StateWitness API server listening on http://${env.HOST}:${env.SERVER_PORT}`);
});

function shutdown() {
  watcher?.stop();
  server.close(() => process.exit(0));
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
