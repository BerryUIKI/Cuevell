import { useEffect, useState } from 'react';
import { Copy, House, Layers, Minus, Plus, Search, Square, X } from 'lucide-react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useUiText } from '../../i18n/useUiText';
import { useShallow } from 'zustand/react/shallow';
import { useTabStore } from '../../stores/useTabStore';
import { ROUTE_META, type RouteId } from '../../router/routes';
import { go } from '../../router/router';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { BrandMark } from './BrandMark';
import { Kbd } from '../ui/Badge';

/** Decorative mark; the button's accessible name is the Home route label. */
const DECORATIVE = '';

interface AppHeaderProps {
  activeCount: number;
  onOpenSearch: () => void;
  onOpenTasks: () => void;
  onOpenNewTab: () => void;
  onCloseRequested?: () => void;
}

/** 48px application header: brand, workspace tabs, search and tasks. */
export function AppHeader({ activeCount, onOpenSearch, onOpenTasks, onOpenNewTab, onCloseRequested }: AppHeaderProps) {
  const ui = useUiText();
  const { tabs, activeTabId, focusTab, closeTab } = useTabStore(useShallow((state) => ({
    tabs: state.tabs, activeTabId: state.activeTabId, focusTab: state.focusTab, closeTab: state.closeTab,
  })));
  const activeView = useNavigationStore((state) => state.activeView);

  const angleDown = (event: React.KeyboardEvent) => { if (event.key === 'ArrowDown') event.preventDefault(); };

  const activateHome = () => go('home');
  const activateTab = (id: string, route: RouteId) => {
    focusTab(id);
    go(route);
  };
  const handleCloseTab = (event: React.MouseEvent, id: string, route: RouteId) => {
    event.stopPropagation();
    const tab = closeTab(id);
    if (!tab) return;
    if (activeTabId === id) {
      const next = useTabStore.getState();
      go(next.activeTabId === 'home' ? 'home' : next.tabs.find((item) => item.id === next.activeTabId)?.route ?? 'home');
    } else if (activeView === route && activeTabId !== id) {
      // Closing an inactive tab never navigates.
    }
  };

  const homeActive = activeView === 'home' && activeTabId === 'home';

  return (
    <header
      data-tauri-drag-region
      className="relative z-30 flex h-header shrink-0 items-center gap-1 border-b border-line bg-bg pl-[18px] pr-[15px]"
    >
      <button
        type="button"
        onClick={activateHome}
        aria-label={ui('ui_route_home')}
        title={ui('ui_route_home')}
        className="cv-focus-ring mr-0 flex h-8 w-[27px] shrink-0 items-center justify-center rounded-[8px] transition-opacity duration-fast hover:opacity-80"
      >
        <BrandMark label={DECORATIVE} />
      </button>

      <nav aria-label={ui('ui_shell_tab_home')} className="flex min-w-0 flex-1 items-center gap-[3px] overflow-x-auto">
        <div
          className={`flex shrink-0 items-center rounded-[10px] ${homeActive ? 'bg-panel shadow-[inset_0_0_0_1px_var(--line)]' : ''}`}
        >
          <button
            type="button"
            aria-current={homeActive ? 'page' : undefined}
            onClick={activateHome}
            className={`cv-focus-ring flex items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-fast ${
              homeActive ? 'text-text' : 'text-secondary hover:bg-hover hover:text-text'
            }`}
          >
            <House className="h-[17px] w-[17px]" aria-hidden="true" strokeWidth={1.75} />
            <span>{ui('ui_route_home')}</span>
          </button>
        </div>

        {tabs.map((tab) => {
          const active = activeTabId === tab.id && activeView === tab.route;
          const label = tab.title ?? ui(ROUTE_META[tab.route].labelKey as Parameters<typeof ui>[0]);
          const Icon = ROUTE_META[tab.route].icon;
          return (
            <div
              key={tab.id}
              className={`flex shrink-0 items-center rounded-[10px] ${active ? 'bg-panel shadow-[inset_0_0_0_1px_var(--line)]' : ''}`}
            >
              <button
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => activateTab(tab.id, tab.route)}
                onAuxClick={(event) => { if (event.button === 1) event.preventDefault(); }}
                className={`cv-focus-ring flex max-w-[190px] items-center gap-1.5 rounded-[10px] py-1.5 pl-2.5 pr-1 text-[13px] font-medium transition-colors duration-fast ${
                  active ? 'text-text' : 'text-secondary hover:bg-hover hover:text-text'
                }`}
              >
                <Icon className="h-[17px] w-[17px] shrink-0" aria-hidden="true" strokeWidth={1.75} />
                <span className="truncate">{label}</span>
              </button>
              <button
                type="button"
                aria-label={ui('ui_shell_close_tab', { name: label })}
                title={ui('ui_shell_close_tab', { name: label })}
                onClick={(event) => handleCloseTab(event, tab.id, tab.route)}
                className="cv-focus-ring mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] text-secondary transition-colors duration-fast hover:bg-hover hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.75} />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={onOpenNewTab}
          aria-label={ui('ui_shell_new_tab')}
          title={ui('ui_shell_new_tab')}
          onKeyDown={angleDown}
          className="cv-focus-ring ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] text-secondary transition-colors duration-fast hover:bg-hover hover:text-text"
        >
          <Plus className="h-[17px] w-[17px]" aria-hidden="true" strokeWidth={1.75} />
        </button>
      </nav>

      <div className="flex shrink-0 items-center gap-1" data-no-drag>
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label={ui('ui_shell_search')}
          title={`${ui('ui_shell_search')} (${ui('ui_shell_search_shortcut')})`}
          className="cv-focus-ring flex items-center gap-2 rounded-[9px] px-2 py-1.5 text-[13px] text-secondary transition-colors duration-fast hover:bg-hover hover:text-text"
        >
          <Search className="h-[17px] w-[17px]" aria-hidden="true" strokeWidth={1.75} />
          <span className="hidden sm:inline">{ui('ui_shell_search')}</span>
          <Kbd>{ui('ui_shell_search_shortcut')}</Kbd>
        </button>

        <button
          type="button"
          onClick={onOpenTasks}
          className="cv-focus-ring flex items-center gap-1.5 rounded-[9px] px-2 py-1.5 text-[13px] text-secondary transition-colors duration-fast hover:bg-hover hover:text-text"
        >
          <Layers className="h-[17px] w-[17px]" aria-hidden="true" strokeWidth={1.75} />
          <span>{ui('ui_shell_tasks')}</span>
          {activeCount > 0 && (
            <span className="inline-flex min-w-[18px] items-center justify-center rounded-[5px] bg-focus px-1 py-0.5 font-data text-[11px] leading-none text-[color:var(--panel)]">
              {activeCount}
            </span>
          )}
        </button>

        <WindowControls onCloseRequested={onCloseRequested} />
      </div>
    </header>
  );
}

/** Desktop window buttons; rendered only inside the Tauri runtime. */
function WindowControls({ onCloseRequested }: { onCloseRequested?: () => void }) {
  const ui = useUiText();
  const [isDesktop, setIsDesktop] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    if (!isTauri()) return;
    setIsDesktop(true);
    const appWindow = getCurrentWindow();
    void appWindow.isMaximized().then((max) => { if (!disposed) setIsMaximized(max); }).catch(() => undefined);
    void appWindow.onResized(async () => {
      try {
        const max = await appWindow.isMaximized();
        if (!disposed) setIsMaximized(max);
      } catch {
        // Resize observation is best-effort.
      }
    }).then((fn) => { unlisten = fn; }).catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  if (!isDesktop) return null;

  const minimize = async () => { try { await getCurrentWindow().minimize(); } catch { /* window unavailable */ } };
  const toggleMaximize = async () => {
    try {
      const appWindow = getCurrentWindow();
      await appWindow.toggleMaximize();
      setIsMaximized(await appWindow.isMaximized());
    } catch { /* window unavailable */ }
  };
  const close = () => { onCloseRequested?.(); };

  const buttonClass =
    'cv-focus-ring flex h-8 w-8 items-center justify-center rounded-[8px] text-secondary transition-colors duration-fast hover:bg-hover hover:text-text';
  return (
    <div className="ml-1 flex items-center gap-0.5 border-l border-line pl-1">
      <button type="button" onClick={minimize} aria-label={ui('ui_shell_window_minimize')} title={ui('ui_shell_window_minimize')} className={buttonClass}>
        <Minus className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.75} />
      </button>
      <button
        type="button"
        onClick={toggleMaximize}
        aria-label={isMaximized ? ui('ui_shell_window_restore') : ui('ui_shell_window_maximize')}
        title={isMaximized ? ui('ui_shell_window_restore') : ui('ui_shell_window_maximize')}
        className={buttonClass}
      >
        {isMaximized ? <Copy className="h-3 rotate-180" aria-hidden="true" strokeWidth={1.75} /> : <Square className="h-3 w-3" aria-hidden="true" strokeWidth={1.75} />}
      </button>
      <button
        type="button"
        onClick={close}
        aria-label={ui('ui_shell_window_close')}
        title={ui('ui_shell_window_close')}
        className="cv-focus-ring flex h-8 w-8 items-center justify-center rounded-[8px] text-secondary transition-colors duration-fast hover:bg-danger hover:text-on-accent"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.75} />
      </button>
    </div>
  );
}
