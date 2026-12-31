import { create } from 'zustand';
import { useProjectStore } from '../../stores/useProjectStore';
import { assetContentUrl, listTaskHistory, type TaskHistoryItem } from '../../api/workspace';
import type { Project } from '../../types/project';

/**
 * Aggregated workspace activity for Home, Search and Tasks. Projects come
 * from the durable project store (GET /api/v1/projects) and task history from
 * GET /api/v1/tasks/history across all projects. No mock records are created.
 */
export interface WorkspaceSnapshot {
  projects: Project[];
  tasks: TaskHistoryItem[];
  loading: boolean;
  projectsError: string | null;
  tasksError: string | null;
  loadedAt: number | null;
}

interface WorkspaceStore extends WorkspaceSnapshot {
  refresh: (signal?: AbortSignal) => Promise<void>;
}

const SUCCESS_STATUSES = new Set(['succeeded', 'cached']);

export const useWorkspaceStore = create<WorkspaceStore>((set) => ({
  projects: [],
  tasks: [],
  loading: false,
  projectsError: null,
  tasksError: null,
  loadedAt: null,

  refresh: async (signal) => {
    set({ loading: true });
    const fetchProjects = async (): Promise<{ projects: Project[]; error: string | null }> => {
      try {
        const response = await fetch('/api/v1/projects', { signal });
        if (!response.ok) return { projects: [], error: `HTTP ${response.status}` };
        const data: unknown = await response.json();
        return { projects: Array.isArray(data) ? (data as Project[]) : [], error: null };
      } catch (cause) {
        if (signal?.aborted) return { projects: [], error: null };
        return { projects: [], error: cause instanceof Error ? cause.message : 'Unavailable' };
      }
    };
    const fetchTasks = async (): Promise<{ tasks: TaskHistoryItem[]; error: string | null }> => {
      try {
        const tasks = await listTaskHistory(null, { signal });
        return { tasks, error: null };
      } catch (cause) {
        if (signal?.aborted) return { tasks: [], error: null };
        return { tasks: [], error: cause instanceof Error ? cause.message : 'Unavailable' };
      }
    };
    const [projectsResult, tasksResult] = await Promise.all([fetchProjects(), fetchTasks()]);
    if (signal?.aborted) return;
    set((state) => ({
      // Keep the project store as the single source when it has fresher data.
      projects: projectsResult.error ? state.projects : projectsResult.projects,
      tasks: tasksResult.error ? state.tasks : tasksResult.tasks,
      projectsError: projectsResult.error,
      tasksError: tasksResult.error,
      loadedAt: Date.now(),
      loading: false,
    }));
  },
}));

export interface RecentItem {
  /** Stable id (`task:<id>` or `project:<id>`). */
  id: string;
  kind: 'task' | 'project';
  /** Route label used for filtering: Chat, Native, Canvas, Work, Project. */
  type: 'Chat' | 'Native' | 'Canvas' | 'Work' | 'Project';
  title: string;
  timestamp: string;
  /** Image thumbnail URL or null. */
  imageUrl: string | null;
  projectId?: string | null;
  taskId?: string;
  /** e.g. 3 / 5 when a Work task has sub-steps. */
  progressLabel?: string;
}

function taskType(task: TaskHistoryItem): RecentItem['type'] {
  const action = String(task.params?.action ?? '');
  if (action.includes('video')) return 'Chat';
  if (task.node_type === 'creative' || ['txt2img', 'img2img', 'inpaint', 'upscale'].includes(action)) return 'Canvas';
  return 'Native';
}

/** Task records with a downloadable output, newest first. */
export function recentTasks(tasks: TaskHistoryItem[], projects: Project[], hidden: ReadonlySet<string>): RecentItem[] {
  return tasks
    .filter((task) => SUCCESS_STATUSES.has(task.status))
    .filter((task) => Boolean(task.outputs?.image_url || task.outputs?.video_url || task.outputs?.asset_id))
    .filter((task) => !hidden.has(`task:${task.id}`))
    .map<RecentItem>((task) => {
      const prompt = String(task.params?.prompt ?? task.outputs?.provenance?.prompt ?? '').trim();
      const assetId = task.outputs?.asset_id;
      const imageUrl = task.outputs?.video_url || task.outputs?.image_url || (assetId ? assetContentUrl(assetId) : null);
      const type = taskType(task);
      return {
        id: `task:${task.id}`,
        kind: 'task',
        type,
        title: prompt || projects.find((project) => project.id === task.project_id)?.name || '',
        timestamp: task.created_at,
        imageUrl: imageUrl ?? null,
        projectId: task.project_id ?? null,
        taskId: task.id,
      };
    });
}

export function recentProjects(projects: Project[], tasks: TaskHistoryItem[], hidden: ReadonlySet<string>): RecentItem[] {
  const newestImage = new Map<string, string>();
  for (const task of tasks) {
    const projectId = task.project_id;
    if (!projectId || !SUCCESS_STATUSES.has(task.status)) continue;
    const imageUrl = task.outputs?.image_url || (task.outputs?.asset_id ? assetContentUrl(task.outputs.asset_id) : null);
    if (imageUrl && !newestImage.has(projectId)) newestImage.set(projectId, imageUrl);
  }
  return projects
    .filter((project) => !hidden.has(`project:${project.id}`))
    .map<RecentItem>((project) => ({
      id: `project:${project.id}`,
      kind: 'project',
      type: 'Project',
      title: project.name,
      timestamp: project.updated_at,
      imageUrl: newestImage.get(project.id) ?? null,
      projectId: project.id,
    }));
}

/** Open a recent item's owning project in the Canvas workspace. */
export async function openRecentItem(item: RecentItem): Promise<boolean> {
  if (item.projectId) {
    const opened = await useProjectStore.getState().openProject(item.projectId);
    if (!opened) return false;
  }
  return true;
}
