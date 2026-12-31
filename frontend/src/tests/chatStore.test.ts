// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  currentModelOptions,
  failureFromError,
  needsPlanReview,
  useChatStore,
} from '../stores/useChatStore';
import { useCreationSetupStore, type CreationProvider } from '../stores/useCreationSetupStore';
import { useEngineStore, type EngineInstance } from '../stores/useEngineStore';
import { ChatApiError, ChatNetworkError, buildCreativeRequest } from '../api/chatGeneration';
import { CHAT_STORAGE_KEY, parseChatState } from '../chat/persistence';
import { buildChatModelOptions, effectiveChatModel, resolveChatModel } from '../chat/capabilities';
import { assistantMarkdown, deriveJobStatus, failureText, jobIsActive, jobResults, batchLine } from '../chat/summary';
import { conversationBusy } from '../stores/useChatStore';
import { AUTO_MODEL, isTerminalStatus, titleFromPrompt, type ChatConversation, type ChatJob, type ChatModelOption, type ChatTaskState } from '../chat/types';
import type { ChatTranslator } from '../chat/summary';
import { useCanvasStore } from '../stores/useCanvasStore';
import { useCreativeStore } from '../stores/useCreativeStore';

const falProvider: CreationProvider = {
  id: 'fal',
  name: 'Fal.ai',
  is_configured: true,
  supported_models: ['flux-schnell'],
  action_models: { txt2img: ['flux-schnell'], img2img: ['flux-schnell'] },
  capabilities: ['txt2img', 'img2img'],
  upload_disclosure: 'Prompts are uploaded to Fal.ai.',
  provider_revision: 'rev-1',
  credential_revision: 3,
};

const localEngine: EngineInstance = {
  id: 'comfy-1',
  connection_id: 'comfyui-managed',
  type: 'comfyui',
  name: 'ComfyUI (local)',
  is_managed: true,
  is_builtin: true,
  status: 'running',
  capabilities: ['txt2img'],
};

const localModel = {
  id: 'm1',
  name: 'SD 1.5',
  file_path: 'D:/models/sd15.safetensors',
  category: 'checkpoint',
  is_ready: true,
  engine_compatibility: ['comfyui'],
};

function mockResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

async function settle(ms = 25): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function seedSetup(options: { cloud?: boolean; local?: boolean } = {}): void {
  useCreationSetupStore.setState({
    providers: options.cloud === false ? [] : [falProvider],
    models: options.local ? [localModel] : [],
    loading: false,
    error: null,
  });
  useEngineStore.setState({ instances: options.local ? [localEngine] : [] });
}

/** Mock backend that records submits and reports a fixed task lifecycle. */
function stubBackend(state: { status?: string; error?: string | null; outputs?: Record<string, unknown>; submitStatus?: number; submitBody?: unknown; cancelDisclaimer?: string } = {}) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined });
    if (url === '/api/v1/creative/submit') {
      if (state.submitStatus && state.submitStatus >= 400) {
        return mockResponse(state.submitStatus, state.submitBody ?? { detail: 'rejected' });
      }
      return mockResponse(202, { task_id: `task-${calls.filter((call) => call.url === '/api/v1/creative/submit').length}`, status: 'queued' });
    }
    if (url.endsWith('/events')) {
      return mockResponse(404, {});
    }
    if (url.includes('/api/v1/creative/tasks/')) {
      return mockResponse(200, {
        id: url.split('/tasks/')[1],
        status: state.status ?? 'succeeded',
        metadata: {},
        outputs: state.outputs ?? {
          success: true,
          task_id: 'task-1',
          asset_id: 'asset-1',
          image_url: '/api/v1/assets/asset-1/content',
          width: 1024,
          height: 1024,
          provenance: { model: 'flux-schnell' },
        },
        error: state.error ?? null,
      });
    }
    if (url.startsWith('/api/v1/auth/session')) return mockResponse(200, {});
    if (url.endsWith('/cancel')) {
      return mockResponse(200, { task_id: 'task', status: 'cancel-requested', engine_interrupted: false, disclaimer: state.cancelDisclaimer ?? 'Remote work may continue and incur charges.' });
    }
    if (url.endsWith('/api/v1/cloud/providers')) return mockResponse(200, []);
    if (url.endsWith('/api/v1/models')) return mockResponse(200, []);
    if (url.endsWith('/api/v1/engines/instances')) return mockResponse(200, { instances: [] });
    return mockResponse(200, []);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

