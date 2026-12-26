import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function getCurrentTimestamp(): number {
  return Date.now()
}

export function generateUniqueId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`
}

const dateTimeFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const timeOnlyFormatter = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
});

const messageTimeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDateTime(timestamp: number | string | Date): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  if (isNaN(d.getTime())) return '';
  return dateTimeFormatter.format(d);
}

export function formatTimeOnly(timestamp: number | string | Date): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  if (isNaN(d.getTime())) return '';
  return timeOnlyFormatter.format(d);
}

export function formatMessageTime(timestamp: number | string | Date): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  if (isNaN(d.getTime())) return '';
  return messageTimeFormatter.format(d);
}

export interface WordCountMetrics {
  words: number;
  characters: number;
}

export function computeTextCounts(text: string): WordCountMetrics {
  const trimmed = text.trim();
  if (!trimmed) return { words: 0, characters: 0 };
  return {
    words: trimmed.split(/\s+/).filter(Boolean).length,
    characters: trimmed.length,
  };
}

export function combineWordCounts(
  base: WordCountMetrics,
  draft: WordCountMetrics
): WordCountMetrics {
  const separator = base.characters > 0 && draft.characters > 0 ? 1 : 0;
  return {
    words: base.words + draft.words,
    characters: base.characters + draft.characters + separator,
  };
}

/**
 * Extracts only the first iteration of the area from a full location string
 * (e.g. "Tangerang, Banten, Indonesia" -> "Tangerang", "San Francisco, CA" -> "San Francisco")
 */
export function formatDisplayLocation(location?: string | null): string {
  if (!location) return '';
  const trimmed = location.trim();
  const firstPart = trimmed.split(',')[0]?.trim();
  return firstPart || trimmed;
}
