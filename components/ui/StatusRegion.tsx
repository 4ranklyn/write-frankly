'use client';

import React from 'react';

export interface StatusRegionProps
  extends Omit<React.HTMLAttributes<HTMLElement>, 'aria-label' | 'role'> {
  /** Required status text announced politely to assistive technology via sr-only. */
  message: string;
  /** Wrapper element tag; defaults to 'div'. Use 'span' inside inline containers. */
  as?: 'div' | 'span';
  /** Optional visual status indicator (e.g. shimmer dots or checkmark). */
  children?: React.ReactNode;
}

/**
 * Accessible polite status region rendering role="status" and aria-live="polite"
 * with sr-only text rather than prohibited aria-label on roleless elements
 * (WCAG 2.2 SC 4.1.3; Technique ARIA22).
 */
export function StatusRegion({
  message,
  as = 'div',
  children,
  ...rest
}: StatusRegionProps) {
  const Component = as;
  return (
    <Component role="status" aria-live="polite" aria-atomic="true" {...rest}>
      <span className="sr-only">{message}</span>
      {children}
    </Component>
  );
}
