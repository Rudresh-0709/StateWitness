import { ThinkingLevel } from '@google/genai';
import { z } from 'zod';
import type { FlagChange, Insight } from '../../shared/types.ts';
import { createGeminiClient, resolveGeminiModel } from './gemini.ts';

let lastExplainGeminiError: string | null = null;
export function getLastExplainGeminiError(): string | null {
  return lastExplainGeminiError;
}

const ExplanationTextSchema = z.string().trim().min(12).max(1200);

const HEDGED_LANGUAGE_RE = /\b(likely|possibly|may|might|associated|correlat|suggests?|appears?)\b/i;

export type ExplanationResult = {
  explanation: string;
  usedFallback: boolean;
};

export type TextGenerator = (params: {
  systemInstruction: string;
  prompt: string;
  model: string;
}) => Promise<string>;

export interface ExplainInsightOptions {
  apiKey?: string | null;
  model?: string;
  timeoutMs?: number;
  generateText?: TextGenerator;
}

function formatPct(rate: number | null): string {
  if (rate === null) return 'N/A';
  return `${Math.round(rate * 1000) / 10}%`;
}

/**
 * Rule-based explanation generated purely from computed `Insight` numbers.
 * Always describes causes as "likely" and never frames automated test runs as user traffic.
 */
export function explainInsightRuleBased(
  insight: Insight,
  change: FlagChange
): string {
  const beforeStr = formatPct(insight.passRateBefore);
  const afterStr = formatPct(insight.passRateAfter);
  const changeSummary = `${change.flagName} (${change.kind}: ${change.before.enabled ? 'ON' : 'OFF'} -> ${change.after.enabled ? 'ON' : 'OFF'})`;

  if (insight.runsAfter === 0) {
    return `No automated test runs have completed after ${changeSummary} (${insight.runsBefore} run(s) recorded before; confidence: ${insight.confidence}). No regression signal is available yet.`;
  }

  const parts: string[] = [];

  if (
    insight.passRateBefore !== null &&
    insight.passRateAfter !== null &&
    insight.passRateAfter < insight.passRateBefore
  ) {
    parts.push(
      `Automated test pass rate dropped from ${beforeStr} (${insight.runsBefore} run(s)) to ${afterStr} (${insight.runsAfter} run(s)) following ${changeSummary}, which is likely associated with this flag change.`
    );
  } else if (insight.passRateAfter !== null && insight.passRateAfter < 1) {
    parts.push(
      `Automated tests recorded a ${afterStr} pass rate across ${insight.runsAfter} run(s) after ${changeSummary} (baseline before: ${beforeStr} across ${insight.runsBefore} run(s)); failures are likely related to the updated flag state.`
    );
  } else {
    parts.push(
      `Automated tests maintained a ${afterStr} pass rate across ${insight.runsAfter} run(s) after ${changeSummary} (before: ${beforeStr} across ${insight.runsBefore} run(s)), suggesting no likely regression so far.`
    );
  }

  if (insight.firstFailureAfterChange) {
    parts.push(`First observed failure: ${insight.firstFailureAfterChange}.`);
  }

  if (insight.flakyTests.length > 0) {
    parts.push(
      `Flaky pass/fail flips were detected in: ${insight.flakyTests.join(', ')}.`
    );
  }

  parts.push(`Confidence is ${insight.confidence} based on ${insight.runsAfter} post-change run(s).`);
  return parts.join(' ');
}

function buildExplainPrompt(insight: Insight, change: FlagChange): {
  systemInstruction: string;
  prompt: string;
} {
  const systemInstruction = [
    'You are the StateWitness operations analyst explaining computed QA statistics to engineers.',
    'STRICT RULES:',
    '1. Use ONLY the numbers and fields provided in the JSON input. Never invent statistics, counts, or test names.',
    '2. ALWAYS describe causes as "likely" or "associated with" — NEVER claim certainty or proof.',
    '3. Refer to results as "automated test runs", NEVER as live user traffic or production customers.',
    '4. Write 2-3 concise, clear plain-English sentences mentioning the pass-rate comparison, confidence level, and any first failure or flaky tests if present.',
    '5. Output plain text only (no markdown bullets or headings).',
  ].join('\n');

  const prompt = JSON.stringify(
    {
      flagChange: {
        flagName: change.flagName,
        kind: change.kind,
        before: change.before,
        after: change.after,
        detectedAt: change.detectedAt,
      },
      computedInsight: {
        runsBefore: insight.runsBefore,
        runsAfter: insight.runsAfter,
        passRateBefore: insight.passRateBefore,
        passRateAfter: insight.passRateAfter,
        firstFailureAfterChange: insight.firstFailureAfterChange ?? null,
        flakyTests: insight.flakyTests,
        confidence: insight.confidence,
      },
    },
    null,
    2
  );

  return { systemInstruction, prompt };
}

async function callGeminiForExplanation(params: {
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
        },
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Gemini explanation timed out after ${params.timeoutMs}ms`));
        }, params.timeoutMs);
      }),
    ]);

    const text = response.text?.trim();
    if (!text) {
      throw new Error('Gemini returned empty explanation');
    }
    return text;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Turns a code-computed `Insight` into plain English using Gemini,
 * falling back cleanly to `explainInsightRuleBased()` if Gemini is unavailable,
 * errors, or violates the hedged-language requirement.
 */
export async function explainInsight(
  insight: Insight,
  change: FlagChange,
  options: ExplainInsightOptions = {}
): Promise<ExplanationResult> {
  const model = options.model ?? resolveGeminiModel();
  const timeoutMs = options.timeoutMs ?? 20_000;
  const { systemInstruction, prompt } = buildExplainPrompt(insight, change);

  try {
    const raw = options.generateText
      ? await options.generateText({ systemInstruction, prompt, model })
      : await callGeminiForExplanation({
          apiKey: options.apiKey,
          model,
          systemInstruction,
          prompt,
          timeoutMs,
        });

    const validated = ExplanationTextSchema.parse(raw);
    lastExplainGeminiError = null;
    if (!HEDGED_LANGUAGE_RE.test(validated)) {
      return {
        explanation: `${validated} (Note: causal attribution is likely rather than certain.)`,
        usedFallback: false,
      };
    }

    return {
      explanation: validated,
      usedFallback: false,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    lastExplainGeminiError = reason.slice(0, 240);
    console.warn(
      `[explain] Falling back to rule-based explanation for "${change.flagName}" (${change.id}): ${reason}`
    );
    return {
      explanation: explainInsightRuleBased(insight, change),
      usedFallback: true,
    };
  }
}
