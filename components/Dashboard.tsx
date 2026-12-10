'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useAuth } from '@/context/AuthContext';
import { auth } from '@/lib/firebase';
import {
  JournalEntry,
  ChatMessage,
  EntryMood,
  UserPreferences,
  AIPersonality,
  normalizePersonality,
  getPersonaLabel,
  getStartersForPersonality,
  STARTERS_BY_PERSONALITY,
} from '@/types/journal';
import { subscribeToUserEntries, saveJournalEntry, deleteJournalEntry } from '@/lib/journal-service';
import { applyDebriefMessagesToEntry, resolveLatestEntry } from '@/lib/debrief-messages';
import { getCurrentTimestamp, generateUniqueId, formatDateTime, formatTimeOnly, formatDisplayLocation } from '@/lib/utils';
import { sanitizePayload } from '@/lib/sanitizer';
import {
  Sparkles, Plus, Trash2, Download, Send, Search,
  AlertCircle, RefreshCw, Copy, Check, Lightbulb, Compass,
  LogOut, PanelLeft, Sliders, MapPin, BookOpen, ClipboardCheck, CheckCircle2,
  ArrowLeft, MoreVertical, X, Loader2, UserMinus,
} from 'lucide-react';
import Image from 'next/image';
import Markdown from 'react-markdown';
import { useLocation } from '@/hooks/useLocation';
import { useAutoSync } from '@/hooks/useAutoSync';
import { LocationTag } from '@/components/LocationTag';
import { CheckInHub } from '@/components/CheckInHub';
import { PersonalitySettings, PERSONALITY_OPTIONS } from '@/components/PersonalitySettings';
import { PWAInstallButton } from '@/components/PWAInstallButton';
import { usePreferences } from '@/hooks/usePreferences';
import { GuestModeBanner } from '@/components/GuestModeBanner';
import { GuestAccountToast } from '@/components/GuestAccountToast';
import { SaveSuccessToast } from '@/components/SaveSuccessToast';
import { SyncErrorBanner } from '@/components/SyncErrorBanner';
import {
  ModalDialog,
  ModalDialogTitle,
  ModalDialogDescription,
} from '@/components/ui/ModalDialog';

const MOODS: { value: EntryMood; label: string; icon: string }[] = [
  { value: 'thoughtful', label: 'Thoughtful', icon: '🤔' },
  { value: 'grateful', label: 'Grateful', icon: '🙏' },
  { value: 'productive', label: 'Productive', icon: '⚡' },
  { value: 'inspired', label: 'Inspired', icon: '✨' },
  { value: 'stressed', label: 'Stressed', icon: '🌧️' },
  { value: 'curious', label: 'Curious', icon: '🔍' },
  { value: 'neutral', label: 'Neutral', icon: '🌱' },
];

const SUGGESTED_STARTERS = STARTERS_BY_PERSONALITY.pragmatic_coach;