const translate = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key}:${JSON.stringify(values)}` : key) as unknown as ChatTranslator;

beforeEach(() => {
  localStorage.clear();
  useChatStore.getState().resetForTests();
  seedSetup();
  window.__BERRY_SESSION__ = 'session-token';
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  delete window.__BERRY_SESSION__;
});

describe('chat store conversations', () => {
  it('creates, renames and deletes conversations with independent drafts and settings', () => {
    const store = useChatStore.getState();
    const first = store.createConversation({ title: 'Coast', draft: 'Draft A', settings: { ratio: '16:9', count: 2 } });
    store.setDraft(first, 'Draft A updated');
    const second = store.createConversation({ draft: 'Draft B' });
    store.setSettings(second, { model: 'fal_ai::flux-schnell', ratio: '9:16', count: 4 });

    const current = useChatStore.getState();
    expect(current.activeId).toBe(second);
    const a = current.conversations.find((item) => item.id === first)!;
    const b = current.conversations.find((item) => item.id === second)!;
    expect(a.draft).toBe('Draft A updated');
    expect(a.settings.ratio).toBe('16:9');
    expect(a.settings.count).toBe(2);
    expect(b.draft).toBe('Draft B');
    expect(b.settings).toEqual({ model: 'fal_ai::flux-schnell', ratio: '9:16', count: 4 });

    store.renameConversation(first, '  Renamed coast  ');
    expect(useChatStore.getState().conversations.find((item) => item.id === first)?.title).toBe('Renamed coast');
    // Blank rename is ignored.
    store.renameConversation(first, '   ');
    expect(useChatStore.getState().conversations.find((item) => item.id === first)?.title).toBe('Renamed coast');

    store.deleteConversation(second);
    const afterDelete = useChatStore.getState();
    expect(afterDelete.conversations.map((item) => item.id)).toEqual([first]);
    expect(afterDelete.activeId).toBe(first);
    store.deleteConversation(first);
    expect(useChatStore.getState().conversations).toEqual([]);
    expect(useChatStore.getState().activeId).toBeNull();
  });

  it('rejects invalid settings values instead of storing them', () => {
    const id = useChatStore.getState().createConversation();
    useChatStore.getState().setSettings(id, { ratio: '3:2' as never, count: 7 as never, model: 'x::y' });
    const settings = useChatStore.getState().conversations[0].settings;
    expect(settings.ratio).toBe('1:1');
    expect(settings.count).toBe(1);
    expect(settings.model).toBe('x::y');
  });

  it('persists conversations to cuevell.chat.v1 and restores them on hydrate', () => {
    const store = useChatStore.getState();
    const id = store.createConversation({ title: 'Persisted', draft: 'Keep me', settings: { ratio: '4:3' } });
    store.setReference(id, { assetId: 'asset-r', name: 'ref.png', previewUrl: '/api/v1/assets/asset-r/content' });
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    expect(raw).toBeTruthy();
    const saved = parseChatState(raw)!;
    expect(saved.conversations[0]).toMatchObject({ id, title: 'Persisted', draft: 'Keep me', settings: { ratio: '4:3' } });
    expect(saved.conversations[0].reference?.assetId).toBe('asset-r');

    useChatStore.getState().resetForTests();
    useChatStore.getState().hydrate();
    const restored = useChatStore.getState();
    expect(restored.activeId).toBe(id);
    expect(restored.conversations[0].draft).toBe('Keep me');
    expect(restored.conversations[0].reference?.name).toBe('ref.png');
  });

  it('drops malformed persisted records and versions', () => {
    expect(parseChatState('not json')).toBeNull();
    expect(parseChatState(JSON.stringify({ version: 2, conversations: [] }))).toBeNull();
    const parsed = parseChatState(JSON.stringify({
      version: 1,
      activeId: 'missing',
      conversations: [null, { id: '' }, { id: 'ok', title: 5, messages: [{ id: 'm', role: 'assistant', content: 'hi' }, { id: '', role: 'user' }, { id: 'x', role: 'tool' }], settings: { ratio: '3:2', count: 99 } }],
    }))!;
    expect(parsed.activeId).toBeNull();
    expect(parsed.conversations).toHaveLength(1);
    expect(parsed.conversations[0].messages).toHaveLength(1);
    expect(parsed.conversations[0].settings).toEqual({ model: AUTO_MODEL, ratio: '1:1', count: 1 });
  });

  it('hydrate is idempotent and does not overwrite state after edits', () => {
    const id = useChatStore.getState().createConversation({ title: 'Local' });
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({ version: 1, activeId: null, conversations: [] }));
    useChatStore.getState().resetForTests();
    useChatStore.getState().hydrate();
    expect(useChatStore.getState().conversations).toEqual([]);
    useChatStore.getState().hydrate();
    expect(useChatStore.getState().hydrated).toBe(true);
    useChatStore.getState().createConversation({ title: 'Second' });
    useChatStore.getState().hydrate();
    expect(useChatStore.getState().conversations.map((item) => item.title)).toEqual(['Second']);
    expect(id).toBeTruthy();
  });
});

describe('chat capabilities', () => {
  it('offers only configured providers advertising the action and running local engines', () => {
    const providers: CreationProvider[] = [
      falProvider,
      { ...falProvider, id: 'unconfigured', is_configured: false },
      { ...falProvider, id: 'txt-only', name: 'Txt', capabilities: ['txt2img'], action_models: { txt2img: ['only-txt'] } },
    ];
    const engines: EngineInstance[] = [
      localEngine,
      { ...localEngine, id: 'stopped', connection_id: 'stopped', status: 'stopped' },
      { ...localEngine, id: 'custom', connection_id: 'custom-1', type: 'custom', name: 'Custom' },
    ];
    const txtOptions = buildChatModelOptions({ providers, models: [localModel], engines }, 'txt2img');
    expect(txtOptions.map((option) => option.value)).toEqual([
      'fal_ai::flux-schnell',
      'txt-only::only-txt',
      'comfyui-managed::sd15.safetensors',
    ]);
    const imgOptions = buildChatModelOptions({ providers, models: [localModel], engines }, 'img2img');
    expect(imgOptions.map((option) => option.value)).toEqual([
      'fal_ai::flux-schnell',
      'comfyui-managed::sd15.safetensors',
    ]);
    expect(buildChatModelOptions({ providers: [], models: [], engines: [] }, 'txt2img')).toEqual([]);
    expect(buildChatModelOptions({ providers: undefined as never, models: undefined as never, engines: undefined as never }, 'txt2img')).toEqual([]);
  });

  it('resolves Auto to the first option and falls back when an explicit choice vanished', () => {
    const options: ChatModelOption[] = [
      { value: 'fal_ai::flux-schnell', connectionId: 'fal_ai', model: 'flux-schnell', label: 'Fal.ai · flux-schnell', source: 'cloud', uploadDisclosure: 'd' },
      { value: 'comfyui-managed::sd15.safetensors', connectionId: 'comfyui-managed', model: 'sd15.safetensors', label: 'Local · SD', source: 'local', uploadDisclosure: '' },
    ];
    expect(resolveChatModel(AUTO_MODEL, options)?.value).toBe('fal_ai::flux-schnell');
    expect(resolveChatModel('gone::model', options)).toBeNull();
    expect(effectiveChatModel('gone::model', options)?.value).toBe('fal_ai::flux-schnell');
    expect(effectiveChatModel('comfyui-managed::sd15.safetensors', options)?.source).toBe('local');
    expect(resolveChatModel(AUTO_MODEL, [])).toBeNull();
    expect(currentModelOptions('txt2img').map((option) => option.value)).toEqual(['fal_ai::flux-schnell']);
  });

  it('builds a documented CreativeActionRequest per action', () => {
    const option: ChatModelOption = {
      value: 'custom-1::my-model',
      connectionId: 'custom-1',
      model: 'my-model',
      label: 'Custom · my-model',
      source: 'cloud',
      uploadDisclosure: 'sent',
      providerRevision: 'p2',
      credentialRevision: 9,
    };
    const txt = buildCreativeRequest(
      { prompt: 'a cat', action: 'txt2img', ratio: '16:9', reference: { assetId: 'a1', name: 'r', previewUrl: '/x' } },
      option,
      'proj-1',
    );
    expect(txt).toEqual({
      action: 'txt2img',
      prompt: 'a cat',
      model: 'my-model',
      connection_id: 'custom-1',
      aspect_ratio: '16:9',
      project_id: 'proj-1',
      provider_revision: 'p2',
      credential_revision: 9,
    });
    const img = buildCreativeRequest(
      { prompt: 'warmer', action: 'img2img', ratio: '1:1', reference: { assetId: 'a1', name: 'r', previewUrl: '/x' } },
      { ...option, connectionId: 'fal_ai', value: 'fal_ai::m' },
      null,
    );
    expect(img).toEqual({ action: 'img2img', prompt: 'warmer', model: 'my-model', connection_id: 'fal_ai', input_image_id: 'a1' });
  });
});

describe('chat generation lifecycle', () => {
  it('submits the documented request, streams to a result, and never touches canvas stores', async () => {
    const { calls } = stubBackend();
    const id = useChatStore.getState().createConversation({ draft: 'A quiet harbor' });
    useChatStore.getState().setSettings(id, { model: AUTO_MODEL, ratio: '16:9', count: 1 });
    const started = useChatStore.getState().submitPrompt(id);
    expect(started).toBe(true);
    const conversation = useChatStore.getState().conversations[0];
    expect(conversation.title).toBe(titleFromPrompt('A quiet harbor'));
    expect(conversation.draft).toBe('');
    expect(conversation.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    const assistant = conversation.messages[1];
    expect(assistant.job?.request).toMatchObject({
      prompt: 'A quiet harbor', action: 'txt2img', connectionId: 'fal_ai', model: 'flux-schnell', remote: true, ratio: '16:9', count: 1,
    });
    await settle();
    const submit = calls.find((call) => call.url === '/api/v1/creative/submit')!;
    expect(submit.method).toBe('POST');
    expect(JSON.parse(submit.body!)).toMatchObject({
      action: 'txt2img', prompt: 'A quiet harbor', model: 'flux-schnell', connection_id: 'fal_ai', aspect_ratio: '16:9',
    });
    expect(submit.body).not.toContain('input_image_id');
    const settled = useChatStore.getState().conversations[0].messages[1].job!;
    expect(settled.status).toBe('succeeded');
    expect(settled.pending).toBe(false);
    expect(jobResults(settled)[0]).toMatchObject({ assetId: 'asset-1', imageUrl: '/api/v1/assets/asset-1/content', width: 1024 });
    expect(assistantMarkdown(settled, translate)).toContain('ui_chat_text_ready_one');
    expect(conversationBusy(useChatStore.getState().conversations[0])).toBe(false);
    // Results are owned by the conversation; the Canvas stores stay untouched.
    expect(useCanvasStore.getState().nodes).toEqual([]);
    expect(useCreativeStore.getState().activeTaskId).toBeNull();
  });

  it('sends one task per requested image and reports a batch through the plan gate', async () => {
    const { calls } = stubBackend();
    const id = useChatStore.getState().createConversation({ draft: 'Three moods', settings: { count: 4 } });
    const snapshot = useChatStore.getState().previewRequest(id)!;
    expect(needsPlanReview(snapshot)).toBe(true);
    expect(snapshot.count).toBe(4);
    // Preview does not dispatch.
    expect(calls.filter((call) => call.url === '/api/v1/creative/submit')).toHaveLength(0);
    useChatStore.getState().submitSnapshot(id, snapshot);
    await settle();
    const submits = calls.filter((call) => call.url === '/api/v1/creative/submit');
    expect(submits).toHaveLength(4);
    const job = useChatStore.getState().conversations[0].messages[1].job!;
    expect(job.tasks).toHaveLength(4);
    expect(job.status).toBe('succeeded');
    expect(jobResults(job)).toHaveLength(4);
    expect(batchLine(job.request, 4)).toBe('Fal.ai · flux-schnell · 4 images · 1:1');
  });

  it('requires no plan for a single local request', () => {
    seedSetup({ cloud: false, local: true });
    const id = useChatStore.getState().createConversation({ draft: 'Local sketch', settings: { model: AUTO_MODEL } });
    const snapshot = useChatStore.getState().previewRequest(id)!;
    expect(snapshot).toMatchObject({ connectionId: 'comfyui-managed', model: 'sd15.safetensors', source: 'local', remote: false, count: 1 });
    expect(needsPlanReview(snapshot)).toBe(false);
  });

  it('uses img2img with the explicit reference as input_image_id', async () => {
    const { calls } = stubBackend();
    seedSetup({ cloud: true, local: false });
    const id = useChatStore.getState().createConversation({ draft: 'Make it warmer', reference: { assetId: 'asset-ref', name: 'ref.png', previewUrl: '/api/v1/assets/asset-ref/content' } });
    const snapshot = useChatStore.getState().previewRequest(id)!;
    expect(snapshot.action).toBe('img2img');
    useChatStore.getState().submitPrompt(id);
    await settle();
    const submit = calls.find((call) => call.url === '/api/v1/creative/submit')!;
    expect(JSON.parse(submit.body!)).toMatchObject({ action: 'img2img', input_image_id: 'asset-ref', prompt: 'Make it warmer' });
    expect(useChatStore.getState().conversations[0].messages[0].references?.[0].assetId).toBe('asset-ref');
    expect(useChatStore.getState().conversations[0].reference).toBeNull();
  });

  it('maps a queue-full 503 to a failure for the rejected and unsubmitted images', async () => {
    const { calls } = stubBackend({ submitStatus: 503, submitBody: { detail: 'Queue is full' } });
    const id = useChatStore.getState().createConversation({ draft: 'Busy', settings: { count: 2 } });
    useChatStore.getState().submitSnapshot(id, useChatStore.getState().previewRequest(id)!);
    await settle();
    expect(calls.filter((call) => call.url === '/api/v1/creative/submit')).toHaveLength(1);
    const job = useChatStore.getState().conversations[0].messages[1].job!;
    expect(job.status).toBe('failed');
    expect(job.tasks.every((task) => task.status === 'failed' && task.error?.code === 'queue-full')).toBe(true);
    const text = assistantMarkdown(job, translate);
    expect(text).toContain('ui_chat_text_failed');
    expect(text).toContain('ui_chat_error_queue_full');
  });

  it('classifies network, conflict and HTTP errors', () => {
    expect(failureFromError(new ChatApiError(503, 'full')).code).toBe('queue-full');
    expect(failureFromError(new ChatApiError(409, 'stale target')).code).toBe('conflict');
    expect(failureFromError(new ChatApiError(500, null))).toEqual({ code: 'http', status: 500, detail: undefined });
    expect(failureFromError(new ChatNetworkError('offline'))).toEqual({ code: 'network', detail: 'offline' });
    expect(failureText({ code: 'interrupted', detail: 'lost' }, translate)).toContain('ui_chat_error_interrupted');
    expect(failureText(null, translate)).toBe('ui_chat_error_unknown');
  });

  it('reports a failed task honestly and offers retry through the same request', async () => {
    const { calls } = stubBackend({ status: 'failed', error: 'VRAM exhausted', outputs: {} });
    const id = useChatStore.getState().createConversation({ draft: 'Fails' });
    useChatStore.getState().submitPrompt(id);
    await settle();
    let job = useChatStore.getState().conversations[0].messages[1].job!;
    expect(job.status).toBe('failed');
    expect(job.tasks[0].error).toMatchObject({ code: 'task', detail: 'VRAM exhausted', taskStatus: 'failed' });
    expect(assistantMarkdown(job, translate)).toContain('ui_chat_text_failed');

    const messageId = useChatStore.getState().conversations[0].messages[1].id;
    const retried = useChatStore.getState().retryJob(id, messageId);
    expect(retried).toBe(true);
    await settle();
    expect(calls.filter((call) => call.url === '/api/v1/creative/submit')).toHaveLength(2);
    const messages = useChatStore.getState().conversations[0].messages;
    expect(messages).toHaveLength(3);
    job = messages[2].job!;
    expect(job.request.prompt).toBe('Fails');
    // The original failure remains visible in the transcript.
    expect(messages[1].job?.status).toBe('failed');
  });

  it('reports partial success when one image of a batch fails', async () => {
    let submitCount = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/v1/creative/submit') {
        submitCount += 1;
        return mockResponse(202, { task_id: `t-${submitCount}`, status: 'queued' });
      }
      if (url.endsWith('/events')) return mockResponse(404, {});
      if (url.includes('/api/v1/creative/tasks/')) {
        const isSecond = url.includes('t-2');
        return mockResponse(200, isSecond
          ? { id: 't-2', status: 'failed', metadata: {}, outputs: {}, error: 'nsfw filter' }
          : { id: 't-1', status: 'succeeded', metadata: {}, outputs: { success: true, asset_id: 'a1', image_url: '/api/v1/assets/a1/content' } });
      }
      if (url === '/api/v1/auth/session') return mockResponse(200, {});
      return mockResponse(200, []);
    });
    vi.stubGlobal('fetch', fetchMock);
    const id = useChatStore.getState().createConversation({ draft: 'Two', settings: { count: 2 } });
    useChatStore.getState().submitSnapshot(id, useChatStore.getState().previewRequest(id)!);
    await settle();
    const job = useChatStore.getState().conversations[0].messages[1].job!;
    expect(job.status).toBe('partial');
    expect(jobResults(job)).toHaveLength(1);
    const text = assistantMarkdown(job, translate);
    expect(text).toContain('ui_chat_text_partial');
    expect(text).toContain('"index":2');
    expect(text).toContain('nsfw filter');
  });

  it('requests cancellation, surfaces the disclaimer, and settles as cancelled', async () => {
    const state = { status: 'running', outputs: {} as Record<string, unknown> };
    const { calls } = stubBackend({ status: 'running', outputs: {} });
    // Replace the task status mock so it changes after cancel is requested.
    const original = globalThis.fetch as ReturnType<typeof vi.fn>;
    original.mockImplementation(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined });
      if (url === '/api/v1/creative/submit') return mockResponse(202, { task_id: 'task-c', status: 'queued' });
      if (url.endsWith('/events')) return mockResponse(404, {});
      if (url.includes('/api/v1/creative/tasks/')) return mockResponse(200, { id: 'task-c', status: state.status, metadata: {}, outputs: {} });
      if (url.endsWith('/cancel')) { state.status = 'cancelled'; return mockResponse(200, { task_id: 'task-c', status: 'cancel-requested', disclaimer: 'Remote work may still finish.' }); }
      if (url === '/api/v1/auth/session') return mockResponse(200, {});
      return mockResponse(200, []);
    });
    const id = useChatStore.getState().createConversation({ draft: 'Cancel me' });
    useChatStore.getState().submitPrompt(id);
    await settle();
    const messageId = useChatStore.getState().conversations[0].messages[1].id;
    let job = useChatStore.getState().conversations[0].messages[1].job!;
    expect(jobIsActive(job)).toBe(true);
    // Cancel before the next poll settles (the poll interval is 1s).
    await useChatStore.getState().cancelJob(id, messageId);
    expect(calls.some((call) => call.url === '/api/v1/tasks/task-c/cancel' && call.method === 'POST')).toBe(true);
    job = useChatStore.getState().conversations[0].messages[1].job!;
    expect(job.tasks[0].status).toBe('cancel-requested');
    expect(job.cancelNotice).toBe('Remote work may still finish.');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await settle();
    job = useChatStore.getState().conversations[0].messages[1].job!;
    expect(job.status).toBe('cancelled');
    expect(assistantMarkdown(job, translate)).toContain('ui_chat_text_cancelled');
  }, 10000);

  it('rejects a second submit while a job is active', async () => {
    const { calls } = stubBackend({ status: 'running', outputs: {} });
    const id = useChatStore.getState().createConversation({ draft: 'First' });
    expect(useChatStore.getState().submitPrompt(id)).toBe(true);
    useChatStore.getState().setDraft(id, 'Second');
    expect(useChatStore.getState().submitPrompt(id)).toBe(false);
    await settle();
    expect(calls.filter((call) => call.url === '/api/v1/creative/submit')).toHaveLength(1);
    expect(useChatStore.getState().conversations[0].draft).toBe('Second');
  });
});

describe('chat reconciliation and summaries', () => {
  it('reconciles submitted pending tasks by observation and interrupts unsubmitted ones without resubmitting', async () => {
    const { calls } = stubBackend({ status: 'succeeded', outputs: { success: true, asset_id: 'asset-r', image_url: '/api/v1/assets/asset-r/content' } });
    const pendingTask: ChatTaskState = { index: 0, taskId: 'task-pending', status: 'running' };
    const unsubmitted: ChatTaskState = { index: 1, taskId: null, status: 'queued' };
    const job: ChatJob = {
      id: 'job-1',
      status: 'running',
      stage: 'running',
      request: { prompt: 'Left open', action: 'txt2img', connectionId: 'fal_ai', model: 'flux-schnell', modelLabel: 'Fal.ai · flux-schnell', source: 'cloud', ratio: '1:1', count: 2, reference: null, remote: true, uploadDisclosure: 'd' },
      tasks: [pendingTask, unsubmitted],
      pending: true,
    };
    const conversation: ChatConversation = {
      id: 'conv-open', title: 'Open', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      draft: '', draftNotice: null,
      settings: { model: AUTO_MODEL, ratio: '1:1', count: 2 }, reference: null,
      messages: [{ id: 'msg-a', role: 'assistant', content: '', createdAt: new Date().toISOString(), job }],
    };
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({ version: 1, activeId: 'conv-open', conversations: [conversation] }));
    useChatStore.getState().hydrate();
    // A saved pending job is always reconciled on load.
    expect(useChatStore.getState().conversations[0].messages[0].job?.pending).toBe(true);
    useChatStore.getState().reconcile();
    await settle();
    const settled = useChatStore.getState().conversations[0].messages[0].job!;
    expect(calls.some((call) => call.url === '/api/v1/creative/submit')).toBe(false);
    expect(settled.tasks[0].status).toBe('succeeded');
    expect(settled.tasks[0].result?.assetId).toBe('asset-r');
    expect(settled.tasks[1].status).toBe('interrupted');
    expect(settled.tasks[1].error?.code).toBe('interrupted');
    expect(settled.status).toBe('partial');
    expect(settled.pending).toBe(false);
  });

  it('interrupts a job whose tasks were never submitted on reload', () => {
    const job: ChatJob = {
      id: 'job-2', status: 'submitting', stage: '',
      request: { prompt: 'Never sent', action: 'txt2img', connectionId: 'fal_ai', model: 'm', modelLabel: 'M', source: 'cloud', ratio: '1:1', count: 1, reference: null, remote: true, uploadDisclosure: '' },
      tasks: [{ index: 0, taskId: null, status: 'queued' }], pending: true,
    };
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({
      version: 1, activeId: 'c', conversations: [{
        id: 'c', title: 'T', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), draft: '', settings: { model: AUTO_MODEL, ratio: '1:1', count: 1 },
        messages: [{ id: 'm', role: 'assistant', content: '', createdAt: new Date().toISOString(), job }],
      }],
    }));
    useChatStore.getState().hydrate();
    useChatStore.getState().reconcile();
    const settled = useChatStore.getState().conversations[0].messages[0].job!;
    expect(settled.status).toBe('interrupted');
    expect(settled.tasks[0].status).toBe('interrupted');
    expect(settled.pending).toBe(false);
    expect(assistantMarkdown(settled, translate)).toContain('ui_chat_text_interrupted');
  });

  it('derives job status and terminal flags', () => {
    const task = (status: ChatTaskState['status'], index = 0): ChatTaskState => ({ index, taskId: `t${index}`, status });
    expect(deriveJobStatus([task('succeeded'), task('cached', 1)])).toBe('succeeded');
    expect(deriveJobStatus([task('succeeded'), task('failed', 1)])).toBe('partial');
    expect(deriveJobStatus([task('cancelled'), task('cancelled', 1)])).toBe('cancelled');
    expect(deriveJobStatus([task('interrupted')])).toBe('interrupted');
    expect(deriveJobStatus([task('outcome-unknown')])).toBe('interrupted');
    expect(deriveJobStatus([task('failed')])).toBe('failed');
    expect(deriveJobStatus([task('running'), task('succeeded', 1)])).toBe('running');
    expect(deriveJobStatus([{ index: 0, taskId: null, status: 'queued' }])).toBe('submitting');
    expect(isTerminalStatus('succeeded')).toBe(true);
    expect(isTerminalStatus('running')).toBe(false);
  });
});
