/**
 * Chat Creation store (Desktop Phase 2).
 *
 * Owns local-first conversations (persisted through `chat/persistence.ts`)
 * and runs generation jobs exclusively through the documented creative task
 * API (`api/chatGeneration.ts`). It never reads or mutates the canvas stores:
 * results stay in the backend task/asset history and are referenced by the
 * owning conversation only.
 */
import { fetchWithSession } from '../api/session';
import { generationPrompt, sessionContext } from '../chat/session';
import { create } from 'zustand';
import {
  ChatApiError,
  ChatNetworkError,
  cancelChatTask,
  mapTaskStatus,
  observeChatTask,
  submitChatTask,
} from '../api/chatGeneration';
import { buildCreativeRequest } from '../api/chatGeneration';
import { buildChatModelOptions, effectiveChatModel, type ChatAction } from '../chat/capabilities';
import { loadChatState, saveChatState } from '../chat/persistence';
import { deriveJobStatus, failureFromTaskStatus, jobIsActive } from '../chat/summary';
import {
  AUTO_MODEL,
  DEFAULT_COMPOSER_SETTINGS,
  isChatCount,
  isChatRatio,
  isTerminalStatus,
  titleFromPrompt,
  type ChatComposerSettings,
  type ChatConversation,
  type ChatFailure,
  type ChatJob,
  type ChatMessage,
  type ChatModelOption,
  type ChatReference,
  type ChatRequestSnapshot,
  type ChatTaskState,
} from '../chat/types';
import { useCreationSetupStore } from './useCreationSetupStore';
import { useEngineStore } from './useEngineStore';

const newId = (prefix: string): string =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const nowIso = (): string => new Date().toISOString();

/** Reconcile once per message+task across StrictMode double effects. */
const activeObservations = new Set<string>();

/** Map API errors to the structured failure shown to the user. */
export function failureFromError(error: unknown): ChatFailure {
  if (error instanceof ChatApiError) {
    if (error.status === 503) return { code: 'queue-full', status: 503, detail: error.detail ?? undefined };
    if (error.status === 409) return { code: 'conflict', status: 409, detail: error.detail ?? undefined };
    return { code: 'http', status: error.status, detail: error.detail ?? undefined };
  }
  if (error instanceof ChatNetworkError) return { code: 'network', detail: error.message };
  return { code: 'unknown', detail: error instanceof Error ? error.message : undefined };
}

function historyFor(conversationId: string): ChatConversation | null {
  return useChatStore.getState().conversations.find((item) => item.id === conversationId) ?? null;
}

function withConversation(
  conversations: ChatConversation[],
  conversationId: string,
  update: (conversation: ChatConversation) => ChatConversation,
): ChatConversation[] {
  return conversations.map((conversation) => (conversation.id === conversationId ? update(conversation) : conversation));
}

function withMessage(
  conversation: ChatConversation,
  messageId: string,
  update: (message: ChatMessage) => ChatMessage,
): ChatConversation {
  return { ...conversation, messages: conversation.messages.map((message) => (message.id === messageId ? update(message) : message)) };
}

interface ChatState {
  conversations: ChatConversation[];
  activeId: string | null;
  /** Conversation created by a Home handoff to auto-submit once when shown. */
  pendingAutoSubmit: string | null;
  hydrated: boolean;
  /** Load persisted conversations (idempotent). */
  hydrate: () => void;
  createConversation: (init?: {
    session?: boolean;
    title?: string;
    draft?: string;
    settings?: Partial<ChatComposerSettings>;
    reference?: ChatReference | null;
    autoSubmit?: boolean;
  }) => string;
  toggleAsk: (id: string) => void;
  requestText: (id: string, intent: 'ask' | 'enhance') => Promise<boolean>;
  setActive: (id: string | null) => void;
  renameConversation: (id: string, title: string) => void;
  deleteConversation: (id: string) => void;
  setDraft: (id: string, draft: string) => void;
  setDraftNotice: (id: string, notice: string | null) => void;
  setSettings: (id: string, settings: Partial<ChatComposerSettings>) => void;
  setReference: (id: string, reference: ChatReference | null) => void;
  /** Reconcile jobs left in flight by a previous session (no resubmission). */
  reconcile: () => void;
  /** Submit the active conversation's draft; returns true when a job started. */
  submitPrompt: (conversationId: string) => boolean;
  /** Submit a resolved snapshot (plan review confirmation). */
  submitSnapshot: (conversationId: string, snapshot: ChatRequestSnapshot) => boolean;
  /** Build and resolve the snapshot without dispatching (for plan review). */
  previewRequest: (conversationId: string) => ChatRequestSnapshot | null;
  cancelJob: (conversationId: string, messageId: string) => Promise<void>;
  retryJob: (conversationId: string, messageId: string) => boolean;
  clearAutoSubmit: () => void;
  /** Test helper: reset to an empty store. */
  resetForTests: () => void;
}

