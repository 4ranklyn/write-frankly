'use client';

import React from 'react';
import { useAuth } from '@/context/AuthContext';
import { BookOpen, LogOut, Plus } from 'lucide-react';
import Image from 'next/image';

interface NavbarProps {
  onNewEntry: () => void;
  onToggleSidebar?: () => void;
  onOpenCheckInHub?: () => void;
}

export function Navbar({ onNewEntry, onToggleSidebar, onOpenCheckInHub }: NavbarProps) {
  const { user, signOutUser } = useAuth();

  return (
    <header
      id="main-navbar"
      className="min-h-[56px] pt-[env(safe-area-inset-top)] bg-[var(--surface)] border-b border-[var(--outline)] sticky top-0 z-30 px-3 sm:px-6 flex items-center justify-between"
    >
      <div className="flex items-center space-x-3">
        {onToggleSidebar && (
          <button
            id="sidebar-toggle-btn"
            onClick={onToggleSidebar}
            aria-label="Toggle journal entries"
            title="Journal Entries"
            className="md:hidden eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center cursor-pointer"
          >
            <BookOpen className="w-4 h-4" />
          </button>
        )}
        <div className="flex items-center space-x-2.5">
          <div className="w-8 h-8 rounded bg-[var(--primary)] text-[var(--on-primary)] border border-[#B59000] flex items-center justify-center">
            <BookOpen className="w-4 h-4" />
          </div>
          <div className="flex items-baseline space-x-2">
            <span className="eh-title-md text-[var(--on-surface)]">WriteFrankly</span>
          </div>
        </div>
      </div>

      <div className="flex items-center space-x-2 sm:space-x-3">
        {user && (
          <>
            {onOpenCheckInHub && (
              <button
                id="nav-checkin-hub-btn"
                onClick={onOpenCheckInHub}
                className="eh-keycap inline-flex items-center space-x-1.5 px-3.5 rounded eh-label-lg cursor-pointer"
                title="Open Journal Entries & Debrief"
              >
                <BookOpen className="w-4 h-4 text-[var(--on-surface-variant)]" />
                <span>Journal Entries</span>
              </button>
            )}

            <button
              id="nav-new-entry-btn"
              onClick={onNewEntry}
              className="eh-keycap-primary inline-flex items-center space-x-1.5 px-3.5 rounded eh-label-lg cursor-pointer"
              title="Start a new reflection"
            >
              <Plus className="w-4 h-4" />
              <span>New Reflection</span>
            </button>

            <div className="flex items-center space-x-2">
              {user.photoURL ? (
                <div className="relative w-8 h-8 rounded-full overflow-hidden border border-[var(--outline-control)]">
                  <Image
                    src={user.photoURL}
                    alt={user.displayName || 'User'}
                    fill
                    priority
                    sizes="32px"
                    referrerPolicy="no-referrer"
                    className="object-cover"
                  />
                </div>
              ) : (
                <div className="w-8 h-8 rounded-full bg-[var(--surface-container)] border border-[var(--outline-control)] text-[var(--on-surface)] flex items-center justify-center eh-label-md">
                  {(user.displayName || user.email || 'U')[0].toUpperCase()}
                </div>
              )}
              <div className="hidden lg:block text-left">
                <p className="eh-label-md text-[var(--on-surface)] leading-tight max-w-[130px] truncate">
                  {user.displayName || 'Reflector'}
                </p>
                <p className="eh-label-sm text-[var(--on-surface-variant)] font-normal leading-tight max-w-[130px] truncate">
                  {user.email}
                </p>
              </div>
            </div>

            <button
              id="sign-out-btn"
              onClick={signOutUser}
              title="Sign Out"
              aria-label="Sign Out"
              className="eh-keycap-ghost w-11 h-11 min-w-[44px] min-h-[44px] rounded flex items-center justify-center cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    </header>
  );
}

