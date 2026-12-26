'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  AIPersonality,
  PERSONALITY_OPTIONS,
  type PersonalityMeta,
  UserPreferences,
  normalizePersonality,
} from '@/types/journal';
import {
  X,
  CheckCircle2,
  HeartHandshake,
  Compass,
  HelpCircle,
  Sliders,
  RotateCcw,
} from 'lucide-react';
import {
  ModalDialog,
  ModalDialogTitle,
  ModalDialogDescription,
} from '@/components/ui/ModalDialog';
import { RadioCardGroup } from '@/components/ui/RadioCardGroup';
import { FormField } from '@/components/ui/FormField';

export { PERSONALITY_OPTIONS, type PersonalityMeta };

const SUGGESTED_DIRECTIVES = [
  'Keep responses under 3 sentences',
  'Challenge my assumptions candidly',
  'Ask only one question at a time',
  'Be gentle, today has been overwhelming',
  'Highlight recurring patterns in my habits',
];

export async function flushCustomToneOnDismiss({
  currentPreferences,
  selectedPersonality,
  customTone,
  lastSavedDirective,
  onSave,
}: {
  currentPreferences: UserPreferences;
  selectedPersonality: AIPersonality;
  customTone: string;
  lastSavedDirective: string;
  onSave: (preferences: UserPreferences) => Promise<void> | void;
}): Promise<{ saved: boolean; trimmedDirective: string }> {
  const trimmedDirective = customTone.trim();
  if (trimmedDirective === lastSavedDirective) {
    return { saved: false, trimmedDirective };
  }
  const updated: UserPreferences = {
    ...currentPreferences,
    personality: selectedPersonality,
    customToneDirective: trimmedDirective,
  };
  await onSave(updated);
  return { saved: true, trimmedDirective };
}

interface PersonalitySettingsProps {
  isOpen: boolean;
  onClose: () => void;
  currentPreferences: UserPreferences;
  onSave: (preferences: UserPreferences) => Promise<void> | void;
}

