/**
 * Chat Creation domain types (Desktop Phase 2).
 *
 * Conversations are local-first records persisted through `persistence.ts`.
 * Generation results are durable backend tasks/assets referenced by ID; the
 * chat layer never copies media into the Canvas.
 */
import type { CreativeActionType, GenerationProvenance } from '../types/creative';

export type ChatRole = 'user' | 'assistant';

/** Documented aspect ratios (backend/app/runners/macro_compiler.py). */
export const CHAT_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4'] as const;
export type ChatRatio = (typeof CHAT_RATIOS)[number];

export const CHAT_COUNTS = [1, 2, 4] as const;
export type ChatCount = (typeof CHAT_COUNTS)[number];

/** Model option value persisted in a conversation's composer settings. */
export const AUTO_MODEL = 'auto';

export type ChatModelSource = 'cloud' | 'local';

/** A selectable generation target derived from real providers / engines. */
export interface ChatModelOption {
  /** `<connectionId>::<model>` for explicit choices, `auto` otherwise. */
  value: string;
  connectionId: string;
  model: string;
  label: string;
  source: ChatModelSource;
  uploadDisclosure: string;
  providerRevision?: string;
  credentialRevision?: number;
}

/** An explicit image reference attached to a message or composer. */
export interface ChatReference {
  assetId: string;
  name: string;
  /** Deterministic content URL (`/api/v1/assets/{id}/content`). */
  previewUrl: string;
  /** Which conversation produced the media, when it came from a chat result. */
  sourceConversationId?: string;
  width?: number | null;
  height?: number | null;
}

export interface ChatResult {
  assetId?: string;
  imageUrl?: string;
  videoUrl?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  /** Cached results are reused without inference (backend is_cached). */
  cached?: boolean;
  /** Provenance returned by the backend, when present. */
  provenance?: Partial<GenerationProvenance>;
}

export type ChatTaskStatus =
  | 'queued'
  | 'running'
  | 'cancel-requested'
  | 'succeeded'
  | 'cached'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
  | 'outcome-unknown';

/** Structured failure for display; maps HTTP/network/task states honestly. */
export interface ChatFailure {
  code: 'network' | 'queue-full' | 'conflict' | 'http' | 'task' | 'interrupted' | 'unknown' | 'unavailable' | 'model' | 'ratio';
  /** HTTP status for http/queue-full/conflict failures. */
  status?: number;
  /** Backend detail, task error text or network message. */
  detail?: string;
  /** Backend task status for task/interrupted failures. */
  taskStatus?: string;
  /** Task index within the batch, when applicable. */
  index?: number;
  /** Unsupported ratio reported by a Home handoff, when applicable. */
  ratio?: string;
}

/** Per-image task state inside a generation job. */
export interface ChatTaskState {
  /** Index in the submitted batch (0-based). */
  index: number;
  taskId: string | null;
  status: ChatTaskStatus;
  stage?: string;
  progress?: number;
  error?: ChatFailure | null;
  result?: ChatResult;
}

export type ChatJobStatus = 'submitting' | 'running' | 'succeeded' | 'partial' | 'failed' | 'cancelled' | 'interrupted';

export interface ChatRequestSnapshot {
  prompt: string;
  action: CreativeActionType;
  connectionId: string;
  model: string;
  modelLabel: string;
  source: ChatModelSource;
  ratio: ChatRatio;
  count: ChatCount;
  reference: ChatReference | null;
  remote: boolean;
  uploadDisclosure: string;
  providerRevision?: string;
  credentialRevision?: number;
}

export interface ChatJob {
  id: string;
  status: ChatJobStatus;
  stage: string;
  request: ChatRequestSnapshot;
  tasks: ChatTaskState[];
  /** Backend cancellation disclaimer, shown once a cancel was requested. */
  cancelNotice?: string | null;
  /** Request-level failure (submit rejected, unreachable backend). */
  failure?: ChatFailure | null;
  notice?: string | null;
  /** True while the app must reconcile pending tasks on the next load. */
  pending: boolean;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  /** Markdown for assistant turns, plain text for user turns. */
  content: string;
  createdAt: string;
  references?: ChatReference[];
  job?: ChatJob;
}

export interface ChatComposerSettings {
  model: string;
  ratio: ChatRatio;
  count: ChatCount;
}

export interface ChatConversation {
  session?: boolean;
  asking?: boolean;
  textPending?: boolean;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  /** Per-thread composer draft, settings and explicit reference. */
  draft: string;
  /** Transient composer notice (e.g. unsupported ratio, replaced reference). */
  draftNotice?: string | null;
  settings: ChatComposerSettings;
  reference: ChatReference | null;
}

export const DEFAULT_COMPOSER_SETTINGS: ChatComposerSettings = {
  model: AUTO_MODEL,
  ratio: '1:1',
  count: 1,
};

export const TITLE_LIMIT = 36;

export function isChatRatio(value: unknown): value is ChatRatio {
  return typeof value === 'string' && (CHAT_RATIOS as readonly string[]).includes(value);
}

export function isChatCount(value: unknown): value is ChatCount {
  return value === 1 || value === 2 || value === 4;
}

/** Title from the first brief, mirroring the study (`ask.slice(0, 32)`). */
export function titleFromPrompt(prompt: string, limit = TITLE_LIMIT): string {
  const single = prompt.replace(/\s+/g, ' ').trim();
  if (!single) return '';
  return single.length > limit ? `${single.slice(0, limit - 1)}…` : single;
}

/** Whether a task status is final. */
export function isTerminalStatus(status: ChatTaskStatus): boolean {
  return ['succeeded', 'cached', 'failed', 'cancelled', 'interrupted', 'outcome-unknown'].includes(status);
}
