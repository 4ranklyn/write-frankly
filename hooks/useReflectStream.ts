'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AUTH_REQUIRED_MESSAGE, fetchWithAuth } from '@/lib/auth-fetch';

export type ReflectStreamPhase = 'idle' | 'reading' | 'synthesizing' | 'streaming';

export interface ReflectStreamError {
  kind: 'timeout' | 'network' | 'auth';
  message: string;
}

export interface StartReflectStreamOptions {
  payload: Record<string, unknown>;
  timeoutMs?: number;
  phaseDelayMs?: number;
  onChunk?: (accumulatedText: string, chunk: string) => void;
}

export interface StartReflectStreamResult {
  status: 'completed' | 'aborted' | 'error';
  text: string;
  error?: ReflectStreamError;
}

/**
 * Shared streaming hook for `/api/gemini/reflect` requests.
 * Handles UTF-8 chunk decoding, phase transitions, explicit timeout vs user-cancel
 * distinction, and automatic cleanup on unmount.
 */
export function useReflectStream() {
  const [isStreaming, setIsStreaming] = useState(false);
  const [phase, setPhase] = useState<ReflectStreamPhase>('idle');
  const [error, setError] = useState<ReflectStreamError | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const userAbortedRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      userAbortedRef.current = true;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, []);

  const abort = useCallback(() => {
    userAbortedRef.current = true;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (isMountedRef.current) {
      setIsStreaming(false);
      setPhase('idle');
    }
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const startStream = useCallback(
    async ({
      payload,
      timeoutMs = 15000,
      phaseDelayMs = 1500,
      onChunk,
    }: StartReflectStreamOptions): Promise<StartReflectStreamResult> => {
      if (abortControllerRef.current) {
        userAbortedRef.current = true;
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }

      const abortController = new AbortController();
      abortControllerRef.current = abortController;
      userAbortedRef.current = false;

      let timedOut = false;

      if (isMountedRef.current) {
        setError(null);
        setIsStreaming(true);
        setPhase('reading');
      }

      const phaseTimer =
        phaseDelayMs > 0
          ? setTimeout(() => {
              if (isMountedRef.current && !abortController.signal.aborted) {
                setPhase((prev) => (prev === 'reading' ? 'synthesizing' : prev));
              }
            }, phaseDelayMs)
          : null;

      const timeoutId =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              abortController.abort();
            }, timeoutMs)
          : null;

      try {
        const response = await fetchWithAuth('/api/gemini/reflect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: abortController.signal,
        });

        if (!response.ok) {
          throw new Error('Request failed');
        }

        const reader = response.body?.getReader();
        let accumulatedText = '';

        if (reader) {
          const decoder = new TextDecoder('utf-8');
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = decoder.decode(value, { stream: true });
            if (chunk) {
              if (phaseTimer) clearTimeout(phaseTimer);
              accumulatedText += chunk;
              if (isMountedRef.current) {
                setPhase('streaming');
              }
              onChunk?.(accumulatedText, chunk);
            }
          }
          const trailing = decoder.decode();
          if (trailing) {
            accumulatedText += trailing;
            onChunk?.(accumulatedText, trailing);
          }
        } else {
          accumulatedText = await response.text();
          if (accumulatedText) {
            if (phaseTimer) clearTimeout(phaseTimer);
            if (isMountedRef.current) {
              setPhase('streaming');
            }
            onChunk?.(accumulatedText, accumulatedText);
          }
        }

        return { status: 'completed', text: accumulatedText };
      } catch (err: unknown) {
        const isAbortError = (err as Error)?.name === 'AbortError' || abortController.signal.aborted;

        if (isAbortError && !timedOut && userAbortedRef.current) {
          return { status: 'aborted', text: '' };
        }

        const isAuthError = err instanceof Error && err.message === AUTH_REQUIRED_MESSAGE;
        const streamError: ReflectStreamError = timedOut
          ? {
              kind: 'timeout',
              message:
                'Frankly is taking longer than usual to respond. Please check your connection and try again.',
            }
          : isAuthError
          ? {
              kind: 'auth',
              message: AUTH_REQUIRED_MESSAGE,
            }
          : {
              kind: 'network',
              message:
                'Frankly could not reach the reflection service right now. Please try again in a moment.',
            };

        if (isMountedRef.current) {
          setError(streamError);
        }
        return { status: 'error', text: '', error: streamError };
      } finally {
        if (phaseTimer) clearTimeout(phaseTimer);
        if (timeoutId) clearTimeout(timeoutId);
        if (abortControllerRef.current === abortController) {
          abortControllerRef.current = null;
        }
        if (isMountedRef.current) {
          setIsStreaming(false);
          setPhase('idle');
        }
      }
    },
    []
  );

  return {
    isStreaming,
    phase,
    error,
    clearError,
    startStream,
    abort,
  };
}