export function PersonalitySettings({
  isOpen,
  onClose,
  currentPreferences,
  onSave,
}: PersonalitySettingsProps) {
  const [selectedPersonality, setSelectedPersonality] = useState<AIPersonality>(
    normalizePersonality(currentPreferences.personality)
  );
  const [customTone, setCustomTone] = useState<string>(
    currentPreferences.customToneDirective || ''
  );
  const [showCustomPrompt, setShowCustomPrompt] = useState<boolean>(
    Boolean(currentPreferences.customToneDirective)
  );
  const [savedFeedback, setSavedFeedback] = useState<boolean>(false);

  const selectedPersonalityRef = useRef<AIPersonality>(selectedPersonality);
  const customToneRef = useRef<string>(customTone);
  const lastSavedDirectiveRef = useRef<string>(
    (currentPreferences.customToneDirective || '').trim()
  );
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showSavedConfirmation = () => {
    setSavedFeedback(true);
    if (savedTimerRef.current) {
      clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = setTimeout(() => {
      setSavedFeedback(false);
    }, 1800);
  };

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) {
        clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  // Sync state if currentPreferences change externally
  useEffect(() => {
    const normalized = normalizePersonality(currentPreferences.personality);
    const nextDirective = currentPreferences.customToneDirective || '';
    selectedPersonalityRef.current = normalized;
    customToneRef.current = nextDirective;
    lastSavedDirectiveRef.current = nextDirective.trim();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedPersonality(normalized);
    setCustomTone(nextDirective);
  }, [currentPreferences]);

  // Immediate Direct Application on option selection without dismissing the modal
  // so keyboard users can explore personas via ArrowUp/ArrowDown and close via Done or Escape.
  const handleSelectPersonality = async (personalityId: AIPersonality) => {
    selectedPersonalityRef.current = personalityId;
    setSelectedPersonality(personalityId);
    const trimmedDirective = customToneRef.current.trim();
    const updated: UserPreferences = {
      ...currentPreferences,
      personality: personalityId,
      customToneDirective: trimmedDirective,
    };
    try {
      await onSave(updated);
      lastSavedDirectiveRef.current = trimmedDirective;
      showSavedConfirmation();
    } catch (err) {
      console.error('Failed to save personality preferences:', err);
    }
  };

  const handleCustomToneBlur = async () => {
    const trimmedDirective = customToneRef.current.trim();
    if (trimmedDirective === lastSavedDirectiveRef.current) {
      return;
    }
    const previousSaved = lastSavedDirectiveRef.current;
    lastSavedDirectiveRef.current = trimmedDirective;
    const updated: UserPreferences = {
      ...currentPreferences,
      personality: selectedPersonalityRef.current,
      customToneDirective: trimmedDirective,
    };
    try {
      await onSave(updated);
      showSavedConfirmation();
    } catch (err) {
      lastSavedDirectiveRef.current = previousSaved;
      console.error('Failed to save custom directive:', err);
    }
  };

  const handleDismiss = async () => {
    const previousSaved = lastSavedDirectiveRef.current;
    const trimmedDirective = customToneRef.current.trim();
    if (trimmedDirective !== previousSaved) {
      lastSavedDirectiveRef.current = trimmedDirective;
      try {
        const result = await flushCustomToneOnDismiss({
          currentPreferences,
          selectedPersonality: selectedPersonalityRef.current,
          customTone: customToneRef.current,
          lastSavedDirective: previousSaved,
          onSave,
        });
        if (result.saved) {
          showSavedConfirmation();
        }
      } catch (err) {
        lastSavedDirectiveRef.current = previousSaved;
        console.error('Failed to flush custom directive on close:', err);
      }
    }
    onClose();
  };

  const handleAddDirectivePill = async (pill: string) => {
    if (!customTone.includes(pill)) {
      const newDirective = customTone ? `${customTone.trim()}; ${pill}` : pill;
      const trimmedDirective = newDirective.trim();
      customToneRef.current = newDirective;
      setCustomTone(newDirective);
      const updated: UserPreferences = {
        ...currentPreferences,
        personality: selectedPersonalityRef.current,
        customToneDirective: trimmedDirective,
      };
      await onSave(updated);
      lastSavedDirectiveRef.current = trimmedDirective;
      showSavedConfirmation();
    }
  };

  const handleClearDirectives = async () => {
    customToneRef.current = '';
    setCustomTone('');
    const updated: UserPreferences = {
      ...currentPreferences,
      personality: selectedPersonalityRef.current,
      customToneDirective: '',
    };
    await onSave(updated);
    lastSavedDirectiveRef.current = '';
    showSavedConfirmation();
  };

  const handleResetToDefault = async () => {
    selectedPersonalityRef.current = 'warm_confidant';
    customToneRef.current = '';
    setSelectedPersonality('warm_confidant');
    setCustomTone('');
    setShowCustomPrompt(false);
    const updated: UserPreferences = {
      ...currentPreferences,
      personality: 'warm_confidant',
      customToneDirective: '',
    };
    await onSave(updated);
    lastSavedDirectiveRef.current = '';
    showSavedConfirmation();
  };

  const renderIcon = (id: AIPersonality) => {
    const norm = normalizePersonality(id);
    switch (norm) {
      case 'warm_confidant':
        return <HeartHandshake className="w-4 h-4 text-rose-600 dark:text-rose-400" />;
      case 'pragmatic_coach':
        return <Compass className="w-4 h-4 text-blue-600 dark:text-blue-400" />;
      case 'socratic_inquirer':
        return <HelpCircle className="w-4 h-4 text-violet-600 dark:text-violet-400" />;
      default:
        return <Sliders className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />;
    }
  };

  return (
    <ModalDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          void handleDismiss();
        }
      }}
      variant="center"
      overlayId="personality-settings-modal"
      contentId="personality-settings-card"
      overlayClassName="duration-200"
      contentClassName="max-w-xl bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-2xl shadow-xl flex flex-col max-h-[90vh] overflow-hidden text-zinc-900 dark:text-zinc-100"
    >
      {/* Header */}
      <div className="px-6 py-4 border-b border-zinc-100 dark:border-zinc-800 flex items-center justify-between bg-zinc-50/70 dark:bg-zinc-900/70">
        <div className="flex items-center space-x-2.5">
          <div className="w-8 h-8 rounded-xl bg-zinc-900 text-zinc-100 dark:bg-zinc-100 dark:text-zinc-900 flex items-center justify-center shadow-xs">
            <Sliders className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <ModalDialogTitle asChild>
                <h2 className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                  Tone & Debrief Style
                </h2>
              </ModalDialogTitle>
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-zinc-200/70 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                Instant Apply
              </span>
              {savedFeedback && (
                <span
                  role="status"
                  aria-live="polite"
                  className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-action-success text-white"
                >
                  Saved
                </span>
              )}
            </div>
            <ModalDialogDescription asChild>
              <p className="text-xs text-text-muted dark:text-text-muted-dark mt-0.5">
                Choose how Frankly questions, reframes, and debriefs your reflections.
              </p>
            </ModalDialogDescription>
          </div>
        </div>
        <div className="flex items-center">
          <button
            id="close-personality-settings-btn"
            type="button"
            onClick={() => {
              void handleDismiss();
            }}
            className="p-2 text-text-muted hover:text-zinc-900 dark:text-text-muted-dark dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-xl transition-colors cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
            aria-label="Close personality settings"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Persona Selection Cards */}
          <RadioCardGroup<AIPersonality>
            name="personality-tone-persona"
            legend="Core Persona"
            legendClassName="text-xs font-semibold text-zinc-700 dark:text-zinc-300 tracking-wide uppercase"
            value={normalizePersonality(selectedPersonality)}
            onChange={handleSelectPersonality}
            options={PERSONALITY_OPTIONS.map((option) => ({
              value: option.id,
              cardId: `personality-card-${option.id}`,
              testId: `personality-card-${option.alias || option.id}`,
            }))}
            getCardClassName={(_, { isSelected }) =>
              `relative p-4 rounded-xl border transition-all duration-200 ease-out text-left min-h-[44px] ${
                isSelected
                  ? 'ring-2 ring-primary bg-primary/5 dark:bg-primary/10 border-primary dark:border-zinc-100 dark:ring-zinc-100 shadow-xs'
                  : 'bg-white hover:bg-zinc-50/60 border-zinc-200/80 dark:bg-zinc-900 dark:border-zinc-800 dark:hover:bg-zinc-850 hover:border-zinc-300'
              }`
            }
            renderCard={(radioOption, { isSelected }) => {
              const option = PERSONALITY_OPTIONS.find((item) => item.id === radioOption.value);
              if (!option) return null;

              return (
                <>
                  <span className="flex items-start justify-between">
                    <span className="flex items-center space-x-3">
                      <span
                        aria-hidden="true"
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900'
                            : 'bg-zinc-100 dark:bg-zinc-800 border border-zinc-200/70 dark:border-zinc-700'
                        }`}
                      >
                        {renderIcon(option.id)}
                      </span>
                      <span className="block">
                        <span className="flex items-center space-x-2">
                          <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                            {option.label}
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-md font-medium ${
                              isSelected
                                ? 'bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200'
                                : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                            }`}
                          >
                            {option.badge}
                          </span>
                        </span>
                        <span className="block text-[11px] font-medium text-text-muted dark:text-text-muted-dark mt-0.5">
                          {option.tagline}
                        </span>
                      </span>
                    </span>

                    <span aria-hidden="true" className="flex items-center justify-center shrink-0 mt-0.5">
                      {isSelected ? (
                        <CheckCircle2 className="w-5 h-5 text-zinc-900 dark:text-zinc-100" />
                      ) : (
                        <span className="block w-5 h-5 rounded-full border border-zinc-300 dark:border-zinc-700 bg-transparent" />
                      )}
                    </span>
                  </span>

                  <span className="block text-xs mt-2.5 leading-relaxed text-zinc-600 dark:text-zinc-300">
                    {option.description}
                  </span>
                </>
              );
            }}
          />

          {/* Custom Tone Directive Section */}
          <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800">
            <div className="flex items-center justify-between mb-2">
              <button
                type="button"
                id="toggle-custom-directive-btn"
                aria-expanded={showCustomPrompt}
                aria-controls="custom-tone-directive-panel"
                onClick={() => setShowCustomPrompt(!showCustomPrompt)}
                className="flex items-center space-x-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
              >
                <Sliders aria-hidden="true" className="w-3.5 h-3.5 text-text-muted dark:text-text-muted-dark" />
                <span>Custom Directives for Frankly</span>
                <span className="text-[10px] text-text-muted dark:text-text-muted-dark font-normal">
                  {showCustomPrompt ? '(Click to collapse)' : '(Optional instructions)'}
                </span>
              </button>

              {customTone && (
                <button
                  type="button"
                  onClick={handleClearDirectives}
                  className="text-[11px] text-text-muted hover:text-zinc-700 dark:text-text-muted-dark dark:hover:text-zinc-200 flex items-center space-x-1 cursor-pointer"
                  title="Clear custom directives"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {showCustomPrompt && (
              <div id="custom-tone-directive-panel" className="space-y-2 mt-2">
                <FormField
                  id="custom-tone-directive-input"
                  label="Custom directives for Frankly"
                  visuallyHidden
                >
                  <textarea
                    id="custom-tone-directive-input"
                    value={customTone}
                    onChange={(e) => {
                      customToneRef.current = e.target.value;
                      setCustomTone(e.target.value);
                    }}
                    onBlur={handleCustomToneBlur}
                    placeholder="e.g., 'Keep responses under 3 sentences', 'Be extra candid and challenge cognitive bias', 'Use warm conversational tone without bullet points'..."
                    rows={3}
                    className="w-full text-xs p-3 rounded-xl border border-zinc-200 dark:border-zinc-700 focus:border-zinc-500 dark:focus:border-zinc-400 text-zinc-900 dark:text-zinc-100 bg-zinc-50/50 dark:bg-zinc-800/50 resize-none leading-relaxed transition-all"
                    maxLength={500}
                  />
                </FormField>
                <div className="flex items-center justify-between text-[10px] text-text-muted dark:text-text-muted-dark">
                  <span>Automatically saved on close</span>
                  <span>{customTone.length}/500</span>
                </div>

                {/* Quick Suggestion Pills */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {SUGGESTED_DIRECTIVES.map((pill, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleAddDirectivePill(pill)}
                      className="px-2 py-0.5 rounded-full text-[10px] bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-300 transition-colors cursor-pointer border border-zinc-200/60 dark:border-zinc-700/60"
                    >
                      + {pill}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-zinc-100 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/70 flex items-center justify-between">
          <button
            type="button"
            id="reset-personality-btn"
            onClick={handleResetToDefault}
            className="text-xs text-text-muted hover:text-zinc-900 dark:text-text-muted-dark dark:hover:text-zinc-100 flex items-center space-x-1 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset to Default</span>
          </button>

          <button
            type="button"
            id="save-personality-btn"
            onClick={() => {
              void handleDismiss();
            }}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-100 shadow-xs transition-colors cursor-pointer min-h-[36px]"
          >
            Done
          </button>
        </div>
    </ModalDialog>
  );
}
