import { useEffect, useMemo, useRef, useState } from 'react';
import { useUiText } from '../../i18n/useUiText';
import { useShallow } from 'zustand/react/shallow';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Field';
import { Button } from '../ui/Button';
import { SegmentedControl } from '../ui/Segmented';
import { useWorkspaceStore, recentProjects, recentTasks, openRecentItem, type RecentItem } from '../home/workspaceData';
import { PRIMARY_RAIL, ROUTE_META, isPrimaryRoute, type RouteId } from '../../router/routes';
import { go } from '../../router/router';
import { useProjectStore } from '../../stores/useProjectStore';
import { formatRelativeTime } from '../../i18n/format';
import { cancelTask, listActiveTasks, type ActiveTaskItem } from '../../api/workspace';
import { useTabStore } from '../../stores/useTabStore';

/** Ctrl K command palette: places, projects and recent creations. */
export function SearchDialog({ onClose }: { onClose: () => void }) {
  const ui = useUiText();
  const [query, setQuery] = useState('');
  const { projects, tasks } = useWorkspaceStore(useShallow((state) => ({ projects: state.projects, tasks: state.tasks })));
  const projectStoreProjects = useProjectStore((state) => state.projects);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const projectList = projectStoreProjects.length >= projects.length ? projectStoreProjects : projects;
  const places = PRIMARY_RAIL.filter((entry): entry is RouteId => entry !== 'divider' && isPrimaryRoute(entry));
  const normalized = query.trim().toLowerCase();
  const match = (text: string) => text.toLowerCase().includes(normalized);

  if (normalized) places.push('work', 'native');
  const placeMatches = places.filter((route) => match(ui(ROUTE_META[route].labelKey as Parameters<typeof ui>[0])));
  const projectMatches = recentProjects(projectList, tasks, new Set()).filter((project) => match(project.title));
  const recentMatches = recentTasks(tasks, projectList, new Set()).filter((item) => match(item.title)).slice(0, 6);

  const choosePlace = (route: RouteId) => { onClose(); go(route); };
  const chooseProject = async (projectId: string) => {
    onClose();
    const opened = await useProjectStore.getState().openProject(projectId);
    if (opened) go('canvas');
  };
  const chooseRecent = async (item: RecentItem) => { onClose(); await openRecentItem(item); go('canvas'); };

  const nothing = placeMatches.length === 0 && projectMatches.length === 0 && recentMatches.length === 0;

  return (
    <Modal title={ui('ui_search_title')} onClose={onClose} widthClassName="max-w-[560px]">
      <Input
        ref={inputRef}
        type="search"
        aria-label={ui('ui_search_placeholder')}
        placeholder={ui('ui_search_placeholder')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="mt-4 space-y-4">
        {placeMatches.length > 0 && (
          <section aria-label={ui('ui_search_section_places')}>
            <h3 className="mb-1 px-2 text-xs font-medium text-secondary">{ui('ui_search_section_places')}</h3>
            {placeMatches.map((route) => {
              const meta = ROUTE_META[route];
              const Icon = meta.icon;
              return (
                <button
                  key={route}
                  type="button"
                  onClick={() => choosePlace(route)}
                  className="cv-focus-ring flex w-full items-center gap-2.5 rounded-control px-2 py-2.5 text-left text-sm text-text transition-colors duration-fast hover:bg-hover"
                >
                  <Icon className="h-[17px] w-[17px] text-secondary" aria-hidden="true" strokeWidth={1.75} />
                  <span>{ui(meta.labelKey as Parameters<typeof ui>[0])}</span>
                  <span className="ml-auto text-xs text-secondary">{ui('ui_search_open', { name: '' }).trim()}</span>
                </button>
              );
            })}
          </section>
        )}
        {projectMatches.length > 0 && (
          <section aria-label={ui('ui_search_section_projects')}>
            <h3 className="mb-1 px-2 text-xs font-medium text-secondary">{ui('ui_search_section_projects')}</h3>
            {projectMatches.map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => void chooseProject(project.projectId!)}
                className="cv-focus-ring flex w-full items-center gap-2.5 rounded-control px-2 py-2.5 text-left text-sm text-text transition-colors duration-fast hover:bg-hover"
              >
                <span className="min-w-0 flex-1 truncate">{project.title}</span>
                <span className="text-xs text-secondary">{formatRelativeTime(project.timestamp)}</span>
              </button>
            ))}
          </section>
        )}
        {recentMatches.length > 0 && (
          <section aria-label={ui('ui_search_section_recent')}>
            <h3 className="mb-1 px-2 text-xs font-medium text-secondary">{ui('ui_search_section_recent')}</h3>
            {recentMatches.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void chooseRecent(item)}
                className="cv-focus-ring flex w-full items-center gap-2.5 rounded-control px-2 py-2.5 text-left text-sm text-text transition-colors duration-fast hover:bg-hover"
              >
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                <span className="text-xs text-secondary">{formatRelativeTime(item.timestamp)}</span>
              </button>
            ))}
          </section>
        )}
        {nothing && <p role="status" className="px-2 text-sm text-secondary">{ui('ui_search_empty')}</p>}
      </div>
    </Modal>
  );
}

