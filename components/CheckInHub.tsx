'use client';

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  JournalEntry,
  ChatMessage,
  UserPreferences,
  MAX_REFLECT_HISTORY_MESSAGES,
} from '@/types/journal';
import { Send, X, RefreshCw, MapPin, BookOpen, Check, AlertCircle } from 'lucide-react';
import {
  generateUniqueId,
  getCurrentTimestamp,
  formatDateTime,
  formatMessageTime,
} from '@/lib/utils';
import { sanitizePayload } from '@/lib/sanitizer';
import { extractDebriefMessages } from '@/lib/debrief-messages';
import ReactMarkdown from 'react-markdown';
import { PersonalitySettings } from '@/components/PersonalitySettings';
import { CloudSyncError, getStoredUserPreferences, saveUserPreferences } from '@/lib/journal-service';
import { ModalDialog, ModalDialogTitle } from '@/components/ui/ModalDialog';
import { FormField } from '@/components/ui/FormField';
import { StatusRegion } from '@/components/ui/StatusRegion';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';
import { useReflectStream } from '@/hooks/useReflectStream';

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

type FailedDebriefAction =
  | { type: 'initial' }
  | {
      type: 'followup';
      userText: string;
      priorMessages: ChatMessage[];
      messagesWithUser: ChatMessage[];
    };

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
  const recentEntriesToUse = useMemo(
    () => (isGlobal ? (recentEntries || []).slice(0, 5) : []),
    [isGlobal, recentEntries]
  );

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
  const [failedAction, setFailedAction] = useState<FailedDebriefAction | null>(null);

  const {
    isStreaming: isLoading,
    phase: debriefPhase,
    error: streamError,
    clearError: clearStreamError,
    startStream,
    abort: abortStream,
  } = useReflectStream();

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isUserScrolledUp = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const persistDebriefMessages = useCallback(
    async (candidateMessages: ChatMessage[]): Promise<boolean> => {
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
    },
    [isGlobal, entry, onSaveMessages, onSyncError]
  );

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
  }, [messages, debriefPhase, streamError]);

  const handleSafeClose = useCallback(() => {
    abortStream();
    onClose();
  }, [abortStream, onClose]);

  const runInitialDebrief = useCallback(async () => {
    setFailedAction(null);
    clearStreamError();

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
    const aiMsgId = generateUniqueId('msg_ai');

    const result = await startStream({
      payload: {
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
      },
      timeoutMs: 15000,
      phaseDelayMs: 1500,
      onChunk: (accumulatedText) => {
        if (!isMountedRef.current) return;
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
      },
    });

    if (!isMountedRef.current) return;

    if (result.status === 'error') {
      setFailedAction({ type: 'initial' });
      return;
    }

    if (result.status === 'completed' && result.text) {
      const finalAiMessage: ChatMessage = {
        id: aiMsgId,
        role: 'assistant',
        content: result.text,
        timestamp: getCurrentTimestamp(),
        mode: modePayload,
      };
      const updatedMessages = [finalAiMessage];
      setMessages(updatedMessages);
      if (!isGlobal && entry && onSaveMessages) {
        await persistDebriefMessages(updatedMessages);
      }
    }
  }, [
    clearStreamError,
    entry,
    isGlobal,
    onSaveMessages,
    persistDebriefMessages,
    recentEntriesToUse,
    startStream,
    userPreferences.customToneDirective,
    userPreferences.personality,
  ]);

  // Initial debrief / synthesis trigger with streaming and progressive micro-feedback
  useEffect(() => {
    let timerId: number | null = null;
    if (messages.length === 0) {
      timerId = window.setTimeout(() => {
        void runInitialDebrief();
      }, 0);
    }
    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      abortStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const streamFollowUpTurn = useCallback(
    async (
      userText: string,
      priorMessages: ChatMessage[],
      messagesWithUser: ChatMessage[]
    ) => {
      setFailedAction(null);
      clearStreamError();

      const turnMode: 'debrief' | 'global_checkin' = isGlobal ? 'global_checkin' : 'debrief';
      const aiMsgId = generateUniqueId('msg_ai');
      const boundedPriorHistory = priorMessages.slice(-MAX_REFLECT_HISTORY_MESSAGES);

      const result = await startStream({
        payload: {
          reflectionText: userText,
          prompt: userText,
          history: boundedPriorHistory,
          mode: turnMode,
          tone: userPreferences.personality,
          personality: userPreferences.personality,
          customToneDirective: userPreferences.customToneDirective,
        },
        timeoutMs: 15000,
        phaseDelayMs: 1500,
        onChunk: (accumulatedText) => {
          if (!isMountedRef.current) return;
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
        },
      });

      if (!isMountedRef.current) return;

      if (result.status === 'error') {
        setFailedAction({
          type: 'followup',
          userText,
          priorMessages,
          messagesWithUser,
        });
        return;
      }

      if (result.status === 'completed' && result.text) {
        const aiMsg: ChatMessage = {
          id: aiMsgId,
          role: 'assistant',
          content: result.text,
          timestamp: getCurrentTimestamp(),
          mode: turnMode,
        };
        const finalMessages = [...messagesWithUser, aiMsg];
        setMessages(finalMessages);
        if (!isGlobal && entry && onSaveMessages) {
          await persistDebriefMessages(finalMessages);
        }
      }
    },
    [
      clearStreamError,
      entry,
      isGlobal,
      onSaveMessages,
      persistDebriefMessages,
      startStream,
      userPreferences.customToneDirective,
      userPreferences.personality,
    ]
  );

  const handleSend = async () => {
    if (!input.trim() || isLoading) return;
    const userText = input.trim();
    setInput('');

    const turnMode: 'debrief' | 'global_checkin' = isGlobal ? 'global_checkin' : 'debrief';
    const priorMessages = messages;

    const userMsg: ChatMessage = {
      id: generateUniqueId('msg_user'),
      role: 'user',
      content: userText,
      timestamp: getCurrentTimestamp(),
      mode: turnMode,
    };

    const newMessages = [...priorMessages, userMsg];
    setMessages(newMessages);

    // Optimistic background persistence of user input (entry-scoped debrief only)
    if (!isGlobal && entry && onSaveMessages) {
      persistDebriefMessages(newMessages).catch((e) => console.warn('Optimistic save notice:', e));
    }

    await streamFollowUpTurn(userText, priorMessages, newMessages);
  };

  const handleRetryFailedAction = async () => {
    if (isLoading || !failedAction) return;
    if (failedAction.type === 'initial') {
      await runInitialDebrief();
    } else {
      await streamFollowUpTurn(
        failedAction.userText,
        failedAction.priorMessages,
        failedAction.messagesWithUser
      );
    }
  };

  const handleFinishDebrief = async () => {
    abortStream();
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
          if (!open) handleSafeClose();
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
        contentClassName="max-w-xl sm:max-w-2xl bg-neutral-900 border border-neutral-800 rounded-2xl shadow-2xl p-4 sm:p-5 flex flex-col h-[85dvh] max-h-[720px] min-h-[460px] text-neutral-100 overflow-hidden"
      >
        {/* Mobile Drag Handle */}
        <div className="w-10 h-1 rounded-full bg-neutral-700/60 mx-auto mb-2.5 shrink-0 sm:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between pb-3 shrink-0">
          <div className="flex items-start space-x-3 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-xl bg-neutral-800 border border-neutral-700/80 flex items-center justify-center text-neutral-200 shrink-0 mt-0.5">
              <BookOpen aria-hidden="true" className="w-4 h-4 text-neutral-300" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-baseline justify-between gap-2 pr-2">
                <ModalDialogTitle asChild>
                  <h2 className="text-sm sm:text-base font-semibold text-neutral-100 tracking-tight truncate">
                    {isGlobal ? 'Debrief & Synthesis' : 'Reflection Debrief'}
                  </h2>
                </ModalDialogTitle>
                <span className="text-[11px] text-neutral-300 truncate hidden sm:inline font-normal">
                  {isGlobal
                    ? recentEntriesToUse.length > 0
                      ? `${recentEntriesToUse.length} reflection${recentEntriesToUse.length === 1 ? '' : 's'}`
                      : 'Holistic confidant check-in'
                    : `"${entry?.title || 'Reflection'}"`}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-neutral-800/90 text-neutral-200 border border-neutral-700/80 shrink-0">
                  {isGlobal ? 'Archive' : 'Entry'}
                </span>
                {(entry?.location || (isGlobal && recentEntriesToUse[0]?.location)) && (
                  <span
                    id="checkin-hub-location-badge"
                    className="inline-flex items-center space-x-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-neutral-800/80 text-neutral-200 border border-neutral-700/80 shrink-0"
                    title={`Setting: ${entry?.location || recentEntriesToUse[0]?.location}`}
                  >
                    <MapPin aria-hidden="true" className="w-2.5 h-2.5 text-neutral-300" />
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
              className={`min-h-7 inline-flex items-center space-x-1 px-3 py-1.5 rounded-full bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 text-white text-xs font-medium transition-colors cursor-pointer shadow-xs ${FOCUS_VISIBLE_RING_CLASSES}`}
              title="Save debrief and finish"
            >
              <Check aria-hidden="true" className="w-3.5 h-3.5" />
              <span>Done</span>
            </button>
            <button
              type="button"
              id="close-checkin-hub-btn"
              onClick={handleSafeClose}
              className={`min-h-7 min-w-7 inline-flex items-center justify-center p-1.5 text-neutral-300 hover:text-neutral-100 hover:bg-neutral-800 rounded-xl transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
              aria-label="Close My Reflections & Debrief"
              title="Close (Esc)"
            >
              <X aria-hidden="true" className="w-4 h-4" />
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
                <span className="text-[10px] font-medium text-neutral-300">
                  {msg.role === 'user' ? 'You' : 'Frankly'}
                </span>
                <span className="text-[10px] text-neutral-400">
                  {formatMessageTime(msg.timestamp)}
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
                  <span className="w-1.5 h-1.5 rounded-full bg-neutral-300/80 animate-pulse [animation-duration:1.2s] [animation-delay:0ms]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-neutral-300/80 animate-pulse [animation-duration:1.2s] [animation-delay:200ms]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-neutral-300/80 animate-pulse [animation-duration:1.2s] [animation-delay:400ms]" />
                </div>
              </StatusRegion>
            </div>
          )}

          {streamError && !isLoading && (
            <div className="flex flex-col items-start animate-in fade-in duration-200">
              <div className="flex items-center space-x-2 mb-1 px-1">
                <span className="text-[10px] font-medium text-neutral-300">Frankly</span>
              </div>
              <div
                id="debrief-error-card"
                role="alert"
                aria-live="assertive"
                className="max-w-[88%] sm:max-w-[80%] rounded-2xl rounded-tl-xs p-4 bg-neutral-800/95 border border-rose-500/40 text-neutral-100 shadow-xs space-y-3"
              >
                <div className="flex items-start space-x-2.5">
                  <AlertCircle aria-hidden="true" className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-neutral-100">
                      {streamError.kind === 'timeout'
                        ? 'Response timed out'
                        : 'Could not complete debrief'}
                    </p>
                    <p className="text-xs text-neutral-300 leading-relaxed">
                      {streamError.message}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    id="debrief-retry-btn"
                    onClick={handleRetryFailedAction}
                    className={`min-h-7 inline-flex items-center space-x-1.5 px-3.5 py-1.5 rounded-full bg-white hover:bg-neutral-200 text-neutral-900 text-xs font-semibold transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                  >
                    <RefreshCw aria-hidden="true" className="w-3.5 h-3.5" />
                    <span>Try Again</span>
                  </button>
                  <button
                    type="button"
                    id="debrief-dismiss-error-btn"
                    onClick={() => {
                      clearStreamError();
                      setFailedAction(null);
                    }}
                    className={`min-h-7 px-2.5 py-1.5 rounded-full text-xs font-medium text-neutral-300 hover:text-white hover:bg-neutral-700/70 transition-colors cursor-pointer ${FOCUS_VISIBLE_RING_CLASSES}`}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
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
                  className="w-full resize-none bg-neutral-800/90 border border-neutral-700/90 focus:border-neutral-400 rounded-2xl pl-3.5 pr-12 py-2.5 text-xs sm:text-sm text-neutral-100 placeholder-neutral-400 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-neutral-200 transition-all leading-relaxed"
                  rows={2}
                />
                <button
                  type="button"
                  id="send-checkin-message-btn"
                  onClick={handleSend}
                  disabled={!input.trim() || isLoading}
                  aria-label="Send message to Frankly"
                  className={`min-h-7 min-w-7 inline-flex items-center justify-center absolute right-2.5 bottom-2.5 p-1.5 rounded-full bg-white hover:bg-neutral-200 text-neutral-900 disabled:opacity-30 disabled:hover:bg-white transition-all cursor-pointer shadow-xs ${FOCUS_VISIBLE_RING_CLASSES}`}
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
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-neutral-400 px-1">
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