function persist(state: Pick<ChatState, 'conversations' | 'activeId' | 'pendingAutoSubmit'>): void {
  saveChatState({ activeId: state.activeId, conversations: state.conversations, pendingHomeHandoff: null });
}

function sources() {
  const setup = useCreationSetupStore.getState();
  const engines = useEngineStore.getState().instances;
  return { providers: setup.providers, models: setup.models, engines };
}

/** Whether any assistant job in this conversation is still running. */
export function conversationBusy(conversation: ChatConversation): boolean {
  return Boolean(conversation.textPending) || conversation.messages.some((message) => message.job && jobIsActive(message.job));
}

function buildSnapshot(conversation: ChatConversation, action: ChatAction): { snapshot: ChatRequestSnapshot; option: ChatModelOption } | { failure: 'unavailable' | 'model-mismatch' | 'unsupported-ratio' } {
  const options = buildChatModelOptions(sources(), action);
  if (options.length === 0) return { failure: 'unavailable' };
  const option = effectiveChatModel(conversation.settings.model, options);
  if (!option) return { failure: 'model-mismatch' };
  if (!isChatRatio(conversation.settings.ratio)) return { failure: 'unsupported-ratio' };
  const prompt = generationPrompt(conversation);
  const reference = action === 'img2img' ? conversation.reference : null;
  return {
    option,
    snapshot: {
      prompt,
      action,
      connectionId: option.connectionId,
      model: option.model,
      modelLabel: option.label,
      source: option.source,
      ratio: conversation.settings.ratio,
      count: isChatCount(conversation.settings.count) ? conversation.settings.count : 1,
      reference,
      remote: option.source === 'cloud',
      uploadDisclosure: option.uploadDisclosure,
      providerRevision: option.providerRevision,
      credentialRevision: option.credentialRevision,
    },
  };
}

/** Update one task of one job and recompute job state when all tasks settle. */
function updateTask(
  conversationId: string,
  messageId: string,
  index: number,
  update: (task: ChatTaskState) => ChatTaskState,
  jobUpdate?: Partial<ChatJob>,
): void {
  useChatStore.setState((state) => ({
    conversations: withConversation(state.conversations, conversationId, (conversation) => ({
      ...withMessage(conversation, messageId, (message) => {
        if (!message.job) return message;
        const tasks = message.job.tasks.map((task) => (task.index === index ? update(task) : task));
        const active = tasks.some((task) => !isTerminalStatus(task.status));
        const status = active ? (tasks.some((task) => task.taskId) ? 'running' : 'submitting') : deriveJobStatus(tasks);
        const job: ChatJob = {
          ...message.job,
          ...jobUpdate,
          tasks,
          status,
          pending: active,
        };
        return { ...message, job };
      }),
    })),
  }));
}

function setJob(
  conversationId: string,
  messageId: string,
  update: (job: ChatJob) => ChatJob,
): void {
  useChatStore.setState((state) => ({
    conversations: withConversation(state.conversations, conversationId, (conversation) =>
      withMessage(conversation, messageId, (message) => (message.job ? { ...message, job: update(message.job) } : message)),
    ),
  }));
}

/** Observe one already-submitted task; never resubmits. */
async function observeTask(conversationId: string, messageId: string, index: number, taskId: string): Promise<void> {
  const key = `${messageId}:${index}`;
  if (activeObservations.has(key)) return;
  activeObservations.add(key);
  try {
    for await (const snapshot of observeChatTask(taskId)) {
      const terminal = isTerminalStatus(snapshot.status);
      updateTask(conversationId, messageId, index, (task) => ({
        ...task,
        taskId,
        status: snapshot.status,
        stage: snapshot.stage,
        result: snapshot.result ?? task.result,
        error: terminal && snapshot.status !== 'succeeded' && snapshot.status !== 'cached'
          ? failureFromTaskStatus(snapshot.status, snapshot.error ?? null, index)
          : null,
      }));
      if (terminal) return;
    }
    // The generator ended without a terminal snapshot: treat as interrupted.
    updateTask(conversationId, messageId, index, (task) => ({
      ...task,
      status: 'interrupted',
      error: { code: 'interrupted', index },
    }));
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : undefined;
    updateTask(conversationId, messageId, index, (task) => ({
      ...task,
      status: 'interrupted',
      error: { code: 'interrupted', detail, index },
    }));
  } finally {
    activeObservations.delete(key);
    // Persist settled state.
    persist(useChatStore.getState());
  }
}

