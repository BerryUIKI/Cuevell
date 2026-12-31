import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

/** Keyboard hint chip; Geist Mono, 5px radius (Home study `kbd`). */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cn('rounded-[5px] border border-line px-1.5 py-0.5 font-data text-[11px] leading-none text-secondary', className)}>
      {children}
    </kbd>
  );
}

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

/** Small count/status badge. The blue count badge matches the study's Task count. */
export function Badge({ children, tone = 'neutral', className }: { children: ReactNode; tone?: BadgeTone; className?: string }) {
  const tones: Record<BadgeTone, string> = {
    neutral: 'border border-line font-data text-[11px] text-secondary',
    accent: 'bg-focus font-data text-[11px] text-[color:var(--panel)]',
    success: 'bg-success/15 text-success',
    warning: 'bg-warning/15 text-warning',
    danger: 'bg-danger/15 text-danger',
  };
  return (
    <span className={cn('inline-flex min-w-[18px] items-center justify-center rounded-[5px] px-1.5 py-0.5 leading-none', tones[tone], className)}>
      {children}
    </span>
  );
}