const TASK_STATUS_KEY: Record<string, Parameters<ReturnType<typeof useUiText>>[0]> = {
  queued: 'ui_tasks_status_queued',
  running: 'ui_tasks_status_running',
  'cancel-requested': 'ui_tasks_status_cancel_requested',
  succeeded: 'ui_tasks_status_succeeded',
  cached: 'ui_tasks_status_cached',
  failed: 'ui_tasks_status_failed',
  cancelled: 'ui_tasks_status_cancelled',
  interrupted: 'ui_tasks_status_interrupted',
  'outcome-unknown': 'ui_tasks_status_outcome_unknown',
};

/** Task Center: live active tasks (with cancellation) and recent history. */
export function TasksDialog({ onClose }: { onClose: () => void }) {
  const ui = useUiText();
  const [active, setActive] = useState<ActiveTaskItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string[]>([]);
  const [tab, setTab] = useState<'active' | 'history'>('active');
  const { projects, tasks } = useWorkspaceStore(useShallow((state) => ({ projects: state.projects, tasks: state.tasks })));
  const projectStoreProjects = useProjectStore((state) => state.projects);
  const projectList = projectStoreProjects.length >= projects.length ? projectStoreProjects : projects;
  const projectName = new Map(projectList.map((project) => [project.id, project.name]));

  const load = async () => {
    try {
      setActive(await listActiveTasks());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message.replace(/^HTTP /, '') : 'Unavailable');
    }
  };

  useEffect(() => { void load(); }, []);

  const cancel = async (taskId: string) => {
    setCancelling((ids) => [...ids, taskId]);
    try {
      await cancelTask(taskId);
      await load();
    } catch {
      setError('1');
    } finally {
      setCancelling((ids) => ids.filter((id) => id !== taskId));
    }
  };

  const history = useMemo(() => recentTasks(tasks, projectList, new Set()).slice(0, 12), [tasks, projectList]);

  return (
    <Modal title={ui('ui_shell_tasks')} onClose={onClose} widthClassName="max-w-[520px]">
      <SegmentedControl
        ariaLabel={ui('ui_shell_tasks')}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'active', label: `${ui('ui_tasks_title')} · ${active?.length ?? 0}` },
          { value: 'history', label: ui('ui_search_section_recent') },
        ]}
        className="mb-3"
      />
      {tab === 'active' ? (
        <div>
          {error && (
            <p role="alert" className="mb-2 flex items-center justify-between gap-2 text-[13px] text-danger">
              <span>{ui('ui_tasks_error', { status: error })}</span>
              <Button size="sm" variant="outline" onClick={() => void load()}>{ui('ui_home_retry')}</Button>
            </p>
          )}
          {active && active.length === 0 && <p className="px-1 text-sm text-secondary">{ui('ui_tasks_none_active')}</p>}
          {active && active.length > 0 && (
            <ul className="space-y-1">
              {active.map((task, index) => {
                const id = String(task.id ?? task.task_id ?? index);
                const status = String(task.status ?? 'running');
                return (
                  <li key={id} className="flex items-center gap-3 rounded-control border border-line px-3 py-2.5 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-text">{String(task.prompt ?? task.name ?? id)}</span>
                      <span className="block text-xs text-secondary">{ui(TASK_STATUS_KEY[status] ?? 'ui_tasks_status_running')}</span>
                    </span>
                    {task.id || task.task_id ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={cancelling.includes(id) || status === 'cancel-requested'}
                        onClick={() => void cancel(id)}
                      >
                        {ui('ui_tasks_status_cancel')}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : history.length === 0 ? (
        <p className="px-1 text-sm text-secondary">{ui('ui_tasks_none_history')}</p>
      ) : (
        <ul className="space-y-1">
          {history.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => { onClose(); void openRecentItem(item).then(() => go('canvas')); }}
                className="cv-focus-ring flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-left text-sm transition-colors duration-fast hover:bg-hover"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-text">{item.title || ui('ui_home_task_prompt_fallback')}</span>
                  <span className="block text-xs text-secondary">
                    {ui(routeLabelKey(item.type))} · {formatRelativeTime(item.timestamp)}
                    {item.projectId && projectName.get(item.projectId) ? ` · ${projectName.get(item.projectId)}` : ''}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function routeLabelKey(type: RecentItem['type']): Parameters<ReturnType<typeof useUiText>>[0] {
  switch (type) {
    case 'Chat': return 'ui_home_type_chat';
    case 'Native': return 'ui_home_type_native';
    case 'Canvas': return 'ui_home_type_canvas';
    case 'Work': return 'ui_home_type_work';
    default: return 'ui_home_type_project';
  }
}

/** New tab chooser: modes, library places and an existing project. */
export function NewTabDialog({ onClose }: { onClose: () => void }) {
  const ui = useUiText();
  const openTab = useTabStore((state) => state.openTab);
  const projectStoreProjects = useProjectStore((state) => state.projects);
  const routes: RouteId[] = ['chat', 'canvas', 'media', 'templates', 'assets'];
  const choose = (route: RouteId) => {
    openTab(route);
    onClose();
    go(route);
  };
  return (
    <Modal title={ui('ui_shell_new_tab')} onClose={onClose} widthClassName="max-w-[420px]">
      <div className="flex flex-col gap-1">
        {routes.map((route) => {
          const meta = ROUTE_META[route];
          const Icon = meta.icon;
          return (
            <button
              key={route}
              type="button"
              onClick={() => choose(route)}
              className="cv-focus-ring flex items-center gap-2.5 rounded-control px-3 py-2.5 text-left text-sm text-text transition-colors duration-fast hover:bg-hover"
            >
              <Icon className="h-[17px] w-[17px] text-secondary" aria-hidden="true" strokeWidth={1.75} />
              <span>{ui(meta.labelKey as Parameters<typeof ui>[0])}</span>
            </button>
          );
        })}
        {projectStoreProjects.length > 0 && (
          <>
            <div className="my-1 border-t border-line" aria-hidden="true" />
            {projectStoreProjects.slice(0, 6).map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => { onClose(); void useProjectStore.getState().openProject(project.id).then((ok) => { if (ok) go('canvas'); }); }}
                className="cv-focus-ring flex items-center gap-2.5 rounded-control px-3 py-2.5 text-left text-sm text-text transition-colors duration-fast hover:bg-hover"
              >
                <span className="truncate">{project.name}</span>
              </button>
            ))}
          </>
        )}
      </div>
    </Modal>
  );
}
