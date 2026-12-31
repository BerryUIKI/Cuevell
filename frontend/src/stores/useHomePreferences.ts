import { create } from 'zustand';

/**
 * Local Home preferences and recent-list organization. These are view
 * preferences only (never deletes): pinning orders items and hiding removes
 * them from the Home list while the underlying tasks and projects remain.
 */
export interface HomePreferences {
  compact: boolean;
  showDiscover: boolean;
  showProjects: boolean;
  view: 'grid' | 'list';
  pinned: string[];
  hidden: string[];
}

const STORAGE_KEY = 'cuevell.home';

const DEFAULTS: HomePreferences = {
  compact: false,
  showDiscover: true,
  showProjects: true,
  view: 'grid',
  pinned: [],
  hidden: [],
};

function load(): HomePreferences {
  try {
    if (typeof localStorage === 'undefined') return DEFAULTS;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<HomePreferences>;
    return {
      compact: parsed.compact === true,
      showDiscover: parsed.showDiscover !== false,
      showProjects: parsed.showProjects !== false,
      view: parsed.view === 'list' ? 'list' : 'grid',
      pinned: Array.isArray(parsed.pinned) ? parsed.pinned.filter((value): value is string => typeof value === 'string') : [],
      hidden: Array.isArray(parsed.hidden) ? parsed.hidden.filter((value): value is string => typeof value === 'string') : [],
    };
  } catch {
    return DEFAULTS;
  }
}

function persist(preferences: HomePreferences): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Preferences remain in memory if storage is unavailable.
  }
}

interface HomeStore extends HomePreferences {
  setCompact: (compact: boolean) => void;
  setShowDiscover: (show: boolean) => void;
  setShowProjects: (show: boolean) => void;
  setView: (view: 'grid' | 'list') => void;
  togglePin: (id: string) => void;
  toggleHidden: (id: string) => void;
  restoreHidden: () => void;
  isPinned: (id: string) => boolean;
  isHidden: (id: string) => boolean;
}

const initial = load();

export const useHomePreferences = create<HomeStore>((set, get) => ({
  ...initial,
  setCompact: (compact) => set({ compact }),
  setShowDiscover: (showDiscover) => set({ showDiscover }),
  setShowProjects: (showProjects) => set({ showProjects }),
  setView: (view) => set({ view }),
  togglePin: (id) => set((state) => ({
    pinned: state.pinned.includes(id) ? state.pinned.filter((value) => value !== id) : [id, ...state.pinned],
  })),
  toggleHidden: (id) => set((state) => ({
    hidden: state.hidden.includes(id) ? state.hidden.filter((value) => value !== id) : [...state.hidden, id],
  })),
  restoreHidden: () => set({ hidden: [] }),
  isPinned: (id) => get().pinned.includes(id),
  isHidden: (id) => get().hidden.includes(id),
}));

useHomePreferences.subscribe((state) => {
  persist({
    compact: state.compact,
    showDiscover: state.showDiscover,
    showProjects: state.showProjects,
    view: state.view,
    pinned: state.pinned,
    hidden: state.hidden,
  });
});
