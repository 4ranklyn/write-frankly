import { GoogleGenAI, ThinkingLevel } from '@google/genai';

// 4-Tier Resilient Model Fallback Ladder:
// 1. Primary: "gemini-3.6-flash"
// 2. High-Availability Fallback: "gemini-3.1-flash-lite"
// 3. Dynamic Alias: "gemini-flash-latest"
// 4. Deep Reasoning Fallback: "gemini-3.7-flash"
export const MODEL_FALLBACK_LADDER = [
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
  'gemini-flash-latest',
  'gemini-3.7-flash',
] as const;

export const DEFAULT_ATTEMPT_TIMEOUT_MS = 4500;

export interface GeminiStreamChunk {
  text?: string;
}

export type GeminiStream = AsyncIterable<GeminiStreamChunk> & {
  return?: (value?: unknown) => Promise<IteratorResult<GeminiStreamChunk>>;
};

export interface GeminiClientLike {
  models: {
    generateContentStream: (params: {
      model: string;
      contents: string | Array<{ role?: string; parts: Array<{ text: string }> }>;
      config?: {
        systemInstruction?: string;
        temperature?: number;
        maxOutputTokens?: number;
        thinkingConfig?: { thinkingLevel: ThinkingLevel };
        abortSignal?: AbortSignal;
      };
    }) => Promise<GeminiStream>;
  };
}

export interface FallbackOptions {
  systemInstruction?: string;
  contents: string | Array<{ role?: string; parts: Array<{ text: string }> }>;
  signal?: AbortSignal;
  attemptTimeoutMs?: number;
  client?: GeminiClientLike;
}

export interface FallbackResult {
  stream: GeminiStream;
  modelUsed: string;
  abortController: AbortController;
  cleanup: () => void;
}

// Lazy-safe Google Gen AI client initialization
export function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is not configured');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function createAbortError(message: string): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function createTimeoutError(model: string, timeoutMs: number): Error {
  const err = new Error(`Attempt timed out for model ${model} after ${timeoutMs}ms`);
  err.name = 'TimeoutError';
  return err;
}

function isClientAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

/**
 * Executes content streaming sequentially through the resilient fallback ladder
 * with per-attempt timeouts, client abort propagation, token caps, and ThinkingLevel.LOW.
 */
