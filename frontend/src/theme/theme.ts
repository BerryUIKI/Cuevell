import { create } from 'zustand';

/** User-selectable theme. `system` follows the operating system. */
export type ThemePreference = 'system' | 'light' | 'dark';
/** Theme actually applied to the document. */
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'cuevell.theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

export function systemTheme(): ResolvedTheme {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
    }
  } catch {
    // Fall through to light when the media query cannot be read.
  }
  return 'light';
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === 'system' ? systemTheme() : preference;
}

function loadPreference(): ThemePreference {
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
    }
  } catch {
    // Ignore storage failures and use the default.
  }
  return 'system';
}

function persistPreference(preference: ThemePreference): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Preferences are optional; rendering still follows the in-memory value.
  }
}

/**
 * Apply the theme to the document root. Explicit choices set `data-theme`;
 * `system` removes the attribute so the tokens follow prefers-color-scheme.
 */
export function applyTheme(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (preference === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', preference);
    root.setAttribute('data-resolved-theme', resolved);
  }
  return resolved;
}

interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
  /** Home study order: system → light → dark → system. */
  cyclePreference: () => void;
}

const initialPreference = loadPreference();

export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: initialPreference,
  resolved: resolveTheme(initialPreference),
  setPreference: (preference) => {
    persistPreference(preference);
    set({ preference, resolved: applyTheme(preference) });
  },
  cyclePreference: () => {
    const next: ThemePreference = ({ system: 'light', light: 'dark', dark: 'system' } as const)[get().preference];
    get().setPreference(next);
  },
}));

/**
 * Apply the stored theme and keep `resolved` current while the OS preference
 * changes in system mode. Returns a cleanup function.
 */
export function initializeTheme(): () => void {
  const state = useThemeStore.getState();
  state.setPreference(state.preference);
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia(DARK_QUERY);
  const onChange = () => {
    if (useThemeStore.getState().preference === 'system') {
      useThemeStore.setState({ resolved: applyTheme('system') });
    }
  };
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }
  query.addListener(onChange);
  return () => query.removeListener(onChange);
}
