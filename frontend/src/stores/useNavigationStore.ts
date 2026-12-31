import { create } from 'zustand';
import { go } from '../router/router';
import type { RouteId } from '../router/routes';

/** Legacy alias retained for callers that still name an engine view. */
export type EngineViewType = 'comfyui' | 'webui';
/** Active route identifier. `home` is the Desktop landing route. */
export type ViewType = RouteId;

interface NavigationState {
  activeView: ViewType;
  isRailCollapsed: boolean;
  viewHistory: ViewType[];
  selectedEngineIds: Partial<Record<EngineViewType, string>>;
  openEngineView: (type: EngineViewType, instanceId: string) => void;

  setActiveView: (view: ViewType) => void;
  /** Follow an external route change (hash navigation, back/forward). */
  syncRoute: (view: ViewType) => void;
  toggleRail: () => void;
  setRailCollapsed: (collapsed: boolean) => void;
}

export const useNavigationStore = create<NavigationState>((set, get) => ({
  activeView: 'home',
  isRailCollapsed: true,
  viewHistory: ['home'],
  selectedEngineIds: {},
  openEngineView: (type, instanceId) => {
    set((state) => ({ selectedEngineIds: { ...state.selectedEngineIds, [type]: instanceId } }));
    get().setActiveView(type);
  },

  setActiveView: (view: ViewType) => {
    const current = get().activeView;
    // Mirror store navigation into the hash route so links, back/forward and
    // reloads agree. `syncRoute` handles the resulting hashchange.
    go(view);
    if (current === view) return;
    set((state) => ({
      activeView: view,
      viewHistory: [...state.viewHistory.slice(-19), view],
    }));
  },

  syncRoute: (view: ViewType) => {
    const current = get().activeView;
    if (current === view) return;
    set((state) => ({
      activeView: view,
      viewHistory: [...state.viewHistory.slice(-19), view],
    }));
  },

  toggleRail: () => {
    set((state) => ({ isRailCollapsed: !state.isRailCollapsed }));
  },

  setRailCollapsed: (collapsed: boolean) => {
    set({ isRailCollapsed: collapsed });
  },
}));
