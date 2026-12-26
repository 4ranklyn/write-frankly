'use client';

import React, { useState, useRef, useEffect } from 'react';
import { JournalEntry, ChatMessage, UserPreferences, AIPersonality, getPersonaLabel } from '@/types/journal';
import { Send, X, RefreshCw, Sparkles, Sliders, MapPin, BookOpen, Check } from 'lucide-react';
import { generateUniqueId, getCurrentTimestamp, formatDateTime } from '@/lib/utils';
import { sanitizePayload } from '@/lib/sanitizer';
import { fetchWithAuth } from '@/lib/auth-fetch';
import { extractDebriefMessages } from '@/lib/debrief-messages';
import ReactMarkdown from 'react-markdown';
import { PersonalitySettings } from '@/components/PersonalitySettings';
import { CloudSyncError, getStoredUserPreferences, saveUserPreferences } from '@/lib/journal-service';
import { ModalDialog, ModalDialogTitle } from '@/components/ui/ModalDialog';
import { FormField } from '@/components/ui/FormField';
import { StatusRegion } from '@/components/ui/StatusRegion';

interface CheckInHubProps {
  entry?: JournalEntry | null;
  recentEntries?: JournalEntry[];
  onClose: () => void;
  onSaveMessages?: (messages: ChatMessage[]) => Promise<boolean | void>;
  isGuest?: boolean;
  preferences?: UserPreferences;
  onUpdatePreferences?: (preferences: UserPreferences) => Promise<boolean | void> | void;
  userId?: string;
  onSaveSuccess?: (message?: string) => void;
  onSyncError?: (error: CloudSyncError) => void;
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
  onSyncError,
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

