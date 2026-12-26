import type { JournalEntry, UserPreferences } from '@/types/journal';

export type FailedSyncTarget =
  | { type: 'save'; entry: JournalEntry }
  | { type: 'delete'; entryId: string }
  | { type: 'savePreferences'; preferences: UserPreferences }
  | { type: 'migrateGuest'; guestId: string | null; fallbackEntry: JournalEntry | null };

/**
 * Resolves the target operation for a manual retry click, allowing retries to succeed
 * even when activeEntry is null (e.g. after navigating to the list view or after a failed delete).
 */
export function resolveRetrySyncTarget(
  lastFailedSync: FailedSyncTarget | null,
  pendingSyncEntry: JournalEntry | null,
  activeEntry: JournalEntry | null
): FailedSyncTarget | null {
  if (lastFailedSync) return lastFailedSync;
  if (pendingSyncEntry) return { type: 'save', entry: pendingSyncEntry };
  if (activeEntry) return { type: 'save', entry: activeEntry };
  return null;
}
