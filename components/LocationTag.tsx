"use client";

import React from "react";
import { MapPin, Loader2, X, AlertCircle, RotateCw } from "lucide-react";
import { useLocation } from "@/hooks/useLocation";
import { formatDisplayLocation } from "@/lib/utils";
import { FOCUS_VISIBLE_RING_CLASSES } from "@/components/ui/focus-styles";

interface LocationTagProps {
  value?: string | null;
  onChange: (location: string | null) => void;
  disabled?: boolean;
}

export function LocationTag({ value, onChange, disabled }: LocationTagProps) {
  const { loading, error, clearError, fetchCurrentLocation } = useLocation();

  const handleAttachLocation = async () => {
    if (disabled || loading) return;
    clearError();
    const detected = await fetchCurrentLocation();
    if (detected && detected.toLowerCase() !== "unknown location") {
      onChange(detected);
    }
  };

  const handleRemoveLocation = (e: React.MouseEvent) => {
    e.stopPropagation();
    clearError();
    onChange(null);
  };

  if (value && value.trim()) {
    return (
      <div
        id="editor-location-badge"
        className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-0.5 min-h-7 text-xs font-medium rounded-full bg-zinc-100 hover:bg-zinc-200/60 text-zinc-800 border border-zinc-200/80 backdrop-blur-md transition-all shadow-2xs shrink-0 max-w-[220px]"
        title={`Attached location: ${value}`}
      >
        <MapPin aria-hidden="true" className="w-3 h-3 text-zinc-600 shrink-0" />
        <span className="truncate text-[11px] leading-tight select-none">{formatDisplayLocation(value)}</span>
        <button
          id="editor-remove-location-btn"
          type="button"
          onClick={handleRemoveLocation}
          aria-label="Remove location tag"
          title="Remove location tag"
          className={`min-h-6 min-w-6 inline-flex items-center justify-center ml-0.5 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/80 rounded-full transition-colors cursor-pointer shrink-0 ${FOCUS_VISIBLE_RING_CLASSES}`}
        >
          <X aria-hidden="true" className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  if (error && !loading) {
    return (
      <div
        id="editor-location-error"
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-0.5 min-h-7 text-xs font-medium rounded-full bg-rose-50 text-rose-800 border border-rose-200 shadow-2xs shrink-0 max-w-full"
      >
        <AlertCircle aria-hidden="true" className="w-3.5 h-3.5 text-rose-700 shrink-0" />
        <span className="text-[11px] leading-tight truncate max-w-[160px] sm:max-w-[200px]">
          {error}
        </span>
        <button
          id="editor-retry-location-btn"
          type="button"
          onClick={handleAttachLocation}
          disabled={disabled}
          className={`min-h-6 min-w-6 px-1.5 inline-flex items-center gap-1 rounded-full text-[11px] font-semibold text-rose-800 hover:bg-rose-100 transition-colors cursor-pointer shrink-0 disabled:opacity-60 ${FOCUS_VISIBLE_RING_CLASSES}`}
        >
          <RotateCw aria-hidden="true" className="w-3 h-3" />
          <span>Retry</span>
        </button>
        <button
          id="editor-dismiss-location-error-btn"
          type="button"
          onClick={clearError}
          aria-label="Dismiss location error"
          title="Dismiss location error"
          className={`min-h-6 min-w-6 inline-flex items-center justify-center rounded-full text-rose-700 hover:text-rose-900 hover:bg-rose-100 transition-colors cursor-pointer shrink-0 ${FOCUS_VISIBLE_RING_CLASSES}`}
        >
          <X aria-hidden="true" className="w-3 h-3" />
        </button>
      </div>
    );
  }

  return (
    <button
      id="editor-attach-location-btn"
      type="button"
      onClick={handleAttachLocation}
      disabled={loading || disabled}
      title="Attach current location to reflection"
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 min-h-7 min-w-7 text-xs font-medium rounded-full bg-zinc-50 hover:bg-zinc-100/90 active:bg-zinc-200/70 text-zinc-700 hover:text-zinc-900 border border-dashed border-zinc-300 hover:border-zinc-400 transition-all cursor-pointer group shrink-0 disabled:opacity-60 disabled:cursor-not-allowed shadow-2xs ${FOCUS_VISIBLE_RING_CLASSES}`}
    >
      {loading ? (
        <Loader2 aria-hidden="true" className="w-3 h-3 animate-spin text-zinc-700" />
      ) : (
        <MapPin aria-hidden="true" className="w-3 h-3 text-zinc-600 group-hover:text-zinc-900 transition-colors" />
      )}
      <span className="text-[11px] select-none">
        {loading ? "Detecting..." : "Add Location"}
      </span>
    </button>
  );
}

