'use client';

import React, { forwardRef } from 'react';
import { cn } from '@/lib/utils';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';

export interface ToggleButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-pressed'> {
  /** Required pressed state exposed via aria-pressed (WCAG 2.2 SC 4.1.2). */
  pressed: boolean;
  children: React.ReactNode;
}

/**
 * Accessible toggle button primitive enforcing type="button", boolean aria-pressed
 * state, and visible :focus-visible ring styles (WCAG 2.2 SC 2.4.7, 4.1.2).
 */
export const ToggleButton = forwardRef<HTMLButtonElement, ToggleButtonProps>(function ToggleButton(
  { pressed, className, children, ...buttonProps },
  ref
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={pressed}
      className={cn(FOCUS_VISIBLE_RING_CLASSES, className)}
      {...buttonProps}
    >
      {children}
    </button>
  );
});
