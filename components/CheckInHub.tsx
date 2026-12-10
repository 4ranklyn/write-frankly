'use client';

import React, { useState, useRef, useEffect } from 'react';
import { JournalEntry, ChatMessage, UserPreferences, AIPersonality, getPersonaLabel } from '@/types/journal';
import { Send, X, RefreshCw, Sparkles, Sliders, MapPin, BookOpen, Check } from 'lucide-react';
import { generateUniqueId, getCurrentTimestamp, formatDateTime } from '@/lib/utils';
import { sanitizePayload } from '@/lib/sanitizer';
import { extractDebriefMessages } from '@/lib/debrief-messages';
import ReactMarkdown from 'react-markdown';
import { PersonalitySettings } from '@/components/PersonalitySettings';
import { getStoredUserPreferences, saveUserPreferences } from '@/lib/journal-service';
import { ModalDialog, ModalDialogTitle } from '@/components/ui/ModalDialog';

interface CheckInHubProps {
  entry?: JournalEntry | null;
  recentEntries?: JournalEntry[];
  onClose: () => void;
  onSaveMessages?: (messages: ChatMessage[]) => Promise<void>;
  isGuest?: boolean;
  preferences?: UserPreferences;
  onUpdatePreferences?: (preferences: UserPreferences) => Promise<void> | void;
  userId?: string;
  onSaveSuccess?: (message?: string) => void;
}

