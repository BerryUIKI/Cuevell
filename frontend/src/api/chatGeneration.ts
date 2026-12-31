/**
 * Documented generation adapter for Chat Creation.
 *
 * Uses only existing backend contracts:
 * - POST /api/v1/creative/submit            (CreativeActionRequest → task_id)
 * - GET  /api/v1/creative/tasks/{id}/events (SSE task snapshots)
 * - GET  /api/v1/creative/tasks/{id}        (status fallback / reconciliation)
 * - POST /api/v1/tasks/{id}/cancel          (truthful cancellation request)
 * - POST /api/v1/creative/upload            (reference image upload)
 *
 * It never touches the canvas or the creative canvas store.
 */
import { fetchWithSession } from './session';
import { observeCreativeTask } from './creativeTasks';
import type { CreativeActionRequest, GenerationProvenance } from '../types/creative';
import type { GenerationTask, TaskStatus } from '../types/task';
import type { ChatCount, ChatModelOption, ChatRatio, ChatRequestSnapshot, ChatResult, ChatTaskStatus } from '../chat/types';
import { AUTO_MODEL } from '../chat/types';

/** API error carrying the HTTP status and backend detail, when available. */
export class ChatApiError extends Error {
  readonly status: number;
  readonly detail: string | null;
  constructor(status: number, detail: string | null, message?: string) {
    super(message ?? `HTTP ${status}`);
    this.name = 'ChatApiError';
    this.status = status;
    this.detail = detail;
  }
}

/** Network-level failure (backend unreachable, DNS, aborted, timeout). */
export class ChatNetworkError extends Error {
  constructor(message = 'Unable to reach the local backend') {
    super(message);
    this.name = 'ChatNetworkError';
  }
}

async function errorFromResponse(response: Response): Promise<ChatApiError> {
  let detail: string | null = null;
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object' && 'detail' in body) {
      const raw = (body as { detail?: unknown }).detail;
      if (typeof raw === 'string') detail = raw;
    }
  } catch {
    // Non-JSON error body.
  }
  return new ChatApiError(response.status, detail);
}

/**
 * Build the documented request for one image of the batch.
 * `AUTO_MODEL` resolves to the first available option, which the caller
 * provides as `model`.
 */
export function buildCreativeRequest(
  request: Pick<ChatRequestSnapshot, 'prompt' | 'ratio' | 'reference' | 'action'>,
  model: ChatModelOption,
  projectId?: string | null,
): CreativeActionRequest {
  const payload: CreativeActionRequest = {
    action: request.action,
    prompt: request.prompt,
    model: model.model,
    connection_id: model.connectionId,
    ...(request.action === 'txt2img' ? { aspect_ratio: request.ratio } : {}),
    ...(request.action === 'img2img' && request.reference ? { input_image_id: request.reference.assetId } : {}),
    ...(projectId ? { project_id: projectId } : {}),
  };
  if (model.connectionId.startsWith('custom-')) {
    if (model.providerRevision !== undefined) payload.provider_revision = model.providerRevision;
    if (model.credentialRevision !== undefined) payload.credential_revision = model.credentialRevision;
  }
  return payload;
}

/** Submit one documented creative task; returns the admitted task id. */
export async function submitChatTask(payload: CreativeActionRequest): Promise<string> {
  let response: Response;
  try {
    response = await fetchWithSession('/api/v1/creative/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (cause) {
    throw new ChatNetworkError(cause instanceof Error ? cause.message : undefined);
  }
  if (!response.ok) throw await errorFromResponse(response);
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new ChatApiError(response.status, 'Invalid response', 'Invalid submit response');
  }
  const taskId = data && typeof data === 'object' && 'task_id' in data ? (data as { task_id?: unknown }).task_id : null;
  if (typeof taskId !== 'string' || !taskId) throw new ChatApiError(response.status, 'Missing task id', 'Task id missing');
  return taskId;
}

/** Observed task snapshot → chat task status. */
export function mapTaskStatus(status: TaskStatus | string): ChatTaskStatus {
  switch (status) {
    case 'queued':
    case 'running':
    case 'cancel-requested':
    case 'succeeded':
    case 'cached':
    case 'failed':
    case 'cancelled':
    case 'interrupted':
    case 'outcome-unknown':
      return status;
    default:
      return 'running';
  }
}