function markUnsubmitted(conversationId: string, messageId: string, fromIndex: number, failure: ChatFailure, count: number): void {
  for (let index = fromIndex; index < count; index += 1) {
    updateTask(conversationId, messageId, index, (task) => (
      task.taskId || isTerminalStatus(task.status)
        ? task
        : { ...task, status: 'failed', error: { ...failure, index } }
    ));
  }
}

async function dispatchJob(conversationId: string, snapshot: ChatRequestSnapshot): Promise<void> {
  const messageId = newId('assistant');
  const jobId = newId('job');
  const tasks: ChatTaskState[] = Array.from({ length: snapshot.count }, (_, index) => ({
    index,
    taskId: null,
    status: 'queued',
  }));
  const job: ChatJob = {
    id: jobId,
    status: 'submitting',
    stage: '',
    request: snapshot,
    tasks,
    pending: true,
  };
  const message: ChatMessage = { id: messageId, role: 'assistant', content: '', createdAt: nowIso(), job };
  useChatStore.setState((state) => ({
    conversations: withConversation(state.conversations, conversationId, (conversation) => ({
      ...conversation,
      messages: [...conversation.messages, message],
      updatedAt: nowIso(),
    })),
  }));
  persist(useChatStore.getState());

  const option: ChatModelOption = {
    value: `${snapshot.connectionId}::${snapshot.model}`,
    connectionId: snapshot.connectionId,
    model: snapshot.model,
    label: snapshot.modelLabel,
    source: snapshot.source,
    uploadDisclosure: snapshot.uploadDisclosure,
    providerRevision: snapshot.providerRevision,
    credentialRevision: snapshot.credentialRevision,
  };
  const payload = buildCreativeRequest(snapshot, option, null);

  for (let index = 0; index < snapshot.count; index += 1) {
    let taskId: string;
    try {
      taskId = await submitChatTask(payload);
    } catch (error) {
      // The rejected image and every image not yet submitted fail with the
      // same reason. Submitted tasks keep reporting through their observers.
      const failure = failureFromError(error);
      markUnsubmitted(conversationId, messageId, index, failure, snapshot.count);
      break;
    }
    updateTask(conversationId, messageId, index, (task) => ({ ...task, taskId, status: 'queued' }));
    void observeTask(conversationId, messageId, index, taskId);
  }
  persist(useChatStore.getState());
}

/** Whether the submission needs the plan review dialog (study: batch or cloud). */
export function needsPlanReview(snapshot: ChatRequestSnapshot): boolean {
  return snapshot.remote || snapshot.count > 1;
}

function startFromSnapshot(conversationId: string, snapshot: ChatRequestSnapshot): boolean {
  const conversation = historyFor(conversationId);
  if (!conversation) return false;
  if (conversationBusy(conversation)) return false;
  const now = nowIso();
  const title = conversation.title.trim() || titleFromPrompt(snapshot.prompt);
  const references = snapshot.reference ? [snapshot.reference] : undefined;
  const userMessage: ChatMessage = {
    id: newId('user'),
    role: 'user',
    content: conversation.draft.trim() || snapshot.prompt,
    createdAt: now,
    references,
  };
  useChatStore.setState((state) => ({
    conversations: withConversation(state.conversations, conversationId, (current) => ({
      ...current,
      title,
      draft: '',
      draftNotice: null,
      reference: null,
      messages: [...current.messages, userMessage],
      updatedAt: now,
    })),
    activeId: conversationId,
  }));
  persist(useChatStore.getState());
  void dispatchJob(conversationId, snapshot);
  return true;
}

