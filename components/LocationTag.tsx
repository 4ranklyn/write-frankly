"use client";

import React from "react";
import { MapPin, Loader2, X } from "lucide-react";
import { useLocation } from "@/hooks/useLocation";
import { formatDisplayLocation } from "@/lib/utils";

interface LocationTagProps {
  value?: string | null;
  onChange: (location: string | null) => void;
  disabled?: boolean;
}

export function LocationTag({ value, onChange, disabled }: LocationTagProps) {
  const { loading, fetchCurrentLocation } = useLocation();

  const handleAttachLocation = async () => {
    if (disabled || loading) return;
    const detected = await fetchCurrentLocation();
    if (detected) {
      onChange(detected);
    }
  };

  const handleRemoveLocation = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange(null);
  };

  if (value && value.trim()) {
    return (
      <div
        id="editor-location-badge"
        className="inline-flex items-center gap-1.5 pl-3 pr-1 min-h-[44px] rounded bg-[var(--surface-container-low)] text-[var(--on-surface)] border border-[var(--outline-control)] shrink-0 max-w-[220px]"
        title={`Attached location: ${value}`}
      >
        <MapPin className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
        <span className="truncate eh-label-md select-none">{formatDisplayLocation(value)}</span>
        <button
          id="editor-remove-location-btn"
          type="button"
          onClick={handleRemoveLocation}
          aria-label="Remove location tag"
          title="Remove location tag"
          className="eh-keycap-ghost w-9 h-9 min-w-[36px] min-h-[36px] rounded flex items-center justify-center cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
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
      className="eh-keycap inline-flex items-center gap-1.5 px-3 rounded eh-label-md cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
      ) : (
        <MapPin className="w-3.5 h-3.5 text-[var(--on-surface-variant)]" />
      )}
      <span className="select-none">
        {loading ? "Detecting..." : "Add Location"}
      </span>
    </button>
  );
}

