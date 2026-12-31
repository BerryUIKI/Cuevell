import { create } from 'zustand';

/**
 * Desktop visibility preference for the Chat Creations panel.
 *
 * The study README: Creations starts closed; desktop remembers an explicit
 * toggle locally; narrow drawers always start closed. `cuevell.creations`
 * stores `'true'`/`'false'` for a desktop toggle only.
 */
export const CREATIONS_STORAGE_KEY = 'cuevell.creations';

/** Width at which the panel is a column (above) or an overlay drawer (at/below). */
export const CREATIONS_COLUMN_MIN_WIDTH = 1151;

function readPreference(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(CREATIONS_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

interface CreationsState {
  /** Desktop preference (persisted). Always closed on first launch. */
  desktopOpen: boolean;
  /** Whether the panel is open right now (column or drawer). */
  open: boolean;
  /** Open/close explicitly; only a desktop-width toggle is remembered. */
  toggle: (isDesktopWidth: boolean) => void;
  setOpen: (open: boolean) => void;
  /** Test helper. */
  resetForTests: () => void;
}

export const useCreationsPreference = create<CreationsState>((set) => ({
  desktopOpen: readPreference(),
  open: readPreference(),

  toggle: (isDesktopWidth) => {
    set((state) => {
      const open = !state.open;
      if (isDesktopWidth) {
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem(CREATIONS_STORAGE_KEY, String(open));
        } catch {
          // Preference stays in memory when storage is unavailable.
        }
        return { open, desktopOpen: open };
      }
      return { open };
    });
  },

  setOpen: (open) => set({ open }),

  resetForTests: () => set({ desktopOpen: false, open: false }),
}));

/** Initial open state for a given viewport width (drawers start closed). */
export function initialCreationsOpen(isDesktopWidth: boolean, preference: boolean): boolean {
  return isDesktopWidth ? preference : false;
}
