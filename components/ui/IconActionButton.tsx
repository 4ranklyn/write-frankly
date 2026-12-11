'use client';

import React from 'react';
import { cn } from '@/lib/utils';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';

export interface IconActionButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-label'> {
  /** Required accessible name for the icon-only action button (WCAG ARIA14). */
  'aria-label': string;
  /**
   * When true, keeps the button visually subtle at rest (opacity-0) and reveals
   * it on parent hover, parent focus-within, focus, and focus-visible.
   */
  revealOnHoverOrFocus?: boolean;
  /** Decorative icon content; automatically wrapped with aria-hidden="true". */
  children: React.ReactNode;
}

/**
 * Accessible icon-only button primitive enforcing type="button", a required
 * aria-label, aria-hidden="true" on decorative icons, focus/hover reveal, and
 * visible :focus-visible ring styles (WCAG 2.2 SC 2.1.1, 2.4.7, 4.1.2; ARIA14, C45).
 */
export function IconActionButton({
  'aria-label': ariaLabel,
  revealOnHoverOrFocus = false,
  className,
  children,
  title,
  ...buttonProps
}: IconActionButtonProps) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      title={title ?? ariaLabel}
      className={cn(
        'inline-flex items-center justify-center cursor-pointer',
        revealOnHoverOrFocus &&
          'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 focus-visible:opacity-100 transition-opacity',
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
}
