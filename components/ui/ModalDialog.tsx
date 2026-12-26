'use client';

import React, { useEffect, useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';

export type ModalDialogVariant = 'center' | 'bottom-sheet' | 'left-drawer';

export interface ModalDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  variant?: ModalDialogVariant;
  title?: string;
  description?: string;
  ariaLabel?: string;
  overlayId?: string;
  contentId?: string;
  overlayClassName?: string;
  contentClassName?: string;
  onOpenAutoFocus?: React.ComponentPropsWithoutRef<typeof Dialog.Content>['onOpenAutoFocus'];
  onCloseAutoFocus?: React.ComponentPropsWithoutRef<typeof Dialog.Content>['onCloseAutoFocus'];
  onEscapeKeyDown?: React.ComponentPropsWithoutRef<typeof Dialog.Content>['onEscapeKeyDown'];
  onInteractOutside?: React.ComponentPropsWithoutRef<typeof Dialog.Content>['onInteractOutside'];
  children: React.ReactNode;
}

const OVERLAY_VARIANT_CLASSES: Record<ModalDialogVariant, string> = {
  center:
    'fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in duration-150',
  'bottom-sheet':
    'fixed inset-0 z-50 flex flex-col justify-end bg-black/40 backdrop-blur-xs animate-in fade-in duration-150',
  'left-drawer':
    'fixed inset-0 z-50 flex items-stretch justify-start bg-black/30 backdrop-blur-xs animate-in fade-in duration-150',
};

const CONTENT_VARIANT_CLASSES: Record<ModalDialogVariant, string> = {
  center: 'relative z-10 w-full outline-hidden focus:outline-hidden',
  'bottom-sheet':
    'relative z-10 w-full outline-hidden focus:outline-hidden animate-in slide-in-from-bottom duration-200',
  'left-drawer':
    'relative z-10 h-full w-80 max-w-[85vw] outline-hidden focus:outline-hidden animate-in slide-in-from-left duration-200',
};

export function ModalDialog({
  open,
  onOpenChange,
  variant = 'center',
  title,
  description,
  ariaLabel,
  overlayId,
  contentId,
  overlayClassName,
  contentClassName,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onInteractOutside,
  children,
}: ModalDialogProps) {
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(open);

  useEffect(() => {
    wasOpenRef.current = open;
  }, [open]);

  // Restore focus when a conditionally-rendered ModalDialog unmounts while open (e.g. CheckInHub)
  useEffect(() => {
    return () => {
      if (!wasOpenRef.current) return;
      const opener = openerRef.current;
      if (!opener) return;
      setTimeout(() => {
        if (
          opener.isConnected &&
          (document.activeElement === document.body || document.activeElement === null)
        ) {
          opener.focus();
        }
      }, 0);
    };
  }, []);

  const handleOpenAutoFocus: NonNullable<ModalDialogProps['onOpenAutoFocus']> = (event) => {
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      openerRef.current = document.activeElement;
    }
    onOpenAutoFocus?.(event);
  };

  const handleCloseAutoFocus: NonNullable<ModalDialogProps['onCloseAutoFocus']> = (event) => {
    onCloseAutoFocus?.(event);
    if (event.defaultPrevented) return;
    const opener = openerRef.current;
    if (opener && opener.isConnected) {
      event.preventDefault();
      opener.focus();
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          id={overlayId}
          className={cn(OVERLAY_VARIANT_CLASSES[variant], overlayClassName)}
        >
          <Dialog.Content
            id={contentId}
            aria-modal="true"
            aria-label={ariaLabel}
            onOpenAutoFocus={handleOpenAutoFocus}
            onCloseAutoFocus={handleCloseAutoFocus}
            onEscapeKeyDown={onEscapeKeyDown}
            onInteractOutside={onInteractOutside}
            className={cn(CONTENT_VARIANT_CLASSES[variant], contentClassName)}
          >
            {title ? <Dialog.Title className="sr-only">{title}</Dialog.Title> : null}
            {description ? (
              <Dialog.Description className="sr-only">{description}</Dialog.Description>
            ) : null}
            {children}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export const ModalDialogTitle = Dialog.Title;
export const ModalDialogDescription = Dialog.Description;
export const ModalDialogClose = Dialog.Close;
