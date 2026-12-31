import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { cn } from '../../utils/cn';
import { Button } from '../ui/Button';

interface ContextualSidebarProps {
  /** Accessible title, shown in the sidebar header when `title` is set. */
  ariaLabel: string;
  title?: string;
  /** Optional header action (e.g. "New chat"). */
  headerAction?: ReactNode;
  children: ReactNode;
  /** Drawer mode under narrow widths: overlay instead of a column. */
  overlay?: boolean;
  onClose?: () => void;
}

/** Width of the contextual sidebar from the studies (Chat history: 230px). */
export const CONTEXTUAL_SIDEBAR_WIDTH = 'w-[230px]';

/**
 * Contextual sidebar infrastructure: a left column on the `--bg` surface with
 * a 1px right line, below the header, for a mode's own navigation (e.g. Chat
 * conversations, Native parameters). Hidden on narrow windows unless opened
 * as a drawer by the view that owns it.
 */
export function ContextualSidebar({ ariaLabel, title, headerAction, children, overlay = false, onClose }: ContextualSidebarProps) {
  const ui = useUiText();

  // Escape closes the drawer form, matching a modal popover.
  useEffect(() => {
    if (!overlay || !onClose) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [overlay, onClose]);

  return (
    <aside
      aria-label={ariaLabel}
      className={cn(
        'flex min-h-0 shrink-0 flex-col overflow-hidden border-r border-line bg-bg',
        CONTEXTUAL_SIDEBAR_WIDTH,
        overlay ? 'absolute inset-y-0 left-0 z-40 shadow-dialog' : 'relative',
      )}
    >
      {(title || onClose) && (
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
          {title && <h2 className="min-w-0 flex-1 truncate text-sm font-[590] tracking-[-0.01em] text-text">{title}</h2>}
          {headerAction}
          {onClose && (
            <Button variant="ghost" size="icon-sm" icon={X} aria-label={ui('ui_close')} onClick={onClose} />
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    </aside>
  );
}
