/**
 * Shared Tailwind :focus-visible ring classes satisfying WCAG 2.2 SC 2.4.7
 * (Focus Visible) using technique C45.
 */
export const FOCUS_VISIBLE_RING_CLASSES =
  'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-zinc-100 dark:focus-visible:ring-offset-zinc-900';

/**
 * Shared Tailwind peer-focus-visible ring classes for visually hidden native
 * inputs (e.g. radio inputs) paired with styled <label> cards.
 */
export const PEER_FOCUS_VISIBLE_RING_CLASSES =
  'peer-focus-visible:outline-hidden peer-focus-visible:ring-2 peer-focus-visible:ring-zinc-900 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-white dark:peer-focus-visible:ring-zinc-100 dark:peer-focus-visible:ring-offset-zinc-900';
