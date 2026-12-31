import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../utils/cn';

/**
 * Cuevell button primitive. Buttons use a 12px corner radius, a 100–150ms
 * transition and a visible focus ring; the main action is black on light and
 * white on dark (`primary`), matching the brand guidance.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm';

const base =
  'cv-focus-ring inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors duration-fast ease-out disabled:cursor-not-allowed disabled:opacity-45';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-text text-panel hover:opacity-90',
  secondary: 'bg-hover text-text hover:bg-line/60',
  ghost: 'text-secondary hover:bg-hover hover:text-text',
  outline: 'border border-line bg-panel text-text hover:bg-hover',
  danger: 'bg-danger text-on-accent hover:opacity-90',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'h-8 rounded-control px-2.5 text-[13px]',
  md: 'h-9 rounded-control px-3.5 text-[13px]',
  lg: 'h-11 rounded-control px-4 text-sm',
  icon: 'h-9 w-9 rounded-control',
  'icon-sm': 'h-8 w-8 rounded-control',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon: Icon, iconRight: IconRight, className, type = 'button', children, ...props },
  ref,
) {
  const iconSize = size === 'sm' || size === 'icon-sm' ? 'h-4 w-4' : 'h-[17px] w-[17px]';
  return (
    <button ref={ref} type={type} className={cn(base, variants[variant], sizes[size], className)} {...props}>
      {Icon && <Icon className={iconSize} aria-hidden="true" strokeWidth={1.75} />}
      {children}
      {IconRight && <IconRight className={iconSize} aria-hidden="true" strokeWidth={1.75} />}
    </button>
  );
});
