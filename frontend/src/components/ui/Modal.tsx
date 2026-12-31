import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { cn } from '../../utils/cn';
import { Button } from './Button';

interface ModalProps {
  /** Accessible title; also rendered in the dialog header. */
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Optional width class; defaults to a 490px reading width (Home study). */
  widthClassName?: string;
  /** Role for destructive confirmations. */
  role?: 'dialog' | 'alertdialog';
  /** Optional description id for alertdialogs. */
  describedBy?: string;
}

const focusable = (root: HTMLElement) =>
  Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.closest('[hidden], [inert]') && getComputedStyle(element).display !== 'none');

/**
 * Cuevell dialog primitive: 24px corner radius, panel surface, 1px line, a
 * dimmed backdrop, focus trap, Escape to close and focus restoration. Stacks
 * correctly when nested (only the topmost dialog handles keys).
 */
export function Modal({ title, onClose, children, widthClassName = 'max-w-[490px]', role = 'dialog', describedBy }: ModalProps) {
  const ui = useUiText();
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const stack = (window as unknown as { __cvModalStack?: HTMLElement[] }).__cvModalStack ?? [];
    (window as unknown as { __cvModalStack?: HTMLElement[] }).__cvModalStack = stack;
    stack.push(root);
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const topmost = () => stack[stack.length - 1] === root;
    const focusFirst = () => (focusable(root)[0] ?? root).focus();
    focusFirst();

    const onFocusIn = (event: FocusEvent) => {
      if (topmost() && event.target instanceof Node && !root.contains(event.target)) focusFirst();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!topmost()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCloseRef.current();
      } else if (event.key === 'Tab') {
        const controls = focusable(root);
        const first = controls[0] ?? root;
        const last = controls[controls.length - 1] ?? root;
        if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === root)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      const index = stack.indexOf(root);
      if (index >= 0) stack.splice(index, 1);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', onKeyDown, true);
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  const content = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div aria-hidden="true" className="absolute inset-0 bg-[color:var(--overlay)] backdrop-blur-[2px]" />
      <div
        ref={ref}
        role={role}
        aria-modal="true"
        aria-label={title}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={cn(
          'relative z-10 flex max-h-[min(76vh,720px)] w-full flex-col overflow-hidden rounded-dialog border border-line bg-panel text-text shadow-dialog outline-none',
          widthClassName,
        )}
      >
        <div className="flex items-center gap-3 px-6 pb-2 pt-5">
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-[19px] font-[590] tracking-[-0.02em] text-text">{title}</h2>
          <Button variant="ghost" size="icon-sm" aria-label={ui('ui_close')} onClick={onClose} icon={X} />
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-6 pb-6 pt-2">{children}</div>
      </div>
    </div>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
