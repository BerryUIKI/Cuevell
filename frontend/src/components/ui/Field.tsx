import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../utils/cn';

/** Shared 12px-radius control chrome for inputs, selects and textareas. */
const control =
  'cv-focus-ring w-full rounded-control border border-line bg-panel px-3 text-sm text-text placeholder:text-secondary transition-colors duration-fast hover:border-secondary/50 focus:border-focus disabled:cursor-not-allowed disabled:opacity-50';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ className, invalid, ...props }, ref) {
  return <input ref={ref} aria-invalid={invalid || undefined} className={cn(control, 'h-10', invalid && 'border-danger', className)} {...props} />;
});

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea({ className, invalid, rows = 3, ...props }, ref) {
  return <textarea ref={ref} rows={rows} aria-invalid={invalid || undefined} className={cn(control, 'py-2 leading-relaxed', invalid && 'border-danger', className)} {...props} />;
});

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  /** Wrapper class for width/margins. */
  wrapperClassName?: string;
  children: ReactNode;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ className, wrapperClassName, children, ...props }, ref) {
  return (
    <span className={cn('relative inline-flex items-center', wrapperClassName)}>
      <select ref={ref} className={cn(control, 'h-9 cursor-pointer appearance-none py-0 pl-3 pr-8', className)} {...props}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 h-4 w-4 text-secondary" aria-hidden="true" strokeWidth={1.75} />
    </span>
  );
});

export interface FieldProps {
  /** Visible label; also used as the accessible name when wired through `htmlFor`. */
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  className?: string;
  children: ReactNode;
}

/** Label + control + hint/error. Errors carry role="alert" and are not color-only. */
export function Field({ label, htmlFor, hint, error, className, children }: FieldProps) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-text">{label}</label>
      {children}
      {hint && !error && <p className="text-xs text-secondary">{hint}</p>}
      {error && <p role="alert" className="text-xs font-medium text-danger">{error}</p>}
    </div>
  );
}
