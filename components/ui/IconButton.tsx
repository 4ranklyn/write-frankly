'use client';

import React, { forwardRef } from 'react';
import { cn } from '@/lib/utils';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Required accessible name for the icon-only button (WCAG ARIA6, ARIA14, SC 4.1.2). */
  ariaLabel: string;
  /** Decorative icon content; automatically wrapped with aria-hidden="true". */
  children: React.ReactNode;
}

/**
 * Accessible icon-only button primitive enforcing a required ariaLabel prop,
 * aria-hidden="true" on decorative icon children, default type="button", and
 * visible :focus-visible ring styles (WCAG 2.2 SC 2.4.7, 4.1.2; ARIA6, ARIA14).
 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { ariaLabel, type = 'button', className, children, ...buttonProps },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center justify-center cursor-pointer',
        FOCUS_VISIBLE_RING_CLASSES,
        className
      )}
      {...buttonProps}
    >
      <span aria-hidden="true" className="inline-flex items-center justify-center">
        {children}
      </span>
    </button>
  );
});
