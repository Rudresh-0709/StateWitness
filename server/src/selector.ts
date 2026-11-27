import fs from 'node:fs';
import path from 'node:path';
import { ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import type { FlagChange, Selection, TestCase } from '../../shared/types.ts';
import { createGeminiClient, resolveGeminiModel } from './gemini.ts';

let lastSelectorGeminiError: string | null = null;
export function getLastSelectorGeminiError(): string | null {
  return lastSelectorGeminiError;
}

const STOP_FLAG_TOKENS = new Set([
  'new',
  'pro',
  'promo',
  'enable',
  'enabled',
  'use',
  'is',
  'flag',
  'feature',
  'v1',
  'v2',
  'beta',
  'test',
]);

const RawLlmSelectionSchema = z.object({
  selected: z.array(
    z.object({
      testId: z.string().trim().min(1),
      identity: z.string().trim().min(1),
      reason: z.string().trim().min(3).max(300),
    })
  ),
  skipped: z.array(
    z.object({
      testId: z.string().trim().min(1),
      reason: z.string().trim().min(3).max(300),
    })
  ),
  noRunReason: z.string().trim().min(3).max(400).optional(),
});

const PersistedSelectionSchema = z.object({
  changeId: z.string().min(1),
  selected: z.array(
    z.object({
      testId: z.string().min(1),
      identity: z.string().min(1),
      reason: z.string().min(1),
    })
  ),
  skipped: z.array(
    z.object({
      testId: z.string().min(1),
      reason: z.string().min(1),
    })
  ),
  noRunReason: z.string().optional(),
  usedFallback: z.boolean(),
});

const PersistedSelectionsFileSchema = z.object({
  selections: z.array(PersistedSelectionSchema),
});

export type SelectionJsonGenerator = (params: {
  systemInstruction: string;
  prompt: string;
  model: string;
}) => Promise<string>;

export interface SelectTestsOptions {
  apiKey?: string | null;
  model?: string;
  timeoutMs?: number;
  generateSelectionJson?: SelectionJsonGenerator;
}

function extractMeaningfulTokens(flagName: string): Set<string> {
  const lower = flagName.trim().toLowerCase();
  const tokens = new Set<string>([lower]);
  for (const part of lower.split(/[_\-.\s]+/)) {
    if (part.length >= 3 && !STOP_FLAG_TOKENS.has(part)) {
      tokens.add(part);
    }
  }
  return tokens;
}

function findMatchingTags(flagName: string, tags: string[]): string[] {
  const flagTokens = extractMeaningfulTokens(flagName);
  return tags.filter((tag) => {
    const normalized = tag.trim().toLowerCase();
    return flagTokens.has(normalized);
  });
}

/**
 * Deterministic tag-matching fallback selector.
 * Used when Gemini is unavailable, errors, times out, or returns invalid JSON.
 * Guarantees every manifest test is accounted for in `selected` or `skipped`,
 * and legitimately returns "run nothing" (`selected: []` + `noRunReason`) when
 * no tests depend on the changed flag (e.g. `promo_banner`).
 */
export function selectTestsDeterministic(
  change: FlagChange,
  manifest: TestCase[],
  fallbackContext?: string
): Selection {
  const selected: Selection['selected'] = [];
  const skipped: Selection['skipped'] = [];
  const matchedTestIds = new Set<string>();

  for (const testCase of manifest) {
    const matchedTags = findMatchingTags(change.flagName, testCase.tags);
    if (matchedTags.length > 0) {
      matchedTestIds.add(testCase.id);
      for (const identity of testCase.identities) {
        selected.push({
          testId: testCase.id,
          identity,
          reason: `Matched flag "${change.flagName}" (${change.kind}) via tag(s) [${matchedTags.join(', ')}] for identity "${identity}".`,
        });
      }
    }
  }

  for (const testCase of manifest) {
    if (!matchedTestIds.has(testCase.id)) {
      skipped.push({
        testId: testCase.id,
        reason: `Tags [${testCase.tags.join(', ')}] do not depend on "${change.flagName}".`,
      });
    }
  }

  const noRunReason =
    selected.length === 0
      ? `No tests in tests/manifest.json depend on "${change.flagName}" (no matching tags). Skipping automated runs to avoid unnecessary test noise.${fallbackContext ? ` (${fallbackContext})` : ''}`
      : undefined;

  return {
    changeId: change.id,
    selected,
    skipped,
    ...(noRunReason ? { noRunReason } : {}),
    usedFallback: true,
  };
}

function validateAndNormalizeSelection(
  rawJson: string,
  change: FlagChange,
  manifest: TestCase[]
): Selection {
  const parsedJson: unknown = JSON.parse(rawJson);
  const validated = RawLlmSelectionSchema.parse(parsedJson);

  const manifestById = new Map(manifest.map((t) => [t.id, t]));
  const seenPairs = new Set<string>();
  const normalizedSelected: Selection['selected'] = [];

  for (const item of validated.selected) {
    const testCase = manifestById.get(item.testId);
    if (!testCase) {
      throw new Error(`LLM selected unknown testId "${item.testId}" not in manifest`);
    }
    if (!testCase.identities.includes(item.identity)) {
      throw new Error(
        `LLM selected invalid identity "${item.identity}" for test "${item.testId}"`
      );
    }
    const pairKey = `${item.testId}::${item.identity}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    normalizedSelected.push({
      testId: item.testId,
      identity: item.identity,
      reason: item.reason,
    });
  }

  const selectedTestIds = new Set(normalizedSelected.map((s) => s.testId));
  const skippedReasonById = new Map<string, string>();
  for (const item of validated.skipped) {
    if (manifestById.has(item.testId) && !selectedTestIds.has(item.testId)) {
      skippedReasonById.set(item.testId, item.reason);
    }
  }

  const normalizedSkipped: Selection['skipped'] = [];
  for (const testCase of manifest) {
    if (!selectedTestIds.has(testCase.id)) {
      normalizedSkipped.push({
        testId: testCase.id,
        reason:
          skippedReasonById.get(testCase.id) ??
          `Not impacted by "${change.flagName}" change.`,
      });
    }
  }

  const noRunReason =
    normalizedSelected.length === 0
      ? validated.noRunReason ||
        `No tests in the manifest depend on "${change.flagName}"; skipping automated test execution.`
      : undefined;

  return {
    changeId: change.id,
    selected: normalizedSelected,
    skipped: normalizedSkipped,
    ...(noRunReason ? { noRunReason } : {}),
    usedFallback: false,
  };
}

function buildSelectorPrompt(change: FlagChange, manifest: TestCase[]): {
  systemInstruction: string;
  prompt: string;
} {
  const systemInstruction = [
    'You are the StateWitness QA test selection agent for a Flagsmith-monitored staging environment.',
    'Given a Flagsmith flag change and a JSON test manifest, choose ONLY the tests and identities that genuinely depend on the changed flag.',
    'Rules:',
    '1. Every selected item MUST use an exact testId from the manifest and an exact identity from that testCase.identities array.',
    '2. If NO tests in the manifest depend on the changed flag (for example a promotional banner flag with no banner tests), return selected: [] and provide a clear noRunReason.',
    '3. List every non-selected testId in skipped with a concise one-sentence reason.',
    '4. Do not run unrelated smoke tests unless the flag affects core dashboard loading.',
    '5. Keep reasons short, factual, and grounded only in the flag change and manifest tags.',
  ].join('\n');

  const prompt = JSON.stringify(
    {
      flagChange: {
        id: change.id,
        flagName: change.flagName,
        kind: change.kind,
        before: change.before,
        after: change.after,
        detectedAt: change.detectedAt,
      },
      manifest,
    },
    null,
    2
  );

  return { systemInstruction, prompt };
}

async function callGeminiForSelection(params: {
  apiKey?: string | null;
  model: string;
  systemInstruction: string;
  prompt: string;
  timeoutMs: number;
}): Promise<string> {
  const ai = createGeminiClient(params.apiKey);
  if (!ai) {
    throw new Error('GEMINI_API_KEY not configured');
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const response = await Promise.race([
      ai.models.generateContent({
        model: params.model,
        contents: params.prompt,
        config: {
          systemInstruction: params.systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              selected: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    testId: { type: Type.STRING },
                    identity: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['testId', 'identity', 'reason'],
                },
              },
              skipped: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    testId: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['testId', 'reason'],
                },
              },
              noRunReason: { type: Type.STRING },
            },
            required: ['selected', 'skipped'],
          },
        },
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Gemini selection timed out after ${params.timeoutMs}ms`));
        }, params.timeoutMs);
      }),
    ]);

    const text = response.text?.trim();
    if (!text) {
      throw new Error('Gemini returned empty selection payload');
    }
    return text;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Selects which Playwright tests and identities to run for a Flagsmith change.
 * Uses Gemini structured JSON validated with Zod, falling back cleanly to
 * deterministic tag-matching (`usedFallback: true`) if Gemini is unavailable or invalid.
 */
