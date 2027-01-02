/**
 * Versioned local persistence for Chat Creation conversations.
 *
 * The backend has no conversation API yet (see docs/DESKTOP_CHAT_CREATION.md
 * §1.1). Conversations, drafts and composer settings are stored locally in a
 * single JSON record keyed by `cuevell.chat.v1`. The adapter validates every
 * record on load and drops malformed entries rather than trusting storage.
 * Results themselves stay durable in backend tasks/assets; only references are
 * persisted here.
 */
import {
  AUTO_MODEL,
  DEFAULT_COMPOSER_SETTINGS,
  isChatCount,
  isChatRatio,
  type ChatComposerSettings,
  type ChatConversation,
  type ChatFailure,
  type ChatJob,
  type ChatJobStatus,
  type ChatMessage,
  type ChatReference,
  type ChatResult,
  type ChatTaskState,
  type ChatTaskStatus,
  type ChatRequestSnapshot,
} from './types';

export const CHAT_STORAGE_KEY = 'cuevell.chat.v1';

interface PersistedChatState {
  version: 1;
  activeId: string | null;
  conversations: ChatConversation[];
  /** Exception: a Home handoff names the conversation to start. */
  pendingHomeHandoff?: string | null;
}

const JOB_STATUSES: ChatJobStatus[] = ['submitting', 'running', 'succeeded', 'partial', 'failed', 'cancelled', 'interrupted'];
const TASK_STATUSES: ChatTaskStatus[] = [
  'queued', 'running', 'cancel-requested', 'succeeded', 'cached', 'failed', 'cancelled', 'interrupted', 'outcome-unknown',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function parseReference(value: unknown): ChatReference | null {
  if (!isRecord(value)) return null;
  const assetId = str(value.assetId);
  const previewUrl = str(value.previewUrl);
  const name = str(value.name);
  if (!assetId || !previewUrl || !name) return null;
  return {
    assetId,
    name,
    previewUrl,
    sourceConversationId: typeof value.sourceConversationId === 'string' ? value.sourceConversationId : undefined,
    width: typeof value.width === 'number' ? value.width : null,
    height: typeof value.height === 'number' ? value.height : null,
  };
}

function parseResult(value: unknown): ChatResult | undefined {
  if (!isRecord(value)) return undefined;
  const assetId = typeof value.assetId === 'string' ? value.assetId : undefined;
  const imageUrl = typeof value.imageUrl === 'string' ? value.imageUrl : undefined;
  const videoUrl = typeof value.videoUrl === 'string' ? value.videoUrl : undefined;
  if (!assetId && !imageUrl && !videoUrl) return undefined;
  return {
    assetId,
    imageUrl,
    videoUrl,
    width: num(value.width),
    height: num(value.height),
    mimeType: typeof value.mimeType === 'string' ? value.mimeType : undefined,
    cached: value.cached === true,
  };
}

function parseFailure(value: unknown): ChatFailure | null {
  if (!isRecord(value)) return null;
  const codes: ChatFailure['code'][] = ['network', 'queue-full', 'conflict', 'http', 'task', 'interrupted', 'unknown', 'unavailable', 'model', 'ratio'];
  const code = codes.includes(value.code as ChatFailure['code']) ? (value.code as ChatFailure['code']) : 'unknown';
  return {
    code,
    status: typeof value.status === 'number' ? value.status : undefined,
    detail: typeof value.detail === 'string' ? value.detail : undefined,
    taskStatus: typeof value.taskStatus === 'string' ? value.taskStatus : undefined,
    index: typeof value.index === 'number' ? value.index : undefined,
    ratio: typeof value.ratio === 'string' ? value.ratio : undefined,
  };
}

function parseTask(value: unknown, index: number): ChatTaskState | null {
  if (!isRecord(value)) return null;
  const status = TASK_STATUSES.includes(value.status as ChatTaskStatus) ? (value.status as ChatTaskStatus) : 'queued';
  return {
    index: num(value.index) ?? index,
    taskId: typeof value.taskId === 'string' ? value.taskId : null,
    status,
    stage: typeof value.stage === 'string' ? value.stage : undefined,
    progress: num(value.progress),
    error: parseFailure(value.error),
    result: parseResult(value.result),
  };
}

function parseSnapshot(value: unknown): ChatRequestSnapshot | null {
  if (!isRecord(value)) return null;
  const prompt = str(value.prompt);
  const connectionId = str(value.connectionId);
  const model = str(value.model);
  if (!prompt || !connectionId) return null;
  return {
    prompt,
    action: value.action === 'img2img' ? 'img2img' : 'txt2img',
    connectionId,
    model,
    modelLabel: str(value.modelLabel, model),
    source: value.source === 'local' ? 'local' : 'cloud',
    ratio: isChatRatio(value.ratio) ? value.ratio : '1:1',
    count: isChatCount(value.count) ? value.count : 1,
    reference: parseReference(value.reference),
    remote: value.remote === true,
    uploadDisclosure: str(value.uploadDisclosure),
    providerRevision: typeof value.providerRevision === 'string' ? value.providerRevision : undefined,
    credentialRevision: typeof value.credentialRevision === 'number' ? value.credentialRevision : undefined,
  };
}

function parseJob(value: unknown): ChatJob | undefined {
  if (!isRecord(value)) return undefined;
  const id = str(value.id);
  const request = parseSnapshot(value.request);
  if (!id || !request) return undefined;
  const status = JOB_STATUSES.includes(value.status as ChatJobStatus) ? (value.status as ChatJobStatus) : 'interrupted';
  const tasks = Array.isArray(value.tasks)
    ? value.tasks.map((task, index) => parseTask(task, index)).filter((task): task is ChatTaskState => task !== null)
    : [];
  return {
    id,
    status,
    stage: str(value.stage),
    request,
    tasks,
    cancelNotice: typeof value.cancelNotice === 'string' ? value.cancelNotice : null,
    failure: parseFailure(value.failure),
    notice: typeof value.notice === 'string' ? value.notice : null,
    // Anything that was not terminal when saved must be reconciled on load.
    pending: value.pending === true || status === 'submitting' || status === 'running',
  };
}

function parseMessage(value: unknown): ChatMessage | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const role = value.role === 'assistant' ? 'assistant' : value.role === 'user' ? 'user' : null;
  if (!id || !role) return null;
  const references = Array.isArray(value.references)
    ? value.references.map(parseReference).filter((reference): reference is ChatReference => reference !== null)
    : undefined;
  return {
    id,
    role,
    content: str(value.content),
    createdAt: str(value.createdAt, new Date(0).toISOString()),
    references: references && references.length > 0 ? references : undefined,
    job: parseJob(value.job),
  };
}

