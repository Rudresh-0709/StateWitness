import { GoogleGenAI } from '@google/genai';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

const PLACEHOLDER_KEYS = new Set([
  '',
  'MY_GEMINI_API_KEY',
  'your-gemini-api-key',
  'placeholder',
]);

export function readGeminiApiKey(
  env: Record<string, string | undefined> = process.env
): string | null {
  const raw = (env.GEMINI_API_KEY ?? '').trim().replace(/^["']|["']$/g, '');
  if (!raw || PLACEHOLDER_KEYS.has(raw)) {
    return null;
  }
  return raw;
}

export function resolveGeminiModel(
  env: Record<string, string | undefined> = process.env
): string {
  const configured = (env.GEMINI_MODEL ?? '').trim();
  return configured.length > 0 ? configured : DEFAULT_GEMINI_MODEL;
}

export function isGeminiConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  return readGeminiApiKey(env) !== null;
}

/**
 * Shared server-side `@google/genai` client factory.
 * Never import this module in browser code; `GEMINI_API_KEY` stays server-side only.
 */
export function createGeminiClient(apiKeyOverride?: string | null): GoogleGenAI | null {
  const key =
    apiKeyOverride !== undefined
      ? apiKeyOverride?.trim() && !PLACEHOLDER_KEYS.has(apiKeyOverride.trim())
        ? apiKeyOverride.trim()
        : null
      : readGeminiApiKey(process.env);

  if (!key) {
    return null;
  }

  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}
