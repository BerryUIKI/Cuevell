import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../utils/cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label?: string;
  icon?: LucideIcon;
  /** Accessible name when the option is icon-only. */
  ariaLabel?: string;
}

interface SegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  size?: 'sm' | 'md';
}

/**
 * Segmented single-choice control (Home filter / Native Grid-Single-Compare).
 * Implemented as a roving-focus radio group: arrow keys move selection, the
 * pressed segment is shown by a raised panel chip and `aria-checked`.
 */
export function SegmentedControl<T extends string>({ options, value, onChange, ariaLabel, className, size = 'sm' }: SegmentedControlProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const next = (selectedIndex + delta + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn('inline-flex items-center gap-0.5 rounded-control bg-hover p-0.5', className)}
    >
      {options.map((option, index) => {
        const checked = option.value === value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            ref={(element) => { refs.current[index] = element; }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={option.ariaLabel}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cn(
              'cv-focus-ring inline-flex items-center justify-center gap-1.5 rounded-[9px] font-medium transition-colors duration-fast',
              size === 'sm' ? 'h-7 px-2.5 text-[13px]' : 'h-9 px-3 text-sm',
              checked ? 'bg-panel text-text shadow-[0_1px_4px_rgba(0,0,0,0.08)]' : 'text-secondary hover:text-text',
            )}
          >
            {Icon && <Icon className="h-4 w-4" aria-hidden="true" strokeWidth={1.75} />}
            {option.label && <span className="whitespace-nowrap">{option.label}</span>}
          </button>
        );
      })}
    </div>
  );
}

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: ReactNode;
}

/** Labelled on/off switch; the whole row is the toggle. */
export function Switch({ checked, onChange, label, description }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="cv-focus-ring flex w-full items-center justify-between gap-4 rounded-control px-1 py-2 text-left transition-colors duration-fast hover:bg-hover"
    >
      <span className="min-w-0">
        <span className="block text-sm text-text">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-secondary">{description}</span>}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          'relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors duration-base',
          checked ? 'bg-accent' : 'bg-line',
        )}
      >
        <span
          className={cn(
            'inline-block h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-transform duration-base',
            checked ? 'translate-x-[20px]' : 'translate-x-[3px]',
          )}
        />
      </span>
    </button>
  );
}