function parseSettings(value: unknown): ChatComposerSettings {
  if (!isRecord(value)) return { ...DEFAULT_COMPOSER_SETTINGS };
  return {
    model: str(value.model, AUTO_MODEL),
    ratio: isChatRatio(value.ratio) ? value.ratio : DEFAULT_COMPOSER_SETTINGS.ratio,
    count: isChatCount(value.count) ? value.count : DEFAULT_COMPOSER_SETTINGS.count,
  };
}

export function parseConversation(value: unknown): ChatConversation | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  if (!id) return null;
  const messages = Array.isArray(value.messages)
    ? value.messages.map(parseMessage).filter((message): message is ChatMessage => message !== null)
    : [];
  const now = new Date().toISOString();
  return {
    id,
    session: value.session === true,
    title: str(value.title),
    createdAt: str(value.createdAt, now),
    updatedAt: str(value.updatedAt, now),
    messages,
    draft: str(value.draft),
    draftNotice: typeof value.draftNotice === 'string' ? value.draftNotice : null,
    settings: parseSettings(value.settings),
    reference: parseReference(value.reference),
  };
}

export function parseChatState(raw: string | null): PersistedChatState | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1) return null;
    const conversations = Array.isArray(parsed.conversations)
      ? parsed.conversations.map(parseConversation).filter((item): item is ChatConversation => item !== null)
      : [];
    const activeId = typeof parsed.activeId === 'string' && conversations.some((item) => item.id === parsed.activeId)
      ? parsed.activeId
      : null;
    return {
      version: 1,
      activeId,
      conversations,
      pendingHomeHandoff: typeof parsed.pendingHomeHandoff === 'string' ? parsed.pendingHomeHandoff : null,
    };
  } catch {
    return null;
  }
}

export function loadChatState(): PersistedChatState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return parseChatState(localStorage.getItem(CHAT_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** Strip ephemeral in-flight fields (upload placeholders, notices) before saving. */
export function serializeChatState(state: {
  activeId: string | null;
  conversations: ChatConversation[];
  pendingHomeHandoff: string | null;
}): string {
  const conversations = state.conversations.map((conversation) => ({
    id: conversation.id,
    session: conversation.session,
    title: conversation.title,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    draft: conversation.draft,
    draftNotice: conversation.draftNotice ?? null,
    settings: conversation.settings,
    reference: conversation.reference,
    messages: conversation.messages.map((message) => ({
      ...message,
      job: message.job
        ? {
            ...message.job,
            cancelNotice: undefined,
          }
        : undefined,
    })),
  }));
  return JSON.stringify({
    version: 1,
    activeId: state.activeId,
    conversations,
    pendingHomeHandoff: state.pendingHomeHandoff,
  } satisfies PersistedChatState);
}

export function saveChatState(state: {
  activeId: string | null;
  conversations: ChatConversation[];
  pendingHomeHandoff: string | null;
}): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CHAT_STORAGE_KEY, serializeChatState(state));
  } catch {
    // Storage unavailable or full: the in-memory session still works.
  }
}

export function clearChatStorage(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(CHAT_STORAGE_KEY);
  } catch {
    // ignore
  }
}