export function Dashboard({
  sidebarOpen,
  onCloseSidebar,
  onToggleSidebar,
}: {
  sidebarOpen: boolean;
  onCloseSidebar: () => void;
  onToggleSidebar?: () => void;
}) {
  const { user, signInWithGoogle, signOutUser } = useAuth();
  const [guestEntry, setGuestEntry] = useState<JournalEntry | null>(null);
  const isGuest = user?.isAnonymous ?? false;

  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [currentLocation, setCurrentLocation] = useState<string | undefined>(undefined);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMoodFilter, setSelectedMoodFilter] = useState<string>('all');

  const [promptInput, setPromptInput] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isCheckInHubOpen, setIsCheckInHubOpen] = useState(false);
  const [checkInTargetEntry, setCheckInTargetEntry] = useState<JournalEntry | null>(null);
  const [saveStatus, setRawSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [showSavedCheckmark, setShowSavedCheckmark] = useState<boolean>(false);
  const savedTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [isGuestSheetOpen, setIsGuestSheetOpen] = useState<boolean>(false);
  const [starterShuffleIdx, setStarterShuffleIdx] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const setSaveStatus = (status: 'saved' | 'saving' | 'error') => {
    setRawSaveStatus(status);
    if (status === 'saved') {
      setShowSavedCheckmark(true);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => {
        setShowSavedCheckmark(false);
      }, 2000);
    } else {
      setShowSavedCheckmark(false);
    }
  };
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [showGuestAccountPrompt, setShowGuestAccountPrompt] = useState(false);
  const [saveToastMessage, setSaveToastMessage] = useState<string | null>(null);
  const [isRetryingSave, setIsRetryingSave] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isTonePopUpOpen, setIsTonePopUpOpen] = useState(false);

  const { preferences, updatePreferences: handleUpdatePreferences } = usePreferences();
  const [isPersonalitySettingsOpen, setIsPersonalitySettingsOpen] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pendingSyncEntryRef = useRef<JournalEntry | null>(null);
  const entriesRef = useRef<JournalEntry[]>(entries);
  const guestEntryRef = useRef<JournalEntry | null>(guestEntry);
  const checkInTargetEntryRef = useRef<JournalEntry | null>(checkInTargetEntry);

  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  useEffect(() => {
    guestEntryRef.current = guestEntry;
  }, [guestEntry]);

  useEffect(() => {
    checkInTargetEntryRef.current = checkInTargetEntry;
  }, [checkInTargetEntry]);

  const { scheduleSync, flushPendingSync } = useAutoSync(async () => {
    if (!user || isGuest || !pendingSyncEntryRef.current) return;
    
    const entryToSave = pendingSyncEntryRef.current;
    setSaveStatus('saving');
    try {
      await saveJournalEntry(user.uid, entryToSave);
      if (pendingSyncEntryRef.current === entryToSave) {
        pendingSyncEntryRef.current = null;
      }
      setSaveStatus('saved');
      setErrorMessage(null);
    } catch {
      setErrorMessage('Failed to sync metadata to Firestore.');
      setSaveStatus('error');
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
      if (!guestEntry) {
        const timestamp = getCurrentTimestamp();
        const newId = generateUniqueId('entry');
        const formattedDate = new Date(timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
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
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setGuestEntry(newEntry);
        setEntries([newEntry]);
        setSelectedEntryId(newId);
      } else {
        setEntries([guestEntry]);
      }
      return;
    }
    
    if (guestEntry) {
      const migrate = async () => {
        try {
          const entryToMigrate = { ...guestEntry, userId: user.uid };
          await saveJournalEntry(user.uid, entryToMigrate);
          setGuestEntry(null);
        } catch (e) {
          console.error('Failed to migrate guest entry:', e);
        }
      };
      migrate();
    }
    
    return subscribeToUserEntries(
      user.uid,
      (userEntries) => {
        setEntries((prevEntries) => {
          // If we have pending edits, ensure the incoming data doesn't overwrite them
          if (pendingSyncEntryRef.current) {
            return userEntries.map(e => 
              e.id === pendingSyncEntryRef.current?.id ? pendingSyncEntryRef.current : e
            );
          }
          return userEntries;
        });
        setSelectedEntryId((prev) => (prev && userEntries.some((e) => e.id === prev) ? prev : userEntries[0]?.id || null));
      },
      (err) => {
        setErrorMessage(`Firestore synchronization error: ${err.message}`);
        setSaveStatus('error');
      }
    );
  }, [user, isGuest, guestEntry]);

  const activeEntry = useMemo(() => entries.find((e) => e.id === selectedEntryId) || null, [entries, selectedEntryId]);

  const effectiveLocation = currentLocation !== undefined ? currentLocation : activeEntry?.location;

  const handleSelectEntry = (entry: JournalEntry) => {
    setSelectedEntryId(entry.id);
    setCurrentLocation(entry.location);
    if (typeof window !== 'undefined' && window.innerWidth < 768) onCloseSidebar();
  };

  const handleLocationChange = (loc: string | null) => {
    const nextLoc = loc || undefined;
    setCurrentLocation(nextLoc);
    handleUpdateMetadata({ location: nextLoc });
  };

  const editorWordCount = useMemo(() => {
    const currentDraft = promptInput.trim();
    const messagesText = (activeEntry?.messages || []).map((m) => m.content).join(' ');
    const combinedText = [activeEntry?.initialThought || '', messagesText, currentDraft]
      .filter(Boolean)
      .join(' ')
      .trim();

    const words = combinedText ? combinedText.split(/\s+/).filter(Boolean).length : 0;
    const characters = combinedText ? combinedText.length : 0;

    return { words, characters };
  }, [activeEntry, promptInput]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeEntry?.messages?.length, isGenerating]);

  const handleCreateNewEntry = async () => {
    if (!user) return;
    setCurrentLocation(undefined);
    if (isGuest) {
      if (guestEntry && guestEntry.messages.length > 0) {
        setShowGuestAccountPrompt(true);
        alert("Guest session limit reached (1/1 entry). Create an account to unlock unlimited, encrypted journaling.");
        return;
      }
      // If empty, let them just use the current guest entry
      return;
    }

    const timestamp = getCurrentTimestamp();
    const newId = generateUniqueId('entry');
    const formattedDate = new Date(timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const newEntry: JournalEntry = JSON.parse(JSON.stringify(sanitizePayload({
      id: newId,
      userId: user.uid,
      title: '',
      initialThought: '',
      mood: 'thoughtful',
      tags: [],
      messages: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    })));

    setSaveStatus('saving');
    try {
      await saveJournalEntry(user.uid, newEntry);
      setSelectedEntryId(newId);
      setSaveStatus('saved');
      setErrorMessage(null);
      if (typeof window !== 'undefined' && window.innerWidth < 768) onCloseSidebar();
    } catch (err: unknown) {
      setErrorMessage(`Failed to initialize reflection in Firestore: ${err instanceof Error ? err.message : 'Error'}`);
      setSaveStatus('error');
    }
  };

  const handleUpdateMetadata = (updates: Partial<JournalEntry>) => {
    if (!user || !activeEntry) return;
    const updated: JournalEntry = JSON.parse(JSON.stringify({ ...activeEntry, ...updates, updatedAt: getCurrentTimestamp() }));
    
    setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    
    if (isGuest) {
      setGuestEntry(updated);
    } else {
      pendingSyncEntryRef.current = updated;
      scheduleSync();
    }
    
    if (updates.isFinalized) {
      flushPendingSync();
      setSaveStatus('saved');
      setSaveToastMessage('✓ Reflection saved securely');
    }
  };

  const handleSaveAndFinish = async () => {
    if (!activeEntry) return;
    flushPendingSync();

    const finalizedTimestamp = getCurrentTimestamp();
    const finalizedEntry: JournalEntry = JSON.parse(JSON.stringify(sanitizePayload({
      ...activeEntry,
      location: effectiveLocation,
      isFinalized: true,
      updatedAt: finalizedTimestamp,
    })));

    // Optimistically commit reflection data locally prepended at index 0
    setEntries((prev) => [finalizedEntry, ...prev.filter((e) => e.id !== finalizedEntry.id)]);
    if (isGuest) {
      setGuestEntry(finalizedEntry);
    }

    // High-contrast floating toast confirmation
    setSaveToastMessage('✓ Reflection saved securely');

    // Deterministically navigate to "My Reflections" list
    setSelectedEntryId(null);

    setSaveStatus('saving');
    try {
      if (!isGuest && user) {
        await saveJournalEntry(user.uid, finalizedEntry);
      }
      pendingSyncEntryRef.current = null;
      setSaveStatus('saved');
      setErrorMessage(null);

      if (isGuest) {
        setShowGuestAccountPrompt(true);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save reflection');
      setSaveStatus('error');
    }
  };

  const handleSaveAndFinishRef = useRef(handleSaveAndFinish);
  const flushPendingSyncRef = useRef(flushPendingSync);

  useEffect(() => {
    handleSaveAndFinishRef.current = handleSaveAndFinish;
    flushPendingSyncRef.current = flushPendingSync;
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
        searchInputRef.current?.focus();
        return;
      }

      // Escape: Close non-modal tone popover (modals handle Escape via ModalDialog)
      if (e.key === 'Escape' && isTonePopUpOpen) {
        setIsTonePopUpOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isTonePopUpOpen]);

  const handleRetrySave = async () => {
    if (isRetryingSave || !activeEntry) return;
    setIsRetryingSave(true);
    setSaveStatus('saving');
    const cleanEntry: JournalEntry = JSON.parse(JSON.stringify(sanitizePayload(activeEntry)));
    try {
      if (isGuest) {
        setGuestEntry(cleanEntry);
        setEntries((prev) => prev.map((e) => (e.id === cleanEntry.id ? cleanEntry : e)));
      } else if (user) {
        await saveJournalEntry(user.uid, cleanEntry);
        pendingSyncEntryRef.current = null;
      }
      setSaveStatus('saved');
      setErrorMessage(null);
      setSaveToastMessage('Reflection synced successfully');
    } catch (err: unknown) {
      setSaveStatus('error');
      setErrorMessage(err instanceof Error ? err.message : 'Failed to sync reflection.');
    } finally {
      setIsRetryingSave(false);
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

    const updatedMessages = [...(activeEntry.messages || []), userMessage];
    const updatedEntry: JournalEntry = JSON.parse(JSON.stringify(sanitizePayload({
      ...activeEntry,
      location: effectiveLocation,
      initialThought: activeEntry.initialThought || textToSend,
      messages: updatedMessages,
      updatedAt: userTimestamp,
    })));

    setPromptInput('');
    setIsGenerating(true);
    setSaveStatus('saving');

    try {
      if (isGuest) {
        setGuestEntry(updatedEntry);
        setEntries([updatedEntry]);
      } else {
        await saveJournalEntry(user.uid, updatedEntry);
      }

      const response = await fetch('/api/gemini/reflect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: textToSend,
          mode,
          title: activeEntry.title,
          mood: activeEntry.mood,
          locality: effectiveLocation || undefined,
          history: updatedMessages,
          personality: preferences.personality,
          customToneDirective: preferences.customToneDirective,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        let errorMsg = `Status ${response.status}`;
        try {
          const parsed = JSON.parse(errorText);
          if (parsed.error) errorMsg = parsed.error;
        } catch {
          if (errorText) errorMsg = errorText;
        }
        throw new Error(errorMsg);
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let fullText = '';

      const aiTimestamp = getCurrentTimestamp();
      const assistantMessageId = generateUniqueId('msg_ai');

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          fullText += chunk;

          const intermediateAiMessage: ChatMessage = {
            id: assistantMessageId,
            role: 'assistant',
            content: fullText,
            timestamp: aiTimestamp,
            mode,
          };
          const intermediateEntry: JournalEntry = {
            ...updatedEntry,
            messages: [...updatedMessages, intermediateAiMessage],
            summary: mode === 'summarize' ? fullText : updatedEntry.summary,
            updatedAt: aiTimestamp,
          };
          if (isGuest) {
            setGuestEntry(intermediateEntry);
          }
        }
      } else {
        fullText = await response.text();
      }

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
        summary: mode === 'summarize' ? (fullText || updatedEntry.summary) : updatedEntry.summary,
        updatedAt: aiTimestamp,
      });

      if (isGuest) {
        setGuestEntry(finalEntry);
        setEntries([finalEntry]);
      } else {
        await saveJournalEntry(user.uid, finalEntry);
      }

      setSaveStatus('saved');
      setErrorMessage(null);
    } catch (err: unknown) {
      setErrorMessage(`Reflection could not be saved: ${err instanceof Error ? err.message : 'Error communicating with Gemini'}`);
      setSaveStatus('error');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDeleteEntry = async (entryId: string) => {
    if (!user) return;
    
    if (isGuest) {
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
      setDeleteConfirmId(null);
      if (selectedEntryId === entryId) {
        const remaining = entries.filter((e) => e.id !== entryId);
        setSelectedEntryId(remaining[0]?.id || null);
      }
    } catch {
      setErrorMessage('Failed to delete reflection from Firestore.');
    }
  };

  const handleExportMarkdown = () => {
    if (!activeEntry) return;
    if (isGuest) {
      setShowGuestAccountPrompt(true);
    }
    const locHeader = effectiveLocation ? `\n**Location:** ${effectiveLocation}` : '';
    let md = `# ${activeEntry.title || 'Untitled Reflection'}\n\n**Date:** ${new Date(activeEntry.createdAt).toLocaleString()}\n**Mood:** ${activeEntry.mood}${locHeader}\n\n## Journal Dialogue\n\n`;
    activeEntry.messages.forEach((msg) => {
      md += msg.role === 'user'
        ? `### 👤 Entry Note (${new Date(msg.timestamp).toLocaleTimeString()})\n${msg.content}\n\n`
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

  const handleCopyExportText = () => {
    if (!activeEntry) return;
    if (isGuest) {
      setShowGuestAccountPrompt(true);
    }
    const locHeader = effectiveLocation ? `\n**Location:** ${effectiveLocation}` : '';
    let md = `# ${activeEntry.title || 'Untitled Reflection'}\n\n**Date:** ${new Date(activeEntry.createdAt).toLocaleString()}\n**Mood:** ${activeEntry.mood}${locHeader}\n\n## Journal Dialogue\n\n`;
    activeEntry.messages.forEach((msg) => {
      md += msg.role === 'user'
        ? `### 👤 Entry Note (${new Date(msg.timestamp).toLocaleTimeString()})\n${msg.content}\n\n`
        : `### ✍️ WriteFrankly [${msg.mode || 'Inquiry'}]\n${msg.content}\n\n`;
    });
    navigator.clipboard.writeText(md);
    alert('Entry copied to clipboard!');
  };

  const handleCopyMessage = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedMessageId(id);
    setTimeout(() => setCopiedMessageId(null), 2000);
  };

  const filteredEntries = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return entries.filter((entry) => {
      const matchesSearch = !q || entry.title.toLowerCase().includes(q) ||
        entry.initialThought.toLowerCase().includes(q) ||
        entry.messages.some((m) => m.content.toLowerCase().includes(q));
      return matchesSearch && (selectedMoodFilter === 'all' || entry.mood === selectedMoodFilter);
    });
  }, [entries, searchQuery, selectedMoodFilter]);

  return (
    <div className="flex-1 flex overflow-hidden bg-[var(--surface)] text-[var(--on-surface)] selection:bg-[var(--primary-container)] selection:text-[var(--on-primary-container)] relative h-[100dvh] overscroll-y-contain">
      {/* Sidebar (Left Rail: hairline-separated surface-container-low, Anti-Card Rule) */}
      <aside
        id="history-sidebar"
        className={`fixed md:static inset-y-0 left-0 z-20 w-80 lg:w-[288px] shrink-0 bg-[var(--surface-container-low)] border-r border-[var(--outline)] flex flex-col transition-transform duration-200 ease-out ${
          sidebarOpen ? 'translate-x-0 md:translate-x-0' : '-translate-x-full md:hidden'
        }`}
      >
        <div className="px-3 py-2 border-b border-[var(--outline)] flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2 min-w-0">
            {onToggleSidebar ? (
              <button
                id="mobile-sidebar-toggle-btn"
                onClick={onToggleSidebar}
                aria-label={sidebarOpen ? 'Collapse journal entries' : 'Expand journal entries'}
                aria-expanded={sidebarOpen}
                title={sidebarOpen ? 'Collapse Journal Entries' : 'Expand Journal Entries'}
                className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] -ml-1 rounded flex items-center justify-center cursor-pointer shrink-0"
              >
                <BookOpen className="w-4 h-4 text-[var(--on-surface)]" />
              </button>
            ) : (
              <div className="w-8 h-8 rounded bg-[var(--primary)] border border-[#B59000] flex items-center justify-center text-[var(--on-primary)] shrink-0">
                <BookOpen className="w-4 h-4" />
              </div>
            )}
            <span className="eh-title-md text-[var(--on-surface)] truncate">WriteFrankly</span>
          </div>
          <button
            id="sidebar-new-entry-btn"
            onClick={handleCreateNewEntry}
            className="eh-keycap-primary inline-flex items-center space-x-1.5 px-3 rounded eh-label-md cursor-pointer shrink-0"
            title="Create New Reflection"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">New</span>
          </button>
        </div>

        <div className="px-3 py-2.5 border-b border-[var(--outline)] space-y-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--on-surface-variant)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              id="sidebar-search-input"
              type="text"
              placeholder="Search reflections... (Mod+K)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-[44px] pl-9 pr-3 rounded eh-well eh-focus-ring eh-body-sm placeholder:text-[var(--on-surface-variant)]"
            />
          </div>

          <div className="flex items-center space-x-1.5 overflow-x-auto pb-0.5 scrollbar-none">
            {[{ value: 'all', label: `All (${entries.length})`, icon: '' }, ...MOODS].map((m) => {
              const active = selectedMoodFilter === m.value;
              return (
                <button
                  key={m.value}
                  id={`filter-mood-${m.value}`}
                  onClick={() => setSelectedMoodFilter(m.value)}
                  className={`min-h-[36px] px-2.5 rounded eh-label-sm border transition-colors shrink-0 cursor-pointer eh-focus-ring ${
                    active
                      ? 'bg-[var(--primary)] text-[var(--on-primary)] border-[#B59000]'
                      : 'bg-[var(--surface)] text-[var(--on-surface-variant)] border-[var(--outline-control)] hover:border-[var(--outline-strong)] hover:text-[var(--on-surface)]'
                  }`}
                >
                  {m.icon && <span className="mr-1">{m.icon}</span>}
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Hairline-separated entry list (Anti-Card Rule) */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--outline)]">
          {filteredEntries.length === 0 ? (
            <div className="text-center py-12 px-4 text-[var(--on-surface-variant)]">
              <Compass className="w-5 h-5 mx-auto mb-2.5 text-[var(--on-surface-variant)] stroke-[1.5]" />
              <p className="eh-title-md text-[var(--on-surface)]">No reflections found</p>
              <p className="eh-body-sm text-[var(--on-surface-variant)] mt-1 max-w-[210px] mx-auto">
                {searchQuery ? 'Try a different search term or filter' : 'Your written thoughts and reflections will appear here'}
              </p>
              {!searchQuery && (
                <button
                  onClick={handleCreateNewEntry}
                  className="mt-4 eh-keycap-primary px-4 rounded eh-label-md inline-flex items-center space-x-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Start Reflecting</span>
                </button>
              )}
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const isSelected = entry.id === selectedEntryId;
              const moodInfo = MOODS.find((m) => m.value === entry.mood) || MOODS[0];
              return (
                <button
                  key={entry.id}
                  type="button"
                  id={`entry-item-${entry.id}`}
                  onClick={() => handleSelectEntry(entry)}
                  className={`w-full group relative px-3.5 py-3 transition-colors duration-150 cursor-pointer text-left block eh-focus-ring ${
                    isSelected
                      ? 'bg-[var(--surface-container)] border-l-4 border-l-[var(--primary)] pl-2.5'
                      : 'bg-transparent hover:bg-[var(--surface-container)]/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className={`eh-label-lg truncate ${isSelected ? 'text-[var(--on-surface)]' : 'text-[var(--on-surface)]/90 font-semibold'}`}>
                      {entry.title || 'Untitled Reflection'}
                    </h3>
                    <span id={`entry-timestamp-${entry.id}`} className="eh-label-sm text-[var(--on-surface-variant)] shrink-0 font-normal tabular-nums">
                      {formatDateTime(entry.createdAt)}
                    </span>
                  </div>
                  <p className="eh-body-sm text-[var(--on-surface-variant)] truncate mt-1">
                    {entry.initialThought || entry.messages[0]?.content || 'Empty reflection...'}
                  </p>
                  <div className="flex items-center justify-between mt-2 flex-wrap gap-1.5">
                    <div className="flex items-center space-x-1.5 flex-wrap gap-1">
                      <span className="eh-label-sm font-normal px-1.5 py-0.5 rounded-sm bg-[var(--surface)] border border-[var(--outline)] text-[var(--on-surface-variant)] flex items-center space-x-1">
                        <span>{moodInfo.icon}</span>
                        <span>{moodInfo.label}</span>
                      </span>
                      {entry.location && (
                        <span
                          id={`entry-location-pill-${entry.id}`}
                          className="eh-label-sm font-normal px-1.5 py-0.5 rounded-sm bg-[var(--surface)] border border-[var(--outline)] text-[var(--on-surface-variant)] flex items-center space-x-1 max-w-[125px] truncate"
                          title={`Location: ${entry.location}`}
                        >
                          <MapPin className="w-2.5 h-2.5 shrink-0 text-[var(--accent)]" />
                          <span className="truncate">{formatDisplayLocation(entry.location)}</span>
                        </span>
                      )}
                      {entry.messages.some(m => m.mode === 'debrief') && (
                        <span className="eh-label-sm px-1.5 py-0.5 rounded-sm bg-[var(--accent-container)] text-[var(--on-accent-container)] flex items-center space-x-1">
                          <ClipboardCheck className="w-2.5 h-2.5" />
                          <span>Checked in</span>
                        </span>
                      )}
                    </div>
                    <span className="eh-label-sm font-normal text-[var(--on-surface-variant)] tabular-nums shrink-0 ml-auto">
                      {entry.messages.length} {entry.messages.length === 1 ? 'turn' : 'turns'}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Left lower side of app UI: User Profile & Controls */}
        <div id="sidebar-user-footer" className="p-2.5 border-t border-[var(--outline)] bg-[var(--surface-container-low)] space-y-2">
          <PWAInstallButton variant="sidebar" />

          {user && !isGuest ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center space-x-2 min-w-0">
                {user.photoURL ? (
                  <div className="relative w-8 h-8 rounded-full overflow-hidden border border-[var(--outline-control)] shrink-0">
                    <Image
                      src={user.photoURL}
                      alt={user.displayName || 'User'}
                      fill
                      priority
                      sizes="32px"
                      referrerPolicy="no-referrer"
                      className="object-cover"
                    />
                  </div>
                ) : (
                  <div className="w-8 h-8 rounded-full bg-[var(--surface-container)] border border-[var(--outline-control)] text-[var(--on-surface)] flex items-center justify-center eh-label-md shrink-0">
                    {(user.displayName || user.email || 'U')[0].toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 text-left">
                  <p className="eh-label-md text-[var(--on-surface)] leading-tight truncate">
                    {user.displayName || 'Reflector'}
                  </p>
                  <p className="eh-label-sm text-[var(--on-surface-variant)] font-normal leading-tight truncate">
                    {user.email}
                  </p>
                </div>
              </div>

              <button
                id="sign-out-btn"
                onClick={signOutUser}
                title="Sign Out"
                aria-label="Sign Out"
                className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center shrink-0 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center space-x-2">
                <span className="w-2 h-2 rounded-full bg-[var(--primary)]" />
                <span className="eh-label-md text-[var(--on-surface)]">Guest Mode</span>
              </div>
              <button
                onClick={signInWithGoogle}
                className="eh-keycap px-3 rounded eh-label-md cursor-pointer"
              >
                Sign In
              </button>
            </div>
          )}

          <div className="md:hidden">
            <button
              onClick={onCloseSidebar}
              className="w-full eh-keycap rounded eh-label-md cursor-pointer"
            >
              Close History
            </button>
          </div>
        </div>
      </aside>

      {sidebarOpen && <div onClick={onCloseSidebar} className="fixed inset-0 bg-black/45 z-10 md:hidden" />}

      {/* Main Workspace — Z-0 Monochrome Canvas */}
      <main className="flex-1 flex flex-col overflow-hidden bg-[var(--surface)]">
        {activeEntry ? (
          <>
            {/* Mobile Viewport Header (opaque Z-0 hairline bar, no docked full-bleed glass) */}
            <div
              id="reflection-mobile-bar"
              className="min-h-[52px] px-2 pt-[env(safe-area-inset-top)] bg-[var(--surface)] border-b border-[var(--outline)] flex md:hidden items-center justify-between shrink-0 min-w-0 z-10"
            >
              <div className="flex items-center space-x-1 min-w-0">
                <button
                  id="mobile-back-to-list-btn"
                  data-alias="mobile-sidebar-toggle-btn"
                  onClick={() => {
                    flushPendingSync();
                    setSelectedEntryId(null);
                    if (onToggleSidebar && !sidebarOpen) {
                      onToggleSidebar();
                    }
                  }}
                  aria-label="Back to reflections feed"
                  className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center shrink-0 cursor-pointer"
                  title="Back to Reflections"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                {(saveStatus === 'saving' || saveStatus === 'error' || (saveStatus === 'saved' && showSavedCheckmark)) && (
                  <span
                    id="mobile-autosave-indicator"
                    aria-label={saveStatus === 'saved' ? 'Saved' : saveStatus === 'saving' ? 'Saving' : 'Error'}
                    className="inline-flex shrink-0 items-center transition-opacity duration-300 animate-in fade-in ml-1"
                  >
                    {saveStatus === 'saved' && (
                      <span className="eh-label-sm text-[var(--success)] select-none leading-none">✓ Saved</span>
                    )}
                    {saveStatus === 'saving' && (
                      <span className="w-2 h-2 rounded-full bg-[var(--primary)] animate-pulse" />
                    )}
                    {saveStatus === 'error' && (
                      <span className="w-2 h-2 rounded-full bg-[var(--error)]" />
                    )}
                  </span>
                )}
              </div>

              <div className="flex items-center space-x-1 shrink-0">
                {isGuest && (
                  <button
                    type="button"
                    id="mobile-guest-mode-trigger-btn"
                    onClick={() => setIsGuestSheetOpen(true)}
                    aria-label="Local Mode Details"
                    title="Local Mode (Tap for details)"
                    className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <UserMinus className="w-4 h-4" />
                  </button>
                )}
                <button
                  id="mobile-overflow-menu-btn"
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label="Open reflection options"
                  className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center shrink-0 cursor-pointer"
                  title="Options"
                >
                  <MoreVertical className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Desktop & Tablet Header (hidden md:flex, opaque Z-0 hairline bar) */}
            <div
              id="reflection-desktop-bar"
              className="hidden md:flex px-4 sm:px-6 py-2.5 bg-[var(--surface)] border-b border-[var(--outline)] flex-col gap-1.5 shrink-0 min-w-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0 min-w-0">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
                  {onToggleSidebar && !sidebarOpen && (
                    <button
                      id="desktop-sidebar-expand-btn"
                      data-alias="mobile-sidebar-toggle-btn"
                      onClick={onToggleSidebar}
                      aria-label="Expand journal entries"
                      aria-expanded={false}
                      className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] -ml-1 rounded flex items-center justify-center shrink-0 cursor-pointer"
                      title="Expand Journal Entries"
                    >
                      <BookOpen className="w-4 h-4" />
                    </button>
                  )}
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      id="entry-mood-select"
                      value={activeEntry.mood}
                      onChange={(e) => handleUpdateMetadata({ mood: e.target.value as EntryMood })}
                      className="min-h-[44px] eh-well eh-focus-ring eh-label-md px-3 rounded shrink-0 cursor-pointer"
                      title="Select mood"
                    >
                      {MOODS.map((m) => (
                        <option key={m.value} value={m.value}>{m.icon} {m.label}</option>
                      ))}
                    </select>
                    <LocationTag value={effectiveLocation} onChange={handleLocationChange} />
                  </div>
                  {(saveStatus === 'saving' || saveStatus === 'error' || (saveStatus === 'saved' && showSavedCheckmark)) && (
                    <span
                      id="desktop-autosave-indicator"
                      aria-label={saveStatus === 'saved' ? 'Saved' : saveStatus === 'saving' ? 'Saving' : 'Error'}
                      className="inline-flex shrink-0 items-center transition-opacity duration-300 animate-in fade-in px-1"
                    >
                      {saveStatus === 'saved' && (
                        <span className="eh-label-sm text-[var(--success)] select-none leading-none" title="Saved">✓ Saved</span>
                      )}
                      {saveStatus === 'saving' && (
                        <span className="w-2 h-2 rounded-full bg-[var(--primary)] animate-pulse" title="Saving..." />
                      )}
                      {saveStatus === 'error' && (
                        <span className="w-2 h-2 rounded-full bg-[var(--error)]" title="Error saving" />
                      )}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {isGuest && (
                    <button
                      type="button"
                      id="guest-mode-trigger-btn"
                      onClick={() => setIsGuestSheetOpen(true)}
                      className="eh-keycap w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center shrink-0 cursor-pointer"
                      title="Local Mode (Tap for details)"
                      aria-label="Local Mode Details"
                    >
                      <UserMinus className="w-4 h-4" />
                    </button>
                  )}

                  {isGuest ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={handleExportMarkdown}
                        title="Download as Markdown (.md)"
                        aria-label="Download as Markdown (.md)"
                        className="eh-keycap w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      <button
                        onClick={handleCopyExportText}
                        title="Copy Raw Text to Clipboard"
                        aria-label="Copy Raw Text to Clipboard"
                        className="eh-keycap w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      id="export-entry-btn"
                      onClick={handleExportMarkdown}
                      title="Export reflection as Markdown"
                      aria-label="Export reflection as Markdown"
                      className="eh-keycap w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                  )}

                  {deleteConfirmId === activeEntry.id ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        id="confirm-delete-btn"
                        onClick={() => handleDeleteEntry(activeEntry.id)}
                        className="eh-keycap-danger px-3 rounded eh-label-md cursor-pointer"
                      >
                        Delete
                      </button>
                      <button
                        onClick={() => setDeleteConfirmId(null)}
                        className="eh-keycap px-3 rounded eh-label-md cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      id="delete-entry-btn"
                      onClick={() => setDeleteConfirmId(activeEntry.id)}
                      title="Delete reflection"
                      aria-label="Delete reflection"
                      className="eh-keycap w-11 h-11 min-w-[44px] min-h-[44px] rounded text-[var(--on-surface-variant)] hover:text-[var(--error)] hover:border-[var(--error)] flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Subtle Timestamp Indicator */}
              <div
                id="editor-timestamp-indicator"
                className="flex flex-wrap items-center gap-x-2 gap-y-0.5 eh-label-sm font-normal text-[var(--on-surface-variant)]"
              >
                <span id="created-at-indicator" title={formatDateTime(activeEntry.createdAt)}>
                  Created {formatDateTime(activeEntry.createdAt)}
                </span>
                <span>&middot;</span>
                <span id="last-saved-indicator" title={formatDateTime(activeEntry.updatedAt || activeEntry.createdAt)}>
                  Saved {formatTimeOnly(activeEntry.updatedAt || activeEntry.createdAt)}
                </span>
              </div>
            </div>

            {errorMessage && (
              <SyncErrorBanner
                errorMessage={errorMessage}
                onRetry={handleRetrySave}
                isRetrying={isRetryingSave}
                onDismiss={() => setErrorMessage(null)}
                isLocallySaved={true}
              />
            )}

            {isGuest && (
              <GuestModeBanner
                isOpen={isGuestSheetOpen}
                onClose={() => setIsGuestSheetOpen(false)}
                onSignUp={signInWithGoogle}
              />
            )}

            {/* Dual-Mode Body: Center Canvas + Desktop Right Rail */}
            <div className="flex-1 flex overflow-hidden min-h-0">
              {/* Center Canvas */}
              <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-[var(--surface)]">
                <div className="flex-1 overflow-y-auto px-4 sm:px-8 pt-6 pb-6 space-y-6 bg-[var(--surface)] overscroll-y-contain">
                  {/* Canvas Single Editable Title */}
                  <div className="max-w-3xl mx-auto pb-3 border-b border-[var(--outline)]">
                    <input
                      id="entry-title-input"
                      type="text"
                      value={activeEntry.title === 'Untitled Reflection' ? '' : activeEntry.title}
                      onChange={(e) => handleUpdateMetadata({ title: e.target.value })}
                      onBlur={flushPendingSync}
                      placeholder="Untitled Reflection"
                      className="w-full eh-headline-md text-[var(--on-surface)] placeholder:text-[var(--on-surface-variant)]/50 bg-transparent border-none outline-none focus:outline-none focus:ring-0 p-0 eh-focus-ring rounded"
                    />
                  </div>

                  {activeEntry.messages.length === 0 ? (
                    <div className="max-w-3xl mx-auto py-4 sm:py-8">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div>
                          <h3 className="eh-title-lg text-[var(--on-surface)]">
                            Say what you actually think
                          </h3>
                          <p className="eh-body-sm text-[var(--on-surface-variant)] mt-1">
                            Start typing below or pick a prompt for {getPersonaLabel(preferences.personality)}.
                          </p>
                        </div>

                        {promptInput.trim().length === 0 && (
                          <button
                            type="button"
                            id="shuffle-prompt-btn"
                            onClick={() => {
                              const starters = getStartersForPersonality(preferences.personality);
                              const nextIdx = (starterShuffleIdx + 1) % starters.length;
                              setStarterShuffleIdx(nextIdx);
                              handleSelectStarter(starters[nextIdx]);
                            }}
                            className="eh-keycap inline-flex items-center justify-center space-x-2 px-4 rounded eh-label-md cursor-pointer shrink-0 self-start sm:self-auto"
                            title="Shuffle and load starter prompt"
                          >
                            <Sparkles className="w-4 h-4 text-[var(--primary)] shrink-0" />
                            <span>Shuffle Prompt</span>
                          </button>
                        )}
                      </div>

                      {/* Wrapping Starter Prompt Grid — full readable prompts with zero clipping */}
                      {promptInput.trim().length === 0 && (
                        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
                          {getStartersForPersonality(preferences.personality).map((starter, idx) => (
                            <button
                              key={idx}
                              id={`starter-prompt-btn-${idx}`}
                              type="button"
                              onClick={() => handleSelectStarter(starter)}
                              className="eh-focus-ring min-h-[44px] px-3.5 py-3 rounded bg-[var(--surface-container-low)] hover:bg-[var(--surface-container)] border border-[var(--outline-control)] hover:border-[var(--outline-strong)] text-[var(--on-surface)] eh-body-md text-left whitespace-normal leading-snug transition-colors cursor-pointer"
                            >
                              {starter}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="max-w-3xl mx-auto space-y-5">
                      {activeEntry.messages.map((msg) => (
                        <div key={msg.id} id={`chat-message-${msg.id}`} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                          <div className="flex items-center space-x-2 mb-1.5 px-0.5">
                            <span className="eh-label-sm text-[var(--on-surface-variant)]">
                              {msg.role === 'user' ? 'You' : 'WriteFrankly'}
                            </span>
                            {msg.mode && msg.mode !== 'general' && (
                              <span className="eh-label-sm font-normal px-1.5 py-0.5 rounded-sm bg-[var(--surface-container)] text-[var(--on-surface-variant)] border border-[var(--outline)] capitalize">
                                {msg.mode.replace('_', ' ')}
                              </span>
                            )}
                            <span className="eh-label-sm font-normal text-[var(--on-surface-variant)] tabular-nums">
                              {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>

                          <div
                            className={`relative group rounded p-4 pr-12 eh-body-md max-w-[94%] sm:max-w-[85%] ${
                              msg.role === 'user'
                                ? 'bg-[var(--inverse-surface)] text-[var(--inverse-on-surface)]'
                                : 'bg-[var(--surface-container-low)] border border-[var(--outline)] border-l-2 border-l-[var(--primary)] text-[var(--on-surface)]'
                            }`}
                          >
                            {msg.role === 'user' ? (
                              <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                            ) : (
                              <div className="prose prose-sm dark:prose-invert max-w-none text-[var(--on-surface)] leading-relaxed space-y-2">
                                <Markdown>{msg.content}</Markdown>
                              </div>
                            )}

                            <button
                              id={`copy-msg-btn-${msg.id}`}
                              onClick={() => handleCopyMessage(msg.id, msg.content)}
                              title="Copy text"
                              aria-label="Copy message text"
                              className={`eh-focus-ring absolute top-2 right-2 w-9 h-9 rounded flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer ${
                                msg.role === 'user'
                                  ? 'text-[var(--inverse-on-surface)]/70 hover:text-[var(--inverse-on-surface)] hover:bg-white/10'
                                  : 'text-[var(--on-surface-variant)] hover:text-[var(--on-surface)] hover:bg-[var(--surface-container)]'
                              }`}
                            >
                              {copiedMessageId === msg.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>
                      ))}

                      {isGenerating && (
                        <div className="flex items-start space-x-2 max-w-[85%]">
                          <div className="px-4 py-3 rounded bg-[var(--surface-container-low)] border border-[var(--outline)] text-[var(--on-surface-variant)] flex items-center space-x-2.5">
                            <RefreshCw className="w-4 h-4 text-[var(--on-surface)] animate-spin" />
                            <span className="eh-label-md text-[var(--on-surface)]">Thinking frankly...</span>
                          </div>
                        </div>
                      )}
                      <div ref={messagesEndRef} />
                    </div>
                  )}
                </div>

                {/* Input Composer — Opaque Z-0 hairline surface (no docked full-bleed glass) */}
                <div className="px-4 sm:px-8 py-3.5 bg-[var(--surface)] border-t border-[var(--outline)] shrink-0">
                  {activeEntry.isFinalized ? (
                    <div className="max-w-3xl mx-auto flex flex-col items-center justify-center py-5 px-4 space-y-3 text-center bg-[var(--surface-container-low)] rounded border border-[var(--outline)]">
                      <div className="flex items-center space-x-1.5 text-[var(--success)] bg-[var(--surface)] border border-[var(--outline-control)] px-3 py-1 rounded-sm eh-label-md">
                        <CheckCircle2 className="w-4 h-4 text-[var(--success)]" />
                        <span>Reflection saved and finished</span>
                      </div>
                      <p className="eh-body-sm text-[var(--on-surface-variant)] max-w-md">
                        This journal session has been ended and saved securely. You can start a new reflection, view your archive, or debrief with Frankly.
                      </p>
                      <div className="flex items-center space-x-2 eh-label-sm font-normal text-[var(--on-surface-variant)] tabular-nums">
                        <span id="finalized-word-count">{editorWordCount.words.toLocaleString()} words</span>
                        <span>&middot;</span>
                        <span id="finalized-char-count">{editorWordCount.characters.toLocaleString()} characters</span>
                      </div>
                      <div className="flex items-center pt-1 flex-wrap justify-center gap-2">
                        <button
                          type="button"
                          id="finalized-new-entry-btn"
                          onClick={handleCreateNewEntry}
                          className="eh-keycap-primary px-4 rounded eh-label-md inline-flex items-center space-x-1.5 cursor-pointer"
                          title="Start a new reflection"
                        >
                          <Plus className="w-4 h-4" />
                          <span>New Reflection</span>
                        </button>
                        <button
                          type="button"
                          id="finalized-history-btn"
                          onClick={() => {
                            if (onToggleSidebar) onToggleSidebar();
                          }}
                          className="eh-keycap px-4 rounded eh-label-md inline-flex items-center space-x-1.5 cursor-pointer"
                          title="View all reflections"
                        >
                          <BookOpen className="w-4 h-4 text-[var(--on-surface-variant)]" />
                          <span>My Reflections</span>
                        </button>
                        <button
                          type="button"
                          id="finalized-debrief-btn"
                          onClick={() => {
                            setCheckInTargetEntry(activeEntry);
                            setIsCheckInHubOpen(true);
                          }}
                          className="eh-keycap px-4 rounded eh-label-md inline-flex items-center space-x-1.5 cursor-pointer"
                          title="Start an AI debrief about this reflection"
                        >
                          <Sparkles className="w-4 h-4 text-[var(--accent)]" />
                          <span>Debrief with Frankly &rarr;</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="max-w-3xl mx-auto flex flex-col space-y-2.5">
                      {/* Tone Pop-Up Button hovering just above the chat box */}
                      <div className="flex items-center justify-between">
                        <div className="relative">
                          <button
                            id="chat-tone-popup-btn"
                            type="button"
                            onClick={() => setIsTonePopUpOpen((prev) => !prev)}
                            className="eh-keycap inline-flex items-center space-x-2 px-3.5 rounded eh-label-md cursor-pointer"
                            title={`Tone: ${getPersonaLabel(preferences.personality)}`}
                            aria-haspopup="true"
                            aria-expanded={isTonePopUpOpen}
                          >
                            <Sliders className="w-4 h-4 text-[var(--on-surface-variant)]" />
                            <span>Tone</span>
                            <span className="eh-label-sm font-normal text-[var(--on-surface-variant)] hidden sm:inline">
                              &middot; {getPersonaLabel(preferences.personality)}
                            </span>
                          </button>

                          {/* Pop-up Menu hovering directly above the chat box */}
                          {isTonePopUpOpen && (
                            <>
                              <div
                                className="fixed inset-0 z-30"
                                onClick={() => setIsTonePopUpOpen(false)}
                              />
                              <div
                                id="chat-tone-popup-menu"
                                className="absolute bottom-full left-0 mb-2 z-40 w-72 bg-[var(--surface)] rounded-lg border border-[var(--outline-control)] shadow-xl overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-150"
                              >
                                <div className="px-3 py-2 flex items-center justify-between border-b border-[var(--outline)] bg-[var(--surface-container-low)]">
                                  <span className="eh-label-lg text-[var(--on-surface)]">Tone</span>
                                  <button
                                    type="button"
                                    id="chat-tone-more-settings-btn"
                                    onClick={() => {
                                      setIsTonePopUpOpen(false);
                                      setIsPersonalitySettingsOpen(true);
                                    }}
                                    className="eh-focus-ring rounded px-2 py-1 eh-label-sm text-[var(--accent)] hover:underline flex items-center space-x-1 cursor-pointer min-h-[36px]"
                                    title="Open tone settings modal"
                                  >
                                    <Sliders className="w-3.5 h-3.5" />
                                    <span>Customize</span>
                                  </button>
                                </div>

                                <div className="divide-y divide-[var(--outline)]">
                                  {PERSONALITY_OPTIONS.map((opt) => {
                                    const isActive = normalizePersonality(preferences.personality) === opt.id;
                                    return (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        id={`tone-option-${opt.id}`}
                                        onClick={async () => {
                                          await handleUpdatePreferences({
                                            ...preferences,
                                            personality: opt.id,
                                          });
                                          setIsTonePopUpOpen(false);
                                          setSaveToastMessage(`Tone set to ${opt.label}`);
                                        }}
                                        className={`w-full min-h-[44px] flex items-center justify-between px-3 py-2.5 text-left transition-colors cursor-pointer eh-focus-ring ${
                                          isActive
                                            ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                                            : 'bg-[var(--surface)] hover:bg-[var(--surface-container-low)] text-[var(--on-surface)]'
                                        }`}
                                      >
                                        <div className="min-w-0 flex-1 pr-2">
                                          <p className="eh-label-md">
                                            {opt.label}
                                          </p>
                                          <p className={`eh-body-sm truncate ${isActive ? 'text-[var(--on-primary)]/80' : 'text-[var(--on-surface-variant)]'}`}>
                                            {opt.tagline}
                                          </p>
                                        </div>
                                        {isActive && <Check className="w-4 h-4 text-[var(--on-primary)] shrink-0" />}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Recessed hardware well for reflection composer */}
                      <div className="eh-well rounded p-2 flex items-end gap-2">
                        <textarea
                          ref={inputRef}
                          id="reflection-input-textarea"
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
                          className="flex-1 bg-transparent border-none outline-none ring-0 focus:ring-0 focus:outline-none px-2 py-1.5 eh-body-md text-[var(--on-surface)] placeholder:text-[var(--on-surface-variant)] resize-none leading-relaxed"
                        />

                        <button
                          id="send-reflection-btn"
                          onClick={() => handleSendPrompt()}
                          disabled={!promptInput.trim() || isGenerating}
                          aria-label="Send reflection to Frankly"
                          className="eh-keycap-primary w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center shrink-0 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                        >
                          {isGenerating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                        </button>
                      </div>

                      {/* Editor Footer: Soft Word & Character Count + Save & Finish */}
                      <div id="editor-footer-bar" className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center flex-wrap gap-2 eh-label-sm font-normal text-[var(--on-surface-variant)] tabular-nums">
                          <span id="editor-word-count" className="font-bold text-[var(--on-surface)]">
                            {editorWordCount.words.toLocaleString()} {editorWordCount.words === 1 ? 'word' : 'words'}
                          </span>
                          <span>&middot;</span>
                          <span id="editor-char-count">
                            {editorWordCount.characters.toLocaleString()} {editorWordCount.characters === 1 ? 'character' : 'characters'}
                          </span>
                          {editorWordCount.words > 5000 && (
                            <span
                              id="word-count-limit-indicator"
                              className="inline-flex items-center space-x-1 text-[var(--on-primary-container)] bg-[var(--primary-container)] border border-[var(--outline-control)] px-2 py-0.5 rounded-sm eh-label-sm animate-in fade-in duration-200"
                            >
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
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
                            className="eh-keycap px-4 rounded eh-label-md inline-flex items-center space-x-1.5 cursor-pointer"
                            title="Debrief with Frankly"
                          >
                            <Sparkles className="w-4 h-4 text-[var(--accent)] shrink-0" />
                            <span>Debrief</span>
                          </button>
                          <button
                            type="button"
                            id="save-and-finish-btn"
                            data-alias="end-and-save-btn"
                            onClick={handleSaveAndFinish}
                            className="eh-keycap-primary px-4 rounded eh-label-md cursor-pointer inline-flex items-center space-x-1.5"
                            title="Commit reflection and finish session"
                          >
                            <Check className="w-4 h-4 shrink-0" />
                            <span>Save &amp; Finish</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Desktop 3rd Column (Hairline-separated Inspector Rail, Anti-Card Rule, deduplicated controls) */}
              <aside
                id="desktop-right-rail"
                className="w-[288px] shrink-0 border-l border-[var(--outline)] bg-[var(--surface-container-low)] hidden xl:flex xl:flex-col divide-y divide-[var(--outline)] overflow-y-auto"
              >
                {/* Tone Posture Summary */}
                <div className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="eh-label-lg text-[var(--on-surface)]">AI Tone Posture</span>
                    <button
                      type="button"
                      onClick={() => setIsPersonalitySettingsOpen(true)}
                      className="eh-focus-ring rounded px-2 py-1 eh-label-sm text-[var(--accent)] hover:underline flex items-center space-x-1 cursor-pointer min-h-[36px]"
                      title="Customize Tone"
                    >
                      <Sliders className="w-3.5 h-3.5" />
                      <span>Customize</span>
                    </button>
                  </div>
                  <div>
                    <h4 className="eh-title-md text-[var(--on-surface)]">
                      {getPersonaLabel(preferences.personality)}
                    </h4>
                    <p className="eh-body-sm text-[var(--on-surface-variant)] mt-1">
                      {preferences.personality === 'warm_confidant'
                        ? 'Empathetic, non-judgmental space for emotional clarity and unconditional support.'
                        : preferences.personality === 'objective_challenger'
                        ? 'Rigorous, pragmatic accountability. Unpacks unexamined assumptions directly.'
                        : 'Reflective, philosophical inquiry using targeted Socratic questions.'}
                    </p>
                  </div>
                </div>

                {/* Read-only Telemetry Inspector (Mood & Location live once in header) */}
                <div className="p-4 space-y-3">
                  <span className="eh-label-lg text-[var(--on-surface)] block">Telemetry</span>
                  <dl className="space-y-2 eh-body-sm">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--on-surface-variant)]">Volume</dt>
                      <dd className="eh-label-sm text-[var(--on-surface)] tabular-nums">
                        {editorWordCount.words.toLocaleString()} words &middot; {editorWordCount.characters.toLocaleString()} chars
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--on-surface-variant)]">Turns</dt>
                      <dd className="eh-label-sm text-[var(--on-surface)] tabular-nums">
                        {activeEntry.messages.length}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--on-surface-variant)]">Created</dt>
                      <dd className="text-[var(--on-surface-variant)] truncate max-w-[150px] tabular-nums" title={formatDateTime(activeEntry.createdAt)}>
                        {formatDateTime(activeEntry.createdAt)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--on-surface-variant)]">Last Saved</dt>
                      <dd className="text-[var(--on-surface-variant)] truncate max-w-[150px] tabular-nums" title={formatDateTime(activeEntry.updatedAt || activeEntry.createdAt)}>
                        {formatTimeOnly(activeEntry.updatedAt || activeEntry.createdAt)}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* Holistic Debrief Action */}
                <div className="p-4 space-y-3">
                  <div className="flex items-center space-x-2">
                    <Sparkles className="w-4 h-4 text-[var(--accent)]" />
                    <span className="eh-label-lg text-[var(--on-surface)]">Holistic Debrief</span>
                  </div>
                  <p className="eh-body-sm text-[var(--on-surface-variant)]">
                    Ready to synthesize? Unpack tensions, examine cognitive patterns, or find clarity with Frankly.
                  </p>
                  <button
                    type="button"
                    id="rail-entry-debrief-btn"
                    onClick={() => {
                      flushPendingSync();
                      setCheckInTargetEntry(activeEntry);
                      setIsCheckInHubOpen(true);
                    }}
                    className="w-full eh-keycap px-4 rounded eh-label-md flex items-center justify-center space-x-2 cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-[var(--accent)]" />
                    <span>Debrief with Frankly</span>
                  </button>
                </div>
              </aside>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col bg-[var(--surface)]">
            {/* Top Toolbar in Empty State (opaque Z-0 hairline bar) */}
            <div className="min-h-[56px] pt-[env(safe-area-inset-top)] px-4 sm:px-6 border-b border-[var(--outline)] bg-[var(--surface)] flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-2">
                {onToggleSidebar && (
                  <button
                    id="empty-mobile-sidebar-toggle-btn"
                    onClick={onToggleSidebar}
                    aria-label={sidebarOpen ? 'Collapse journal entries' : 'Expand journal entries'}
                    aria-expanded={sidebarOpen}
                    className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] -ml-1 rounded flex items-center justify-center cursor-pointer"
                    title={sidebarOpen ? 'Collapse Journal Entries' : 'Expand Journal Entries'}
                  >
                    <BookOpen className="w-4 h-4 text-[var(--on-surface)]" />
                  </button>
                )}
                <span className="eh-label-lg text-[var(--on-surface-variant)]">My Reflections</span>
              </div>
              <button
                id="empty-checkin-hub-btn"
                onClick={() => {
                  flushPendingSync();
                  setCheckInTargetEntry(null);
                  setIsCheckInHubOpen(true);
                }}
                className="eh-keycap inline-flex items-center space-x-2 px-3.5 rounded eh-label-md cursor-pointer"
                title="Open My Reflections & Debrief"
              >
                <BookOpen className="w-4 h-4 text-[var(--on-surface-variant)]" />
                <span>My Reflections &amp; Debrief</span>
              </button>
            </div>

            <div className="flex-1 flex items-center justify-center p-6 text-center">
              <div className="max-w-md space-y-3">
                <h2 className="eh-headline-md text-[var(--on-surface)]">Welcome to WriteFrankly</h2>
                <p className="eh-body-md text-[var(--on-surface-variant)]">
                  Select an entry from your journal history, start a new reflection, or open My Reflections &amp; Debrief for a holistic debrief.
                </p>
                <div className="pt-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
                  <button
                    id="empty-state-new-entry-btn"
                    onClick={handleCreateNewEntry}
                    className="eh-keycap-primary inline-flex items-center justify-center space-x-2 px-5 rounded eh-label-lg cursor-pointer select-none"
                    title="Start a new reflection"
                  >
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>New Reflection</span>
                  </button>
                  <button
                    id="empty-state-checkin-btn"
                    onClick={() => {
                      flushPendingSync();
                      setCheckInTargetEntry(null);
                      setIsCheckInHubOpen(true);
                    }}
                    className="eh-keycap inline-flex items-center justify-center space-x-2 px-4 rounded eh-label-lg cursor-pointer"
                    title="View past debriefs and reflections"
                  >
                    <BookOpen className="w-4 h-4 text-[var(--on-surface-variant)]" />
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
        contentClassName="bg-[var(--surface)] text-[var(--on-surface)] rounded-t-xl shadow-2xl border-t border-[var(--outline-control)] p-4 space-y-4 max-h-[85vh] overflow-y-auto"
      >
        {activeEntry && (
          <>
            {/* Pull / Drag Indicator */}
            <div className="w-10 h-1 rounded-full bg-[var(--outline-control)] mx-auto -mt-1 mb-2" />

            {/* Sheet Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[var(--outline)] gap-2">
              <div className="min-w-0">
                <ModalDialogTitle asChild>
                  <h3 className="eh-title-md text-[var(--on-surface)] truncate">
                    {activeEntry.title || 'Untitled Reflection'}
                  </h3>
                </ModalDialogTitle>
                <ModalDialogDescription asChild>
                  <p className="eh-body-sm text-[var(--on-surface-variant)]">Reflection Options</p>
                </ModalDialogDescription>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setDeleteConfirmId(null);
                }}
                aria-label="Close options"
                className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] -mr-1 rounded flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sheet Controls */}
            <div className="space-y-3.5">
              {/* Mood Picker */}
              <div>
                <label htmlFor="mobile-entry-mood-select" className="block eh-label-md text-[var(--on-surface-variant)] mb-1.5">
                  Mood
                </label>
                <select
                  id="mobile-entry-mood-select"
                  value={activeEntry.mood}
                  onChange={(e) => handleUpdateMetadata({ mood: e.target.value as EntryMood })}
                  className="w-full min-h-[44px] eh-well eh-focus-ring eh-body-md px-3 rounded cursor-pointer"
                >
                  {MOODS.map((m) => (
                    <option key={m.value} value={m.value}>{m.icon} {m.label}</option>
                  ))}
                </select>
              </div>

              {/* Location Tag */}
              <div>
                <label className="block eh-label-md text-[var(--on-surface-variant)] mb-1.5">
                  Location
                </label>
                <div className="flex items-center">
                  <LocationTag value={effectiveLocation} onChange={handleLocationChange} />
                </div>
              </div>

              {/* AI Personality Setting */}
              <div>
                <label className="block eh-label-md text-[var(--on-surface-variant)] mb-1.5">
                  AI Personality
                </label>
                <button
                  type="button"
                  id="mobile-sheet-tone-btn"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setIsPersonalitySettingsOpen(true);
                  }}
                  className="w-full eh-keycap flex items-center justify-between px-3.5 rounded eh-label-md cursor-pointer"
                >
                  <div className="flex items-center space-x-2">
                    <Sliders className="w-4 h-4 text-[var(--on-surface-variant)]" />
                    <span>{getPersonaLabel(preferences.personality)}</span>
                  </div>
                  <span className="eh-label-sm text-[var(--accent)]">Change</span>
                </button>
              </div>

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
                className="w-full eh-keycap-primary flex items-center justify-center space-x-2 px-4 rounded eh-label-lg cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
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
                  className="eh-keycap flex items-center justify-center space-x-1.5 px-3 rounded eh-label-md cursor-pointer"
                >
                  <Download className="w-4 h-4 text-[var(--on-surface-variant)]" />
                  <span>Export .md</span>
                </button>
                <button
                  type="button"
                  id="mobile-sheet-copy-btn"
                  onClick={() => {
                    handleCopyExportText();
                    setMobileMenuOpen(false);
                  }}
                  className="eh-keycap flex items-center justify-center space-x-1.5 px-3 rounded eh-label-md cursor-pointer"
                >
                  <Copy className="w-4 h-4 text-[var(--on-surface-variant)]" />
                  <span>Copy Text</span>
                </button>
              </div>

              {/* Delete Entry */}
              <div className="pt-3 border-t border-[var(--outline)]">
                {deleteConfirmId === activeEntry.id ? (
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      id="mobile-sheet-confirm-delete-btn"
                      onClick={() => {
                        handleDeleteEntry(activeEntry.id);
                        setMobileMenuOpen(false);
                      }}
                      className="flex-1 eh-keycap-danger rounded eh-label-lg text-center cursor-pointer"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmId(null)}
                      className="eh-keycap px-4 rounded eh-label-lg cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    id="mobile-sheet-delete-btn"
                    onClick={() => setDeleteConfirmId(activeEntry.id)}
                    className="w-full eh-keycap flex items-center justify-center space-x-2 rounded border-[var(--error)] text-[var(--error)] eh-label-lg cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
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
                  } else {
                    setEntries((prev) => prev.map((e) => (e.id === targetEntry.id ? updated : e)));
                    if (user) await saveJournalEntry(user.uid, updated);
                  }
                }
              : undefined
          }
          isGuest={isGuest}
          onSaveSuccess={(msg) => setSaveToastMessage(msg || 'Debrief saved successfully')}
        />
      )}

      {/* Customizable AI Personality Settings Modal */}
      <PersonalitySettings
        isOpen={isPersonalitySettingsOpen}
        onClose={() => setIsPersonalitySettingsOpen(false)}
        currentPreferences={preferences}
        onSave={handleUpdatePreferences}
      />

      {/* Intent-Driven Guest Account Toast Prompt */}
      {isGuest && showGuestAccountPrompt && (
        <GuestAccountToast
          onSignUp={signInWithGoogle}
          onClose={() => setShowGuestAccountPrompt(false)}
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

