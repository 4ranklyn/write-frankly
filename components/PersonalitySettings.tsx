'use client';

import React, { useState, useEffect } from 'react';
import { AIPersonality, UserPreferences, normalizePersonality } from '@/types/journal';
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

export interface PersonalityMeta {
  id: AIPersonality;
  alias?: string;
  label: string;
  tagline: string;
  description: string;
  badge: string;
}

export const PERSONALITY_OPTIONS: PersonalityMeta[] = [
  {
    id: 'warm_confidant',
    alias: 'warm-confidant',
    label: 'Warm Confidant',
    tagline: 'Empathetic & Grounding',
    description:
      'Offers supportive validation while gently helping you unpack heavy emotions.',
    badge: 'Default',
  },
  {
    id: 'pragmatic_coach',
    alias: 'objective-challenger',
    label: 'Objective Challenger',
    tagline: 'Direct & Razor-Sharp',
    description:
      'Pokes at the edges of your assumptions and cuts through rationalizations.',
    badge: 'Direct',
  },
  {
    id: 'socratic_inquirer',
    alias: 'socratic-inquirer',
    label: 'Socratic Inquirer',
    tagline: 'Reflective & Probing',
    description:
      'Guides you through targeted questions to let you arrive at your own clarity.',
    badge: 'Probing',
  },
];

