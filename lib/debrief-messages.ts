import type { ChatMessage, JournalEntry } from '../types/journal';

/**
 * Filters a message list down to entry-scoped debrief turns only.
 * Excludes non-debrief reflection modes and global archive check-in turns.
 */
export function extractDebriefMessages(
  messages: readonly ChatMessage[] | null | undefined
): ChatMessage[] {
  if (!Array.isArray(messages) || messages.length === 0) {
    return [];
  }

  return messages
    .filter((msg): msg is ChatMessage => Boolean(msg) && msg.mode === 'debrief')
    .map((msg) => ({ ...msg, mode: 'debrief' as const }));
}

/**
 * Pure mode-aware merge helper that combines an entry's existing messages with
 * incoming debrief turns.
 *
 * - Preserves every existing message where `mode !== 'debrief'` in its original order.
 * - Normalizes incoming debrief turns to `mode: 'debrief'`.
 * - Deduplicates by message `id` without overwriting preserved non-debrief messages.
 */
export function mergeDebriefMessages(
  existingMessages: readonly ChatMessage[] | null | undefined,
  incomingDebriefMessages: readonly ChatMessage[] | null | undefined
): ChatMessage[] {
  const existing = Array.isArray(existingMessages)
    ? existingMessages.filter((msg): msg is ChatMessage => Boolean(msg))
    : [];
  const incoming = Array.isArray(incomingDebriefMessages)
    ? incomingDebriefMessages.filter((msg): msg is ChatMessage => Boolean(msg))
    : [];

  const preservedNonDebrief: ChatMessage[] = [];
  const nonDebriefIds = new Set<string>();
  const debriefById = new Map<string, ChatMessage>();

  for (const msg of existing) {
    if (msg.mode !== 'debrief') {
      if (!nonDebriefIds.has(msg.id)) {
        nonDebriefIds.add(msg.id);
        preservedNonDebrief.push(msg);
      }
    } else if (!nonDebriefIds.has(msg.id)) {
      debriefById.set(msg.id, { ...msg, mode: 'debrief' });
    }
  }

  for (const msg of incoming) {
    if (nonDebriefIds.has(msg.id)) {
      continue;
    }
    debriefById.set(msg.id, { ...msg, mode: 'debrief' });
  }

  return [...preservedNonDebrief, ...debriefById.values()];
}

/**
 * Resolves the latest version of a target journal entry from current state
 * so asynchronous debrief saves never overwrite newer entry metadata or messages
 * with a stale modal-open snapshot.
 */
export function resolveLatestEntry(
  entries: readonly JournalEntry[],
  targetEntryId: string,
  fallbackEntry: JournalEntry,
  guestEntry?: JournalEntry | null
): JournalEntry {
  if (guestEntry && guestEntry.id === targetEntryId) {
    return guestEntry;
  }

  const fromEntries = entries.find((entry) => entry.id === targetEntryId);
  return fromEntries ?? fallbackEntry;
}

/**
 * Produces a new JournalEntry with incoming debrief turns merged into the
 * latest entry's messages while keeping all entry metadata intact.
 */
export function applyDebriefMessagesToEntry(
  latestEntry: JournalEntry,
  incomingDebriefMessages: readonly ChatMessage[] | null | undefined,
  updatedAt: number = Date.now()
): JournalEntry {
  return {
    ...latestEntry,
    messages: mergeDebriefMessages(latestEntry.messages, incomingDebriefMessages),
    updatedAt,
  };
}