/** Observed task snapshot → chat result when outputs are present. */
export function resultFromTask(task: Partial<GenerationTask>): ChatResult | undefined {
  const outputs = task.outputs ?? {};
  const assetId = typeof outputs.asset_id === 'string' ? outputs.asset_id : undefined;
  const imageUrl = typeof outputs.image_url === 'string' ? outputs.image_url : undefined;
  const videoUrl = typeof outputs.video_url === 'string' ? outputs.video_url : undefined;
  if (!assetId && !imageUrl && !videoUrl) return undefined;
  return {
    assetId,
    imageUrl,
    videoUrl,
    width: typeof outputs.width === 'number' ? outputs.width : undefined,
    height: typeof outputs.height === 'number' ? outputs.height : undefined,
    mimeType: typeof outputs.mime_type === 'string' ? outputs.mime_type : undefined,
    cached: outputs.is_cached === true,
    provenance: (outputs.provenance as Partial<GenerationProvenance> | undefined) ?? undefined,
  };
}

/** Stage label for an observed task snapshot (non-terminal). */
export function stageFromTask(task: Partial<GenerationTask>): string {
  if (task.status === 'cancel-requested') return 'cancel-requested';
  return task.status === 'queued' ? 'queued' : 'running';
}

/**
 * Observe an existing task without resubmitting it. Yields mapped snapshots
 * until the task reaches a terminal status. Network/HTTP failures surface as
 * thrown errors; callers mark the task interrupted instead of resubmitting.
 */
export async function* observeChatTask(taskId: string): AsyncGenerator<{ status: ChatTaskStatus; stage: string; result?: ChatResult; error?: string | null; cancelRequested?: boolean }> {
  try {
    for await (const task of observeCreativeTask(taskId)) {
      const status = mapTaskStatus(task.status);
      yield {
        status,
        stage: stageFromTask(task),
        result: status === 'succeeded' || status === 'cached' ? resultFromTask(task) : undefined,
        error: typeof task.error === 'string' ? task.error : null,
        cancelRequested: task.metadata?.cancel_requested === true,
      };
    }
  } catch (cause) {
    throw cause instanceof ChatNetworkError ? cause : new ChatNetworkError(cause instanceof Error ? cause.message : undefined);
  }
}

export interface CancelOutcome {
  ok: boolean;
  disclaimer?: string;
  error?: string;
}

/** Request cancellation of a task. HTTP 404 means the task already concluded. */
export async function cancelChatTask(taskId: string): Promise<CancelOutcome> {
  let response: Response;
  try {
    response = await fetchWithSession(`/api/v1/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' });
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : 'Cancellation request failed' };
  }
  if (response.status === 404) return { ok: false, error: 'not-found' };
  if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
  const data: { disclaimer?: string } = await response.json().catch(() => ({}));
  return { ok: true, disclaimer: data.disclaimer };
}

/**
 * Upload a reference image to the documented asset endpoint.
 * Returns the asset record; caller maps it to a `ChatReference`.
 */
export async function uploadChatReference(
  file: File,
  projectId?: string | null,
): Promise<{ id: string; filename: string; width?: number | null; height?: number | null }> {
  const form = new FormData();
  form.append('file', file);
  if (projectId) form.append('project_id', projectId);
  let response: Response;
  try {
    response = await fetchWithSession('/api/v1/creative/upload', { method: 'POST', body: form });
  } catch (cause) {
    throw new ChatNetworkError(cause instanceof Error ? cause.message : undefined);
  }
  if (!response.ok) throw await errorFromResponse(response);
  const data = (await response.json()) as { id: string; filename: string; width?: number | null; height?: number | null };
  if (!data?.id) throw new ChatApiError(response.status, null, 'Upload returned no asset id');
  return data;
}

/** Whether a model value is Auto (resolved at submit time). */
export function isAutoModel(value: string): boolean {
  return value === AUTO_MODEL;
}

export type { ChatCount, ChatRatio };
