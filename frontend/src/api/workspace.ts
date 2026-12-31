import { useCallback, useEffect, useState } from 'react';
import { fetchWithSession } from './session';

export interface TaskHistoryItem {
  id: string;
  run_id: string;
  node_id?: string;
  node_type: string;
  status: string;
  params: Record<string, unknown>;
  inputs?: Record<string, unknown>;
  outputs: {
    success?: boolean;
    image_url?: string;
    video_url?: string;
    asset_id?: string;
    width?: number;
    height?: number;
    provenance?: { prompt?: string; action?: string; model?: string };
    [key: string]: unknown;
  };
  error?: string | null;
  created_at: string;
  finished_at?: string | null;
  project_id?: string | null;
}

export interface ActiveTaskItem {
  id?: string;
  task_id?: string;
  [key: string]: unknown;
}

export interface TaskHistoryOptions {
  signal?: AbortSignal;
}

/**
 * Durable task history for all projects. The endpoint is already ordered
 * newest-first; callers pass a project filter only when they need one.
 */
export async function listTaskHistory(projectId?: string | null, options: TaskHistoryOptions = {}): Promise<TaskHistoryItem[]> {
  const query = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
  const response = await fetchWithSession(`/api/v1/tasks/history${query}`, { signal: options.signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data: unknown = await response.json();
  return Array.isArray(data) ? (data as TaskHistoryItem[]) : [];
}

export async function listActiveTasks(options: TaskHistoryOptions = {}): Promise<ActiveTaskItem[]> {
  const response = await fetch('/api/v1/tasks/active', { signal: options.signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = (await response.json()) as { tasks?: ActiveTaskItem[]; active_tasks_count?: number };
  return Array.isArray(data.tasks) ? data.tasks : [];
}

export async function cancelTask(taskId: string): Promise<void> {
  const response = await fetchWithSession(`/api/v1/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

export interface WorkspaceAsset {
  id: string;
  project_id?: string | null;
  filename: string;
  media_type: string;
  mime_type?: string | null;
  width?: number | null;
  height?: number | null;
  byte_size: number;
  file_exists: boolean;
  created_at: string;
}

export async function listWorkspaceAssets(projectId?: string | null, options: TaskHistoryOptions = {}): Promise<WorkspaceAsset[]> {
  const query = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
  const response = await fetchWithSession(`/api/v1/assets${query}`, { signal: options.signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data: unknown = await response.json();
  return Array.isArray(data) ? (data as WorkspaceAsset[]) : [];
}

export function assetContentUrl(assetId: string): string {
  return `/api/v1/assets/${encodeURIComponent(assetId)}/content`;
}

/** Upload one image as a managed asset; returns the asset record. */
export async function uploadReference(file: File, projectId?: string | null): Promise<WorkspaceAsset> {
  const form = new FormData();
  form.append('file', file);
  if (projectId) form.append('project_id', projectId);
  const response = await fetchWithSession('/api/v1/creative/upload', { method: 'POST', body: form });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as WorkspaceAsset;
}

/** Subscribe to periodic refreshes while the document is visible. */
export function useVisibleRefresh(refresh: () => void, intervalMs: number): void {
  useEffect(() => {
    const handler = () => {
      if (!document.hidden) refresh();
    };
    const timer = window.setInterval(handler, intervalMs);
    document.addEventListener('visibilitychange', handler);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handler);
    };
  }, [refresh, intervalMs]);
}

/** Tiny async data hook with abort and manual reload. */
export function useAsyncData<T>(loader: (signal: AbortSignal) => Promise<T>, deps: unknown[]): {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    loader(controller.signal)
      .then((result) => {
        if (!active) return;
        setData(result);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!active || controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : 'Unavailable');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [...deps, nonce]);

  return { data, error, loading, reload };
}
