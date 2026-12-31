import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Ellipsis, Folder, Grid2X2, List, MessageCircle, Pin, Plus, SlidersHorizontal, PanelsTopLeft, X } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { useShallow } from 'zustand/react/shallow';
import { useWorkspaceStore, recentProjects, recentTasks, type RecentItem } from './workspaceData';
import { useHomePreferences } from '../../stores/useHomePreferences';
import { useProjectStore } from '../../stores/useProjectStore';
import { go } from '../../router/router';
import { formatRelativeTime } from '../../i18n/format';
import { Art } from './Art';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Field';
import { Switch } from '../ui/Segmented';
import { ThemeChoice } from '../shell/themeControls';
import { HomeComposer } from './HomeComposer';
import { cn } from '../../utils/cn';
import { useVisibleRefresh } from '../../api/workspace';

type FilterType = 'All' | 'Chat' | 'Native' | 'Canvas' | 'Work' | 'Project';

/** Decorative previews are named by their card button. */
const DECORATIVE = '';

const MODES: Array<{ route: 'chat' | 'native' | 'canvas'; titleKey: 'ui_route_chat' | 'ui_route_native' | 'ui_route_canvas'; descKey: 'ui_home_mode_chat' | 'ui_home_mode_native' | 'ui_home_mode_canvas'; icon: typeof MessageCircle }> = [
  { route: 'chat', titleKey: 'ui_route_chat', descKey: 'ui_home_mode_chat', icon: MessageCircle },
  { route: 'native', titleKey: 'ui_route_native', descKey: 'ui_home_mode_native', icon: SlidersHorizontal },
  { route: 'canvas', titleKey: 'ui_route_canvas', descKey: 'ui_home_mode_canvas', icon: PanelsTopLeft },
];

const FILTER_ROWS: Array<{ value: FilterType; labelKey: string }> = [
  { value: 'All', labelKey: 'ui_home_filter_all' },
  { value: 'Chat', labelKey: 'ui_home_type_chat' },
  { value: 'Native', labelKey: 'ui_home_type_native' },
  { value: 'Canvas', labelKey: 'ui_home_type_canvas' },
  { value: 'Work', labelKey: 'ui_home_type_work' },
  { value: 'Project', labelKey: 'ui_home_type_project' },
];

function typeIcon(type: RecentItem['type']) {
  switch (type) {
    case 'Chat': return MessageCircle;
    case 'Native': return SlidersHorizontal;
    case 'Canvas': return PanelsTopLeft;
    case 'Project': return Folder;
    default: return SlidersHorizontal;
  }
}