  const persistDebriefMessages = async (candidateMessages: ChatMessage[]): Promise<boolean> => {
    if (isGlobal || !entry || !onSaveMessages) return true;
    const debriefOnly = extractDebriefMessages(candidateMessages);
    if (debriefOnly.length === 0) return true;
    const sanitized = JSON.parse(JSON.stringify(sanitizePayload(debriefOnly))) as ChatMessage[];
    try {
      const result = await onSaveMessages(sanitized);
      return result !== false;
    } catch (err: unknown) {
      if (err instanceof CloudSyncError) {
        onSyncError?.(err);
        return false;
      }
      console.error('Failed to persist debrief messages:', err);
      return false;
    }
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

        const response = await fetchWithAuth('/api/gemini/reflect', {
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
      const response = await fetchWithAuth('/api/gemini/reflect', {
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
    let saved = true;
    if (!isGlobal && entry && onSaveMessages && messages.length > 0) {
      saved = await persistDebriefMessages(messages);
    }
    if (saved && !isGlobal && entry && onSaveSuccess) {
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
        overlayClassName="bg-black/50 backdrop-blur-sm p-3 sm:p-5 overflow-hidden"
        contentClassName="max-w-xl sm:max-w-2xl bg-neutral-900 border border-neutral-800 rounded-2xl shadow-2xl p-4 sm:p-5 flex flex-col h-[85vh] max-h-[720px] min-h-[460px] text-neutral-100 overflow-hidden"
      >
        {/* Mobile Drag Handle */}
        <div className="w-10 h-1 rounded-full bg-neutral-700/60 mx-auto mb-2.5 shrink-0 sm:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between pb-3 shrink-0">
          <div className="flex items-start space-x-3 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-xl bg-neutral-800 border border-neutral-700/80 flex items-center justify-center text-neutral-200 shrink-0 mt-0.5">
              <BookOpen className="w-4 h-4 text-neutral-300" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-baseline justify-between gap-2 pr-2">
                <ModalDialogTitle asChild>
                  <h2 className="text-sm sm:text-base font-semibold text-neutral-100 tracking-tight truncate">
                    {isGlobal ? 'Debrief & Synthesis' : 'Reflection Debrief'}
                  </h2>
                </ModalDialogTitle>
                <span className="text-[11px] text-neutral-400 truncate hidden sm:inline font-normal">
                  {isGlobal
                    ? recentEntriesToUse.length > 0
                      ? `${recentEntriesToUse.length} reflection${recentEntriesToUse.length === 1 ? '' : 's'}`
                      : 'Holistic confidant check-in'
                    : `"${entry?.title || 'Reflection'}"`}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-neutral-800/90 text-neutral-300 border border-neutral-700/80 shrink-0">
                  {isGlobal ? 'Archive' : 'Entry'}
                </span>
                {(entry?.location || (isGlobal && recentEntriesToUse[0]?.location)) && (
                  <span
                    id="checkin-hub-location-badge"
                    className="inline-flex items-center space-x-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-neutral-800/80 text-neutral-300 border border-neutral-700/80 shrink-0"
                    title={`Setting: ${entry?.location || recentEntriesToUse[0]?.location}`}
                  >
                    <MapPin className="w-2.5 h-2.5 text-neutral-400" />
                    <span className="truncate max-w-[110px]">{entry?.location || recentEntriesToUse[0]?.location}</span>
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center space-x-1.5 shrink-0 ml-3 pt-0.5">
            <button
              type="button"
              id="finish-debrief-btn"
              onClick={handleFinishDebrief}
              className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-xs font-medium transition-colors cursor-pointer shadow-xs"
              title="Save debrief and finish"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Done</span>
            </button>
            <button
              id="close-checkin-hub-btn"
              onClick={onClose}
              className="p-1.5 text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 rounded-xl transition-colors cursor-pointer"
              aria-label="Close My Reflections & Debrief"
              title="Close (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Conversation */}
        <div ref={scrollContainerRef} onScroll={handleScroll} className="flex-1 min-h-0 overflow-y-auto py-3 space-y-3 pr-1">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div className="flex items-center space-x-2 mb-1 px-1">
                <span className="text-[10px] font-medium text-neutral-400">
                  {msg.role === 'user' ? 'You' : 'Frankly'}
                </span>
                <span className="text-[10px] text-neutral-500">
                  {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>

              <div
                className={`max-w-[88%] sm:max-w-[80%] rounded-2xl p-3.5 text-xs sm:text-sm transition-all duration-150 ${
                  msg.role === 'user'
                    ? 'bg-white text-neutral-900 rounded-tr-xs shadow-xs font-normal'
                    : 'bg-neutral-800/90 border border-neutral-700/70 text-neutral-100 rounded-tl-xs shadow-xs'
                }`}
              >
                {msg.role === 'assistant' ? (
                  <div className="prose prose-invert prose-sm max-w-none text-neutral-100 leading-relaxed space-y-2 text-[13px]">
                    <ReactMarkdown>{msg.content}</ReactMarkdown>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap leading-relaxed text-[13px]">{msg.content}</p>
                )}
              </div>
            </div>
          ))}

          {isLoading && debriefPhase !== 'streaming' && (
            <div className="flex items-start space-x-2 animate-in fade-in duration-200">
              <StatusRegion
                id="debrief-loading-shimmer"
                message="AI is generating reflection debrief"
                className="px-4 py-3 rounded-2xl bg-neutral-800/80 border border-neutral-700/60 text-neutral-300 rounded-tl-xs flex items-center space-x-3 shadow-xs"
              >
                <div aria-hidden="true" className="relative flex items-center justify-center">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400/40 animate-ping absolute" />
                  <span className="w-2 h-2 rounded-full bg-amber-400/90" />
                </div>
                <div aria-hidden="true" className="flex items-center space-x-1.5 py-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-neutral-400/70 animate-pulse [animation-duration:1.2s] [animation-delay:0ms]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-neutral-400/70 animate-pulse [animation-duration:1.2s] [animation-delay:200ms]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-neutral-400/70 animate-pulse [animation-duration:1.2s] [animation-delay:400ms]" />
                </div>
              </StatusRegion>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input Composer */}
        <div className="pt-2 shrink-0 border-t border-neutral-800/80">
          <FormField
            id="checkin-hub-input-textarea"
            label="Message Frankly"
            visuallyHidden
            className="relative flex items-end"
          >
            {({ id }) => (
              <>
                <textarea
                  id={id}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder="Speak candidly with Frankly... (Enter to send, Shift+Enter for newline)"
                  className="w-full resize-none bg-neutral-800/90 border border-neutral-700/90 focus:border-neutral-500 rounded-2xl pl-3.5 pr-12 py-2.5 text-xs sm:text-sm text-neutral-100 placeholder-neutral-500 focus:outline-hidden focus:ring-1 focus:ring-neutral-500 transition-all leading-relaxed"
                  rows={2}
                />
                <button
                  type="button"
                  id="send-checkin-message-btn"
                  onClick={handleSend}
                  disabled={!input.trim() || isLoading}
                  aria-label="Send message to Frankly"
                  className="absolute right-2.5 bottom-2.5 p-1.5 rounded-full bg-white hover:bg-neutral-200 text-neutral-900 disabled:opacity-30 disabled:hover:bg-white transition-all cursor-pointer shadow-xs"
                >
                  {isLoading ? (
                    <RefreshCw aria-hidden="true" className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send aria-hidden="true" className="w-3.5 h-3.5" />
                  )}
                </button>
              </>
            )}
          </FormField>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-neutral-500 px-1">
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
          try {
            if (onUpdatePreferences) {
              await onUpdatePreferences(updated);
            } else if (userId) {
              await saveUserPreferences(userId, updated);
            }
          } catch (err: unknown) {
            if (err instanceof CloudSyncError) {
              onSyncError?.(err);
              return;
            }
            console.error('Failed to save preferences from CheckInHub:', err);
          }
        }}
      />
    </>
  );
}
