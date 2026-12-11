'use client';

import React, { useId } from 'react';
import { cn } from '@/lib/utils';

export interface FormFieldRenderProps {
  id: string;
}

export interface FormFieldProps {
  /** Required programmatic label text bound via <label htmlFor> (WCAG H44, SC 1.3.1, 3.3.2). */
  label: string;
  /** Optional explicit DOM id for the form control. Falls back to React useId(). */
  id?: string;
  /** Visually hide the <label> with sr-only while keeping it exposed to assistive technology. */
  visuallyHidden?: boolean;
  /** Optional class name for the outer wrapper container. */
  className?: string;
  /** Optional class name for the <label> element. */
  labelClassName?: string;
  /**
   * Form control element (<input>, <select>, <textarea>) or render function
   * receiving `{ id }` for composite layouts (e.g. input with leading icon).
   */
  children:
    | React.ReactElement<{ id?: string }>
    | ((props: FormFieldRenderProps) => React.ReactNode);
}

/**
 * Accessible form field wrapper that pairs an explicit <label htmlFor> with
 * its child form control using a stable ID or React's useId() (WCAG 2.2 SC 1.3.1,
 * 3.3.2, 4.1.2; Technique H44).
 */
export function FormField({
  label,
  id,
  visuallyHidden = false,
  className,
  labelClassName,
  children,
}: FormFieldProps) {
  const generatedId = useId();
  const childId =
    typeof children !== 'function' && React.isValidElement<{ id?: string }>(children)
      ? children.props.id
      : undefined;
  const fieldId = id ?? childId ?? generatedId;

  const control =
    typeof children === 'function'
      ? children({ id: fieldId })
      : React.isValidElement<{ id?: string }>(children)
        ? children.props.id === fieldId
          ? children
          : React.cloneElement(children, { id: fieldId })
        : children;

  return (
    <div className={className}>
      <label
        htmlFor={fieldId}
        className={cn(visuallyHidden ? 'sr-only' : undefined, labelClassName)}
      >
        {label}
      </label>
      {control}
    </div>
  );
}
