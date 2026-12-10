"use client";

import React from "react";
import { Bell, BellOff } from "lucide-react";

interface NotificationToggleProps {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
}

export function NotificationToggle({ enabled, onToggle }: NotificationToggleProps) {
  return (
    <button
      type="button"
      onClick={() => onToggle(!enabled)}
      className={`inline-flex items-center gap-2 px-3.5 rounded eh-label-md cursor-pointer ${
        enabled ? "eh-keycap-primary" : "eh-keycap"
      }`}
      title={enabled ? "External summary dispatch enabled" : "External summary dispatch disabled"}
    >
      {enabled ? (
        <>
          <Bell className="w-4 h-4 text-[var(--on-primary)]" />
          <span>Sync to Channel</span>
        </>
      ) : (
        <>
          <BellOff className="w-4 h-4 text-[var(--on-surface-variant)]" />
          <span>Sync Off</span>
        </>
      )}
    </button>
  );
}
