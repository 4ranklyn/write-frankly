import { useEffect, useRef, useCallback } from 'react';

export interface AutoSyncController {
  scheduleSync: () => void;
  flushPendingSync: () => void;
  cancelPendingSync: () => void;
  attachLifecycle: (doc?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> | null) => () => void;
  hasPendingSync: () => boolean;
}

export function createAutoSyncController(
  getSyncFunction: () => () => Promise<void> | void,
  delay: number = 1000
): AutoSyncController {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const invokeSyncSafely = () => {
    try {
      const result = getSyncFunction()();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => {});
      }
    } catch {
      // Prevent unhandled sync exceptions during lifecycle flush
    }
  };

  const scheduleSync = () => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
    timeoutId = setTimeout(() => {
      timeoutId = null;
      invokeSyncSafely();
    }, delay);
  };

  const flushPendingSync = () => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
      invokeSyncSafely();
    }
  };

  const cancelPendingSync = () => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };

  const attachLifecycle = (
    doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> | null =
      typeof document !== 'undefined' ? document : null
  ) => {
    const handleVisibilityChange = () => {
      if (doc && doc.visibilityState === 'hidden') {
        flushPendingSync();
      }
    };

    if (doc) {
      doc.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      if (doc) {
        doc.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      flushPendingSync();
    };
  };

  const hasPendingSync = () => timeoutId !== null;

  return {
    scheduleSync,
    flushPendingSync,
    cancelPendingSync,
    attachLifecycle,
    hasPendingSync,
  };
}

export function useAutoSync(
  syncFunction: () => Promise<void>,
  delay: number = 1000
) {
  const syncFuncRef = useRef(syncFunction);
  const controllerRef = useRef<AutoSyncController | null>(null);

  useEffect(() => {
    syncFuncRef.current = syncFunction;
  }, [syncFunction]);

  useEffect(() => {
    const controller = createAutoSyncController(() => syncFuncRef.current, delay);
    controllerRef.current = controller;
    const detach = controller.attachLifecycle(
      typeof document !== 'undefined' ? document : null
    );
    return () => {
      detach();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [delay]);

  const scheduleSync = useCallback(() => {
    controllerRef.current?.scheduleSync();
  }, []);

  const flushPendingSync = useCallback(() => {
    controllerRef.current?.flushPendingSync();
  }, []);

  const cancelPendingSync = useCallback(() => {
    controllerRef.current?.cancelPendingSync();
  }, []);

  return { scheduleSync, flushPendingSync, cancelPendingSync };
}
