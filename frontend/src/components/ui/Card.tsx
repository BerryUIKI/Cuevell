import { forwardRef, type HTMLAttributes } from 'react';
import { cn } from '../../utils/cn';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** `card` uses the 20px radius from the Desktop studies; `flat` is for list rows. */
  radius?: 'card' | 'control';
}

/** Surface card: 1px line border, 20px corner radius, optional interactive hover. */
export const Card = forwardRef<HTMLDivElement, CardProps>(function Card({ className, radius = 'card', ...props }, ref) {
  return (
    <div
      ref={ref}
      className={cn('bg-panel text-text', radius === 'card' ? 'rounded-card' : 'rounded-control', className)}
      {...props}
    />
  );
});

/** Small status indicator: dot + text, never color alone. */
export function StatusDot({ tone = 'success', className }: { tone?: 'success' | 'warning' | 'danger' | 'neutral'; className?: string }) {
  const color = {
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-danger',
    neutral: 'bg-secondary',
  }[tone];
  return <span aria-hidden="true" className={cn('inline-block h-[7px] w-[7px] shrink-0 rounded-full', color, className)} />;
}
