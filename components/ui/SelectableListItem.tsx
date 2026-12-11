'use client';

import React from 'react';
import { cn } from '@/lib/utils';
import { FOCUS_VISIBLE_RING_CLASSES } from '@/components/ui/focus-styles';

export interface SelectableListItemProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  /** Whether this list item is currently active/selected. Exposes aria-current="true". */
  isSelected?: boolean;
  /** Optional class name applied to the outer semantic <li> wrapper. */
  itemClassName?: string;
  /** Phrasing content rendered inside the native <button type="button">. */
  children: React.ReactNode;
}

/**
 * Accessible selectable list item primitive built on a semantic <li> wrapping
 * a native <button type="button"> (WCAG 2.2 SC 2.1.1, 2.4.7, 4.1.2; G108, G202, C45).
 *
 * Callers should pass valid HTML5 phrasing elements (e.g. <span>) inside children.
 */
export function SelectableListItem({
  isSelected = false,
  itemClassName,
  className,
  children,
  ...buttonProps
}: SelectableListItemProps) {
  return (
    <li className={cn('list-none', itemClassName)}>
      <button
        type="button"
        aria-current={isSelected ? 'true' : undefined}
        className={cn(
          'w-full text-left cursor-pointer',
          FOCUS_VISIBLE_RING_CLASSES,
          className
        )}
        {...buttonProps}
      >
        {children}
      </button>
    </li>
  );
}