export async function selectTestsForChange(
  change: FlagChange,
  manifest: TestCase[],
  options: SelectTestsOptions = {}
): Promise<Selection> {
  const model = options.model ?? resolveGeminiModel();
  const timeoutMs = options.timeoutMs ?? 20_000;
  const { systemInstruction, prompt } = buildSelectorPrompt(change, manifest);

  try {
    const rawJson = options.generateSelectionJson
      ? await options.generateSelectionJson({ systemInstruction, prompt, model })
      : await callGeminiForSelection({
          apiKey: options.apiKey,
          model,
          systemInstruction,
          prompt,
          timeoutMs,
        });

    const normalized = validateAndNormalizeSelection(rawJson, change, manifest);
    lastSelectorGeminiError = null;
    return normalized;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    lastSelectorGeminiError = reason.slice(0, 240);
    console.warn(
      `[selector] Falling back to deterministic tag-matching for "${change.flagName}" (${change.id}): ${reason}`
    );
    return selectTestsDeterministic(change, manifest, 'deterministic tag-match fallback');
  }
}

/**
 * Atomic JSON store for persisted agent `Selection` decisions (`server/data/selections.json`).
 */
export class SelectionStore {
  private readonly storeFilePath: string;
  private selections: Selection[] = [];

  constructor(storeFilePath: string) {
    this.storeFilePath = path.resolve(storeFilePath);
    this.loadFromDisk();
  }

