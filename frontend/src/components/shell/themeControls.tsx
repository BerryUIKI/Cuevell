import { useEffect, useRef, type ReactNode } from 'react';
import { useUiText } from '../../i18n/useUiText';
import { useShallow } from 'zustand/react/shallow';
import { useThemeStore, type ThemePreference } from '../../theme/theme';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Kbd } from '../ui/Badge';

const ORDER: ThemePreference[] = ['system', 'light', 'dark'];

/**
 * Footer theme switcher (Home study): icon + current theme name. Clicking
 * cycles system → light → dark → system. The default follows the operating
 * system.
 */
export function ThemeSwitcher() {
  const ui = useUiText();
  const { preference, cyclePreference } = useThemeStore(useShallow((state) => ({
    preference: state.preference,
    cyclePreference: state.cyclePreference,
  })));
  const Icon = { system: Monitor, light: Sun, dark: Moon }[preference];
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
      title={ui('ui_shell_theme_action', { name })}
      className="cv-focus-ring inline-flex items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 text-xs text-secondary transition-colors duration-fast hover:bg-hover hover:text-text"
    >
      <Icon className="h-[15px] w-[15px]" aria-hidden="true" strokeWidth={1.75} />
      <span>{name}</span>
    </button>
  );
}

interface ThemeSegmentedProps {
  className?: string;
}

/** Explicit System / Light / Dark selector for dialogs and Settings. */
export function ThemeChoice({ className }: ThemeSegmentedProps) {
  const ui = useUiText();
  const { preference, setPreference } = useThemeStore(useShallow((state) => ({
    preference: state.preference,
    setPreference: state.setPreference,
  })));
  const labels: Record<ThemePreference, { label: string; icon: typeof Monitor; desc: string }> = {
    system: { label: ui('ui_shell_theme_system'), icon: Monitor, desc: ui('ui_theme_system_desc') },
    light: { label: ui('ui_shell_theme_light'), icon: Sun, desc: ui('ui_theme_light_desc') },
    dark: { label: ui('ui_shell_theme_dark'), icon: Moon, desc: ui('ui_theme_dark_desc') },
  };
  return (
    <div role="radiogroup" aria-label={ui('ui_theme_title')} className={`grid grid-cols-3 gap-2 ${className ?? ''}`}>
      {ORDER.map((value) => {
        const { label, icon: Icon, desc } = labels[value];
        const checked = preference === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => setPreference(value)}
            className={`cv-focus-ring flex flex-col items-start gap-1 rounded-control border px-3 py-2.5 text-left transition-colors duration-fast ${
              checked ? 'border-focus bg-hover text-text' : 'border-line text-secondary hover:bg-hover hover:text-text'
            }`}
          >
            <span className="flex w-full items-center justify-between">
              <Icon className="h-4 w-4" aria-hidden="true" strokeWidth={1.75} />
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${checked ? 'bg-focus' : 'border border-line'}`}
              />
            </span>
            <span className="text-[13px] font-medium">{label}</span>
            <span className="text-[11px] text-secondary">{desc}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Inline search hint shown in the header button. */
export function SearchHint() {
  const ui = useUiText();
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="hidden sm:inline">{ui('ui_shell_search')}</span>
      <Kbd>{ui('ui_shell_search_shortcut')}</Kbd>
    </span>
  );
}

/** Simple unpositioned wrapper used by dialogs for rows. */
export function DialogRow({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-2">{children}</div>;
}

/** Focus an element after mount (dialogs, search input). */
export function useAutoFocus<T extends HTMLElement>(): React.RefObject<T> {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}
