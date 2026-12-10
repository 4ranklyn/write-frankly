import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage, JournalEntry } from '../types/journal.ts';
import {
  extractDebriefMessages,
  mergeDebriefMessages,
  resolveLatestEntry,
  applyDebriefMessagesToEntry,
} from '../lib/debrief-messages.ts';

function createBaseEntry(overrides: Partial<JournalEntry> = {}): JournalEntry {
  return {
    id: 'entry_001',
    userId: 'user_abc',
    title: 'Afternoon Reflection',
    initialThought: 'Thinking through the team handoff.',
    mood: 'thoughtful',
    tags: ['work'],
    messages: [
      {
        id: 'msg_reflect_1',
        role: 'user',
        content: 'I felt stretched thin during the sprint review.',
        timestamp: 1700000001000,
        mode: 'reflect',
      },
      {
        id: 'msg_reflect_2',
        role: 'assistant',
        content: 'What part of the review created the most friction?',
        timestamp: 1700000002000,
        mode: 'reflect',
      },
      {
        id: 'msg_summarize_1',
        role: 'assistant',
        content: 'Summary: competing priorities led to scope creep.',
        timestamp: 1700000003000,
        mode: 'summarize',
      },
      {
        id: 'msg_action_1',
        role: 'assistant',
        content: 'Action item: clarify ownership before Tuesday.',
        timestamp: 1700000004000,
        mode: 'action_items',
      },
      {
        id: 'msg_reframe_1',
        role: 'assistant',
        content: 'Reframe: noticing overload early is a strength.',
        timestamp: 1700000005000,
        mode: 'reframe',
      },
      {
        id: 'msg_general_1',
        role: 'user',
        content: 'That actually makes me feel calmer.',
        timestamp: 1700000006000,
        mode: 'general',
      },
      {
        id: 'msg_legacy_1',
        role: 'user',
        content: 'Legacy turn without an explicit mode.',
        timestamp: 1700000007000,
      },
    ],
    createdAt: 1700000000000,
    updatedAt: 1700000007000,
    isFinalized: false,
    location: 'San Francisco, CA',
    ...overrides,
  };
}