export async function streamContentWithFallback(
  options: FallbackOptions
): Promise<FallbackResult> {
  if (options.signal?.aborted) {
    throw createAbortError('Client request aborted');
  }

  const ai: GeminiClientLike = options.client ?? (getGenAIClient() as unknown as GeminiClientLike);
  const attemptTimeoutMs = options.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  let lastError: unknown = null;

  for (const model of MODEL_FALLBACK_LADDER) {
    if (options.signal?.aborted) {
      throw createAbortError('Client request aborted');
    }

    const isGemini3 = model.startsWith('gemini-3');

    // Attempt with low thinking level for fast response and minimal token consumption
    const configsToTry: Array<{
      systemInstruction?: string;
      temperature: number;
      maxOutputTokens: number;
      thinkingConfig?: { thinkingLevel: ThinkingLevel };
    }> = isGemini3
      ? [
          {
            systemInstruction: options.systemInstruction,
            temperature: 0.7,
            maxOutputTokens: 800,
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
          },
          {
            systemInstruction: options.systemInstruction,
            temperature: 0.7,
            maxOutputTokens: 800,
          },
        ]
      : [
          {
            systemInstruction: options.systemInstruction,
            temperature: 0.7,
            maxOutputTokens: 800,
          },
        ];

    for (const baseConfig of configsToTry) {
      if (options.signal?.aborted) {
        throw createAbortError('Client request aborted');
      }

      const attemptController = new AbortController();
      let timedOut = false;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;

      const onParentAbort = () => {
        attemptController.abort(options.signal?.reason ?? createAbortError('Client request aborted'));
      };

      if (options.signal) {
        if (options.signal.aborted) {
          throw createAbortError('Client request aborted');
        }
        options.signal.addEventListener('abort', onParentAbort, { once: true });
      }

      const cleanupParentListener = () => {
        if (options.signal) {
          options.signal.removeEventListener('abort', onParentAbort);
        }
      };

      try {
        const stream = await new Promise<GeminiStream>((resolve, reject) => {
          let settled = false;

          const onAbortDuringConnect = () => {
            if (settled) return;
            settled = true;
            if (timedOut) {
              reject(createTimeoutError(model, attemptTimeoutMs));
            } else {
              reject(createAbortError('Client request aborted'));
            }
          };

          attemptController.signal.addEventListener('abort', onAbortDuringConnect, { once: true });

          timeoutId = setTimeout(() => {
            timedOut = true;
            attemptController.abort(createTimeoutError(model, attemptTimeoutMs));
          }, attemptTimeoutMs);

          ai.models
            .generateContentStream({
              model,
              contents: options.contents,
              config: {
                ...baseConfig,
                abortSignal: attemptController.signal,
              },
            })
            .then((resultStream) => {
              if (settled) {
                // Attempt already timed out or aborted; clean up late stream
                void resultStream.return?.().catch(() => {});
                return;
              }
              settled = true;
              if (timeoutId !== undefined) {
                clearTimeout(timeoutId);
                timeoutId = undefined;
              }
              attemptController.signal.removeEventListener('abort', onAbortDuringConnect);
              resolve(resultStream);
            })
            .catch((err: unknown) => {
              if (settled) return;
              settled = true;
              if (timeoutId !== undefined) {
                clearTimeout(timeoutId);
                timeoutId = undefined;
              }
              attemptController.signal.removeEventListener('abort', onAbortDuringConnect);
              reject(err);
            });
        });

        return {
          stream,
          modelUsed: model,
          abortController: attemptController,
          cleanup: cleanupParentListener,
        };
      } catch (err: unknown) {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
          timeoutId = undefined;
        }
        cleanupParentListener();

        // Rethrow immediately if the client aborted
        if (!timedOut && isClientAbortError(err, options.signal)) {
          throw err;
        }

        lastError = err;
        const errorMessage = err instanceof Error ? err.message : String(err);
        const errorName = err instanceof Error ? err.name : 'UnknownError';
        const errorStatus = (err as { status?: number })?.status;

        const isAuthError =
          errorStatus === 401 ||
          errorStatus === 403 ||
          errorMessage.includes('401') ||
          errorMessage.includes('403');

        // If this model rejected thinkingConfig (400 / thinking-specific error), retry immediately on the fallback config for this model
        if (
          !timedOut &&
          !isAuthError &&
          baseConfig.thinkingConfig &&
          (errorMessage.includes('thinking') ||
            errorStatus === 400 ||
            errorMessage.includes('400'))
        ) {
          continue;
        }

        console.warn(
          `[Gemini API] Model attempt failed | Model: ${model} | ErrorName: ${errorName} | Status: ${errorStatus ?? 'unknown'} | TimedOut: ${timedOut}`
        );

        // Check if error is recoverable (timeouts and transient/availability errors)
        const isRecoverable =
          timedOut ||
          errorName === 'TimeoutError' ||
          errorStatus === 429 ||
          errorStatus === 503 ||
          errorStatus === 500 ||
          errorStatus === 404 ||
          errorMessage.includes('429') ||
          errorMessage.includes('503') ||
          errorMessage.includes('500') ||
          errorMessage.includes('404') ||
          errorMessage.includes('RESOURCE_EXHAUSTED') ||
          errorMessage.includes('UNAVAILABLE') ||
          errorMessage.includes('NOT_FOUND');

        if (!isRecoverable) {
          // Non-recoverable error (e.g. 401/403): exit the outer fallback ladder immediately
          throw err;
        }

        // Recoverable error: move to the next model in MODEL_FALLBACK_LADDER
        break;
      }
    }
  }

  throw new Error(
    `All models in fallback ladder failed. Last error: ${
      lastError instanceof Error ? lastError.name : 'UnknownError'
    }`
  );
}