  public reload(): void {
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.storeFilePath)) return;
      const raw = fs.readFileSync(this.storeFilePath, 'utf8');
      const parsed = PersistedSelectionsFileSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        this.selections = parsed.data.selections;
      }
    } catch (err) {
      console.warn(
        '[selector] Could not load persisted selections, starting fresh:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  private saveToDisk(): void {
    const dir = path.dirname(this.storeFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.storeFilePath}.tmp`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({ selections: this.selections }, null, 2),
      'utf8'
    );
    fs.renameSync(tmpPath, this.storeFilePath);
  }

  public save(selection: Selection): Selection {
    const validated = PersistedSelectionSchema.parse(selection);
    const idx = this.selections.findIndex((s) => s.changeId === validated.changeId);
    if (idx >= 0) {
      this.selections[idx] = validated;
    } else {
      this.selections.push(validated);
    }
    this.saveToDisk();
    return validated;
  }

  public list(): Selection[] {
    return [...this.selections].reverse();
  }

  public getByChangeId(changeId: string): Selection | null {
    return this.selections.find((s) => s.changeId === changeId) ?? null;
  }

  public removeByPrefix(prefix: string): number {
    const before = this.selections.length;
    this.selections = this.selections.filter((s) => !s.changeId.startsWith(prefix));
    const removed = before - this.selections.length;
    if (removed > 0) {
      this.saveToDisk();
    }
    return removed;
  }

  public count(): number {
    return this.selections.length;
  }
}
