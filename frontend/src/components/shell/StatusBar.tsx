import { useUiText } from '../../i18n/useUiText';
import { useShallow } from 'zustand/react/shallow';
import { useRoute } from '../../router/router';
import { useThemeStore } from '../../theme/theme';
import { cn } from '../../utils/cn';
import { StatusDot } from '../ui/Card';

interface StatusBarProps {
  backendOnline: boolean;
}

/**
 * 28px footer status bar (Home study): workspace indicator on the left,
 * contextual note and the theme switcher on the right.
 */
export function StatusBar({ backendOnline }: StatusBarProps) {
  const ui = useUiText();
  const route = useRoute();

  const contextNote = route.id === 'home' ? '' : route.id === 'canvas' ? '' : '';
  const statusText = backendOnline ? ui('ui_shell_status_connected') : ui('ui_shell_status_offline');

  return (
    <footer className="flex h-footer shrink-0 items-center gap-2 border-t border-line bg-bg px-4 text-xs text-secondary">
      <span
        className="inline-flex items-center gap-2"
        role="status"
        title={ui('ui_shell_workspace_status', { state: statusText })}
      >
        <StatusDot tone={backendOnline ? 'success' : 'warning'} />
        <span>{ui('ui_shell_local_workspace')}</span>
      </span>
      <span className="flex-1" />
      {contextNote && <span className="hidden md:inline">{contextNote}</span>}
      <ThemeLabel />
    </footer>
  );
}

/** The visible theme switcher (System/Light/Dark) at the right of the footer. */
function ThemeLabel() {
  const ui = useUiText();
  const { preference, cyclePreference } = useThemeStore(useShallow((state) => ({
    preference: state.preference,
    cyclePreference: state.cyclePreference,
  })));
  const name = {
    system: ui('ui_shell_theme_system'),
    light: ui('ui_shell_theme_light'),
    dark: ui('ui_shell_theme_dark'),
  }[preference];
  return (
    <button
      type="button"
      onClick={cyclePreference}
      aria-label={ui('ui_shell_theme_action', { name })}
      className={cn(
        'cv-focus-ring inline-flex items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 text-xs text-secondary transition-colors duration-fast hover:bg-hover hover:text-text',
      )}
    >
      <ThemeIcon preference={preference} />
      <span>{name}</span>
    </button>
  );
}

function ThemeIcon({ preference }: { preference: 'system' | 'light' | 'dark' }) {
  if (preference === 'light') {
    return (
      <svg viewBox="0 0 24 24" className="h-[15px] w-[15px]" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    );
  }
  if (preference === 'dark') {
    return (
      <svg viewBox="0 0 24 24" className="h-[15px] w-[15px]" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="h-[15px] w-[15px]" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="20" height="14" x="2" y="3" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}
