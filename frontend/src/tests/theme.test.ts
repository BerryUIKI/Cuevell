// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const memoryStore: Record<string, string> = {};
const storageMock = {
  getItem: (key: string) => memoryStore[key] ?? null,
  setItem: (key: string, value: string) => { memoryStore[key] = value; },
  removeItem: (key: string) => { delete memoryStore[key]; },
  clear: () => { for (const key of Object.keys(memoryStore)) delete memoryStore[key]; },
};
Object.defineProperty(globalThis, 'localStorage', { value: storageMock, writable: true, configurable: true });

type MediaListener = (event: { matches: boolean }) => void;
let darkMatches = false;
const mediaListeners = new Set<MediaListener>();
const matchMediaMock = vi.fn((query: string) => ({
  get matches() { return darkMatches; },
  media: query,
  addEventListener: (_: string, listener: MediaListener) => { mediaListeners.add(listener); },
  removeEventListener: (_: string, listener: MediaListener) => { mediaListeners.delete(listener); },
  addListener: (listener: MediaListener) => { mediaListeners.add(listener); },
  removeListener: (listener: MediaListener) => { mediaListeners.delete(listener); },
}));
Object.defineProperty(window, 'matchMedia', { value: matchMediaMock, writable: true, configurable: true });

import {
  THEME_STORAGE_KEY, applyTheme, initializeTheme, resolveTheme, systemTheme, useThemeStore,
} from '../theme/theme';

function setSystemDark(value: boolean) {
  darkMatches = value;
  for (const listener of mediaListeners) listener({ matches: value });
}

describe('Cuevell theme', () => {
  beforeEach(() => {
    localStorage.clear();
    darkMatches = false;
    mediaListeners.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-resolved-theme');
    useThemeStore.setState({ preference: 'system', resolved: 'light' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults to system and resolves from the OS preference', () => {
    expect(systemTheme()).toBe('light');
    expect(resolveTheme('system')).toBe('light');
    darkMatches = true;
    expect(systemTheme()).toBe('dark');
    expect(resolveTheme('system')).toBe('dark');
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
  });

  it('writes data-theme and data-resolved-theme for explicit and system themes', () => {
    expect(applyTheme('dark')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-resolved-theme')).toBe('dark');

    expect(applyTheme('light')).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-resolved-theme')).toBe('light');

    darkMatches = true;
    expect(applyTheme('system')).toBe('dark');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(document.documentElement.getAttribute('data-resolved-theme')).toBe('dark');
  });

  it('persists preference changes and cycles system → light → dark → system', () => {
    useThemeStore.getState().setPreference('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(useThemeStore.getState().resolved).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    useThemeStore.getState().cyclePreference();
    expect(useThemeStore.getState().preference).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    useThemeStore.getState().cyclePreference();
    expect(useThemeStore.getState().preference).toBe('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('follows OS changes while preference is system and stops after cleanup', () => {
    darkMatches = false;
    useThemeStore.setState({ preference: 'system', resolved: 'light' });
    const cleanup = initializeTheme();
    setSystemDark(true);
    expect(useThemeStore.getState().resolved).toBe('dark');
    expect(document.documentElement.getAttribute('data-resolved-theme')).toBe('dark');

    setSystemDark(false);
    expect(useThemeStore.getState().resolved).toBe('light');
    cleanup();
    setSystemDark(true);
    expect(useThemeStore.getState().resolved).toBe('light');
  });

  it('ignores OS changes when an explicit theme is selected', () => {
    useThemeStore.setState({ preference: 'light', resolved: 'light' });
    const cleanup = initializeTheme();
    setSystemDark(true);
    expect(useThemeStore.getState().resolved).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    cleanup();
  });
});
