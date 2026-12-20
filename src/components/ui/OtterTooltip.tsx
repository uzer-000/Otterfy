'use client';

import React, { useEffect, useRef, useState } from 'react';

// Shared module-level timestamp for Tooltip Skip Delay across all OtterTooltip instances:
// hovering one tooltip warms up the window so moving to the next tooltip opens with 0ms delay.
let lastTooltipClosedAt = 0;
const INITIAL_DELAY_MS = 320;
const SKIP_WINDOW_MS = 500;

interface OtterTooltipProps {
  label: string;
  children: React.ReactNode;
  side?: 'top' | 'bottom' | 'right' | 'left';
  disabled?: boolean;
  className?: string;
}

export default function OtterTooltip({
  label,
  children,
  side = 'bottom',
  disabled = false,
  className = '',
}: OtterTooltipProps) {
  const [open, setOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleOpen = () => {
    if (disabled) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    const recentlyOpen = Date.now() - lastTooltipClosedAt < SKIP_WINDOW_MS;
    if (recentlyOpen) {
      setOpen(true);
      return;
    }
    timerRef.current = setTimeout(() => {
      setOpen(true);
    }, INITIAL_DELAY_MS);
  };

  const handleClose = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (open) {
      lastTooltipClosedAt = Date.now();
    }
    setOpen(false);
  };

  const positionClasses =
    side === 'top'
      ? 'bottom-full left-1/2 -translate-x-1/2 mb-2'
      : side === 'right'
      ? 'left-full top-1/2 -translate-y-1/2 ml-2.5'
      : side === 'left'
      ? 'right-full top-1/2 -translate-y-1/2 mr-2.5'
      : 'top-full left-1/2 -translate-x-1/2 mt-2';

  return (
    <span
      className={`relative inline-flex ${className}`}
      onMouseEnter={handleOpen}
      onMouseLeave={handleClose}
      onFocus={handleOpen}
      onBlur={handleClose}
    >
      {children}
      {!disabled && (
        <span
          role="tooltip"
          aria-hidden={!open}
          data-open={open ? 'true' : 'false'}
          className={`otter-tooltip otter-keep-colors pointer-events-none absolute z-50 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-semibold shadow-lg border bg-[#1E1035] text-white border-violet-500/30 ${positionClasses}`}
        >
          {label}
        </span>
      )}
    </span>
  );
}