export function CheckInHub({
  entry,
  recentEntries = [],
  onClose,
  onSaveMessages,
  preferences,
  onUpdatePreferences,
  userId,
  onSaveSuccess,
}: CheckInHubProps) {
  const isGlobal = !entry;
  const recentEntriesToUse = isGlobal ? (recentEntries || []).slice(0, 5) : [];

  const [userPreferences, setUserPreferences] = useState<UserPreferences>(() => {
    return preferences || getStoredUserPreferences(userId);
  });
  const [isPersonalityModalOpen, setIsPersonalityModalOpen] = useState(false);
  
  // For specific entry, initialize with existing debrief messages if present
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    if (entry && entry.messages) {
      const existingDebrief = entry.messages.filter((m) => m.mode === 'debrief');
      if (existingDebrief.length > 0) return existingDebrief;
    }
    return [];
  });

  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [debriefPhase, setDebriefPhase] = useState<'idle' | 'reading' | 'synthesizing' | 'streaming'>('idle');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isUserScrolledUp = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const persistDebriefMessages = async (candidateMessages: ChatMessage[]) => {
    if (isGlobal || !entry || !onSaveMessages) return;
    const debriefOnly = extractDebriefMessages(candidateMessages);
    if (debriefOnly.length === 0) return;
    const sanitized = JSON.parse(JSON.stringify(sanitizePayload(debriefOnly))) as ChatMessage[];
    await onSaveMessages(sanitized);
  };

  const handleScroll = () => {
    if (scrollContainerRef.current) {
      const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
      isUserScrolledUp.current = scrollHeight - (scrollTop + clientHeight) > 80;
    }
  };

  useEffect(() => {
    if (!isUserScrolledUp.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, debriefPhase]);

  // Close on ESC key without losing background state
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (abortControllerRef.current) {
          abortControllerRef.current.abort();
          abortControllerRef.current = null;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, [onClose]);

  // Initial debrief / synthesis trigger with streaming and progressive micro-feedback
  useEffect(() => {
    let mounted = true;

    const triggerDebrief = async () => {
      setIsLoading(true);
      setDebriefPhase('reading');

      const phaseTimer = setTimeout(() => {
        if (mounted) {
          setDebriefPhase((prev) => (prev === 'reading' ? 'synthesizing' : prev));
        }
      }, 1500);

      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      const timeoutId = setTimeout(() => {
        abortController.abort();
      }, 15000);

      try {
        let promptPayload = '';
        let modePayload: 'debrief' | 'global_checkin' = 'debrief';
        let titlePayload = 'Holistic Check-in';
        let moodPayload = 'thoughtful';

        if (isGlobal) {
          modePayload = 'global_checkin';
          if (recentEntriesToUse.length > 0) {
            moodPayload = recentEntriesToUse[0]?.mood || 'thoughtful';
            const excerpts = recentEntriesToUse
              .map((e, idx) => {
                const dateStr = formatDateTime(e.createdAt);
                const moodStr = e.mood ? `Mood: ${e.mood}` : '';
                const textPreview =
                  (e.initialThought || e.messages.map((m) => m.content).join(' ')).trim().slice(0, 300) ||
                  'Brief reflection';
                return `[Entry ${idx + 1} | ${dateStr}${moodStr ? ` | ${moodStr}` : ''} | "${e.title || 'Untitled'}"]\n${textPreview}`;
              })
              .join('\n\n');

            promptPayload = `Here are my recent journal reflections and emotional trajectory:\n\n${excerpts}\n\nPlease check in with me as my holistic confidant. Review my recent themes and emotional trajectory, welcome me back, summarize the mood pattern gently, and ask how I am feeling right now in this moment.`;
          } else {
            promptPayload =
              'I am opening the Check-in Hub for the first time without any prior saved entries. Please welcome me warmly and ask how I am feeling right now in this moment.';
          }
        } else if (entry) {
          modePayload = 'debrief';
          titlePayload = entry.title || 'Reflection';
          moodPayload = entry.mood || 'thoughtful';
          promptPayload =
            entry.initialThought ||
            entry.messages.map((m) => m.content).join(' ') ||
            'I just finished writing my journal entry.';
        }

        const localityPayload = entry?.location || (isGlobal ? recentEntriesToUse[0]?.location : undefined);

        const response = await fetch('/api/gemini/reflect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reflectionText: promptPayload,
            prompt: promptPayload,
            mode: modePayload,
            history: [],
            title: titlePayload,
            mood: moodPayload,
            locality: localityPayload || undefined,
            tone: userPreferences.personality,
            personality: userPreferences.personality,
            customToneDirective: userPreferences.customToneDirective,
          }),
          signal: abortController.signal,
        });

        if (!response.ok) {
          const errBody = await response.text().catch(() => '');
          let errMsg = `Status ${response.status}`;
          try {
            const parsed = JSON.parse(errBody);
            errMsg = parsed.error || errMsg;
          } catch {
            if (errBody) errMsg = errBody;
          }
          throw new Error(errMsg);
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error('Response stream is not readable');
        const decoder = new TextDecoder('utf-8');
        let accumulatedText = '';
        const aiMsgId = generateUniqueId('msg_ai');

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (chunk) {
            clearTimeout(phaseTimer);
            accumulatedText += chunk;
            if (mounted) {
              setDebriefPhase('streaming');
              setMessages((prev) => {
                const exists = prev.some((m) => m.id === aiMsgId);
                if (!exists) {
                  return [
                    ...prev,
                    {
                      id: aiMsgId,
                      role: 'assistant',
                      content: accumulatedText,
                      timestamp: getCurrentTimestamp(),
                      mode: modePayload,
                    },
                  ];
                }
                return prev.map((m) => (m.id === aiMsgId ? { ...m, content: accumulatedText } : m));
              });
            }
          }
        }

        // On complete stream arrival: sanitize and non-blockingly persist
        if (mounted && accumulatedText) {
          const finalAiMessage: ChatMessage = {
            id: aiMsgId,
            role: 'assistant',
            content: accumulatedText,
            timestamp: getCurrentTimestamp(),
            mode: modePayload,
          };
          const updatedMessages = [finalAiMessage];
          setMessages(updatedMessages);
          if (!isGlobal && entry && onSaveMessages) {
            await persistDebriefMessages(updatedMessages);
          }
        }
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') {
          console.log('[CheckInHub] Debrief stream aborted by user');
        } else {
          console.error('Error during check-in hub debrief:', err);
        }
      } finally {
        clearTimeout(phaseTimer);
        clearTimeout(timeoutId);
        if (mounted) {
          setIsLoading(false);
          setDebriefPhase('idle');
        }
      }
    };

    if (messages.length === 0) {
      triggerDebrief();
    }

    return () => {
      mounted = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSend = async () => {
    if (!input.trim() || isLoading) return;
    const userText = input.trim();
    setInput('');

    const turnMode: 'debrief' | 'global_checkin' = isGlobal ? 'global_checkin' : 'debrief';

    const userMsg: ChatMessage = {
      id: generateUniqueId('msg_user'),
      role: 'user',
      content: userText,
      timestamp: getCurrentTimestamp(),
      mode: turnMode,
    };

    const newMessages = [...messages, userMsg];
    setMessages(newMessages);

    // Optimistic background persistence of user input (entry-scoped debrief only)
    if (!isGlobal && entry && onSaveMessages) {
      persistDebriefMessages(newMessages).catch((e) => console.warn('Optimistic save notice:', e));
    }

    setIsLoading(true);
    setDebriefPhase('reading');

    const phaseTimer = setTimeout(() => {
      setDebriefPhase((prev) => (prev === 'reading' ? 'synthesizing' : prev));
    }, 1500);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    const timeoutId = setTimeout(() => {
      abortController.abort();
    }, 15000);

    try {
      const response = await fetch('/api/gemini/reflect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reflectionText: userText,
          prompt: userText,
          history: newMessages,
          mode: turnMode,
          tone: userPreferences.personality,
          personality: userPreferences.personality,
          customToneDirective: userPreferences.customToneDirective,
        }),
        signal: abortController.signal,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        let errMsg = `Status ${response.status}`;
        try {
          const parsed = JSON.parse(errBody);
          errMsg = parsed.error || errMsg;
        } catch {
          if (errBody) errMsg = errBody;
        }
        throw new Error(errMsg);
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error('Response stream is not readable');
      const decoder = new TextDecoder('utf-8');
      let accumulatedText = '';
      const aiMsgId = generateUniqueId('msg_ai');

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        if (chunk) {
          clearTimeout(phaseTimer);
          accumulatedText += chunk;
          setDebriefPhase('streaming');
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === aiMsgId);
            if (!exists) {
              return [
                ...prev,
                {
                  id: aiMsgId,
                  role: 'assistant',
                  content: accumulatedText,
                  timestamp: getCurrentTimestamp(),
                  mode: turnMode,
                },
              ];
            }
            return prev.map((m) => (m.id === aiMsgId ? { ...m, content: accumulatedText } : m));
          });
        }
      }

      if (accumulatedText) {
        const aiMsg: ChatMessage = {
          id: aiMsgId,
          role: 'assistant',
          content: accumulatedText,
          timestamp: getCurrentTimestamp(),
          mode: turnMode,
        };
        const finalMessages = [...newMessages, aiMsg];
        setMessages(finalMessages);
        if (!isGlobal && entry && onSaveMessages) {
          await persistDebriefMessages(finalMessages);
        }
      }
    } catch (e: unknown) {
      if ((e as Error)?.name === 'AbortError') {
        console.log('[CheckInHub] Stream aborted by user');
      } else {
        console.error('Error in check-in conversation stream:', e);
      }
    } finally {
      clearTimeout(phaseTimer);
      clearTimeout(timeoutId);
      setIsLoading(false);
      setDebriefPhase('idle');
    }
  };

  const handleFinishDebrief = async () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (!isGlobal && entry && onSaveMessages && messages.length > 0) {
      await persistDebriefMessages(messages);
    }
    if (!isGlobal && entry && onSaveSuccess) {
      onSaveSuccess('Debrief saved successfully');
    }
    onClose();
  };

  return (
    <>
      <ModalDialog
        open={true}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        variant="center"
        overlayId="checkin-hub-modal-overlay"
        contentId="checkin-hub-modal-card"
        description={
          isGlobal
            ? recentEntriesToUse.length > 0
              ? `Debrief and synthesis across ${recentEntriesToUse.length} recent reflection${recentEntriesToUse.length === 1 ? '' : 's'}`
              : 'Holistic confidant check-in'
            : `AI reflection debrief for ${entry?.title || 'Reflection'}`
        }
        overlayClassName="bg-black/55 backdrop-blur-xs p-3 sm:p-5 overflow-hidden"
        contentClassName="max-w-xl sm:max-w-2xl bg-[var(--surface)] border border-[var(--outline-control)] rounded-lg shadow-2xl p-4 sm:p-5 flex flex-col h-[85vh] max-h-[720px] min-h-[460px] text-[var(--on-surface)] overflow-hidden"
      >
        {/* Mobile Drag Handle */}
        <div className="w-10 h-1 rounded-full bg-[var(--outline-control)] mx-auto mb-2.5 shrink-0 sm:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between pb-3.5 border-b border-[var(--outline)] shrink-0 gap-3">
          <div className="flex items-start space-x-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded bg-[var(--surface-container)] border border-[var(--outline-control)] flex items-center justify-center text-[var(--on-surface)] shrink-0 mt-0.5">
              <BookOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-baseline justify-between gap-2 pr-2">
                <ModalDialogTitle asChild>
                  <h2 className="eh-title-md text-[var(--on-surface)] truncate">
                    {isGlobal ? 'Debrief & Synthesis' : 'Reflection Debrief'}
                  </h2>
                </ModalDialogTitle>
                <span className="eh-label-sm text-[var(--on-surface-variant)] truncate hidden sm:inline font-normal">
                  {isGlobal
                    ? recentEntriesToUse.length > 0
                      ? `${recentEntriesToUse.length} reflection${recentEntriesToUse.length === 1 ? '' : 's'}`
                      : 'Holistic confidant check-in'
                    : `"${entry?.title || 'Reflection'}"`}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="eh-label-sm px-2 py-0.5 rounded-sm bg-[var(--surface-container)] text-[var(--on-surface-variant)] border border-[var(--outline)] shrink-0">
                  {isGlobal ? 'Archive' : 'Entry'}
                </span>
                {(entry?.location || (isGlobal && recentEntriesToUse[0]?.location)) && (
                  <span
                    id="checkin-hub-location-badge"
                    className="inline-flex items-center space-x-1 eh-label-sm px-2 py-0.5 rounded-sm bg-[var(--surface-container)] text-[var(--on-surface-variant)] border border-[var(--outline)] shrink-0"
                    title={`Setting: ${entry?.location || recentEntriesToUse[0]?.location}`}
                  >
                    <MapPin className="w-3 h-3 text-[var(--on-surface-variant)]" />
                    <span className="truncate max-w-[120px]">{entry?.location || recentEntriesToUse[0]?.location}</span>
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center space-x-2 shrink-0">
            <button
              type="button"
              id="finish-debrief-btn"
              onClick={handleFinishDebrief}
              className="eh-keycap-primary inline-flex items-center space-x-1.5 px-4 rounded eh-label-lg cursor-pointer"
              title="Save debrief and finish"
            >
              <Check className="w-4 h-4" />
              <span>Done</span>
            </button>
            <button
              id="close-checkin-hub-btn"
              onClick={onClose}
              className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center cursor-pointer"
              aria-label="Close My Reflections & Debrief"
              title="Close (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Conversation */}
        <div ref={scrollContainerRef} onScroll={handleScroll} className="flex-1 min-h-0 overflow-y-auto py-4 space-y-4 pr-1">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div className="flex items-center space-x-2 mb-1 px-1">
                <span className="eh-label-sm text-[var(--on-surface-variant)]">
                  {msg.role === 'user' ? 'You' : 'Frankly'}
                </span>
                <span className="eh-label-sm text-[var(--on-surface-variant)] font-normal tabular-nums">
                  {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>

              <div
                className={`max-w-[90%] sm:max-w-[82%] p-3.5 eh-body-md ${
                  msg.role === 'user'
                    ? 'bg-[var(--inverse-surface)] text-[var(--inverse-on-surface)] rounded'
                    : 'bg-[var(--surface-container-low)] border-l-2 border-l-[var(--primary)] border border-[var(--outline)] text-[var(--on-surface)] rounded'
                }`}
              >
                {msg.role === 'assistant' ? (
                  <div className="prose prose-sm dark:prose-invert max-w-none text-[var(--on-surface)] leading-relaxed space-y-2">
                    <ReactMarkdown>{msg.content}</ReactMarkdown>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                )}
              </div>
            </div>
          ))}

          {isLoading && debriefPhase !== 'streaming' && (
            <div className="flex items-start space-x-2 animate-in fade-in duration-200">
              <div
                id="debrief-loading-shimmer"
                aria-label="AI is generating reflection debrief"
                className="px-4 py-3 rounded bg-[var(--surface-container-low)] border border-[var(--outline)] text-[var(--on-surface-variant)] flex items-center space-x-3"
              >
                <div className="relative flex items-center justify-center">
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--primary)]/40 animate-ping absolute" />
                  <span className="w-2 h-2 rounded-full bg-[var(--primary)]" />
                </div>
                <span className="eh-label-md text-[var(--on-surface-variant)]">
                  {debriefPhase === 'synthesizing' ? 'Synthesizing...' : 'Reading reflection...'}
                </span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input Composer */}
        <div className="pt-3 shrink-0 border-t border-[var(--outline)]">
          <div className="relative flex items-end gap-2">
            <textarea
              id="checkin-hub-input-textarea"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="Speak candidly with Frankly... (Enter to send, Shift+Enter for newline)"
              className="w-full resize-none eh-well eh-focus-ring rounded px-3.5 py-2.5 eh-body-md placeholder:text-[var(--on-surface-variant)] leading-relaxed"
              rows={2}
            />
            <button
              id="send-checkin-message-btn"
              onClick={handleSend}
              disabled={!input.trim() || isLoading}
              aria-label="Send message to Frankly"
              className="eh-keycap-primary w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center shrink-0 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              {isLoading ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between eh-label-sm text-[var(--on-surface-variant)] font-normal px-0.5">
            <span>Esc to close · Enter to send</span>
            <span>Frankly Debrief</span>
          </div>
        </div>
      </ModalDialog>

      {/* Personality & Tone Settings Modal */}
      <PersonalitySettings
        isOpen={isPersonalityModalOpen}
        onClose={() => setIsPersonalityModalOpen(false)}
        currentPreferences={userPreferences}
        onSave={async (updated) => {
          setUserPreferences(updated);
          if (onUpdatePreferences) {
            await onUpdatePreferences(updated);
          } else if (userId) {
            await saveUserPreferences(userId, updated);
          }
        }}
      />
    </>
  );
}
