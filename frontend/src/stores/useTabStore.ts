import { create } from 'zustand';
import type { RouteId } from '../router/routes';

/**
 * Workspace tabs shown in the Desktop header. Home is always pinned and is
 * not stored here. Each tab points at a route and carries an optional title
 * (e.g. a project name); duplicates per route are merged.
 */
export interface ShellTab {
  /** Unique tab id; route id for singletons, `route:detail` for titled tabs. */
  id: string;
  route: RouteId;
  /** Locale-independent title override; the route label is the fallback. */
  title?: string;
}

interface TabState {
  tabs: ShellTab[];
  activeTabId: string;
  closed: ShellTab[];
  /** Open (or focus) a tab for a route. */
  openTab: (route: RouteId, options?: { id?: string; title?: string }) => void;
  /** Focus a tab by id without changing its definition. */
  focusTab: (id: string) => void;
  /** Update a tab's visible title (e.g. a conversation renamed in Chat). */
  setTabTitle: (id: string, title: string) => void;
  closeTab: (id: string) => ShellTab | null;
  /** Reopen the most recently closed tab (Ctrl+Shift+T). */
  restoreClosed: () => ShellTab | null;
  syncRoute: (route: RouteId) => void;
}

const tabIdFor = (route: RouteId, id?: string) => id ?? route;

export const useTabStore = create<TabState>((set, get) => ({
  tabs: [],
  activeTabId: 'home',
  closed: [],

  openTab: (route, options = {}) => {
    const id = tabIdFor(route, options.id);
    set((state) => {
      const existing = state.tabs.find((tab) => tab.id === id);
      const tabs = existing
        ? state.tabs.map((tab) => (tab.id === id ? { ...tab, route, title: options.title ?? tab.title } : tab))
        : [...state.tabs, { id, route, title: options.title }];
      return { tabs, activeTabId: id };
    });
  },

  focusTab: (id) => set({ activeTabId: id }),

  setTabTitle: (id, title) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, title: title || undefined } : tab)),
    }));
  },

  closeTab: (id) => {
    const state = get();
    const index = state.tabs.findIndex((tab) => tab.id === id);
    if (index === -1) return null;
    const tab = state.tabs[index];
    const tabs = state.tabs.filter((item) => item.id !== id);
    let activeTabId = state.activeTabId;
    if (state.activeTabId === id) activeTabId = tabs[Math.max(0, index - 1)]?.id ?? 'home';
    set({ tabs, activeTabId, closed: [...state.closed.slice(-19), tab] });
    return tab;
  },

  restoreClosed: () => {
    const state = get();
    const tab = state.closed[state.closed.length - 1];
    if (!tab) return null;
    set({
      closed: state.closed.slice(0, -1),
      tabs: state.tabs.some((item) => item.id === tab.id) ? state.tabs : [...state.tabs, tab],
      activeTabId: tab.id,
    });
    return tab;
  },

  syncRoute: (route) => {
    const state = get();
    if (route === 'home') {
      set({ activeTabId: 'home' });
      return;
    }
    const current = state.tabs.find((tab) => tab.id === state.activeTabId);
    if (current?.route === route) return;
    const match = [...state.tabs].reverse().find((tab) => tab.route === route);
    if (match) {
      set({ activeTabId: match.id });
      return;
    }
    set({ tabs: [...state.tabs, { id: route, route }], activeTabId: route });
  },
}));
