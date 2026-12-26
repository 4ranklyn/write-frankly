'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback, useSyncExternalStore } from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  JournalEntry,
  ChatMessage,
  EntryMood,
  MAX_REFLECT_HISTORY_MESSAGES,
  normalizePersonality,
  getPersonaLabel,
  getStartersForPersonality,
} from '@/types/journal';
import {
  CloudSyncError,
  subscribeToUserEntries,
  saveJournalEntry,
  deleteJournalEntry,
  saveUserPreferences,
  fetchOlderUserEntries,
  mergeJournalEntries,
  loadGuestDraft,
  migrateGuestDraftToUser,
  GUEST_ID_STORAGE_KEY,
  DEFAULT_ENTRIES_PAGE_SIZE,
  JournalEntriesCursor,
} from '@/lib/journal-service';
import { FailedSyncTarget, resolveRetrySyncTarget } from '@/lib/sync-retry';
import { applyDebriefMessagesToEntry, resolveLatestEntry } from '@/lib/debrief-messages';
import {
  getCurrentTimestamp,
  generateUniqueId,
  formatDateTime,
  formatTimeOnly,
  formatMessageTime,
  formatDisplayLocation,
  computeTextCounts,
  combineWordCounts,
} from '@/lib/utils';
import { sanitizePayload } from '@/lib/sanitizer';
import {
  Sparkles, Plus, Trash2, Download, Send, Search,
  AlertCircle, RefreshCw, Copy, Check, Compass,
  LogOut, Sliders, MapPin, BookOpen, ClipboardCheck, CheckCircle2,
  ArrowLeft, MoreVertical, X, Loader2, UserMinus, Pencil, ShieldCheck,
} from 'lucide-react';
import Image from 'next/image';
import Markdown from 'react-markdown';
import { useAutoSync } from '@/hooks/useAutoSync';
import { useReflectStream } from '@/hooks/useReflectStream';
import { LocationTag } from '@/components/LocationTag';
import { CheckInHub } from '@/components/CheckInHub';
import { PersonalitySettings, PERSONALITY_OPTIONS } from '@/components/PersonalitySettings';
import { VaultSecurityModal } from '@/components/VaultSecurityModal';
import { PWAInstallButton } from '@/components/PWAInstallButton';
import { usePreferences } from '@/hooks/usePreferences';
import { GuestModeBanner } from '@/components/GuestModeBanner';
import { GuestAccountToast } from '@/components/GuestAccountToast';
import { SaveSuccessToast } from '@/components/SaveSuccessToast';
import { SyncErrorBanner } from '@/components/SyncErrorBanner';
import { AuthErrorBanner } from '@/components/AuthErrorBanner';
import {
  ModalDialog,
  ModalDialogTitle,
  ModalDialogDescription,
} from '@/components/ui/ModalDialog';
import { SelectableListItem } from '@/components/ui/SelectableListItem';
import { IconActionButton } from '@/components/ui/IconActionButton';
import { FormField } from '@/components/ui/FormField';
import { ToggleButton } from '@/components/ui/ToggleButton';
import { StatusRegion } from '@/components/ui/StatusRegion';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';

const MOODS: { value: EntryMood; label: string; icon: string }[] = [
  { value: 'thoughtful', label: 'Thoughtful', icon: '🤔' },
  { value: 'grateful', label: 'Grateful', icon: '🙏' },
  { value: 'productive', label: 'Productive', icon: '⚡' },
  { value: 'inspired', label: 'Inspired', icon: '✨' },
  { value: 'stressed', label: 'Stressed', icon: '🌧️' },
  { value: 'curious', label: 'Curious', icon: '🔍' },
  { value: 'neutral', label: 'Neutral', icon: '🌱' },
];

const MOOD_BY_VALUE: Record<EntryMood, { value: EntryMood; label: string; icon: string }> =
  MOODS.reduce((acc, mood) => {
    acc[mood.value] = mood;
    return acc;
  }, {} as Record<EntryMood, { value: EntryMood; label: string; icon: string }>);

export interface SidebarEntryCardProps {
  entry: JournalEntry;
  isSelected: boolean;
  onSelect: (entry: JournalEntry) => void;
}

export const SidebarEntryCard = React.memo(function SidebarEntryCard({
  entry,
  isSelected,
  onSelect,
}: SidebarEntryCardProps) {
  const moodInfo = MOOD_BY_VALUE[entry.mood] || MOODS[0];
  const hasDebrief = entry.messages.some((m) => m.mode === 'debrief');

  return (
    <SelectableListItem
      id={`entry-item-${entry.id}`}
      isSelected={isSelected}
      onClick={() => onSelect(entry)}
      className={`group relative block p-2.5 rounded-xl border transition-all duration-150 ${
        isSelected
          ? 'bg-white border-zinc-300 shadow-2xs ring-1 ring-zinc-950/5'
          : 'bg-white/40 hover:bg-white/80 border-zinc-200/50 hover:border-zinc-200/90 hover:shadow-2xs'
      }`}
    >
      <span className="flex items-start justify-between gap-2">
        <span className={`text-xs truncate font-medium ${isSelected ? 'text-zinc-950 font-semibold' : 'text-zinc-800'}`}>
          {entry.title || 'Untitled Reflection'}
        </span>
        <span id={`entry-timestamp-${entry.id}`} className="text-[10.5px] text-zinc-600 shrink-0 font-normal tabular-nums">
          {formatDateTime(entry.createdAt)}
        </span>
      </span>
      <span className="block text-[11px] text-zinc-600 truncate mt-1 leading-normal">
        {entry.initialThought || entry.messages[0]?.content || 'Empty reflection...'}
      </span>
      <span className="flex items-center justify-between mt-2 flex-wrap gap-1.5">
        <span className="flex items-center space-x-1.5 flex-wrap gap-1">
          <span className="text-[10px] px-2 py-0.5 rounded-md font-medium bg-zinc-100/90 text-zinc-700 flex items-center space-x-1">
            <span aria-hidden="true">{moodInfo.icon}</span>
            <span>{moodInfo.label}</span>
          </span>
          {entry.location && (
            <span
              id={`entry-location-pill-${entry.id}`}
              className="text-[10px] px-2 py-0.5 rounded-md font-medium bg-zinc-100/90 text-zinc-700 flex items-center space-x-1 max-w-[125px] truncate"
              title={`Location: ${entry.location}`}
            >
              <MapPin aria-hidden="true" className="w-2.5 h-2.5 shrink-0 text-zinc-600" />
              <span className="truncate">{formatDisplayLocation(entry.location)}</span>
            </span>
          )}
          {hasDebrief && (
            <span className="text-[10px] px-2 py-0.5 rounded-md font-medium bg-indigo-50 text-indigo-700 flex items-center space-x-1">
              <ClipboardCheck aria-hidden="true" className="w-2.5 h-2.5 text-indigo-600" />
              <span>Checked in</span>
            </span>
          )}
        </span>
        <span className="text-[10px] text-zinc-600 font-medium tabular-nums shrink-0 ml-auto">
          {entry.messages.length} {entry.messages.length === 1 ? 'turn' : 'turns'}
        </span>
      </span>
    </SelectableListItem>
  );
});

export interface ChatMessageBubbleProps {
  msg: ChatMessage;
  isCopied: boolean;
  onCopy: (id: string, text: string) => void;
}