const SUGGESTED_DIRECTIVES = [
  'Keep responses under 3 sentences',
  'Challenge my assumptions candidly',
  'Ask only one question at a time',
  'Be gentle, today has been overwhelming',
  'Highlight recurring patterns in my habits',
];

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

  // Sync state if currentPreferences change externally
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedPersonality(normalizePersonality(currentPreferences.personality));
    setCustomTone(currentPreferences.customToneDirective || '');
  }, [currentPreferences]);

  // Immediate Direct Application on option click
  const handleSelectPersonality = async (personalityId: AIPersonality) => {
    setSelectedPersonality(personalityId);
    const updated: UserPreferences = {
      ...currentPreferences,
      personality: personalityId,
      customToneDirective: customTone.trim(),
    };
    try {
      await onSave(updated);
      onClose();
    } catch (err) {
      console.error('Failed to save personality preferences:', err);
    }
  };

  const handleCustomToneBlur = async () => {
    const updated: UserPreferences = {
      ...currentPreferences,
      personality: selectedPersonality,
      customToneDirective: customTone.trim(),
    };
    try {
      await onSave(updated);
    } catch (err) {
      console.error('Failed to save custom directive:', err);
    }
  };

  const handleAddDirectivePill = async (pill: string) => {
    if (!customTone.includes(pill)) {
      const newDirective = customTone ? `${customTone.trim()}; ${pill}` : pill;
      setCustomTone(newDirective);
      const updated: UserPreferences = {
        ...currentPreferences,
        personality: selectedPersonality,
        customToneDirective: newDirective.trim(),
      };
      await onSave(updated);
    }
  };

  const handleClearDirectives = async () => {
    setCustomTone('');
    const updated: UserPreferences = {
      ...currentPreferences,
      personality: selectedPersonality,
      customToneDirective: '',
    };
    await onSave(updated);
  };

  const handleResetToDefault = async () => {
    setSelectedPersonality('warm_confidant');
    setCustomTone('');
    setShowCustomPrompt(false);
    const updated: UserPreferences = {
      ...currentPreferences,
      personality: 'warm_confidant',
      customToneDirective: '',
    };
    await onSave(updated);
  };

  const renderIcon = (id: AIPersonality, isSelected: boolean) => {
    const norm = normalizePersonality(id);
    const iconColor = isSelected
      ? 'text-[var(--on-primary)]'
      : 'text-[var(--on-surface)]';
    switch (norm) {
      case 'warm_confidant':
        return <HeartHandshake className={`w-4 h-4 ${iconColor}`} />;
      case 'pragmatic_coach':
        return <Compass className={`w-4 h-4 ${iconColor}`} />;
      case 'socratic_inquirer':
        return <HelpCircle className={`w-4 h-4 ${iconColor}`} />;
      default:
        return <Sliders className={`w-4 h-4 ${iconColor}`} />;
    }
  };

  return (
    <ModalDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      variant="center"
      overlayId="personality-settings-modal"
      contentId="personality-settings-card"
      overlayClassName="duration-150"
      contentClassName="max-w-xl bg-[var(--surface)] border border-[var(--outline-control)] rounded-lg shadow-2xl flex flex-col max-h-[90vh] overflow-hidden text-[var(--on-surface)]"
    >
      {/* Header */}
      <div className="px-6 py-4 border-b border-[var(--outline)] flex items-center justify-between gap-3 bg-[var(--surface-container-low)]">
        <div className="flex items-center space-x-3 min-w-0">
          <div className="w-9 h-9 rounded bg-[var(--primary)] text-[var(--on-primary)] border border-[#B59000] flex items-center justify-center shrink-0">
            <Sliders className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center space-x-2 flex-wrap gap-y-1">
              <ModalDialogTitle asChild>
                <h2 className="eh-title-md text-[var(--on-surface)]">
                  Tone &amp; Debrief Style
                </h2>
              </ModalDialogTitle>
              <span className="eh-label-sm px-2 py-0.5 rounded-sm bg-[var(--surface-container)] text-[var(--on-surface-variant)] border border-[var(--outline)]">
                Instant apply
              </span>
            </div>
            <ModalDialogDescription asChild>
              <p className="eh-body-sm text-[var(--on-surface-variant)] mt-0.5">
                Choose how Frankly questions, reframes, and debriefs your reflections.
              </p>
            </ModalDialogDescription>
          </div>
        </div>
        <button
          id="close-personality-settings-btn"
          type="button"
          onClick={onClose}
          className="eh-keycap-ghost rounded w-11 h-11 min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer shrink-0"
          aria-label="Close personality settings"
          title="Close (Esc)"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-[var(--surface)]">
        {/* Persona Selection List */}
        <div className="space-y-3">
          <label className="eh-label-lg text-[var(--on-surface)] block">
            Core Persona
          </label>
          <div
            className="border border-[var(--outline)] rounded divide-y divide-[var(--outline)] overflow-hidden"
            role="radiogroup"
            aria-label="Tone personas"
          >
            {PERSONALITY_OPTIONS.map((option) => {
              const normSelected = normalizePersonality(selectedPersonality);
              const normOption = normalizePersonality(option.id);
              const isSelected = normSelected === normOption;

              return (
                <div
                  key={option.id}
                  id={`personality-card-${option.id}`}
                  data-testid={`personality-card-${option.alias || option.id}`}
                  role="radio"
                  aria-checked={isSelected}
                  tabIndex={0}
                  onClick={() => handleSelectPersonality(option.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectPersonality(option.id);
                    }
                  }}
                  className={`relative p-4 transition-colors duration-150 cursor-pointer text-left min-h-[44px] select-none eh-focus-ring ${
                    isSelected
                      ? 'bg-[var(--primary-container)]/40 dark:bg-[#3D2F00]/75 ring-2 ring-inset ring-[#FFCC00] border-l-4 border-l-[#FFCC00]'
                      : 'bg-[var(--surface)] hover:bg-[var(--surface-container-low)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center space-x-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded flex items-center justify-center shrink-0 border transition-colors ${
                          isSelected
                            ? 'bg-[var(--primary)] border-[#B59000]'
                            : 'bg-[var(--surface-container)] border-[var(--outline-control)]'
                        }`}
                      >
                        {renderIcon(option.id, isSelected)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                          <span className="eh-title-md text-[var(--on-surface)]">
                            {option.label}
                          </span>
                          <span
                            className={`eh-label-sm px-2 py-0.5 rounded-sm border ${
                              isSelected
                                ? 'bg-[var(--primary)] text-[var(--on-primary)] border-[#B59000]'
                                : 'bg-[var(--surface-container)] text-[var(--on-surface-variant)] border-[var(--outline)]'
                            }`}
                          >
                            {option.badge}
                          </span>
                        </div>
                        <p className="eh-body-sm text-[var(--on-surface-variant)] mt-0.5">
                          {option.tagline}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-center shrink-0 mt-1">
                      {isSelected ? (
                        <span className="w-6 h-6 rounded-full bg-[var(--primary)] text-[var(--on-primary)] flex items-center justify-center border border-[#B59000]">
                          <CheckCircle2 className="w-4 h-4" />
                        </span>
                      ) : (
                        <div className="w-5 h-5 rounded-full border-2 border-[var(--outline-control)] bg-transparent" />
                      )}
                    </div>
                  </div>

                  <p className="eh-body-md mt-2.5 text-[var(--on-surface-variant)]">
                    {option.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Custom Tone Directive Section */}
        <div className="pt-4 border-t border-[var(--outline)]">
          <div className="flex items-center justify-between gap-2 mb-2">
            <button
              type="button"
              id="toggle-custom-directive-btn"
              onClick={() => setShowCustomPrompt(!showCustomPrompt)}
              className="eh-keycap-ghost rounded px-2 -ml-2 flex items-center space-x-2 eh-label-lg text-[var(--on-surface)] cursor-pointer"
            >
              <Sliders className="w-4 h-4 text-[var(--on-surface-variant)] shrink-0" />
              <span>Custom Directives for Frankly</span>
              <span className="eh-body-sm text-[var(--on-surface-variant)] font-normal">
                {showCustomPrompt ? '(Hide)' : '(Optional)'}
              </span>
            </button>

            {customTone && (
              <button
                type="button"
                onClick={handleClearDirectives}
                className="eh-keycap-ghost rounded px-2.5 eh-label-md text-[var(--on-surface-variant)] flex items-center space-x-1 cursor-pointer"
                title="Clear custom directives"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>

          {showCustomPrompt && (
            <div className="space-y-3 mt-2">
              <textarea
                id="custom-tone-directive-input"
                value={customTone}
                onChange={(e) => setCustomTone(e.target.value)}
                onBlur={handleCustomToneBlur}
                placeholder="e.g., 'Keep responses under 3 sentences', 'Be extra candid and challenge cognitive bias'..."
                rows={3}
                className="w-full eh-well eh-focus-ring eh-body-md p-3 rounded resize-none placeholder:text-[var(--on-surface-variant)]"
                maxLength={500}
              />
              <div className="flex items-center justify-between eh-label-sm text-[var(--on-surface-variant)]">
                <span>Automatically saved on blur</span>
                <span className="tabular-nums">{customTone.length}/500</span>
              </div>

              {/* Quick Suggestion Pills */}
              <div className="flex flex-wrap gap-2 pt-1">
                {SUGGESTED_DIRECTIVES.map((pill, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleAddDirectivePill(pill)}
                    className="eh-keycap rounded px-3 py-2 eh-label-md text-left cursor-pointer"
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
      <div className="px-6 py-3.5 border-t border-[var(--outline)] bg-[var(--surface-container-low)] flex items-center justify-between gap-3">
        <button
          type="button"
          id="reset-personality-btn"
          onClick={handleResetToDefault}
          className="eh-keycap-ghost rounded px-3 eh-label-lg flex items-center space-x-1.5 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset to Default</span>
        </button>

        <button
          type="button"
          id="save-personality-btn"
          onClick={onClose}
          className="eh-keycap-primary rounded px-5 eh-label-lg cursor-pointer"
        >
          Done
        </button>
      </div>
    </ModalDialog>
  );
}