describe('Debrief Message Merge Helpers', () => {
  describe('mergeDebriefMessages', () => {
    it('preserves all non-debrief modes in original order on initial auto-debrief', () => {
      const entry = createBaseEntry();
      const initialDebrief: ChatMessage = {
        id: 'msg_debrief_1',
        role: 'assistant',
        content: 'Let us unpack the tension from your sprint review.',
        timestamp: 1700000010000,
        mode: 'debrief',
      };

      const merged = mergeDebriefMessages(entry.messages, [initialDebrief]);

      assert.strictEqual(merged.length, entry.messages.length + 1);
      assert.deepStrictEqual(
        merged.slice(0, entry.messages.length).map((m) => m.id),
        [
          'msg_reflect_1',
          'msg_reflect_2',
          'msg_summarize_1',
          'msg_action_1',
          'msg_reframe_1',
          'msg_general_1',
          'msg_legacy_1',
        ]
      );
      assert.strictEqual(merged[merged.length - 1].id, 'msg_debrief_1');
      assert.strictEqual(merged[merged.length - 1].mode, 'debrief');
    });

    it('supports multi-turn debrief follow-ups and reopening debrief without losing prior turns', () => {
      const entry = createBaseEntry();
      const firstDebrief: ChatMessage = {
        id: 'msg_debrief_1',
        role: 'assistant',
        content: 'Initial debrief response.',
        timestamp: 1700000010000,
        mode: 'debrief',
      };

      const afterFirstSave = mergeDebriefMessages(entry.messages, [firstDebrief]);

      const userFollowUp: ChatMessage = {
        id: 'msg_debrief_2',
        role: 'user',
        content: 'I think I hesitated to push back on scope.',
        timestamp: 1700000020000,
        mode: 'debrief',
      };
      const aiFollowUp: ChatMessage = {
        id: 'msg_debrief_3',
        role: 'assistant',
        content: 'What made pushing back feel risky in that room?',
        timestamp: 1700000025000,
        mode: 'debrief',
      };

      const afterFollowUpSave = mergeDebriefMessages(afterFirstSave, [
        firstDebrief,
        userFollowUp,
        aiFollowUp,
      ]);

      assert.strictEqual(afterFollowUpSave.length, entry.messages.length + 3);
      const debriefTurns = afterFollowUpSave.filter((m) => m.mode === 'debrief');
      const nonDebriefTurns = afterFollowUpSave.filter((m) => m.mode !== 'debrief');

      assert.strictEqual(nonDebriefTurns.length, entry.messages.length);
      assert.deepStrictEqual(
        debriefTurns.map((m) => m.id),
        ['msg_debrief_1', 'msg_debrief_2', 'msg_debrief_3']
      );
    });

    it('normalizes incoming debrief turns to mode: debrief', () => {
      const entry = createBaseEntry();
      const incomingWithoutMode: ChatMessage = {
        id: 'msg_debrief_norm',
        role: 'assistant',
        content: 'Normalized debrief message.',
        timestamp: 1700000030000,
      };

      const merged = mergeDebriefMessages(entry.messages, [incomingWithoutMode]);
      const added = merged.find((m) => m.id === 'msg_debrief_norm');

      assert.ok(added);
      assert.strictEqual(added.mode, 'debrief');
    });

    it('deduplicates duplicate message IDs within incoming turns and against existing debrief turns', () => {
      const entry = createBaseEntry();
      const initialDebrief: ChatMessage = {
        id: 'msg_debrief_1',
        role: 'assistant',
        content: 'Partial stream...',
        timestamp: 1700000010000,
        mode: 'debrief',
      };
      const updatedDebrief: ChatMessage = {
        id: 'msg_debrief_1',
        role: 'assistant',
        content: 'Completed debrief response.',
        timestamp: 1700000011000,
        mode: 'debrief',
      };
      const duplicateFollowUpA: ChatMessage = {
        id: 'msg_debrief_2',
        role: 'user',
        content: 'First version',
        timestamp: 1700000012000,
        mode: 'debrief',
      };
      const duplicateFollowUpB: ChatMessage = {
        id: 'msg_debrief_2',
        role: 'user',
        content: 'Final version',
        timestamp: 1700000013000,
        mode: 'debrief',
      };

      const withInitial = mergeDebriefMessages(entry.messages, [initialDebrief]);
      const merged = mergeDebriefMessages(withInitial, [
        updatedDebrief,
        duplicateFollowUpA,
        duplicateFollowUpB,
      ]);

      const ids = merged.map((m) => m.id);
      assert.strictEqual(new Set(ids).size, ids.length);

      const d1 = merged.find((m) => m.id === 'msg_debrief_1');
      const d2 = merged.find((m) => m.id === 'msg_debrief_2');
      assert.strictEqual(d1?.content, 'Completed debrief response.');
      assert.strictEqual(d2?.content, 'Final version');
    });

    it('does not overwrite or duplicate an existing non-debrief message if an incoming debrief shares its ID', () => {
      const entry = createBaseEntry();
      const collidingIncoming: ChatMessage = {
        id: 'msg_reflect_1',
        role: 'assistant',
        content: 'Should not replace existing reflect message',
        timestamp: 1700000099000,
        mode: 'debrief',
      };

      const merged = mergeDebriefMessages(entry.messages, [collidingIncoming]);
      const matching = merged.filter((m) => m.id === 'msg_reflect_1');

      assert.strictEqual(matching.length, 1);
      assert.strictEqual(matching[0].mode, 'reflect');
      assert.strictEqual(matching[0].content, 'I felt stretched thin during the sprint review.');
    });

    it('preserves existing messages when incoming debrief list is empty', () => {
      const entry = createBaseEntry();
      const merged = mergeDebriefMessages(entry.messages, []);
      assert.deepStrictEqual(merged, entry.messages);
    });
  });

  describe('extractDebriefMessages (CheckInHub save guard)', () => {
    it('returns only mode: debrief turns and strips global_checkin and reflection turns', () => {
      const mixed: ChatMessage[] = [
        {
          id: 'g_1',
          role: 'assistant',
          content: 'Global archive synthesis',
          timestamp: 1700000001000,
          mode: 'global_checkin',
        },
        {
          id: 'r_1',
          role: 'user',
          content: 'Regular reflection',
          timestamp: 1700000002000,
          mode: 'reflect',
        },
        {
          id: 'd_1',
          role: 'assistant',
          content: 'Entry debrief turn',
          timestamp: 1700000003000,
          mode: 'debrief',
        },
      ];

      const extracted = extractDebriefMessages(mixed);
      assert.strictEqual(extracted.length, 1);
      assert.strictEqual(extracted[0].id, 'd_1');
      assert.strictEqual(extracted[0].mode, 'debrief');
    });

    it('returns empty array for global check-in sessions so entry persistence is skipped', () => {
      const globalOnly: ChatMessage[] = [
        {
          id: 'g_1',
          role: 'assistant',
          content: 'Welcome back to your archive check-in.',
          timestamp: 1700000001000,
          mode: 'global_checkin',
        },
        {
          id: 'g_2',
          role: 'user',
          content: 'Feeling steadier this week.',
          timestamp: 1700000002000,
          mode: 'global_checkin',
        },
      ];

      const extracted = extractDebriefMessages(globalOnly);
      assert.strictEqual(extracted.length, 0);
    });
  });

  describe('resolveLatestEntry & applyDebriefMessagesToEntry', () => {
    it('merges against the latest authenticated entry rather than a stale modal-open snapshot', () => {
      const staleSnapshot = createBaseEntry({
        title: 'Old Title',
        mood: 'neutral',
      });
      const latestInState = createBaseEntry({
        title: 'Updated Reflection Title',
        mood: 'grateful',
        isFinalized: true,
        messages: [
          ...staleSnapshot.messages,
          {
            id: 'msg_reflect_newer',
            role: 'user',
            content: 'Added right before debrief save completed.',
            timestamp: 1700000008000,
            mode: 'reflect',
          },
        ],
      });

      const resolved = resolveLatestEntry([latestInState], staleSnapshot.id, staleSnapshot);
      const updated = applyDebriefMessagesToEntry(
        resolved,
        [
          {
            id: 'msg_debrief_1',
            role: 'assistant',
            content: 'Debrief synthesis.',
            timestamp: 1700000010000,
            mode: 'debrief',
          },
        ],
        1700000015000
      );

      assert.strictEqual(updated.title, 'Updated Reflection Title');
      assert.strictEqual(updated.mood, 'grateful');
      assert.strictEqual(updated.isFinalized, true);
      assert.strictEqual(updated.updatedAt, 1700000015000);
      assert.ok(updated.messages.some((m) => m.id === 'msg_reflect_newer'));
      assert.ok(updated.messages.some((m) => m.id === 'msg_debrief_1' && m.mode === 'debrief'));
    });

    it('preserves prior reflection turns for guest mode entries using latest guestEntry', () => {
      const staleGuestSnapshot = createBaseEntry({
        id: 'entry_guest_1',
        userId: 'guest_xyz',
      });
      const latestGuestEntry = createBaseEntry({
        id: 'entry_guest_1',
        userId: 'guest_xyz',
        title: 'Guest Evening Reflection',
      });

      const resolved = resolveLatestEntry(
        [staleGuestSnapshot],
        staleGuestSnapshot.id,
        staleGuestSnapshot,
        latestGuestEntry
      );
      const updated = applyDebriefMessagesToEntry(
        resolved,
        [
          {
            id: 'msg_debrief_guest_1',
            role: 'assistant',
            content: 'Guest debrief turn.',
            timestamp: 1700000020000,
            mode: 'debrief',
          },
        ],
        1700000021000
      );

      assert.strictEqual(updated.title, 'Guest Evening Reflection');
      assert.strictEqual(updated.messages.length, latestGuestEntry.messages.length + 1);
      assert.strictEqual(
        updated.messages.filter((m) => m.mode !== 'debrief').length,
        latestGuestEntry.messages.length
      );
      assert.strictEqual(updated.messages.filter((m) => m.mode === 'debrief').length, 1);
    });
  });
});