export const ChatMessageBubble = React.memo(function ChatMessageBubble({
  msg,
  isCopied,
  onCopy,
}: ChatMessageBubbleProps) {
  return (
    <div id={`chat-message-${msg.id}`} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
      <div className="flex items-center space-x-2 mb-1 px-1">
        <span className="text-[10px] font-medium text-zinc-600">
          {msg.role === 'user' ? 'You' : 'WriteFrankly'}
        </span>
        {msg.mode && msg.mode !== 'general' && (
          <span className="text-[9px] font-medium px-1.5 py-0.5 rounded-full bg-zinc-100 text-zinc-700 border border-zinc-200/60 capitalize">
            {msg.mode.replace('_', ' ')}
          </span>
        )}
        <span className="text-[10px] text-zinc-600">
          {formatMessageTime(msg.timestamp)}
        </span>
      </div>

      <div
        className={`relative group rounded-2xl p-4 text-sm transition-all duration-150 max-w-[92%] sm:max-w-[85%] ${
          msg.role === 'user'
            ? 'bg-zinc-900 text-zinc-50 shadow-2xs rounded-tr-xs'
            : 'bg-white border border-zinc-200/80 text-zinc-800 shadow-2xs rounded-tl-xs'
        }`}
      >
        {msg.role === 'user' ? (
          <p className="whitespace-pre-wrap leading-relaxed text-[13px]">{msg.content}</p>
        ) : (
          <div className="prose prose-zinc prose-sm max-w-none text-zinc-800 leading-relaxed space-y-2 text-[13px]">
            <Markdown>{msg.content}</Markdown>
          </div>
        )}

        <IconActionButton
          id={`copy-msg-btn-${msg.id}`}
          onClick={() => onCopy(msg.id, msg.content)}
          aria-label={isCopied ? 'Copied message' : 'Copy message'}
          title={isCopied ? 'Copied message' : 'Copy message'}
          revealOnHoverOrFocus
          className={`absolute top-2.5 right-2.5 min-h-6 min-w-6 p-1 rounded-md ${
            isCopied ? 'opacity-100' : ''
          } ${
            msg.role === 'user'
              ? 'text-zinc-200 hover:text-white bg-zinc-800 focus-visible:ring-white focus-visible:ring-offset-zinc-900'
              : 'text-zinc-600 hover:text-zinc-900 bg-zinc-100 focus-visible:ring-zinc-900 focus-visible:ring-offset-white'
          }`}
        >
          {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        </IconActionButton>
      </div>
    </div>
  );
});

export function Dashboard({
  sidebarOpen,
  onCloseSidebar,
  onToggleSidebar,
  onLockVault,
}: {
  sidebarOpen: boolean;
  onCloseSidebar: () => void;
  onToggleSidebar?: () => void;
  onLockVault?: () => void;
}) {
  const { user, isSigningIn, error: authError, clearError, signInWithGoogle, signOutUser } = useAuth();
  const [guestEntry, setGuestEntry] = useState<JournalEntry | null>(null);
  const isGuest = Boolean(user?.isAnonymous || user?.uid.startsWith('guest_'));

  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [currentLocation, setCurrentLocation] = useState<string | undefined>(undefined);
  const [olderCursor, setOlderCursor] = useState<JournalEntriesCursor | null>(null);
  const [hasMoreEntries, setHasMoreEntries] = useState<boolean>(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState<boolean>(false);
  const [loadOlderError, setLoadOlderError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMoodFilter, setSelectedMoodFilter] = useState<string>('all');

  // Preserve unsaved prompt drafts per entry ID so drafts survive switching and never leak across entries
  const [draftsByEntryId, setDraftsByEntryId] = useState<Record<string, string>>({});
  const draftsByEntryIdRef = useRef<Record<string, string>>(draftsByEntryId);
  useEffect(() => {
    draftsByEntryIdRef.current = draftsByEntryId;
  }, [draftsByEntryId]);

  const promptInput = selectedEntryId ? (draftsByEntryId[selectedEntryId] ?? '') : '';
  const setPromptInput = useCallback(
    (value: string) => {
      if (!selectedEntryId) return;
      setDraftsByEntryId((prev) =>
        prev[selectedEntryId] === value ? prev : { ...prev, [selectedEntryId]: value }
      );
    },
    [selectedEntryId]
  );

  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingMessage, setStreamingMessage] = useState<{
    entryId: string;
    message: ChatMessage;
  } | null>(null);
  const { startStream: startReflectStream, abort: abortReflectStream } = useReflectStream();

  const [isCheckInHubOpen, setIsCheckInHubOpen] = useState(false);
  const [checkInTargetEntry, setCheckInTargetEntry] = useState<JournalEntry | null>(null);
  const [saveStatus, setRawSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [showSavedCheckmark, setShowSavedCheckmark] = useState<boolean>(false);
  const savedTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [isGuestSheetOpen, setIsGuestSheetOpen] = useState<boolean>(false);
  const [starterShuffleIdx, setStarterShuffleIdx] = useState<number>(0);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    isLocallySaved: boolean;
  } | null>(null);

  const isMobileViewport = useSyncExternalStore(
    (onStoreChange) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {};
      }
      const mediaQuery = window.matchMedia('(max-width: 767px)');
      mediaQuery.addEventListener('change', onStoreChange);
      return () => mediaQuery.removeEventListener('change', onStoreChange);
    },
    () =>
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(max-width: 767px)').matches
        : false,
    () => false
  );

  const shortcutHint = useSyncExternalStore<'⌘K' | 'Ctrl+K'>(
    () => () => {},
    () => {
      if (typeof navigator === 'undefined') return '⌘K';
      const isApplePlatform = /Mac|iPhone|iPad|iPod/i.test(
        navigator.platform || navigator.userAgent || ''
      );
      return isApplePlatform ? '⌘K' : 'Ctrl+K';
    },
    () => '⌘K'
  );

  const isMountedRef = useRef<boolean>(true);
  const lastFailedSyncRef = useRef<FailedSyncTarget | null>(null);
  const copiedTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      abortReflectStream();
    };
  }, [abortReflectStream]);

  const setSaveStatus = useCallback((status: 'saved' | 'saving' | 'error') => {
    if (!isMountedRef.current) return;
    setRawSaveStatus(status);
    if (status === 'saved') {
      setShowSavedCheckmark(true);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setShowSavedCheckmark(false);
        }
      }, 2000);
    } else {
      setShowSavedCheckmark(false);
    }
  }, []);

  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [copyStatusAnnouncement, setCopyStatusAnnouncement] = useState<string>('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [showGuestAccountPrompt, setShowGuestAccountPrompt] = useState(false);
  const [guestPromptMessage, setGuestPromptMessage] = useState<string | undefined>(undefined);
  const [saveToastMessage, setSaveToastMessage] = useState<string | null>(null);
  const [isRetryingSave, setIsRetryingSave] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isTonePopUpOpen, setIsTonePopUpOpen] = useState(false);

  const { preferences, updatePreferences: handleUpdatePreferences } = usePreferences({
    onSyncError: (_err, failedPrefs) => {
      lastFailedSyncRef.current = { type: 'savePreferences', preferences: failedPrefs };
      if (isMountedRef.current) {
        setErrorBanner({
          message: 'Could not sync your tone preferences to the cloud yet.',
          isLocallySaved: true,
        });
        setSaveStatus('error');
      }
    },
  });
  const [isPersonalitySettingsOpen, setIsPersonalitySettingsOpen] = useState(false);
  const [isVaultSecurityOpen, setIsVaultSecurityOpen] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const toneTriggerRef = useRef<HTMLButtonElement>(null);
  const toneMenuRef = useRef<HTMLDivElement>(null);
  const vaultSecurityTriggerRef = useRef<HTMLButtonElement>(null);
  const vaultSecurityReturnFocusRef = useRef<'sidebar' | 'mobile-overflow'>('sidebar');
  const pendingSyncEntryRef = useRef<JournalEntry | null>(null);
  const realtimeEntriesRef = useRef<JournalEntry[]>([]);
  const olderEntriesRef = useRef<JournalEntry[]>([]);
  const hasLoadedOlderPagesRef = useRef<boolean>(false);
  const activeUserIdRef = useRef<string | null>(null);
  const entriesRef = useRef<JournalEntry[]>(entries);
  const guestEntryRef = useRef<JournalEntry | null>(guestEntry);
  const checkInTargetEntryRef = useRef<JournalEntry | null>(checkInTargetEntry);
  const migratingGuestKeyRef = useRef<string | null>(null);

  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  useEffect(() => {
    guestEntryRef.current = guestEntry;
  }, [guestEntry]);

  useEffect(() => {
    checkInTargetEntryRef.current = checkInTargetEntry;
  }, [checkInTargetEntry]);

  // Focus active tone radio option when tone menu opens
  useEffect(() => {
    if (!isTonePopUpOpen) return;
    const frameId = requestAnimationFrame(() => {
      const activeItem = toneMenuRef.current?.querySelector<HTMLElement>(
        '[role="menuitemradio"][aria-checked="true"]'
      );
      const firstItem = toneMenuRef.current?.querySelector<HTMLElement>(
        '[role="menuitemradio"], [role="menuitem"]'
      );
      (activeItem || firstItem)?.focus();
    });
    return () => cancelAnimationFrame(frameId);
  }, [isTonePopUpOpen]);

  const closeToneMenuAndRestoreFocus = useCallback(() => {
    setIsTonePopUpOpen(false);
    requestAnimationFrame(() => {
      toneTriggerRef.current?.focus();
    });
  }, []);

  const handleToneMenuKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const items = Array.from(
        toneMenuRef.current?.querySelectorAll<HTMLElement>(
          '[role="menuitem"], [role="menuitemradio"]'
        ) ?? []
      );
      if (items.length === 0) return;

      const currentIndex = items.indexOf(document.activeElement as HTMLElement);

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
        items[nextIdx]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx =
          currentIndex <= 0 ? items.length - 1 : (currentIndex - 1) % items.length;
        items[prevIdx]?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1]?.focus();
      } else if (e.key === 'Tab') {
        setIsTonePopUpOpen(false);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeToneMenuAndRestoreFocus();
      }
    },
    [closeToneMenuAndRestoreFocus]
  );

  const { scheduleSync, flushPendingSync, cancelPendingSync } = useAutoSync(async () => {
    if (!user || isGuest || !pendingSyncEntryRef.current) return;

    const entryToSave = pendingSyncEntryRef.current;
    if (isMountedRef.current) {
      setSaveStatus('saving');
    }
    try {
      await saveJournalEntry(user.uid, entryToSave);
      if (pendingSyncEntryRef.current === entryToSave) {
        pendingSyncEntryRef.current = null;
      }
      if (
        lastFailedSyncRef.current?.type === 'save' &&
        lastFailedSyncRef.current.entry.id === entryToSave.id
      ) {
        lastFailedSyncRef.current = null;
      }
      if (isMountedRef.current) {
        setSaveStatus('saved');
        setErrorBanner(null);
      }
    } catch {
      lastFailedSyncRef.current = { type: 'save', entry: entryToSave };
      if (isMountedRef.current) {
        setErrorBanner({
          message: 'Could not sync your changes to the cloud.',
          isLocallySaved: true,
        });
        setSaveStatus('error');
      }
    }
  }, 1000);

  // Unload protection
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (pendingSyncEntryRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const handleSelectStarter = (starter: string) => {
    setPromptInput(starter);
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.setSelectionRange(starter.length, starter.length);
    }
  };

  useEffect(() => {
    if (!user) return;
    if (isGuest) {
      const savedDraft = loadGuestDraft(user.uid);
      if (savedDraft) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setGuestEntry(savedDraft);
        setEntries([savedDraft]);
        setSelectedEntryId(savedDraft.id);
        setCurrentLocation(savedDraft.location);
      } else {
        const timestamp = getCurrentTimestamp();
        const newId = generateUniqueId('entry');
        const newEntry: JournalEntry = {
          id: newId,
          userId: user.uid,
          title: '',
          initialThought: '',
          mood: 'thoughtful',
          tags: [],
          messages: [],
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        setGuestEntry(newEntry);
        setEntries([newEntry]);
        setSelectedEntryId(newId);
        setCurrentLocation(undefined);
      }
      return;
    }

    const guestId =
      typeof window !== 'undefined' ? localStorage.getItem(GUEST_ID_STORAGE_KEY) : null;
    const migrationKey = `${guestId ?? 'memory'}:${user.uid}`;
    if (migratingGuestKeyRef.current !== migrationKey) {
      migratingGuestKeyRef.current = migrationKey;
      const rawFallback = guestEntryRef.current;
      const unsavedGuestDraft = rawFallback
        ? (draftsByEntryIdRef.current[rawFallback.id] || '').trim()
        : '';
      const fallbackWithDraft: JournalEntry | null =
        rawFallback && unsavedGuestDraft
          ? {
              ...rawFallback,
              initialThought: rawFallback.initialThought || unsavedGuestDraft,
              updatedAt: getCurrentTimestamp(),
            }
          : rawFallback;

      void (async () => {
        try {
          const result = await migrateGuestDraftToUser(user.uid, {
            guestId,
            fallbackEntry: fallbackWithDraft,
          });
          if (result.migrated) {
            if (rawFallback) {
              setDraftsByEntryId((prev) => {
                if (!(rawFallback.id in prev)) return prev;
                const next = { ...prev };
                delete next[rawFallback.id];
                return next;
              });
            }
            setGuestEntry(null);
            if (lastFailedSyncRef.current?.type === 'migrateGuest') {
              lastFailedSyncRef.current = null;
            }
            setSaveToastMessage('✓ Guest reflection migrated securely');
          } else if (guestEntryRef.current) {
            setGuestEntry(null);
          }
        } catch (e) {
          console.error('Failed to migrate guest entry:', e);
          lastFailedSyncRef.current = {
            type: 'migrateGuest',
            guestId,
            fallbackEntry: fallbackWithDraft,
          };
          setErrorBanner({
            message:
              'Could not move your guest reflection to your account yet. Your draft is still saved locally on this device.',
            isLocallySaved: true,
          });
          setSaveStatus('error');
        } finally {
          if (migratingGuestKeyRef.current === migrationKey) {
            migratingGuestKeyRef.current = null;
          }
        }
      })();
    }

    activeUserIdRef.current = user.uid;
    realtimeEntriesRef.current = [];
    olderEntriesRef.current = [];
    hasLoadedOlderPagesRef.current = false;

    const unsubscribe = subscribeToUserEntries(
      user.uid,
      (userEntries, meta) => {
        realtimeEntriesRef.current = userEntries;

        // If an older loaded entry was edited and promoted into the realtime window,
        // prune its older copy so only the latest realtime version remains.
        if (olderEntriesRef.current.length > 0) {
          const realtimeIds = new Set(userEntries.map((e) => e.id));
          olderEntriesRef.current = olderEntriesRef.current.filter((e) => !realtimeIds.has(e.id));
        }

        if (!hasLoadedOlderPagesRef.current) {
          setOlderCursor(meta?.lastVisible ?? null);
          setHasMoreEntries(Boolean(meta?.hasMore));
        }

        const merged = mergeJournalEntries(
          realtimeEntriesRef.current,
          olderEntriesRef.current,
          pendingSyncEntryRef.current
        );
        setEntries(merged);
        setSelectedEntryId((prev) =>
          prev && merged.some((e) => e.id === prev) ? prev : merged[0]?.id || null
        );
      },
      () => {
        setErrorBanner({
          message: 'Could not connect to cloud sync right now.',
          isLocallySaved: true,
        });
        setSaveStatus('error');
      },
      { pageSize: DEFAULT_ENTRIES_PAGE_SIZE }
    );

    return () => {
      unsubscribe();
      realtimeEntriesRef.current = [];
      olderEntriesRef.current = [];
      hasLoadedOlderPagesRef.current = false;
    };
  }, [user, isGuest, setSaveStatus]);

  const handleLoadOlderEntries = async () => {
    if (!user || isGuest || isLoadingOlder || !hasMoreEntries || !olderCursor) return;

    const targetUid = user.uid;
    setIsLoadingOlder(true);
    setLoadOlderError(null);
    try {
      const page = await fetchOlderUserEntries(
        targetUid,
        olderCursor,
        DEFAULT_ENTRIES_PAGE_SIZE
      );
      if (activeUserIdRef.current !== targetUid) return;

      hasLoadedOlderPagesRef.current = true;
      olderEntriesRef.current = mergeJournalEntries(
        olderEntriesRef.current,
        page.entries
      );
      setOlderCursor(page.lastVisible);
      setHasMoreEntries(page.hasMore);

      const merged = mergeJournalEntries(
        realtimeEntriesRef.current,
        olderEntriesRef.current,
        pendingSyncEntryRef.current
      );
      setEntries(merged);
    } catch (err: unknown) {
      if (activeUserIdRef.current !== targetUid) return;
      console.error('Failed to load older reflections:', err);
      setLoadOlderError('Could not load older reflections. Please try again.');
    } finally {
      if (activeUserIdRef.current === targetUid) {
        setIsLoadingOlder(false);
      }
    }
  };

  const activeEntry = useMemo(
    () => entries.find((e) => e.id === selectedEntryId) || null,
    [entries, selectedEntryId]
  );

  const effectiveLocation = currentLocation !== undefined ? currentLocation : activeEntry?.location;

  const handleSelectEntry = useCallback(
    (entry: JournalEntry) => {
      setSelectedEntryId(entry.id);
      setCurrentLocation(entry.location);
      if (typeof window !== 'undefined' && window.innerWidth < 768) onCloseSidebar();
    },
    [onCloseSidebar]
  );

  const handleLocationChange = (loc: string | null) => {
    const nextLoc = loc || undefined;
    setCurrentLocation(nextLoc);
    handleUpdateMetadata({ location: nextLoc });
  };

  // Split word counts into memoized historical base + lightweight draft count
  const baseWordCount = useMemo(() => {
    const messagesText = (activeEntry?.messages || []).map((m) => m.content).join(' ');
    const baseCombined = [activeEntry?.initialThought || '', messagesText]
      .filter(Boolean)
      .join(' ');
    return computeTextCounts(baseCombined);
  }, [activeEntry?.initialThought, activeEntry?.messages]);

  const draftWordCount = useMemo(() => computeTextCounts(promptInput), [promptInput]);

  const editorWordCount = useMemo(
    () => combineWordCounts(baseWordCount, draftWordCount),
    [baseWordCount, draftWordCount]
  );

  const displayedMessages = useMemo(() => {
    const base = activeEntry?.messages || [];
    if (streamingMessage && activeEntry && streamingMessage.entryId === activeEntry.id) {
      return [...base, streamingMessage.message];
    }
    return base;
  }, [activeEntry, streamingMessage]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [displayedMessages.length, isGenerating, streamingMessage?.message.content]);

  const handleCreateNewEntry = async () => {
    if (!user) return;
    setCurrentLocation(undefined);
    if (isGuest) {
      if (guestEntry && guestEntry.messages.length > 0) {
        setGuestPromptMessage(
          'Guest session limit reached (1/1 entry). Create an account to unlock unlimited, encrypted journaling.'
        );
        setShowGuestAccountPrompt(true);
        return;
      }
      if (!guestEntry) {
        const timestamp = getCurrentTimestamp();
        const newId = generateUniqueId('entry');
        const newEntry: JournalEntry = {
          id: newId,
          userId: user.uid,
          title: '',
          initialThought: '',
          mood: 'thoughtful',
          tags: [],
          messages: [],
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        setGuestEntry(newEntry);
        setEntries([newEntry]);
        setSelectedEntryId(newId);
      } else {
        setSelectedEntryId(guestEntry.id);
      }
      if (typeof window !== 'undefined' && window.innerWidth < 768) onCloseSidebar();
      return;
    }

    const timestamp = getCurrentTimestamp();
    const newId = generateUniqueId('entry');
    const newEntry: JournalEntry = JSON.parse(
      JSON.stringify(
        sanitizePayload({
          id: newId,
          userId: user.uid,
          title: '',
          initialThought: '',
          mood: 'thoughtful',
          tags: [],
          messages: [],
          createdAt: timestamp,
          updatedAt: timestamp,
        })
      )
    );

    setSaveStatus('saving');
    try {
      await saveJournalEntry(user.uid, newEntry);
      if (
        lastFailedSyncRef.current?.type === 'save' &&
        lastFailedSyncRef.current.entry.id === newId
      ) {
        lastFailedSyncRef.current = null;
      }
      setSelectedEntryId(newId);
      setSaveStatus('saved');
      setErrorBanner(null);
      if (typeof window !== 'undefined' && window.innerWidth < 768) onCloseSidebar();
    } catch {
      pendingSyncEntryRef.current = newEntry;
      lastFailedSyncRef.current = { type: 'save', entry: newEntry };
      setEntries((prev) => [newEntry, ...prev.filter((e) => e.id !== newId)]);
      setSelectedEntryId(newId);
      setErrorBanner({
        message: 'Could not sync your new reflection to the cloud yet.',
        isLocallySaved: true,
      });
      setSaveStatus('error');
    }
  };

  const handleUpdateMetadata = async (updates: Partial<JournalEntry>) => {
    if (!user || !activeEntry) return;
    // Shallow spread preserves activeEntry.messages reference so Markdown bubbles skip re-rendering
    const updated: JournalEntry = {
      ...activeEntry,
      ...updates,
      updatedAt: getCurrentTimestamp(),
    };

    setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));

    if (isGuest) {
      setGuestEntry(updated);
      if (typeof updates.isFinalized === 'boolean') {
        await saveJournalEntry(user.uid, updated);
        setSaveStatus('saved');
        setSaveToastMessage(
          updates.isFinalized ? '✓ Reflection saved securely' : 'Reflection unlocked for editing'
        );
      } else {
        void saveJournalEntry(user.uid, updated);
      }
      return;
    }

    if (typeof updates.isFinalized === 'boolean') {
      cancelPendingSync();
      pendingSyncEntryRef.current = updated;
      setSaveStatus('saving');
      try {
        await saveJournalEntry(user.uid, updated);
        if (pendingSyncEntryRef.current === updated) {
          pendingSyncEntryRef.current = null;
        }
        if (
          lastFailedSyncRef.current?.type === 'save' &&
          lastFailedSyncRef.current.entry.id === updated.id
        ) {
          lastFailedSyncRef.current = null;
        }
        if (isMountedRef.current) {
          setSaveStatus('saved');
          setErrorBanner(null);
          setSaveToastMessage(
            updates.isFinalized ? '✓ Reflection saved securely' : 'Reflection unlocked for editing'
          );
        }
      } catch {
        lastFailedSyncRef.current = { type: 'save', entry: updated };
        if (isMountedRef.current) {
          setErrorBanner({
            message: 'Could not save your reflection to the cloud.',
            isLocallySaved: true,
          });
          setSaveStatus('error');
        }
      }
      return;
    }

    pendingSyncEntryRef.current = updated;
    scheduleSync();
  };

  const handleSaveAndFinish = async () => {
    if (!activeEntry) return;
    cancelPendingSync();

    const finalizedTimestamp = getCurrentTimestamp();
    const unsavedDraft = promptInput.trim();
    const nextMessages = unsavedDraft
      ? [
          ...(activeEntry.messages || []),
          {
            id: generateUniqueId('msg_user'),
            role: 'user' as const,
            content: unsavedDraft,
            timestamp: finalizedTimestamp,
            mode: 'general' as const,
          },
        ]
      : activeEntry.messages;

    const finalizedEntry: JournalEntry = JSON.parse(
      JSON.stringify(
        sanitizePayload({
          ...activeEntry,
          initialThought: activeEntry.initialThought || unsavedDraft,
          messages: nextMessages,
          location: effectiveLocation,
          isFinalized: true,
          updatedAt: finalizedTimestamp,
        })
      )
    );

    if (unsavedDraft) {
      setDraftsByEntryId((prev) => {
        if (!(activeEntry.id in prev)) return prev;
        const next = { ...prev };
        delete next[activeEntry.id];
        return next;
      });
    }

    // Optimistically commit reflection data locally prepended at index 0
    setEntries((prev) => [finalizedEntry, ...prev.filter((e) => e.id !== finalizedEntry.id)]);
    if (isGuest) {
      setGuestEntry(finalizedEntry);
    } else {
      pendingSyncEntryRef.current = finalizedEntry;
    }

    setSaveStatus('saving');
    try {
      if (user) {
        await saveJournalEntry(user.uid, finalizedEntry);
      }
      if (pendingSyncEntryRef.current === finalizedEntry) {
        pendingSyncEntryRef.current = null;
      }
      if (
        lastFailedSyncRef.current?.type === 'save' &&
        lastFailedSyncRef.current.entry.id === finalizedEntry.id
      ) {
        lastFailedSyncRef.current = null;
      }
      if (isMountedRef.current) {
        setSaveStatus('saved');
        setErrorBanner(null);
        // Gate confirmation toast and navigation on cloud write success
        setSaveToastMessage('✓ Reflection saved securely');
        setSelectedEntryId(null);

        if (isGuest) {
          setGuestPromptMessage(undefined);
          setShowGuestAccountPrompt(true);
        }
      }
    } catch {
      if (!isGuest) {
        pendingSyncEntryRef.current = finalizedEntry;
        lastFailedSyncRef.current = { type: 'save', entry: finalizedEntry };
      }
      if (isMountedRef.current) {
        setErrorBanner({
          message: 'Could not save your reflection to the cloud.',
          isLocallySaved: true,
        });
        setSaveStatus('error');
      }
    }
  };

  const handleSaveAndFinishRef = useRef(handleSaveAndFinish);
  const flushPendingSyncRef = useRef(flushPendingSync);
  const openSearchRef = useRef(() => {
    if (isMobileViewport && !sidebarOpen && onToggleSidebar) {
      onToggleSidebar();
      setTimeout(() => searchInputRef.current?.focus(), 60);
    } else {
      searchInputRef.current?.focus();
    }
  });

  useEffect(() => {
    handleSaveAndFinishRef.current = handleSaveAndFinish;
    flushPendingSyncRef.current = flushPendingSync;
    openSearchRef.current = () => {
      if (isMobileViewport && !sidebarOpen && onToggleSidebar) {
        onToggleSidebar();
        setTimeout(() => searchInputRef.current?.focus(), 60);
      } else {
        searchInputRef.current?.focus();
      }
    };
  });

  // Keyboard accelerators (adaptive-pwa)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Mod+Enter (Cmd+Enter / Ctrl+Enter): Save & Finish
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSaveAndFinishRef.current();
        return;
      }

      // Mod+S: Manual trigger save/sync
      if ((e.metaKey || e.ctrlKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        flushPendingSyncRef.current();
        return;
      }

      // Mod+K: Focus reflection search / switcher
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        openSearchRef.current();
        return;
      }

      // Escape: Close non-modal tone popover (modals handle Escape via ModalDialog)
      if (e.key === 'Escape' && isTonePopUpOpen) {
        closeToneMenuAndRestoreFocus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isTonePopUpOpen, closeToneMenuAndRestoreFocus]);

  const handleRetrySave = async () => {
    if (isRetryingSave || !user) return;
    const target = resolveRetrySyncTarget(
      lastFailedSyncRef.current,
      pendingSyncEntryRef.current,
      activeEntry
    );
    if (!target) return;

    setIsRetryingSave(true);
    setSaveStatus('saving');
    try {
      if (target.type === 'migrateGuest') {
        const result = await migrateGuestDraftToUser(user.uid, {
          guestId: target.guestId,
          fallbackEntry: target.fallbackEntry,
        });
        lastFailedSyncRef.current = null;
        if (isMountedRef.current) {
          setGuestEntry(null);
          setSaveStatus('saved');
          setErrorBanner(null);
          setSaveToastMessage(
            result.migrated
              ? '✓ Guest reflection migrated securely'
              : 'Reflection synced successfully'
          );
        }
      } else if (target.type === 'delete') {
        await deleteJournalEntry(user.uid, target.entryId);
        realtimeEntriesRef.current = realtimeEntriesRef.current.filter((e) => e.id !== target.entryId);
        olderEntriesRef.current = olderEntriesRef.current.filter((e) => e.id !== target.entryId);
        const remaining = mergeJournalEntries(
          realtimeEntriesRef.current,
          olderEntriesRef.current,
          pendingSyncEntryRef.current
        );
        lastFailedSyncRef.current = null;
        if (isMountedRef.current) {
          setEntries(remaining);
          if (selectedEntryId === target.entryId) {
            setSelectedEntryId(remaining[0]?.id || null);
          }
          setSaveStatus('saved');
          setErrorBanner(null);
          setSaveToastMessage('Reflection deleted from cloud');
        }
      } else if (target.type === 'savePreferences') {
        await saveUserPreferences(user.uid, target.preferences);
        lastFailedSyncRef.current = null;
        if (isMountedRef.current) {
          setSaveStatus('saved');
          setErrorBanner(null);
          setSaveToastMessage('Preferences synced successfully');
        }
      } else {
        const cleanEntry: JournalEntry = JSON.parse(JSON.stringify(sanitizePayload(target.entry)));
        if (isGuest) {
          setGuestEntry(cleanEntry);
          setEntries((prev) => prev.map((e) => (e.id === cleanEntry.id ? cleanEntry : e)));
          await saveJournalEntry(user.uid, cleanEntry);
        } else {
          await saveJournalEntry(user.uid, cleanEntry);
          if (pendingSyncEntryRef.current?.id === cleanEntry.id) {
            pendingSyncEntryRef.current = null;
          }
        }
        lastFailedSyncRef.current = null;
        if (isMountedRef.current) {
          setSaveStatus('saved');
          setErrorBanner(null);
          setSaveToastMessage('Reflection synced successfully');
        }
      }
    } catch {
      if (isMountedRef.current) {
        setSaveStatus('error');
        setErrorBanner({
          message: 'Could not sync your changes to the cloud yet.',
          isLocallySaved: true,
        });
      }
    } finally {
      if (isMountedRef.current) {
        setIsRetryingSave(false);
      }
    }
  };

  const handleSendPrompt = async (
    customPrompt?: string,
    mode: 'general' | 'reflect' | 'summarize' | 'action_items' | 'reframe' = 'reflect'
  ) => {
    flushPendingSync();
    const textToSend = (customPrompt || promptInput).trim();
    if (!textToSend || !user || !activeEntry || isGenerating) return;

    const userTimestamp = getCurrentTimestamp();
    const userMessage: ChatMessage = {
      id: generateUniqueId('msg_user'),
      role: 'user',
      content: textToSend,
      timestamp: userTimestamp,
      mode,
    };

    const priorMessages = activeEntry.messages || [];
    const boundedPriorHistory = priorMessages.slice(-MAX_REFLECT_HISTORY_MESSAGES);
    const updatedMessages = [...priorMessages, userMessage];
    const updatedEntry: JournalEntry = JSON.parse(
      JSON.stringify(
        sanitizePayload({
          ...activeEntry,
          location: effectiveLocation,
          initialThought: activeEntry.initialThought || textToSend,
          messages: updatedMessages,
          updatedAt: userTimestamp,
        })
      )
    );

    setPromptInput('');
    setIsGenerating(true);
    setSaveStatus('saving');
    let latestEntryForRetry: JournalEntry = updatedEntry;

    // Optimistic state update and non-blocking background persistence so /api/gemini/reflect starts immediately
    let initialSaveError: unknown = null;
    if (isGuest) {
      setGuestEntry(updatedEntry);
      setEntries([updatedEntry]);
    } else {
      pendingSyncEntryRef.current = updatedEntry;
      setEntries((prev) => prev.map((e) => (e.id === updatedEntry.id ? updatedEntry : e)));
    }

    const initialSavePromise = saveJournalEntry(user.uid, updatedEntry).catch((err: unknown) => {
      initialSaveError = err;
    });

    try {
      const aiTimestamp = getCurrentTimestamp();
      const assistantMessageId = generateUniqueId('msg_ai');

      const streamResult = await startReflectStream({
        payload: {
          prompt: textToSend,
          mode,
          title: activeEntry.title,
          mood: activeEntry.mood,
          locality: effectiveLocation || undefined,
          history: boundedPriorHistory,
          personality: preferences.personality,
          customToneDirective: preferences.customToneDirective,
        },
        timeoutMs: 30000,
        phaseDelayMs: 0,
        onChunk: (accumulatedText) => {
          if (!isMountedRef.current) return;
          setStreamingMessage({
            entryId: activeEntry.id,
            message: {
              id: assistantMessageId,
              role: 'assistant',
              content: accumulatedText,
              timestamp: aiTimestamp,
              mode,
            },
          });
        },
      });

      // Wait for initial user-turn save to settle so Firestore writes never arrive out of order
      await initialSavePromise;

      if (streamResult.status === 'aborted') {
        setStreamingMessage(null);
        return;
      }

      if (streamResult.status === 'error') {
        setStreamingMessage(null);
        if (!isGuest && initialSaveError instanceof CloudSyncError) {
          pendingSyncEntryRef.current = updatedEntry;
          lastFailedSyncRef.current = { type: 'save', entry: updatedEntry };
        }
        setErrorBanner({
          message:
            streamResult.error?.message ||
            'Frankly could not respond right now. Your message is preserved — please try again.',
          isLocallySaved: false,
        });
        setSaveStatus('error');
        return;
      }

      const fullText = streamResult.text;
      const assistantMessage: ChatMessage = {
        id: assistantMessageId,
        role: 'assistant',
        content: fullText || 'Unable to generate reflection.',
        timestamp: aiTimestamp,
        mode,
      };

      const finalEntry: JournalEntry = sanitizePayload({
        ...updatedEntry,
        messages: [...updatedMessages, assistantMessage],
        summary: mode === 'summarize' ? fullText || updatedEntry.summary : updatedEntry.summary,
        updatedAt: aiTimestamp,
      });

      latestEntryForRetry = finalEntry;
      setStreamingMessage(null);

      if (isGuest) {
        setGuestEntry(finalEntry);
        setEntries([finalEntry]);
        await saveJournalEntry(user.uid, finalEntry);
      } else {
        pendingSyncEntryRef.current = finalEntry;
        setEntries((prev) => prev.map((e) => (e.id === finalEntry.id ? finalEntry : e)));
        await saveJournalEntry(user.uid, finalEntry);
        if (pendingSyncEntryRef.current === finalEntry) {
          pendingSyncEntryRef.current = null;
        }
      }

      lastFailedSyncRef.current = null;
      setSaveStatus('saved');
      setErrorBanner(null);
    } catch (err: unknown) {
      setStreamingMessage(null);
      const isCloudSyncErr = err instanceof CloudSyncError;
      if (!isGuest && isCloudSyncErr) {
        pendingSyncEntryRef.current = latestEntryForRetry;
        lastFailedSyncRef.current = { type: 'save', entry: latestEntryForRetry };
      }
      setErrorBanner({
        message: isCloudSyncErr
          ? 'Could not sync your reflection to the cloud yet.'
          : 'Could not complete your reflection right now. Please try again.',
        isLocallySaved: isCloudSyncErr,
      });
      setSaveStatus('error');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDeleteEntry = async (entryId: string) => {
    if (!user) return;

    if (isGuest) {
      await deleteJournalEntry(user.uid, entryId);
      setGuestEntry(null);
      setEntries([]);
      setSelectedEntryId(null);
      setDeleteConfirmId(null);
      return;
    }

    try {
      if (pendingSyncEntryRef.current?.id === entryId) {
        pendingSyncEntryRef.current = null;
      }
      await deleteJournalEntry(user.uid, entryId);
      realtimeEntriesRef.current = realtimeEntriesRef.current.filter((e) => e.id !== entryId);
      olderEntriesRef.current = olderEntriesRef.current.filter((e) => e.id !== entryId);
      const remaining = mergeJournalEntries(
        realtimeEntriesRef.current,
        olderEntriesRef.current,
        pendingSyncEntryRef.current
      );
      setEntries(remaining);
      setDeleteConfirmId(null);
      if (
        lastFailedSyncRef.current?.type === 'delete' &&
        lastFailedSyncRef.current.entryId === entryId
      ) {
        lastFailedSyncRef.current = null;
      }
      setSaveStatus('saved');
      setErrorBanner(null);
      if (selectedEntryId === entryId) {
        setSelectedEntryId(remaining[0]?.id || null);
      }
    } catch {
      lastFailedSyncRef.current = { type: 'delete', entryId };
      setDeleteConfirmId(null);
      setErrorBanner({
        message: 'Could not delete your reflection from the cloud yet.',
        isLocallySaved: true,
      });
      setSaveStatus('error');
    }
  };

  const handleExportMarkdown = () => {
    if (!activeEntry) return;
    if (isGuest) {
      setGuestPromptMessage(undefined);
      setShowGuestAccountPrompt(true);
    }
    const locHeader = effectiveLocation ? `\n**Location:** ${effectiveLocation}` : '';
    let md = `# ${activeEntry.title || 'Untitled Reflection'}\n\n**Date:** ${formatDateTime(activeEntry.createdAt)}\n**Mood:** ${activeEntry.mood}${locHeader}\n\n## Journal Dialogue\n\n`;
    activeEntry.messages.forEach((msg) => {
      md += msg.role === 'user'
        ? `### 👤 Entry Note (${formatTimeOnly(msg.timestamp)})\n${msg.content}\n\n`
        : `### ✍️ WriteFrankly [${msg.mode || 'Inquiry'}]\n${msg.content}\n\n`;
    });

    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeEntry.title || 'reflection').replace(/[^a-z0-9]/gi, '_').toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyExportText = async () => {
    if (!activeEntry) return;
    if (isGuest) {
      setGuestPromptMessage(undefined);
      setShowGuestAccountPrompt(true);
    }
    const locHeader = effectiveLocation ? `\n**Location:** ${effectiveLocation}` : '';
    let md = `# ${activeEntry.title || 'Untitled Reflection'}\n\n**Date:** ${formatDateTime(activeEntry.createdAt)}\n**Mood:** ${activeEntry.mood}${locHeader}\n\n## Journal Dialogue\n\n`;
    activeEntry.messages.forEach((msg) => {
      md += msg.role === 'user'
        ? `### 👤 Entry Note (${formatTimeOnly(msg.timestamp)})\n${msg.content}\n\n`
        : `### ✍️ WriteFrankly [${msg.mode || 'Inquiry'}]\n${msg.content}\n\n`;
    });

    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(md);
      setSaveToastMessage('Entry copied to clipboard');
    } catch {
      setErrorBanner({
        message: 'Could not copy to clipboard. Please check browser clipboard permissions.',
        isLocallySaved: false,
      });
    }
  };

  const handleCopyMessage = useCallback((id: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedMessageId(id);
    setCopyStatusAnnouncement('Message copied to clipboard');
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      setCopiedMessageId(null);
      setCopyStatusAnnouncement('');
    }, 2000);
  }, []);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return entries.filter((entry) => {
      const matchesSearch =
        !q ||
        entry.title.toLowerCase().includes(q) ||
        entry.initialThought.toLowerCase().includes(q) ||
        entry.messages.some((m) => m.content.toLowerCase().includes(q));
      return matchesSearch && (selectedMoodFilter === 'all' || entry.mood === selectedMoodFilter);
    });
  }, [entries, searchQuery, selectedMoodFilter]);

  const renderSidebarContent = () => (
    <>
      <div className="px-3 py-1.5 border-b border-zinc-200/50 flex items-center justify-between">
        <div className="flex items-center space-x-2">
          {onToggleSidebar ? (
            <button
              id="mobile-sidebar-toggle-btn"
              type="button"
              onClick={onToggleSidebar}
              aria-label={sidebarOpen ? 'Collapse journal entries' : 'Expand journal entries'}
              aria-expanded={sidebarOpen}
              title={sidebarOpen ? 'Collapse Journal Entries' : 'Expand Journal Entries'}
              className={`min-h-6 min-w-6 w-7 h-7 rounded-lg bg-zinc-900 hover:bg-zinc-800 active:bg-black flex items-center justify-center text-zinc-50 shadow-2xs transition-colors cursor-pointer group ${FOCUS_VISIBLE_RING_CLASSES}`}
            >
              <BookOpen aria-hidden="true" className="w-3.5 h-3.5 text-zinc-100 group-hover:scale-105 transition-transform" />
            </button>
          ) : (
            <div className="w-7 h-7 rounded-lg bg-zinc-900 flex items-center justify-center text-zinc-50 shadow-2xs">
              <BookOpen aria-hidden="true" className="w-3.5 h-3.5 text-zinc-100" />
            </div>
          )}
          <div className="flex items-baseline">
            <span className="font-semibold text-zinc-900 text-xs tracking-tight">WriteFrankly</span>
          </div>
        </div>
        <div className="flex items-center space-x-1.5">
          <button
            id="sidebar-new-entry-btn"
            type="button"
            onClick={handleCreateNewEntry}
            className={`inline-flex items-center space-x-1.5 px-3 py-1.5 min-h-7 rounded-lg bg-zinc-900 hover:bg-zinc-800 active:bg-black text-zinc-50 text-xs font-medium transition-all duration-150 shadow-2xs hover:shadow-xs active:scale-[0.98] cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
            title="Create New Reflection"
          >
            <Plus aria-hidden="true" className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
            <span className="whitespace-nowrap">New Reflection</span>
          </button>
        </div>
      </div>

      <div className="px-3 py-1.5 border-b border-zinc-200/50">
        <FormField
          id="sidebar-search-input"
          label="Search reflections"
          visuallyHidden
          className="relative"
        >
          {({ id }) => (
            <>
              <Search aria-hidden="true" className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                id={id}
                type="text"
                placeholder="Search reflections..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`w-full pl-8 pr-12 py-1.5 rounded-xl bg-zinc-200/60 focus:bg-white border border-transparent focus:border-zinc-300 text-xs text-zinc-900 placeholder:text-zinc-500 transition-all duration-150 ${FOCUS_VISIBLE_RING_CLASSES}`}
              />
              <kbd
                aria-hidden="true"
                className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 bg-white/90 border border-zinc-200/90 rounded-md pointer-events-none select-none absolute right-2 top-1/2 -translate-y-1/2"
              >
                {shortcutHint}
              </kbd>
            </>
          )}
        </FormField>

        <div className="flex items-center gap-2 mt-2 overflow-x-auto pb-0.5 scrollbar-none text-[11px]">
          {[{ value: 'all', label: `All (${entries.length})`, icon: '' }, ...MOODS].map((m) => {
            const active = selectedMoodFilter === m.value;
            return (
              <ToggleButton
                key={m.value}
                id={`filter-mood-${m.value}`}
                pressed={active}
                onClick={() => setSelectedMoodFilter(m.value)}
                className={`min-h-6 px-2.5 py-1 rounded-full border transition-all duration-150 shrink-0 cursor-pointer ${
                  active ? 'bg-zinc-900 text-zinc-50 border-zinc-900 font-medium' : 'bg-white/90 text-zinc-700 border-zinc-200/80 hover:bg-white'
                }`}
              >
                {m.icon && <span aria-hidden="true" className="mr-0.5">{m.icon}</span>}{m.label}
              </ToggleButton>
            );
          })}
        </div>
        {!isGuest && hasMoreEntries && (searchQuery.trim().length > 0 || selectedMoodFilter !== 'all') && (
          <p
            id="partial-archive-search-notice"
            className="mt-1.5 text-[10.5px] text-zinc-600 leading-snug"
            role="status"
            aria-live="polite"
          >
            Searching {entries.length} loaded reflections. Load older reflections below to include earlier entries.
          </p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1.5 min-h-0">
        {filteredEntries.length === 0 ? (
          <div className="text-center py-10 px-4 text-zinc-600">
            <div className="w-9 h-9 mx-auto rounded-full bg-zinc-100 flex items-center justify-center mb-2.5">
              <Compass aria-hidden="true" className="w-4.5 h-4.5 text-zinc-500 stroke-[1.5]" />
            </div>
            <p className="text-xs font-semibold text-zinc-800">No reflections found</p>
            <p className="text-[11px] text-zinc-600 mt-0.5 max-w-[200px] mx-auto">
              {searchQuery ? 'Try a different search term or filter' : 'Your written thoughts and reflections will appear here'}
            </p>
            {!searchQuery && (
              <button
                type="button"
                onClick={handleCreateNewEntry}
                className={`mt-3 px-3 py-1.5 min-h-7 rounded-full bg-zinc-900 text-zinc-50 text-xs font-medium hover:bg-zinc-800 transition-colors inline-flex items-center space-x-1 shadow-2xs cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
              >
                <Plus aria-hidden="true" className="w-3 h-3" />
                <span>Start Reflecting</span>
              </button>
            )}
          </div>
        ) : (
          <ul className="space-y-1.5 list-none m-0 p-0" aria-label="Saved reflections">
            {filteredEntries.map((entry) => (
              <SidebarEntryCard
                key={entry.id}
                entry={entry}
                isSelected={entry.id === selectedEntryId}
                onSelect={handleSelectEntry}
              />
            ))}
          </ul>
        )}

        {!isGuest && hasMoreEntries && (
          <div className="pt-2 pb-1 space-y-1.5">
            {loadOlderError && (
              <p
                id="load-older-reflections-error"
                role="alert"
                className="text-[11px] text-red-700 text-center px-2"
              >
                {loadOlderError}
              </p>
            )}
            <button
              id="load-older-reflections-btn"
              type="button"
              onClick={handleLoadOlderEntries}
              disabled={isLoadingOlder}
              aria-busy={isLoadingOlder}
              className={`w-full py-2 px-3 rounded-xl border border-zinc-200/80 bg-white/80 hover:bg-white text-zinc-700 hover:text-zinc-950 text-xs font-medium transition-all duration-150 shadow-2xs disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer inline-flex items-center justify-center space-x-1.5 ${FOCUS_VISIBLE_RING_CLASSES}`}
            >
              {isLoadingOlder ? (
                <>
                  <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin text-zinc-600" />
                  <span>Loading older reflections...</span>
                </>
              ) : (
                <span>Load older reflections</span>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Left lower side of app UI: User Profile & Controls */}
      <div
        id="sidebar-user-footer"
        className="px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] border-t border-zinc-200/60 bg-zinc-100/60 backdrop-blur-xs shrink-0"
      >
        <div className="mb-1">
          <PWAInstallButton variant="sidebar" />
        </div>

        {user && !isGuest ? (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center space-x-2 min-w-0">
              {user.photoURL ? (
                <div className="relative w-7 h-7 rounded-full overflow-hidden border border-zinc-200/80 shrink-0">
                  <Image
                    src={user.photoURL}
                    alt={user.displayName || 'User'}
                    fill
                    priority
                    sizes="28px"
                    referrerPolicy="no-referrer"
                    className="object-cover"
                  />
                </div>
              ) : (
                <div className="w-7 h-7 rounded-full bg-zinc-200 text-zinc-700 flex items-center justify-center text-[11px] font-medium shrink-0">
                  {(user.displayName || user.email || 'U')[0].toUpperCase()}
                </div>
              )}
              <div className="min-w-0 text-left">
                <p className="text-xs font-medium text-zinc-900 leading-tight truncate">
                  {user.displayName || 'Reflector'}
                </p>
                <p className="text-[10px] text-zinc-600 leading-tight truncate">
                  {user.email}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                ref={vaultSecurityTriggerRef}
                id="vault-security-btn"
                type="button"
                onClick={() => {
                  vaultSecurityReturnFocusRef.current = 'sidebar';
                  flushPendingSync();
                  setIsVaultSecurityOpen(true);
                }}
                title="Vault Security"
                aria-label="Vault Security"
                aria-haspopup="dialog"
                className={`min-h-6 min-w-6 p-1.5 rounded-lg text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 transition-colors shrink-0 cursor-pointer flex items-center justify-center ${FOCUS_VISIBLE_RING_CLASSES}`}
              >
                <ShieldCheck aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
              <button
                id="sign-out-btn"
                type="button"
                onClick={signOutUser}
                title="Sign Out"
                aria-label="Sign Out"
                className={`min-h-6 min-w-6 p-1.5 rounded-lg text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 transition-colors shrink-0 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
              >
                <LogOut aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center space-x-1.5">
              <span aria-hidden="true" className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              <span className="text-xs font-medium text-zinc-700">Guest Mode</span>
            </div>
            <button
              id="sidebar-guest-signin-btn"
              type="button"
              onClick={signInWithGoogle}
              disabled={isSigningIn}
              aria-busy={isSigningIn}
              className={`min-h-6 text-[11px] font-medium text-zinc-900 hover:underline px-2.5 py-1 rounded-md bg-white border border-zinc-200 shadow-2xs cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed disabled:no-underline ${FOCUS_VISIBLE_RING_CLASSES}`}
            >
              {isSigningIn ? 'Signing in...' : 'Sign In'}
            </button>
          </div>
        )}

        <div className="mt-1.5 md:hidden">
          <button
            type="button"
            onClick={onCloseSidebar}
            className={`w-full min-h-8 py-1.5 rounded-xl bg-zinc-200/80 text-zinc-800 text-xs font-medium hover:bg-zinc-200 transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
          >
            Close History
          </button>
        </div>
      </div>
    </>
  );

  return (
    <div className="flex-1 flex overflow-hidden bg-[#fafafa] relative h-[100dvh] min-h-0 overscroll-y-contain">
      {/* Sidebar: accessible mobile left-drawer ModalDialog on <768px, static desktop rail on >=768px */}
      {isMobileViewport ? (
        <ModalDialog
          variant="left-drawer"
          open={sidebarOpen}
          onOpenChange={(open) => {
            if (!open && onCloseSidebar) {
              onCloseSidebar();
            }
          }}
          title="Reflection history"
          description="Browse, search, and switch between your reflections."
          contentId="history-sidebar"
          contentClassName="bg-zinc-50/95 backdrop-blur-xl border-r border-zinc-200/70 flex flex-col h-full pt-[env(safe-area-inset-top)]"
          onCloseAutoFocus={(event) => {
            const fallbackTrigger =
              document.getElementById('mobile-back-to-list-btn') ??
              document.getElementById('empty-mobile-sidebar-toggle-btn');
            if (fallbackTrigger) {
              event.preventDefault();
              fallbackTrigger.focus();
            }
          }}
        >
          {renderSidebarContent()}
        </ModalDialog>
      ) : (
        <aside
          id="history-sidebar"
          aria-label="Reflection history"
          className={
            sidebarOpen
              ? 'w-80 lg:w-[280px] shrink-0 bg-zinc-50/90 backdrop-blur-xl border-r border-zinc-200/70 flex flex-col transition-all duration-200 ease-out min-h-0'
              : 'hidden'
          }
        >
          {renderSidebarContent()}
        </aside>
      )}

      {/* Main Workspace */}
      <main aria-label="Reflection workspace" className="flex-1 flex flex-col overflow-hidden bg-white min-h-0">
        {errorBanner && (
          <SyncErrorBanner
            errorMessage={errorBanner.message}
            onRetry={handleRetrySave}
            isRetrying={isRetryingSave}
            onDismiss={() => setErrorBanner(null)}
            isLocallySaved={errorBanner.isLocallySaved}
          />
        )}

        {activeEntry ? (
          <>
            {/* Mobile Viewport Header (48px / h-12, md:hidden) */}
            <div
              id="reflection-mobile-bar"
              className="min-h-12 px-3 pt-[env(safe-area-inset-top)] bg-white/95 backdrop-blur-xl flex md:hidden items-center justify-between shrink-0 min-w-0 z-10 border-b border-zinc-100"
            >
              <div className="flex items-center space-x-1.5 min-w-0">
                <button
                  id="mobile-back-to-list-btn"
                  type="button"
                  data-alias="mobile-sidebar-toggle-btn"
                  onClick={() => {
                    flushPendingSync();
                    setSelectedEntryId(null);
                    if (onToggleSidebar && !sidebarOpen) {
                      onToggleSidebar();
                    }
                  }}
                  aria-label="Back to reflections feed"
                  className={`w-11 h-11 -ml-1.5 rounded-xl flex items-center justify-center text-zinc-700 hover:text-zinc-900 active:bg-zinc-100 transition-colors shrink-0 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                  title="Back to Reflections"
                >
                  <ArrowLeft aria-hidden="true" className="w-5 h-5" />
                </button>
                {(saveStatus === 'saving' || saveStatus === 'error' || (saveStatus === 'saved' && showSavedCheckmark)) && (
                  <StatusRegion
                    as="span"
                    id="mobile-autosave-indicator"
                    message={saveStatus === 'saved' ? 'Saved' : saveStatus === 'saving' ? 'Saving...' : 'Sync failed'}
                    className="inline-flex shrink-0 items-center transition-opacity duration-300 animate-in fade-in ml-1"
                  >
                    {saveStatus === 'saved' && (
                      <span
                        aria-hidden="true"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-800 text-[11px] font-medium select-none leading-none"
                      >
                        ✓ Saved
                      </span>
                    )}
                    {saveStatus === 'saving' && (
                      <span
                        aria-hidden="true"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200/80 text-amber-800 text-[11px] font-medium select-none leading-none"
                      >
                        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                        <span>Saving...</span>
                      </span>
                    )}
                    {saveStatus === 'error' && (
                      <span
                        aria-hidden="true"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-medium select-none leading-none"
                      >
                        <AlertCircle className="w-3 h-3 text-rose-700 shrink-0" />
                        <span>Sync failed</span>
                      </span>
                    )}
                  </StatusRegion>
                )}
              </div>

              <div className="flex items-center space-x-1.5 shrink-0">
                {isGuest && (
                  <button
                    type="button"
                    id="mobile-guest-mode-trigger-btn"
                    onClick={() => setIsGuestSheetOpen(true)}
                    aria-label="Local Mode Details"
                    title="Local Mode (Tap for details)"
                    className={`min-h-8 min-w-8 p-1.5 rounded-lg text-zinc-600 hover:text-zinc-900 transition-colors cursor-pointer shrink-0 flex items-center justify-center ${FOCUS_VISIBLE_RING_CLASSES}`}
                  >
                    <UserMinus aria-hidden="true" className="w-4 h-4" />
                  </button>
                )}
                <button
                  id="mobile-overflow-menu-btn"
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label="Open reflection options"
                  className={`w-11 h-11 -mr-1.5 rounded-xl flex items-center justify-center text-zinc-700 hover:text-zinc-900 active:bg-zinc-100 transition-colors shrink-0 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                  title="Options"
                >
                  <MoreVertical aria-hidden="true" className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Desktop & Tablet Header (hidden md:flex) */}
            <div
              id="reflection-desktop-bar"
              className="hidden md:flex px-4 sm:px-6 py-2.5 bg-white/80 backdrop-blur-xl flex-col gap-1.5 shrink-0 min-w-0 border-b border-zinc-100"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0 min-w-0">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
                  {onToggleSidebar && !sidebarOpen && (
                    <button
                      id="desktop-sidebar-expand-btn"
                      type="button"
                      data-alias="mobile-sidebar-toggle-btn"
                      onClick={onToggleSidebar}
                      aria-label="Expand journal entries"
                      aria-expanded={false}
                      className={`min-h-7 min-w-7 p-1.5 -ml-1 rounded-lg text-zinc-700 hover:bg-zinc-100/80 active:bg-zinc-200/70 transition-colors shrink-0 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                      title="Expand Journal Entries"
                    >
                      <BookOpen aria-hidden="true" className="w-4 h-4" />
                    </button>
                  )}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <FormField
                      id="entry-mood-select"
                      label="Current Mood"
                      visuallyHidden
                      className="inline-flex items-center shrink-0"
                    >
                      <select
                        id="entry-mood-select"
                        value={activeEntry.mood}
                        onChange={(e) => handleUpdateMetadata({ mood: e.target.value as EntryMood })}
                        className={`h-7 text-xs px-2.5 rounded-full border border-zinc-200/80 bg-zinc-50 text-zinc-800 font-medium hover:bg-zinc-100 shrink-0 cursor-pointer transition-colors ${FOCUS_VISIBLE_RING_CLASSES}`}
                      >
                        {MOODS.map((m) => (
                          <option key={m.value} value={m.value}>{m.icon} {m.label}</option>
                        ))}
                      </select>
                    </FormField>
                    <LocationTag value={effectiveLocation} onChange={handleLocationChange} />
                  </div>
                  {(saveStatus === 'saving' || saveStatus === 'error' || (saveStatus === 'saved' && showSavedCheckmark)) && (
                    <StatusRegion
                      as="span"
                      id="desktop-autosave-indicator"
                      message={saveStatus === 'saved' ? 'Saved' : saveStatus === 'saving' ? 'Saving...' : 'Sync failed'}
                      className="inline-flex shrink-0 items-center transition-opacity duration-300 animate-in fade-in"
                    >
                      {saveStatus === 'saved' && (
                        <span
                          aria-hidden="true"
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-800 text-xs font-medium select-none leading-none"
                          title="Saved"
                        >
                          ✓ Saved
                        </span>
                      )}
                      {saveStatus === 'saving' && (
                        <span
                          aria-hidden="true"
                          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200/80 text-amber-800 text-xs font-medium select-none leading-none"
                          title="Saving..."
                        >
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          <span>Saving...</span>
                        </span>
                      )}
                      {saveStatus === 'error' && (
                        <span
                          aria-hidden="true"
                          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium select-none leading-none"
                          title="Sync failed"
                        >
                          <AlertCircle className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                          <span>Sync failed</span>
                        </span>
                      )}
                    </StatusRegion>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
                  {isGuest && (
                    <button
                      type="button"
                      id="guest-mode-trigger-btn"
                      onClick={() => setIsGuestSheetOpen(true)}
                      className={`w-8 h-8 rounded-lg border border-zinc-200/80 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition-colors flex items-center justify-center shrink-0 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                      title="Local Mode (Tap for details)"
                      aria-label="Local Mode Details"
                    >
                      <UserMinus aria-hidden="true" className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {isGuest ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={handleExportMarkdown}
                        title="Download as Markdown (.md)"
                        aria-label="Download as Markdown (.md)"
                        className={`w-8 h-8 rounded-lg border border-zinc-200/80 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 transition-colors flex items-center justify-center shrink-0 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                      >
                        <Download aria-hidden="true" className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={handleCopyExportText}
                        title="Copy Raw Text to Clipboard"
                        aria-label="Copy Raw Text to Clipboard"
                        className={`w-8 h-8 rounded-lg border border-zinc-200/80 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 transition-colors flex items-center justify-center shrink-0 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                      >
                        <Copy aria-hidden="true" className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      id="export-entry-btn"
                      type="button"
                      onClick={handleExportMarkdown}
                      title="Export reflection as Markdown"
                      aria-label="Export reflection as Markdown"
                      className={`w-8 h-8 rounded-lg border border-zinc-200/80 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 transition-colors flex items-center justify-center shrink-0 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                    >
                      <Download aria-hidden="true" className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {deleteConfirmId === activeEntry.id ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        id="confirm-delete-btn"
                        type="button"
                        onClick={() => handleDeleteEntry(activeEntry.id)}
                        className={`min-h-7 px-2.5 py-1 rounded-full bg-rose-700 hover:bg-rose-800 text-white text-xs font-medium transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmId(null)}
                        className={`min-h-7 px-2.5 py-1 rounded-full bg-zinc-200 text-zinc-800 text-xs font-medium hover:bg-zinc-300 transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      id="delete-entry-btn"
                      type="button"
                      onClick={() => setDeleteConfirmId(activeEntry.id)}
                      title="Delete reflection"
                      aria-label="Delete reflection"
                      className={`w-8 h-8 rounded-lg border border-zinc-200/80 text-zinc-600 hover:text-rose-700 hover:bg-rose-50 hover:border-rose-200 transition-colors flex items-center justify-center shrink-0 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                    >
                      <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Subtle Timestamp Indicator */}
              <div
                id="editor-timestamp-indicator"
                className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-600 font-normal px-1"
              >
                <span id="created-at-indicator" title={formatDateTime(activeEntry.createdAt)}>
                  Created at {formatDateTime(activeEntry.createdAt)}
                </span>
                <span aria-hidden="true">•</span>
                <span id="last-saved-indicator" title={formatDateTime(activeEntry.updatedAt || activeEntry.createdAt)}>
                  Last saved at {formatTimeOnly(activeEntry.updatedAt || activeEntry.createdAt)}
                </span>
              </div>
            </div>

            {isGuest && (
              <GuestModeBanner
                isOpen={isGuestSheetOpen}
                onClose={() => setIsGuestSheetOpen(false)}
                onSignUp={signInWithGoogle}
                isSigningIn={isSigningIn}
              />
            )}

            {/* Focused Single-Canvas Body */}
            <div className="flex-1 flex overflow-hidden min-h-0">
              {/* Center Canvas */}
              <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-white min-h-0">
                {authError && (
                  <AuthErrorBanner
                    error={authError}
                    onRetry={signInWithGoogle}
                    onDismiss={clearError}
                    isSigningIn={isSigningIn}
                    isGuest={isGuest}
                  />
                )}
                <div className="flex-1 overflow-y-auto px-4 sm:px-6 pt-4 pb-4 sm:pb-6 space-y-4 sm:space-y-6 bg-[#fafafa] overscroll-y-contain min-h-0">
                  {/* Canvas Single Editable Title */}
                  <FormField
                    id="entry-title-input"
                    label="Reflection title"
                    visuallyHidden
                    className="max-w-3xl mx-auto pt-2 pb-1"
                  >
                    <input
                      id="entry-title-input"
                      type="text"
                      value={activeEntry.title === 'Untitled Reflection' ? '' : activeEntry.title}
                      onChange={(e) => handleUpdateMetadata({ title: e.target.value })}
                      onBlur={flushPendingSync}
                      placeholder="Untitled Reflection"
                      className={`w-full text-xl sm:text-2xl font-bold tracking-tight text-zinc-900 placeholder:text-zinc-500 placeholder:font-semibold bg-transparent border-none rounded-lg px-1 -mx-1 py-0.5 transition-colors ${FOCUS_VISIBLE_RING_CLASSES}`}
                    />
                  </FormField>

                  {displayedMessages.length === 0 ? (
                    <div className="max-w-2xl mx-auto text-center py-6 sm:py-10 flex flex-col items-center">
                      <div className="w-9 h-9 rounded-2xl bg-zinc-100 border border-zinc-200/80 text-zinc-700 flex items-center justify-center mb-3 shadow-2xs">
                        <BookOpen aria-hidden="true" className="w-4 h-4" />
                      </div>
                      <h1 className="text-base sm:text-lg font-semibold text-zinc-900 tracking-tight">
                        Say what you actually think
                      </h1>

                      {/* Starter prompts 2x2 grid: unmounted as soon as promptInput has text */}
                      {promptInput.trim().length === 0 && (
                        <div className="mt-5 w-full max-w-xl flex flex-col items-center gap-4 px-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                            {getStartersForPersonality(preferences.personality).map((starter, idx) => (
                              <button
                                key={idx}
                                id={`starter-prompt-btn-${idx}`}
                                type="button"
                                onClick={() => handleSelectStarter(starter)}
                                className={`w-full min-h-[44px] px-4 py-3 rounded-2xl bg-white border border-zinc-200/80 hover:border-zinc-400 hover:bg-zinc-50/80 text-zinc-700 hover:text-zinc-950 text-xs sm:text-[13px] text-left whitespace-normal leading-snug transition-all shadow-2xs cursor-pointer flex items-start ${FOCUS_VISIBLE_RING_CLASSES}`}
                              >
                                {starter}
                              </button>
                            ))}
                          </div>

                          <button
                            type="button"
                            id="shuffle-prompt-btn"
                            onClick={() => {
                              const starters = getStartersForPersonality(preferences.personality);
                              const nextIdx = (starterShuffleIdx + 1) % starters.length;
                              setStarterShuffleIdx(nextIdx);
                              handleSelectStarter(starters[nextIdx]);
                            }}
                            className={`inline-flex items-center space-x-1.5 px-4 py-2 min-h-8 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-medium border border-zinc-200/80 transition-colors cursor-pointer shadow-2xs shrink-0 ${FOCUS_VISIBLE_RING_CLASSES}`}
                            title="Shuffle and load starter prompt"
                          >
                            <Sparkles aria-hidden="true" className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>Shuffle Prompt</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="max-w-3xl mx-auto space-y-5">
                      <h1 className="sr-only">WriteFrankly Reflection Workspace</h1>
                      {displayedMessages.map((msg) => (
                        <ChatMessageBubble
                          key={msg.id}
                          msg={msg}
                          isCopied={copiedMessageId === msg.id}
                          onCopy={handleCopyMessage}
                        />
                      ))}

                      <div
                        id="copy-status-live-region"
                        role="status"
                        aria-live="polite"
                        aria-atomic="true"
                        className="sr-only"
                      >
                        {copyStatusAnnouncement}
                      </div>

                      {isGenerating && !(streamingMessage && streamingMessage.entryId === activeEntry.id) && (
                        <StatusRegion
                          id="ai-generating-status"
                          message="WriteFrankly is thinking..."
                          className="flex items-start space-x-2 max-w-[85%]"
                        >
                          <div
                            aria-hidden="true"
                            className="p-3.5 rounded-2xl bg-white border border-zinc-200/80 text-zinc-600 rounded-tl-xs flex items-center space-x-2.5 shadow-2xs"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-zinc-800 animate-spin" />
                            <span className="text-xs font-medium text-zinc-700">Thinking frankly...</span>
                          </div>
                        </StatusRegion>
                      )}
                      <div ref={messagesEndRef} />
                    </div>
                  )}
                </div>

                {/* Input Composer */}
                <div className="px-4 sm:px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white/95 backdrop-blur-xl shrink-0 border-t border-zinc-100">
                  {activeEntry.isFinalized ? (
                    <div className="max-w-3xl mx-auto flex flex-col items-center justify-center py-5 px-4 space-y-3 text-center bg-emerald-50/50 dark:bg-zinc-900/60 rounded-2xl border border-emerald-200/80 dark:border-emerald-800/60">
                      <div className="flex items-center space-x-1.5 text-emerald-800 dark:text-emerald-200 bg-emerald-100/70 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 px-3 py-1 rounded-full text-xs font-medium">
                        <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                        <span>Reflection saved and finished</span>
                      </div>
                      <p className="text-xs text-zinc-700 dark:text-zinc-300 max-w-md leading-relaxed">
                        This journal session has been saved securely. You can continue editing, start a new reflection, view your archive, or debrief with Frankly.
                      </p>
                      <div className="flex items-center space-x-2 text-[11px] text-zinc-600">
                        <span id="finalized-word-count">{editorWordCount.words.toLocaleString()} words</span>
                        <span aria-hidden="true">•</span>
                        <span id="finalized-char-count">{editorWordCount.characters.toLocaleString()} characters</span>
                      </div>
                      <div className="flex items-center pt-1 flex-wrap justify-center gap-2">
                        <button
                          type="button"
                          id="finalized-unlock-entry-btn"
                          onClick={() => handleUpdateMetadata({ isFinalized: false })}
                          className={`min-h-8 px-3.5 py-1.5 rounded-full bg-white hover:bg-zinc-100 text-zinc-900 text-xs font-medium border border-zinc-300 shadow-2xs transition-colors inline-flex items-center space-x-1.5 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                          title="Re-open this reflection to continue writing"
                        >
                          <span>Continue Editing</span>
                        </button>
                        <button
                          type="button"
                          id="finalized-new-entry-btn"
                          onClick={handleCreateNewEntry}
                          className={`min-h-8 px-3.5 py-1.5 rounded-full bg-zinc-900 hover:bg-black text-white text-xs font-medium transition-colors shadow-2xs inline-flex items-center space-x-1.5 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                          title="Start a new reflection"
                        >
                          <Plus aria-hidden="true" className="w-3.5 h-3.5" />
                          <span>New Reflection</span>
                        </button>
                        <button
                          type="button"
                          id="finalized-history-btn"
                          onClick={() => {
                            if (onToggleSidebar) onToggleSidebar();
                          }}
                          className={`min-h-8 px-3.5 py-1.5 rounded-full bg-white hover:bg-zinc-100 text-zinc-800 text-xs font-medium border border-zinc-200/80 shadow-2xs transition-colors inline-flex items-center space-x-1.5 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                          title="View all reflections"
                        >
                          <BookOpen aria-hidden="true" className="w-3.5 h-3.5 text-zinc-600" />
                          <span>My Reflections</span>
                        </button>
                        <button
                          type="button"
                          id="finalized-debrief-btn"
                          onClick={() => {
                            setCheckInTargetEntry(activeEntry);
                            setIsCheckInHubOpen(true);
                          }}
                          className={`min-h-8 px-3.5 py-1.5 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200/80 text-xs font-medium transition-colors inline-flex items-center space-x-1.5 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                          title="Start an AI debrief about this reflection"
                        >
                          <Sparkles aria-hidden="true" className="w-3.5 h-3.5 text-indigo-700" />
                          <span>Debrief with Frankly →</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="max-w-3xl mx-auto flex flex-col space-y-2">
                      {/* Tone Pop-Up Button hovering just above the chat box */}
                      <div className="flex items-center justify-between px-0.5">
                        <div className="relative">
                          <button
                            ref={toneTriggerRef}
                            id="chat-tone-popup-btn"
                            type="button"
                            onClick={() => setIsTonePopUpOpen((prev) => !prev)}
                            className={`min-h-7 inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-white dark:bg-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-700 active:bg-zinc-100 text-zinc-800 dark:text-zinc-200 text-xs font-medium border border-zinc-200/90 dark:border-zinc-700 shadow-2xs transition-all duration-150 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                            title={`Tone: ${getPersonaLabel(preferences.personality)}`}
                            aria-haspopup="menu"
                            aria-expanded={isTonePopUpOpen}
                            aria-controls={isTonePopUpOpen ? 'chat-tone-popup-menu' : undefined}
                          >
                            <Sliders aria-hidden="true" className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-300" />
                            <span>Tone</span>
                          </button>

                          {/* Accessible Tone Menu hovering directly above the chat box */}
                          {isTonePopUpOpen && (
                            <>
                              <div
                                aria-hidden="true"
                                className="fixed inset-0 z-30"
                                onClick={closeToneMenuAndRestoreFocus}
                              />
                              <div
                                ref={toneMenuRef}
                                id="chat-tone-popup-menu"
                                role="menu"
                                aria-labelledby="chat-tone-popup-heading"
                                onKeyDown={handleToneMenuKeyDown}
                                className="absolute bottom-full left-0 mb-2 z-40 w-64 bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200/90 dark:border-zinc-800 shadow-xl p-2 space-y-1 text-xs animate-in fade-in slide-in-from-bottom-2 duration-150"
                              >
                                <div className="px-2.5 py-1.5 flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800">
                                  <span id="chat-tone-popup-heading" className="font-semibold text-zinc-900 dark:text-zinc-100 text-xs">
                                    Tone
                                  </span>
                                  <button
                                    type="button"
                                    id="chat-tone-more-settings-btn"
                                    role="menuitem"
                                    onClick={() => {
                                      setIsTonePopUpOpen(false);
                                      setIsPersonalitySettingsOpen(true);
                                    }}
                                    className={`min-h-6 px-1.5 py-0.5 rounded-md text-[11px] text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-medium inline-flex items-center space-x-1 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                                    title="Open tone settings modal"
                                  >
                                    <Sliders aria-hidden="true" className="w-3 h-3" />
                                    <span>Customize</span>
                                  </button>
                                </div>

                                <div role="group" aria-label="Reflection tones" className="space-y-0.5 pt-0.5">
                                  {PERSONALITY_OPTIONS.map((opt) => {
                                    const isActive = normalizePersonality(preferences.personality) === opt.id;
                                    return (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        id={`tone-option-${opt.id}`}
                                        role="menuitemradio"
                                        aria-checked={isActive}
                                        onClick={async () => {
                                          const synced = await handleUpdatePreferences({
                                            ...preferences,
                                            personality: opt.id,
                                          });
                                          closeToneMenuAndRestoreFocus();
                                          if (synced) {
                                            setSaveToastMessage(`Tone set to ${opt.label}`);
                                          }
                                        }}
                                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES} ${
                                          isActive
                                            ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium shadow-2xs'
                                            : 'hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200'
                                        }`}
                                      >
                                        <span className="min-w-0 flex-1 pr-2 block">
                                          <span className={`block text-xs ${isActive ? 'text-white dark:text-zinc-900 font-semibold' : 'text-zinc-900 dark:text-zinc-100 font-medium'}`}>
                                            {opt.label}
                                          </span>
                                          <span className={`block text-[10px] truncate ${isActive ? 'text-zinc-200 dark:text-zinc-700' : 'text-zinc-600 dark:text-zinc-400'}`}>
                                            {opt.tagline}
                                          </span>
                                        </span>
                                        {isActive && <Check aria-hidden="true" className="w-3.5 h-3.5 text-white dark:text-zinc-900 shrink-0" />}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      <FormField
                        id="reflection-input-textarea"
                        label="Write your reflection"
                        visuallyHidden
                        className="relative"
                      >
                        {({ id }) => (
                          <>
                            <textarea
                              ref={inputRef}
                              id={id}
                              rows={2}
                              value={promptInput}
                              onChange={(e) => setPromptInput(e.target.value)}
                              onBlur={flushPendingSync}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  handleSendPrompt();
                                }
                              }}
                              placeholder="What's on your mind? Type to reflect..."
                              className={`w-full rounded-2xl bg-zinc-50/60 focus:bg-white border border-zinc-200/80 pl-3 pr-12 py-2.5 text-xs sm:text-sm text-zinc-900 placeholder:text-zinc-500 transition-all resize-none leading-relaxed ${FOCUS_VISIBLE_RING_CLASSES}`}
                            />

                            <button
                              type="button"
                              id="send-reflection-btn"
                              onClick={() => handleSendPrompt()}
                              disabled={!promptInput.trim() || isGenerating}
                              aria-label="Send reflection to Frankly"
                              className={`absolute right-2.5 bottom-3 min-h-7 min-w-7 p-1.5 rounded-full bg-zinc-900 hover:bg-black active:scale-95 text-white disabled:opacity-30 disabled:hover:bg-zinc-900 transition-all duration-150 shadow-2xs cursor-pointer flex items-center justify-center ${FOCUS_VISIBLE_RING_CLASSES}`}
                            >
                              {isGenerating ? <RefreshCw aria-hidden="true" className="w-3.5 h-3.5 animate-spin" /> : <Send aria-hidden="true" className="w-3.5 h-3.5" />}
                            </button>
                          </>
                        )}
                      </FormField>

                      {/* Editor Footer: Soft Word & Character Count + Save & Finish */}
                      <div id="editor-footer-bar" className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center flex-wrap gap-2 text-[11px] text-zinc-600">
                          <span id="editor-word-count" className="font-medium text-zinc-700">
                            {editorWordCount.words.toLocaleString()} {editorWordCount.words === 1 ? 'word' : 'words'}
                          </span>
                          <span aria-hidden="true">•</span>
                          <span id="editor-char-count">
                            {editorWordCount.characters.toLocaleString()} {editorWordCount.characters === 1 ? 'character' : 'characters'}
                          </span>
                          {editorWordCount.words > 5000 && (
                            <span
                              id="word-count-limit-indicator"
                              role="status"
                              aria-live="polite"
                              className="inline-flex items-center space-x-1 text-amber-800 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full text-[11px] font-medium animate-in fade-in duration-200"
                            >
                              <AlertCircle aria-hidden="true" className="w-3 h-3 text-amber-700 shrink-0" />
                              <span>Approaching optimal reflection length.</span>
                            </span>
                          )}
                        </div>
                        <div className="flex items-center space-x-2 self-end sm:self-auto">
                          <button
                            type="button"
                            id="footer-debrief-prompt-btn"
                            onClick={() => {
                              flushPendingSync();
                              setCheckInTargetEntry(activeEntry);
                              setIsCheckInHubOpen(true);
                            }}
                            className={`min-h-8 px-3.5 py-1.5 rounded-full bg-zinc-100/80 hover:bg-zinc-200/80 backdrop-blur-sm text-zinc-800 text-xs font-medium transition-all border border-zinc-200/80 inline-flex items-center space-x-1.5 cursor-pointer shadow-2xs ${FOCUS_VISIBLE_RING_CLASSES}`}
                            title="Debrief with Frankly"
                          >
                            <Sparkles aria-hidden="true" className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>Debrief</span>
                          </button>
                          <button
                            type="button"
                            id="save-and-finish-btn"
                            data-alias="end-and-save-btn"
                            onClick={handleSaveAndFinish}
                            className={`min-h-8 px-4 py-1.5 rounded-full bg-zinc-900 hover:bg-black text-white text-xs font-medium transition-colors shadow-2xs cursor-pointer inline-flex items-center space-x-1.5 ${FOCUS_VISIBLE_RING_CLASSES}`}
                            title="Commit reflection and finish session"
                          >
                            <Check aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                            <span>Save & Finish</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col bg-[#fafafa] min-h-0">
            {/* Top Toolbar in Empty State */}
            <div className="min-h-12 md:h-14 pt-[env(safe-area-inset-top)] px-4 sm:px-6 border-b border-zinc-200/60 bg-white/80 backdrop-blur-xl flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-2">
                {onToggleSidebar && (
                  <button
                    id="empty-mobile-sidebar-toggle-btn"
                    type="button"
                    onClick={onToggleSidebar}
                    aria-label={sidebarOpen ? 'Collapse journal entries' : 'Expand journal entries'}
                    aria-expanded={sidebarOpen}
                    className={`min-h-8 min-w-8 p-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-center ${FOCUS_VISIBLE_RING_CLASSES} ${
                      sidebarOpen
                        ? 'text-zinc-900 bg-zinc-100 hover:bg-zinc-200/70'
                        : 'text-zinc-700 hover:bg-zinc-100/80 active:bg-zinc-200/70'
                    }`}
                    title={sidebarOpen ? 'Collapse Journal Entries' : 'Expand Journal Entries'}
                  >
                    <BookOpen aria-hidden="true" className="w-4 h-4" />
                  </button>
                )}
                <span className="text-xs font-medium text-zinc-600">My Reflections</span>
              </div>
              <button
                id="empty-checkin-hub-btn"
                type="button"
                onClick={() => {
                  flushPendingSync();
                  setCheckInTargetEntry(null);
                  setIsCheckInHubOpen(true);
                }}
                className={`min-h-8 inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-medium transition-all duration-200 border border-zinc-200/80 cursor-pointer shadow-2xs ${FOCUS_VISIBLE_RING_CLASSES}`}
                title="Open My Reflections & Debrief"
              >
                <BookOpen aria-hidden="true" className="w-3.5 h-3.5 text-zinc-600" />
                <span>My Reflections & Debrief</span>
              </button>
            </div>

            {authError && (
              <AuthErrorBanner
                error={authError}
                onRetry={signInWithGoogle}
                onDismiss={clearError}
                isSigningIn={isSigningIn}
                isGuest={isGuest}
              />
            )}

            <div className="flex-1 flex items-center justify-center p-6 text-center">
              <div className="max-w-sm">
                <div className="w-10 h-10 rounded-2xl bg-zinc-100 text-zinc-800 flex items-center justify-center mx-auto mb-3.5 border border-zinc-200/70">
                  <BookOpen aria-hidden="true" className="w-5 h-5" />
                </div>
                <h1 className="text-base font-semibold text-zinc-900">Welcome to WriteFrankly</h1>
                <p className="text-xs text-zinc-600 mt-1.5 leading-relaxed">
                  Select an entry from your journal history, start a new reflection, or open My Reflections & Debrief for a holistic debrief.
                </p>
                <div className="mt-5 flex items-center justify-center space-x-2.5">
                  <button
                    id="empty-state-new-entry-btn"
                    type="button"
                    onClick={handleCreateNewEntry}
                    className={`inline-flex items-center justify-center space-x-2 px-5 py-2.5 min-h-[44px] rounded-full bg-zinc-900 hover:bg-zinc-800 active:bg-black dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs sm:text-sm font-semibold tracking-tight shadow-xs hover:shadow-sm active:scale-[0.98] transition-all duration-150 cursor-pointer select-none ${FOCUS_VISIBLE_RING_CLASSES}`}
                    title="Start a new reflection"
                  >
                    <Plus aria-hidden="true" className="w-4 h-4 stroke-[2.25] text-zinc-100 dark:text-zinc-900 shrink-0" />
                    <span>New Reflection</span>
                  </button>
                  <button
                    id="empty-state-checkin-btn"
                    type="button"
                    onClick={() => {
                      flushPendingSync();
                      setCheckInTargetEntry(null);
                      setIsCheckInHubOpen(true);
                    }}
                    className={`inline-flex items-center space-x-1.5 px-3.5 py-2 min-h-[44px] rounded-full bg-white hover:bg-zinc-50 active:bg-zinc-100 text-zinc-800 text-xs font-medium border border-zinc-200/80 shadow-2xs transition-all duration-200 cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                    title="View past debriefs and reflections"
                  >
                    <BookOpen aria-hidden="true" className="w-3.5 h-3.5 text-zinc-600" />
                    <span>Past Reflections</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Mobile Overflow Bottom Sheet */}
      <ModalDialog
        open={Boolean(mobileMenuOpen && activeEntry)}
        onOpenChange={(open) => {
          if (!open) {
            setMobileMenuOpen(false);
            setDeleteConfirmId(null);
          }
        }}
        variant="bottom-sheet"
        overlayClassName="md:hidden transition-opacity"
        contentId="mobile-overflow-sheet"
        contentClassName="bg-white rounded-t-3xl shadow-2xl border-t border-zinc-200 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4 max-h-[85dvh] overflow-y-auto"
      >
        {activeEntry && (
          <>
            {/* Pull / Drag Indicator */}
            <div aria-hidden="true" className="w-10 h-1 rounded-full bg-zinc-300 mx-auto -mt-1 mb-2" />

            {/* Sheet Header */}
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
              <div className="min-w-0">
                <ModalDialogTitle asChild>
                  <h3 className="text-sm font-semibold text-zinc-900 truncate">
                    {activeEntry.title || 'Untitled Reflection'}
                  </h3>
                </ModalDialogTitle>
                <ModalDialogDescription asChild>
                  <p className="text-[11px] text-zinc-600">Reflection Options</p>
                </ModalDialogDescription>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setDeleteConfirmId(null);
                }}
                aria-label="Close options"
                className={`w-10 h-10 -mr-2 rounded-xl flex items-center justify-center text-zinc-600 hover:text-zinc-900 active:bg-zinc-100 transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
              >
                <X aria-hidden="true" className="w-5 h-5" />
              </button>
            </div>

            {/* Sheet Controls */}
            <div className="space-y-3 text-xs">
              {/* Mood Picker */}
              <FormField
                id="mobile-entry-mood-select"
                label="Mood"
                labelClassName="block text-[11px] font-medium text-zinc-600 mb-1"
              >
                <select
                  id="mobile-entry-mood-select"
                  value={activeEntry.mood}
                  onChange={(e) => handleUpdateMetadata({ mood: e.target.value as EntryMood })}
                  className={`w-full text-xs px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-800 font-medium cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                >
                  {MOODS.map((m) => (
                    <option key={m.value} value={m.value}>{m.icon} {m.label}</option>
                  ))}
                </select>
              </FormField>

              {/* Location Tag */}
              <div>
                <span className="block text-[11px] font-medium text-zinc-600 mb-1">
                  Location
                </span>
                <div className="flex items-center">
                  <LocationTag value={effectiveLocation} onChange={handleLocationChange} />
                </div>
              </div>

              {/* AI Personality Setting */}
              <div>
                <span id="mobile-sheet-tone-label" className="block text-[11px] font-medium text-zinc-600 mb-1">
                  AI Personality
                </span>
                <button
                  type="button"
                  id="mobile-sheet-tone-btn"
                  aria-labelledby="mobile-sheet-tone-label mobile-sheet-tone-value"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setIsPersonalitySettingsOpen(true);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-800 font-medium transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                >
                  <div className="flex items-center space-x-2">
                    <Sliders aria-hidden="true" className="w-3.5 h-3.5 text-zinc-600" />
                    <span id="mobile-sheet-tone-value">{getPersonaLabel(preferences.personality)}</span>
                  </div>
                  <Sliders aria-hidden="true" className="w-3.5 h-3.5 text-zinc-500" />
                </button>
              </div>

              {/* Vault Security (Authenticated Users Only) */}
              {user && !isGuest && (
                <div>
                  <span id="mobile-sheet-vault-label" className="block text-[11px] font-medium text-zinc-600 mb-1">
                    Vault Security
                  </span>
                  <button
                    type="button"
                    id="mobile-sheet-vault-security-btn"
                    aria-labelledby="mobile-sheet-vault-label mobile-sheet-vault-value"
                    aria-haspopup="dialog"
                    onClick={() => {
                      vaultSecurityReturnFocusRef.current = 'mobile-overflow';
                      setMobileMenuOpen(false);
                      flushPendingSync();
                      setIsVaultSecurityOpen(true);
                    }}
                    className={`w-full min-h-9 flex items-center justify-between px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-800 font-medium transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                  >
                    <div className="flex items-center space-x-2">
                      <ShieldCheck aria-hidden="true" className="w-3.5 h-3.5 text-zinc-600" />
                      <span id="mobile-sheet-vault-value">Passphrase, recovery key &amp; lock</span>
                    </div>
                  </button>
                </div>
              )}

              {/* Debrief Button */}
              <button
                type="button"
                id="mobile-sheet-debrief-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  flushPendingSync();
                  setCheckInTargetEntry(activeEntry);
                  setIsCheckInHubOpen(true);
                }}
                className={`w-full flex items-center justify-center space-x-2 py-2.5 px-3 rounded-xl bg-zinc-900 text-white font-medium hover:bg-zinc-800 transition-colors shadow-2xs cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
              >
                <Sparkles aria-hidden="true" className="w-4 h-4 text-zinc-300" />
                <span>Debrief with Frankly</span>
              </button>

              {/* Export & Copy Options */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  id="mobile-sheet-export-btn"
                  onClick={() => {
                    handleExportMarkdown();
                    setMobileMenuOpen(false);
                  }}
                  className={`flex items-center justify-center space-x-1.5 py-2 px-3 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-800 font-medium transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                >
                  <Download aria-hidden="true" className="w-3.5 h-3.5 text-zinc-600" />
                  <span>Export .md</span>
                </button>
                <button
                  type="button"
                  id="mobile-sheet-copy-btn"
                  onClick={() => {
                    handleCopyExportText();
                    setMobileMenuOpen(false);
                  }}
                  className={`flex items-center justify-center space-x-1.5 py-2 px-3 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-800 font-medium transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                >
                  <Copy aria-hidden="true" className="w-3.5 h-3.5 text-zinc-600" />
                  <span>Copy Text</span>
                </button>
              </div>

              {/* Delete Entry */}
              <div className="pt-2 border-t border-zinc-100">
                {deleteConfirmId === activeEntry.id ? (
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      id="mobile-sheet-confirm-delete-btn"
                      onClick={() => {
                        handleDeleteEntry(activeEntry.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex-1 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-medium transition-colors text-center cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmId(null)}
                      className={`px-4 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-medium transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    id="mobile-sheet-delete-btn"
                    onClick={() => setDeleteConfirmId(activeEntry.id)}
                    className={`w-full flex items-center justify-center space-x-1.5 py-2 rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50 transition-colors font-medium cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                  >
                    <Trash2 aria-hidden="true" className="w-3.5 h-3.5 text-rose-700" />
                    <span>Delete Reflection</span>
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </ModalDialog>

      {/* Independent Global Check-in Hub Modal */}
      {isCheckInHubOpen && (
        <CheckInHub
          entry={checkInTargetEntry}
          recentEntries={entries}
          onClose={() => setIsCheckInHubOpen(false)}
          preferences={preferences}
          onUpdatePreferences={handleUpdatePreferences}
          userId={user?.uid}
          onSaveMessages={
            checkInTargetEntry
              ? async (newMessages) => {
                  const targetEntry = checkInTargetEntryRef.current ?? checkInTargetEntry;
                  if (!targetEntry) return;

                  const latestEntry = resolveLatestEntry(
                    entriesRef.current,
                    targetEntry.id,
                    targetEntry,
                    isGuest ? guestEntryRef.current : null
                  );

                  const updated = applyDebriefMessagesToEntry(
                    latestEntry,
                    newMessages,
                    getCurrentTimestamp()
                  );

                  entriesRef.current = entriesRef.current.map((e) =>
                    e.id === targetEntry.id ? updated : e
                  );
                  if (isGuest) {
                    guestEntryRef.current = updated;
                  }
                  if (pendingSyncEntryRef.current?.id === targetEntry.id) {
                    pendingSyncEntryRef.current = updated;
                  }
                  checkInTargetEntryRef.current = updated;

                  setCheckInTargetEntry((prev) => (prev?.id === targetEntry.id ? updated : prev));

                  if (isGuest) {
                    setGuestEntry(updated);
                    setEntries((prev) => prev.map((e) => (e.id === targetEntry.id ? updated : e)));
                    if (user) await saveJournalEntry(user.uid, updated);
                    return true;
                  }

                  setEntries((prev) => prev.map((e) => (e.id === targetEntry.id ? updated : e)));
                  if (!user) return true;

                  pendingSyncEntryRef.current = updated;
                  setSaveStatus('saving');
                  try {
                    await saveJournalEntry(user.uid, updated);
                    if (pendingSyncEntryRef.current === updated) {
                      pendingSyncEntryRef.current = null;
                    }
                    if (
                      lastFailedSyncRef.current?.type === 'save' &&
                      lastFailedSyncRef.current.entry.id === updated.id
                    ) {
                      lastFailedSyncRef.current = null;
                    }
                    if (isMountedRef.current) {
                      setSaveStatus('saved');
                      setErrorBanner(null);
                    }
                    return true;
                  } catch {
                    pendingSyncEntryRef.current = updated;
                    lastFailedSyncRef.current = { type: 'save', entry: updated };
                    if (isMountedRef.current) {
                      setErrorBanner({
                        message: 'Could not save your debrief to the cloud yet.',
                        isLocallySaved: true,
                      });
                      setSaveStatus('error');
                    }
                    return false;
                  }
                }
              : undefined
          }
          isGuest={isGuest}
          onSaveSuccess={(msg) => setSaveToastMessage(msg || 'Debrief saved successfully')}
          onSyncError={(err) => {
            if (isMountedRef.current) {
              setErrorBanner({
                message: err.message || 'Could not sync your changes right now.',
                isLocallySaved: true,
              });
              setSaveStatus('error');
            }
          }}
        />
      )}

      {/* Customizable AI Personality Settings Modal */}
      <PersonalitySettings
        isOpen={isPersonalitySettingsOpen}
        onClose={() => setIsPersonalitySettingsOpen(false)}
        currentPreferences={preferences}
        onSave={async (updated) => {
          await handleUpdatePreferences(updated);
        }}
      />

      {/* Vault Security Modal (Authenticated Users Only) */}
      {user && !isGuest && (
        <VaultSecurityModal
          open={isVaultSecurityOpen}
          onOpenChange={setIsVaultSecurityOpen}
          userId={user.uid}
          onLockVault={() => {
            cancelPendingSync();
            abortReflectStream();
            setIsVaultSecurityOpen(false);
            onLockVault?.();
          }}
          onCloseAutoFocus={(event) => {
            const target =
              vaultSecurityReturnFocusRef.current === 'mobile-overflow'
                ? document.getElementById('mobile-overflow-menu-btn')
                : vaultSecurityTriggerRef.current ?? document.getElementById('vault-security-btn');
            if (target && target.isConnected) {
              event.preventDefault();
              target.focus();
            }
          }}
        />
      )}

      {/* Intent-Driven Guest Account Toast Prompt */}
      {isGuest && showGuestAccountPrompt && (
        <GuestAccountToast
          onSignUp={signInWithGoogle}
          onClose={() => {
            setShowGuestAccountPrompt(false);
            setGuestPromptMessage(undefined);
          }}
          isSigningIn={isSigningIn}
          message={guestPromptMessage}
        />
      )}

      {/* High-Contrast Save Success Confirmation Toast */}
      {saveToastMessage && (
        <SaveSuccessToast
          message={saveToastMessage}
          onClose={() => setSaveToastMessage(null)}
        />
      )}
    </div>
  );
}