export const useChatStore = create<ChatState>((set, get) => ({
  conversations: [],
  activeId: null,
  pendingAutoSubmit: null,
  hydrated: false,

  hydrate: () => {
    if (get().hydrated) return;
    const saved = loadChatState();
    if (saved) {
      set({ conversations: saved.conversations, activeId: saved.activeId, hydrated: true });
    } else {
      set({ hydrated: true });
    }
  },

  createConversation: (init = {}) => {
    const id = newId('conv');
    const now = nowIso();
    const conversation: ChatConversation = {
      id,
      session: init.session === true,
      title: init.title ?? '',
      createdAt: now,
      updatedAt: now,
      messages: [],
      draft: init.draft ?? '',
      settings: { ...DEFAULT_COMPOSER_SETTINGS, ...init.settings },
      reference: init.reference ?? null,
    };
    set((state) => ({
      conversations: [conversation, ...state.conversations],
      activeId: id,
      pendingAutoSubmit: init.autoSubmit ? id : state.pendingAutoSubmit,
    }));
    persist(get());
    return id;
  },

  toggleAsk: (id) => set(state => ({
    conversations: withConversation(state.conversations, id, thread =>
      thread.session && !conversationBusy(thread) ? { ...thread, asking: !thread.asking } : thread),
  })),

  requestText: async (id, intent) => {
    const thread = historyFor(id);
    if (!thread || conversationBusy(thread) || !thread.draft.trim()) return false;
    if (intent === 'ask' && (!thread.session || !thread.asking)) return false;
    const update = (change: (value: ChatConversation) => ChatConversation) =>
      set(state => ({ conversations: withConversation(state.conversations, id, change) }));
    update(value => ({ ...value, textPending: true }));
    const prompt = thread.draft.trim();
    try {
      const response = await fetchWithSession('/api/v1/creative/session-text', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent, prompt, context: sessionContext(thread) }),
      });
      if (!response.ok) return false;
      const data: unknown = await response.json();
      if (!data || typeof data !== 'object' || !('text' in data) || typeof data.text !== 'string') return false;
      const text = data.text.trim();
      if (!text) return false;
      const now = nowIso();
      update(value => {
        const unchanged = value.draft === thread.draft;
        if (intent === 'enhance') return unchanged ? { ...value, draft: text } : value;
        return {
          ...value, title: value.title || titleFromPrompt(prompt), updatedAt: now,
          draft: unchanged ? '' : value.draft,
          messages: [...value.messages,
            { id: newId('user'), role: 'user', content: prompt, createdAt: now },
            { id: newId('assistant'), role: 'assistant', content: text, createdAt: now }],
        };
      });
      persist(get());
      return true;
    } catch {
      return false;
    } finally {
      update(value => ({ ...value, textPending: false }));
    }
  },

  setActive: (id) => {
    if (id !== null && !get().conversations.some((conversation) => conversation.id === id)) return;
    set({ activeId: id });
    persist(get());
  },

  renameConversation: (id, title) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    set((state) => ({
      conversations: withConversation(state.conversations, id, (conversation) => ({
        ...conversation,
        title: trimmed,
        updatedAt: nowIso(),
      })),
    }));
    persist(get());
  },

  deleteConversation: (id) => {
    set((state) => {
      const conversations = state.conversations.filter((conversation) => conversation.id !== id);
      let activeId = state.activeId;
      if (activeId === id) {
        const next = conversations.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
        activeId = next?.id ?? null;
      }
      return {
        conversations,
        activeId,
        pendingAutoSubmit: state.pendingAutoSubmit === id ? null : state.pendingAutoSubmit,
      };
    });
    persist(get());
  },

  setDraft: (id, draft) => {
    set((state) => ({
      conversations: withConversation(state.conversations, id, (conversation) => ({ ...conversation, draft })),
    }));
    persist(get());
  },

  setDraftNotice: (id, notice) => {
    set((state) => ({
      conversations: withConversation(state.conversations, id, (conversation) => ({ ...conversation, draftNotice: notice })),
    }));
    persist(get());
  },

  setSettings: (id, settings) => {
    set((state) => ({
      conversations: withConversation(state.conversations, id, (conversation) => ({
        ...conversation,
        settings: {
          ...conversation.settings,
          ...(settings.model !== undefined ? { model: settings.model } : {}),
          ...(settings.ratio !== undefined && isChatRatio(settings.ratio) ? { ratio: settings.ratio } : {}),
          ...(settings.count !== undefined && isChatCount(settings.count) ? { count: settings.count } : {}),
        },
      })),
    }));
    persist(get());
  },

  setReference: (id, reference) => {
    set((state) => ({
      conversations: withConversation(state.conversations, id, (conversation) => ({ ...conversation, reference })),
    }));
    persist(get());
  },

  reconcile: () => {
    const { conversations } = get();
    for (const conversation of conversations) {
      for (const message of conversation.messages) {
        const job = message.job;
        if (!job || !job.pending) continue;
        const jobs = job;
        let sawSubmitted = false;
        jobs.tasks.forEach((task) => {
          if (task.taskId) {
            if (!isTerminalStatus(task.status)) {
              sawSubmitted = true;
              void observeTask(conversation.id, message.id, task.index, task.taskId);
            }
          } else {
            updateTask(conversation.id, message.id, task.index, (current) => ({
              ...current,
              status: 'interrupted',
              error: { code: 'interrupted', index: current.index },
            }));
          }
        });
        if (!sawSubmitted || jobs.tasks.every((task) => !task.taskId)) {
          setJob(conversation.id, message.id, (current) => {
            const tasks = current.tasks.map((task) => (
              isTerminalStatus(task.status) ? task : { ...task, status: 'interrupted' as const, error: { code: 'interrupted' as const, index: task.index } }
            ));
            return { ...current, tasks, status: deriveJobStatus(tasks), pending: false };
          });
        }
        persist(get());
      }
    }
  },

  previewRequest: (conversationId) => {
    const conversation = historyFor(conversationId);
    if (!conversation || conversation.asking || !conversation.draft.trim()) return null;
    const action: ChatAction = conversation.reference ? 'img2img' : 'txt2img';
    const built = buildSnapshot(conversation, action);
    return 'snapshot' in built ? built.snapshot : null;
  },

  submitPrompt: (conversationId) => {
    const conversation = historyFor(conversationId);
    if (!conversation || conversation.asking) return false;
    if (conversationBusy(conversation)) return false;
    const prompt = conversation.draft.trim();
    if (!prompt) return false;
    const action: ChatAction = conversation.reference ? 'img2img' : 'txt2img';
    const built = buildSnapshot(conversation, action);
    if ('failure' in built) return false;
    return startFromSnapshot(conversationId, built.snapshot);
  },

  submitSnapshot: (conversationId, snapshot) => startFromSnapshot(conversationId, snapshot),

  cancelJob: async (conversationId, messageId) => {
    const conversation = historyFor(conversationId);
    const message = conversation?.messages.find((item) => item.id === messageId);
    const job = message?.job;
    if (!job || !jobIsActive(job)) return;
    const targets = job.tasks.filter((task) => task.taskId && !isTerminalStatus(task.status) && task.status !== 'cancel-requested');
    if (targets.length === 0) return;
    let disclaimer: string | undefined;
    let lastError: string | null = null;
    let accepted = false;
    for (const task of targets) {
      if (!task.taskId) continue;
      const outcome = await cancelChatTask(task.taskId);
      if (outcome.ok) {
        accepted = true;
        disclaimer = outcome.disclaimer ?? disclaimer;
        updateTask(conversationId, messageId, task.index, (current) => ({
          ...current,
          status: 'cancel-requested',
          stage: 'cancel-requested',
          error: null,
        }), { cancelNotice: disclaimer ?? null });
      } else if (outcome.error === 'not-found') {
        // The task concluded before cancellation reached it; observation settles it.
      } else {
        lastError = outcome.error ?? null;
      }
    }
    if (!accepted && lastError) {
      setJob(conversationId, messageId, (current) => ({ ...current, notice: lastError }));
    }
    persist(get());
  },

  retryJob: (conversationId, messageId) => {
    const conversation = historyFor(conversationId);
    if (!conversation || conversationBusy(conversation)) return false;
    const message = conversation.messages.find((item) => item.id === messageId);
    const job = message?.job;
    if (!job || jobIsActive(job)) return false;
    // Re-resolve the model so a retry after setup changes uses what is available now.
    const retryAction = job.request.action === 'img2img' ? 'img2img' : 'txt2img';
    const options = buildChatModelOptions(sources(), retryAction);
    const option = options.find((item) => item.connectionId === job.request.connectionId && item.model === job.request.model);
    const snapshot: ChatRequestSnapshot = {
      ...job.request,
      model: option?.model ?? job.request.model,
      modelLabel: option?.label ?? job.request.modelLabel,
      uploadDisclosure: option?.uploadDisclosure ?? job.request.uploadDisclosure,
      providerRevision: option?.providerRevision ?? job.request.providerRevision,
      credentialRevision: option?.credentialRevision ?? job.request.credentialRevision,
    };
    void dispatchJob(conversationId, snapshot);
    return true;
  },

  clearAutoSubmit: () => set({ pendingAutoSubmit: null }),

  resetForTests: () => {
    activeObservations.clear();
    set({ conversations: [], activeId: null, pendingAutoSubmit: null, hydrated: false });
  },
}));

// Model options for a given action, derived from the live capability stores.
export function currentModelOptions(action: ChatAction) {
  return buildChatModelOptions(sources(), action);
}

export { AUTO_MODEL, mapTaskStatus, effectiveChatModel };
