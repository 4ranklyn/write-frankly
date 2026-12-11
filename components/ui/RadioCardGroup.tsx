'use client';

import React, { useId } from 'react';
import { cn } from '@/lib/utils';
import { PEER_FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';

export interface RadioCardOption<T extends string> {
  value: T;
  /** Optional DOM id applied to the <label> card element. */
  cardId?: string;
  /** Optional data-testid applied to the <label> card element. */
  testId?: string;
  /** Optional disabled state for this radio option. */
  disabled?: boolean;
}

export interface RadioCardGroupProps<T extends string> {
  /** Accessible group label rendered as a native <legend>. */
  legend: React.ReactNode;
  /** Visually hide the <legend> while keeping it available to assistive tech. */
  hideLegend?: boolean;
  /** Optional class name for the <legend>. */
  legendClassName?: string;
  /** Shared name attribute linking the native radio inputs into a single roving-tabindex group. */
  name?: string;
  /** Currently selected option value. */
  value: T;
  /** Called when the user selects an option via click or keyboard arrow keys. */
  onChange: (value: T) => void;
  /** List of selectable radio card options. */
  options: readonly RadioCardOption<T>[];
  /** Renders the phrasing content inside each <label> card. */
  renderCard: (option: RadioCardOption<T>, state: { isSelected: boolean }) => React.ReactNode;
  /** Optional function returning class names for each <label> card based on selection state. */
  getCardClassName?: (option: RadioCardOption<T>, state: { isSelected: boolean }) => string;
  /** Optional class name for the <fieldset> container. */
  className?: string;
  /** Optional class name for the list/grid wrapper around the radio cards. */
  optionsClassName?: string;
}

/**
 * Accessible radio card group built on native <fieldset>, <legend>, and visually
 * hidden <input type="radio"> controls paired with <label> cards.
 *
 * Native radio inputs provide browser-managed roving tabindex (single tab stop)
 * and ArrowUp/ArrowDown/ArrowLeft/ArrowRight navigation without third-party
 * dependencies (WCAG 2.2 SC 2.1.1, 2.4.7, 4.1.2; G108, G202, C45).
 */
export function RadioCardGroup<T extends string>({
  legend,
  hideLegend = false,
  legendClassName,
  name,
  value,
  onChange,
  options,
  renderCard,
  getCardClassName,
  className,
  optionsClassName,
}: RadioCardGroupProps<T>) {
  const generatedId = useId();
  const groupName = name ?? `radio-card-group-${generatedId}`;

  return (
    <fieldset className={cn('border-0 p-0 m-0 space-y-2.5', className)}>
      <legend className={cn(hideLegend ? 'sr-only' : undefined, legendClassName)}>
        {legend}
      </legend>

      <div className={cn('grid grid-cols-1 gap-2.5', optionsClassName)}>
        {options.map((option) => {
          const isSelected = option.value === value;
          const inputId = `${groupName}-${option.value}`;

          return (
            <div key={option.value} className="relative">
              <input
                id={inputId}
                type="radio"
                name={groupName}
                value={option.value}
                checked={isSelected}
                disabled={option.disabled}
                onChange={() => onChange(option.value)}
                className="peer sr-only"
              />
              <label
                htmlFor={inputId}
                id={option.cardId}
                data-testid={option.testId}
                className={cn(
                  'block cursor-pointer select-none',
                  PEER_FOCUS_VISIBLE_RING_CLASSES,
                  option.disabled && 'opacity-50 cursor-not-allowed',
                  getCardClassName?.(option, { isSelected })
                )}
              >
                {renderCard(option, { isSelected })}
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