export function HomeView() {
  const ui = useUiText();
  const { projects, tasks, loading, projectsError, tasksError, refresh } = useWorkspaceStore(useShallow((state) => ({
    projects: state.projects, tasks: state.tasks, loading: state.loading,
    projectsError: state.projectsError, tasksError: state.tasksError, refresh: state.refresh,
  })));
  const {
    compact, showDiscover, showProjects, view, pinned, hidden,
    setCompact, setShowDiscover, setShowProjects, setView, togglePin, toggleHidden, restoreHidden,
  } = useHomePreferences(useShallow((state) => ({
    compact: state.compact, showDiscover: state.showDiscover, showProjects: state.showProjects, view: state.view,
    pinned: state.pinned, hidden: state.hidden,
    setCompact: state.setCompact, setShowDiscover: state.setShowDiscover, setShowProjects: state.setShowProjects,
    setView: state.setView, togglePin: state.togglePin, toggleHidden: state.toggleHidden, restoreHidden: state.restoreHidden,
  })));
  const projectStoreProjects = useProjectStore((state) => state.projects);

  const [filter, setFilter] = useState<FilterType>('All');
  const [showAll, setShowAll] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [showCustomize, setShowCustomize] = useState(false);
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  // Refresh when returning to Home from another view or the window regains focus.
  useEffect(() => {
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  useVisibleRefresh(load, 30000);

  // Close the item menu on outside click or Escape.
  useEffect(() => {
    if (!menuFor) return;
    const onPointer = (event: PointerEvent) => {
      if (menuRef.current && event.target instanceof Node && !menuRef.current.contains(event.target)) setMenuFor(null);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuFor(null); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuFor]);

  // The project store can be fresher than a Home refresh (e.g. after creating
  // a project); prefer whichever list has the most recent records.
  const projectList = projectStoreProjects.length >= projects.length ? projectStoreProjects : projects;
  const hiddenSet = useMemo(() => new Set(hidden), [hidden]);
  const pinnedSet = useMemo(() => new Set(pinned), [pinned]);

  const items = useMemo(() => {
    const merged = [...recentTasks(tasks, projectList, hiddenSet), ...recentProjects(projectList, tasks, hiddenSet)];
    return merged.sort((a, b) => {
      const pin = Number(pinnedSet.has(b.id)) - Number(pinnedSet.has(a.id));
      if (pin !== 0) return pin;
      return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
    });
  }, [tasks, projectList, hiddenSet, pinnedSet]);

  const availableTypes = useMemo(() => {
    const present = new Set(items.map((item) => item.type));
    return new Set<FilterType>(['All', ...(Array.from(present) as FilterType[])]);
  }, [items]);

  const filtered = useMemo(
    () => items.filter((item) => filter === 'All' || item.type === filter),
    [items, filter],
  );
  const visibleItems = showAll ? filtered : filtered.slice(0, 8);
  const hiddenCount = hidden.length;
  const loadFailed = projectsError && tasksError;

  const openItem = async (item: RecentItem) => {
    if (item.kind === 'project' && item.projectId) {
      const opened = await useProjectStore.getState().openProject(item.projectId);
      if (!opened) return;
    }
    if (item.kind === 'task' && item.projectId && useProjectStore.getState().currentProject?.id !== item.projectId) {
      const opened = await useProjectStore.getState().openProject(item.projectId);
      if (!opened) return;
    }
    go('canvas');
  };

  const openProject = async (projectId: string) => {
    const opened = await useProjectStore.getState().openProject(projectId);
    if (opened) go('canvas');
  };

  const submitNewProject = async () => {
    const name = newProjectName.trim();
    if (!name || creatingProject) return;
    setCreatingProject(true);
    setCreateError(null);
    const created = await useProjectStore.getState().createProject(name);
    setCreatingProject(false);
    if (!created) {
      setCreateError(useProjectStore.getState().saveError || ui('ui_home_new_project_create'));
      return;
    }
    setShowNewProject(false);
    setNewProjectName('');
    go('canvas');
  };

  return (
    <div className={cn('cv-home-root mx-auto flex w-full max-w-[1460px] flex-col px-6 py-8 md:px-10 lg:px-16', compact && 'compact')}>
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-display text-[34px] font-[730] leading-tight tracking-[-0.05em] text-text">{ui('ui_home_title')}</h1>
        <Button
          variant="ghost"
          size="sm"
          icon={SlidersHorizontal}
          onClick={() => setShowCustomize(true)}
          className="text-[13px] text-secondary hover:text-text"
        >
          {ui('ui_home_customize')}
        </Button>
      </div>

      {/* Mode cards */}
      <div className="mt-5 grid grid-cols-1 gap-[18px] sm:grid-cols-3">
        {MODES.map((mode) => {
          const Icon = mode.icon;
          return (
            <button
              key={mode.route}
              type="button"
              onClick={() => go(mode.route)}
              className="cv-focus-ring group flex items-center gap-[15px] rounded-card border border-line bg-panel px-5 py-[23px] text-left transition-all duration-base hover:-translate-y-0.5 hover:border-focus hover:bg-bg hover:text-focus motion-reduce:hover:translate-y-0 [.compact_&]:gap-2 [.compact_&]:px-3 [.compact_&]:py-3"
            >
              <span className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-control bg-hover transition-colors duration-base group-hover:text-text">
                <Icon className="h-[21px] w-[21px]" aria-hidden="true" strokeWidth={1.75} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[17px] font-[590] tracking-[-0.02em] text-text">{ui(mode.titleKey)}</span>
                <span className="block text-[13px] text-secondary">{ui(mode.descKey)}</span>
              </span>
              <ArrowUpRight className="h-[17px] w-[17px] shrink-0 text-secondary transition-colors duration-base group-hover:text-focus" aria-hidden="true" strokeWidth={1.75} />
            </button>
          );
        })}
      </div>

      {loadFailed && (
        <div role="alert" className="mt-5 flex items-center justify-between gap-3 rounded-control border border-danger/40 bg-danger/10 px-4 py-2.5 text-[13px] text-text">
          <span>{ui('ui_home_load_error', { status: tasksError })}</span>
          <Button size="sm" variant="outline" onClick={load}>{ui('ui_home_retry')}</Button>
        </div>
      )}

      {/* Continue creating */}
      <div className="cv-home-recent-heading mt-8 flex flex-wrap items-center gap-1.5 [.compact_&]:mt-4">
        <h2 className="mr-2.5 text-[21px] font-[590] tracking-[-0.035em] text-text">{ui('ui_home_continue')}</h2>
        <Select
          aria-label={ui('ui_home_filter_label')}
          value={filter}
          onChange={(event) => { setFilter(event.target.value as FilterType); setShowAll(false); }}
          wrapperClassName="mr-auto"
          className="h-8 border-transparent bg-bg pl-2.5 pr-7 text-[13px] text-secondary"
        >
          {FILTER_ROWS.filter((row) => row.value === 'All' || availableTypes.has(row.value)).map((row) => (
            <option key={row.value} value={row.value}>{ui(row.labelKey as Parameters<typeof ui>[0])}</option>
          ))}
        </Select>
        <div role="radiogroup" aria-label={ui('ui_home_view_grid')} className="flex items-center gap-0.5">
          {([
            { value: 'grid' as const, icon: Grid2X2, label: ui('ui_home_view_grid') },
            { value: 'list' as const, icon: List, label: ui('ui_home_view_list') },
          ]).map((option) => {
            const OptionIcon = option.icon;
            const active = view === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={option.label}
                title={option.label}
                onClick={() => setView(option.value)}
                className={cn(
                  'cv-focus-ring flex h-8 w-8 items-center justify-center rounded-[9px] text-secondary transition-colors duration-fast hover:bg-hover hover:text-text',
                  active && 'bg-hover text-text',
                )}
              >
                <OptionIcon className="h-[17px] w-[17px]" aria-hidden="true" strokeWidth={1.75} />
              </button>
            );
          })}
        </div>
        <Button variant="ghost" size="sm" onClick={() => setShowAll((value) => !value)} disabled={filtered.length <= 8} className="text-[13px] text-secondary hover:text-text">
          {showAll ? `${ui('ui_home_show_less')} ↑` : `${ui('ui_home_view_all')} →`}
        </Button>
      </div>

      {loading && items.length === 0 ? (
        <p role="status" className="mt-6 text-[13px] text-secondary">{ui('ui_home_loading')}</p>
      ) : visibleItems.length === 0 ? (
        <div className="mt-6 rounded-card border border-dashed border-line px-6 py-10 text-center">
          <p className="text-sm font-medium text-text">{filter === 'All' ? ui('ui_home_empty_recent') : ui('ui_home_empty_filter', { type: ui(FILTER_ROWS.find((row) => row.value === filter)!.labelKey as Parameters<typeof ui>[0]) })}</p>
          <p className="mt-1 text-[13px] text-secondary">{ui('ui_home_empty_recent_hint')}</p>
        </div>
      ) : (
        <div
          className={cn(
            'mt-[14px]',
            view === 'list'
              ? 'grid grid-cols-1 gap-2'
              : 'cv-home-recent grid gap-x-[18px] gap-y-[22px] sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
          )}
        >
          {visibleItems.map((item) => {
            const Icon = typeIcon(item.type);
            const time = formatRelativeTime(item.timestamp);
            const menuOpen = menuFor === item.id;
            return (
              <div key={item.id} className={cn('relative min-w-0', compact && 'text-[13px]')}>
                <button
                  type="button"
                  onClick={() => void openItem(item)}
                  aria-label={ui('ui_home_open_item', { name: item.title || ui('ui_home_task_prompt_fallback'), type: ui(typeLabelKey(item.type)) })}
                  className={cn(
                    'cv-focus-ring block w-full rounded-[16px] text-left transition-colors duration-fast hover:text-focus',
                    view === 'list' ? 'flex items-center gap-3.5 py-1.5' : 'p-0',
                  )}
                >
                    <Art
                      imageUrl={item.imageUrl}
                      alt={DECORATIVE}
                      badge={item.progressLabel}
                      rounded={view === 'list' ? 'list' : 'art'}
                      className={view === 'list' ? 'w-[90px] shrink-0' : 'cv-home-art'}
                    />
                  <span className={cn('flex min-w-0 items-center gap-2', view === 'list' ? 'flex-1 pr-[44px]' : 'px-[3px] pt-2.5')}>
                    <Icon className="h-[17px] w-[17px] shrink-0 text-secondary" aria-hidden="true" strokeWidth={1.75} />
                    <strong className={cn('truncate text-[15px] font-[560] text-text', view === 'list' && 'text-[14px]')}>{item.title || ui('ui_home_task_prompt_fallback')}</strong>
                    <span className="ml-auto shrink-0 whitespace-nowrap text-[13px] font-normal text-secondary">{time}</span>
                  </span>
                </button>

                <div ref={menuOpen ? menuRef : undefined} className="absolute right-2 top-2">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    icon={Ellipsis}
                    aria-label={ui('ui_home_more_actions', { name: item.title || ui('ui_home_task_prompt_fallback') })}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    onClick={() => setMenuFor(menuOpen ? null : item.id)}
                    className={cn(
                      'h-7 w-7 border-line bg-panel text-secondary transition-opacity duration-fast',
                      menuOpen || pinnedSet.has(item.id) || view === 'list' ? 'opacity-100' : 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 hover:opacity-100',
                    )}
                  />
                  {menuOpen && (
                    <div role="menu" className="absolute right-0 top-8 z-30 w-48 rounded-control border border-line bg-panel p-1 text-[13px] text-text shadow-dialog">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { togglePin(item.id); setMenuFor(null); }}
                        className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left hover:bg-hover focus-visible:bg-hover"
                      >
                        <Pin className="h-4 w-4" aria-hidden="true" strokeWidth={1.75} />
                        {pinnedSet.has(item.id) ? ui('ui_home_more_unpin') : ui('ui_home_more_pin')}
                      </button>
                      {item.kind === 'task' && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => { toggleHidden(item.id); setMenuFor(null); }}
                          className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left hover:bg-hover focus-visible:bg-hover"
                        >
                          <X className="h-4 w-4" aria-hidden="true" strokeWidth={1.75} />
                          {ui('ui_home_more_hide')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {hiddenCount > 0 && (
        <div className="mt-3 flex items-center gap-3 text-[13px] text-secondary">
          <span>{ui('ui_home_hidden_notice', { count: hiddenCount })}</span>
          <Button variant="ghost" size="sm" onClick={restoreHidden} className="text-focus">{ui('ui_home_hidden_restore')}</Button>
        </div>
      )}

      {/* Projects */}
      {showProjects && (
        <>
          <div className="mt-8 flex items-center gap-1.5 pb-3.5">
            <h2 className="mr-auto text-[21px] font-[590] tracking-[-0.035em] text-text">{ui('ui_home_projects')}</h2>
            <Button variant="ghost" size="sm" icon={Plus} onClick={() => { setCreateError(null); setShowNewProject(true); }} className="text-[13px] text-secondary hover:text-text">
              {ui('ui_home_new_project')}
            </Button>
          </div>
          {projectList.length === 0 ? (
            <div className="rounded-card border border-dashed border-line px-6 py-8 text-center">
              <p className="text-sm font-medium text-text">{ui('ui_home_empty_projects')}</p>
              <p className="mt-1 text-[13px] text-secondary">{ui('ui_home_empty_projects_hint')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-x-[18px] gap-y-[18px] sm:grid-cols-2 lg:grid-cols-3">
              {projectList.slice(0, 6).map((project) => {
                const thumb = recentProjects([project], tasks, new Set()).find((entry) => entry.projectId === project.id)?.imageUrl ?? null;
                return (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => void openProject(project.id)}
                    className="cv-focus-ring cv-home-project flex items-center gap-3 rounded-[16px] border border-line bg-panel p-4 text-left transition-colors duration-fast hover:border-focus hover:bg-bg"
                  >
                    <Art imageUrl={thumb} alt={DECORATIVE} variant="folder" rounded="folder" />
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-[560] text-text">{project.name || ui('ui_home_untitled_project')}</span>
                      <span className="mt-0.5 block text-[13px] text-secondary">{ui('ui_home_project_subtitle')}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}


      <div className="h-[180px] shrink-0" aria-hidden="true" />

      <HomeComposer onOpenCustomize={() => setShowCustomize(true)} />

      {showCustomize && (
        <Modal title={ui('ui_theme_customize_title')} onClose={() => setShowCustomize(false)}>
          <div className="space-y-5">
            <div>
              <h3 className="mb-2 text-[13px] font-medium text-secondary">{ui('ui_theme_title')}</h3>
              <ThemeChoice />
            </div>
            <div>
              <h3 className="mb-1 text-[13px] font-medium text-secondary">{ui('ui_theme_density')}</h3>
              <Switch
                checked={compact}
                onChange={setCompact}
                label={compact ? ui('ui_theme_density_compact') : ui('ui_theme_density_comfortable')}
                description={ui('ui_theme_density_compact')}
              />
            </div>
            <div>
              <Switch checked={showProjects} onChange={setShowProjects} label={ui('ui_theme_show_projects')} />
              <Switch checked={showDiscover} onChange={setShowDiscover} label={ui('ui_theme_show_discover')} />
            </div>
            {hiddenCount > 0 && (
              <Button variant="outline" onClick={restoreHidden}>{ui('ui_home_more_unhide')} ({hiddenCount})</Button>
            )}
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => setShowCustomize(false)}>{ui('ui_theme_done')}</Button>
            </div>
          </div>
        </Modal>
      )}

      {showNewProject && (
        <Modal title={ui('ui_home_new_project_title')} onClose={() => { if (!creatingProject) setShowNewProject(false); }}>
          <form
            onSubmit={(event) => { event.preventDefault(); void submitNewProject(); }}
            className="space-y-4"
          >
            <Field label={ui('ui_home_new_project_name')} htmlFor="home-new-project-name" error={createError ?? undefined}>
              <Input
                id="home-new-project-name"
                autoFocus
                maxLength={60}
                value={newProjectName}
                onChange={(event) => setNewProjectName(event.target.value)}
                placeholder={ui('ui_home_new_project_placeholder')}
                disabled={creatingProject}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setShowNewProject(false)} disabled={creatingProject}>{ui('ui_home_new_project_cancel')}</Button>
              <Button type="submit" variant="primary" icon={Plus} disabled={!newProjectName.trim() || creatingProject}>
                {ui('ui_home_new_project_create')}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function typeLabelKey(type: RecentItem['type']): 'ui_home_type_chat' | 'ui_home_type_native' | 'ui_home_type_canvas' | 'ui_home_type_work' | 'ui_home_type_project' {
  switch (type) {
    case 'Chat': return 'ui_home_type_chat';
    case 'Native': return 'ui_home_type_native';
    case 'Canvas': return 'ui_home_type_canvas';
    case 'Work': return 'ui_home_type_work';
    default: return 'ui_home_type_project';
  }
}
