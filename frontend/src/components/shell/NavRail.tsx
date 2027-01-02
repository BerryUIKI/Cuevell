import { useUiText } from '../../i18n/useUiText';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { PRIMARY_RAIL, ROUTE_META, type RouteId } from '../../router/routes';
import { go } from '../../router/router';
import { cn } from '../../utils/cn';

/**
 * Collapsible global navigation. Collapsed: 64px icon rail matching the Home
 * study. Expanded: labelled list with the same order. Active item uses the
 * tinted square plus the focus colour and `aria-current="page"`.
 */
export function NavRail({ onAgent, agentOpen }: { onAgent?: () => void; agentOpen?: boolean } = {}) {
  const ui = useUiText();
  const activeView = useNavigationStore((state) => state.activeView);
  const isCollapsed = useNavigationStore((state) => state.isRailCollapsed);
  const toggleRail = useNavigationStore((state) => state.toggleRail);

  const renderItem = (route: RouteId) => {
    const meta = ROUTE_META[route];
    const Icon = meta.icon;
    const label = ui(meta.labelKey as Parameters<typeof ui>[0]);
    const active = activeView === route;
    return (
      <li key={route}>
        <button
          type="button"
          onClick={route === 'work' && onAgent ? onAgent : () => go(route)}
          aria-pressed={route === 'work' ? agentOpen : undefined}
          aria-label={label}
          aria-current={active ? 'page' : undefined}
          title={isCollapsed ? label : undefined}
          className={cn(
            'cv-focus-ring flex items-center rounded-control text-secondary transition-colors duration-base',
            isCollapsed ? 'h-[42px] w-[42px] justify-center' : 'h-10 w-full gap-3 px-3 text-sm',
            active || (route === 'work' && agentOpen) ? 'bg-nav-active text-focus' : 'hover:bg-hover hover:text-text',
          )}
        >
          <Icon className={cn('shrink-0', isCollapsed ? 'h-[21px] w-[21px]' : 'h-[19px] w-[19px]')} aria-hidden="true" strokeWidth={1.75} />
          {!isCollapsed && <span className={cn('truncate', active ? 'font-medium' : 'font-normal')}>{label}</span>}
        </button>
      </li>
    );
  };

  const renderDivider = (key: string) => (
    <li key={key} aria-hidden="true" className={cn('my-1 border-t border-line', isCollapsed ? 'mx-auto w-7' : 'mx-2')} />
  );

  return (
    <nav
      aria-label={ui('ui_route_home')}
      className={cn(
        'flex shrink-0 flex-col overflow-y-auto border-r border-line bg-bg py-4 transition-[width] duration-200',
        isCollapsed ? 'w-rail items-center px-0' : 'w-rail-expanded items-stretch px-2',
      )}
    >
      <ul className={cn('flex flex-col gap-1.5', isCollapsed ? 'items-center' : 'w-full')}>
        {PRIMARY_RAIL.map((entry) => (entry === 'divider' ? renderDivider('divider') : renderItem(entry)))}
      </ul>

      <div className={cn('mt-auto flex', isCollapsed ? 'justify-center' : 'w-full')}>
        <ul className={cn('flex flex-col gap-1.5', isCollapsed ? 'items-center' : 'w-full')}>
          {renderItem('work')}
          {renderItem('native')}
          {renderItem('models')}
          {renderItem('settings')}
        </ul>
      </div>

      <button
        type="button"
        onClick={toggleRail}
        aria-label={isCollapsed ? ui('ui_shell_expand_nav') : ui('ui_shell_collapse_nav')}
        title={isCollapsed ? ui('ui_shell_expand_nav') : ui('ui_shell_collapse_nav')}
        className={cn(
          'cv-focus-ring mt-3 flex items-center rounded-control text-secondary transition-colors duration-fast hover:bg-hover hover:text-text',
          isCollapsed ? 'h-9 w-[42px] justify-center' : 'h-9 w-full gap-2 px-3 text-[13px]',
        )}
      >
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M9 4v16" />
        </svg>
        {!isCollapsed && <span>{ui('ui_shell_collapse_nav')}</span>}
      </button>
    </nav>
  );
}
