// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatView, resolveHandoffModel } from '../components/chat/ChatView';
import { ChatSidebar } from '../components/chat/ChatSidebar';
import { useChatStore } from '../stores/useChatStore';
import { useCreationSetupStore, type CreationProvider } from '../stores/useCreationSetupStore';
import { useCreationsPreference, CREATIONS_STORAGE_KEY } from '../stores/useCreationsPreference';
import { useEngineStore, type EngineInstance } from '../stores/useEngineStore';
import { useProjectStore } from '../stores/useProjectStore';
import { useTabStore } from '../stores/useTabStore';
import { useNavigationStore } from '../stores/useNavigationStore';
import { useAgentStore } from '../stores/useAgentStore';
import { useWorkspaceStore } from '../components/home/workspaceData';
import { HomeComposer } from '../components/home/HomeComposer';
import { resetRouteForTests } from '../router/router';
import { CHAT_STORAGE_KEY } from '../chat/persistence';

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
  id: 'comfy-1', connection_id: 'comfyui-managed', type: 'comfyui', name: 'ComfyUI (local)',
  is_managed: true, is_builtin: true, status: 'running', capabilities: ['txt2img'],
};

const localModel = {
  id: 'm1', name: 'SD 1.5', file_path: 'D:/models/sd15.safetensors', category: 'checkpoint',
  is_ready: true, engine_compatibility: ['comfyui'],
};

function ok(body: unknown, status = 200) {
  return { ok: status < 300, status, json: async () => body } as Response;
}

interface BackendOptions {
  taskStatus?: 'running' | 'succeeded' | 'failed' | 'cancelled';
  outputs?: Record<string, unknown>;
  uploadStatus?: number;
  assets?: unknown[];
  submitStatus?: number;
}

function stubBackend(options: BackendOptions = {}) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  let submitCount = 0;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });
    if (url === '/api/v1/creative/submit') {
      if (options.submitStatus && options.submitStatus >= 400) return ok({ detail: 'Queue is full' }, options.submitStatus);
      submitCount += 1;
      return ok({ task_id: `task-${submitCount}`, status: 'queued' }, 202);
    }
    if (url.endsWith('/events')) return ok({}, 404);
    if (url.includes('/api/v1/creative/tasks/')) {
      return ok({
        id: url.split('/tasks/')[1],
        status: options.taskStatus ?? 'succeeded',
        metadata: {},
        outputs: options.outputs ?? {
          success: true, task_id: 'task-1', asset_id: 'asset-new',
          image_url: '/api/v1/assets/asset-new/content', width: 1024, height: 576,
          provenance: { model: 'flux-schnell' },
        },
      });
    }
    if (url.includes('/api/v1/tasks/') && url.endsWith('/cancel')) {
      return ok({ task_id: 'task-1', status: 'cancel-requested', engine_interrupted: false, disclaimer: 'Remote work may continue.' });
    }
    if (url === '/api/v1/creative/upload') {
      if (options.uploadStatus && options.uploadStatus >= 400) return ok({ detail: 'Too large' }, options.uploadStatus);
      return ok({ id: 'asset-upload', filename: 'upload.png', width: 800, height: 600 }, 201);
    }
    if (url.startsWith('/api/v1/assets')) return ok(options.assets ?? []);
    if (url === '/api/v1/auth/session') return ok({});
    return ok([]);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  window.dispatchEvent(new Event('resize'));
}

beforeEach(() => {
  localStorage.clear();
  resetRouteForTests('');
  window.history.replaceState(null, '', '/#/chat');
  Element.prototype.scrollTo = Element.prototype.scrollTo ?? (() => undefined);
  setViewport(1440);
  useChatStore.getState().resetForTests();
  useCreationsPreference.getState().resetForTests();
  useCreationSetupStore.setState({ providers: [falProvider], models: [], loading: false, error: null });
  useEngineStore.setState({ instances: [], isLoading: false, hasLoaded: true, error: null });
  useProjectStore.setState({ projects: [], currentProject: null, isDirty: false });
  useTabStore.setState({ tabs: [], activeTabId: 'home', closed: [] });
  useNavigationStore.setState({ activeView: 'chat', viewHistory: ['chat'] });
  useAgentStore.setState({ conversations: {} } as never);
  useWorkspaceStore.setState({ projects: [], tasks: [], loading: false, projectsError: null, tasksError: null, loadedAt: null });
  window.__BERRY_SESSION__ = 'session-token';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete window.__BERRY_SESSION__;
});

describe('ChatView layout and sidebar', () => {
  it('shows the start state, sidebar history and the closed Creations panel by default', () => {
    stubBackend();
    const { container } = render(<ChatView />);
    expect(screen.getByRole('complementary', { name: 'Chat history' })).toBeTruthy();
    expect(screen.getByText('Start with an idea.')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Creative brief' })).toBeTruthy();
    expect(useChatStore.getState().conversations[0].session).toBe(false);
    // Creations starts closed and never opens by itself.
    expect(screen.queryByRole('complementary', { name: 'Creations' })).toBeNull();
    expect(container.querySelector('aside')).toBeTruthy();
  });

  it('creates, renames, deletes and searches conversations in the sidebar', async () => {
    stubBackend();
    useChatStore.getState().hydrate();
    const alpha = useChatStore.getState().createConversation({ title: 'Alpha harbor', draft: 'Calm water' });
    useChatStore.getState().createConversation({ title: 'Beta mountain' });
    render(<ChatView />);

    // Search filters by title and by message text.
    const search = screen.getByRole('searchbox', { name: 'Search conversations' });
    fireEvent.change(search, { target: { value: 'mountain' } });
    expect(screen.getAllByText('Beta mountain').length).toBeGreaterThan(0);
    expect(screen.queryByText('Alpha harbor')).toBeNull();
    fireEvent.change(search, { target: { value: 'nothing-matches' } });
    expect(screen.getByText('No conversations match “nothing-matches”.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByText('Alpha harbor')).toBeTruthy();

    // Actions menu → Rename.
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Alpha harbor' }));
    const menu = screen.getByRole('menu', { name: 'Actions for Alpha harbor' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Rename' }));
    const dialog = screen.getByRole('dialog');
    const input = within(dialog).getByRole('textbox', { name: 'Conversation name' });
    fireEvent.change(input, { target: { value: 'Renamed coast' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save name' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useChatStore.getState().conversations.find((item) => item.id === alpha)?.title).toBe('Renamed coast');
    expect(screen.getByRole('status').textContent).toContain('Conversation renamed.');

    // Actions menu → Delete (confirmation alertdialog).
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Renamed coast' }));
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Delete' }));
    const confirm = screen.getByRole('alertdialog');
    expect(confirm.textContent).toContain('Delete “Renamed coast” from this device?');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Keep conversation' }));
    expect(useChatStore.getState().conversations).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Renamed coast' }));
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete conversation' }));
    expect(useChatStore.getState().conversations.map((item) => item.id)).not.toContain(alpha);
  });

  it('shows the empty history message and new chat button', () => {
    render(<ChatSidebar conversations={[]} activeId={null} overlay={false} onNew={vi.fn()} onSelect={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText('No conversations yet.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New Chat' })).toBeTruthy();
  });

  it('turns the history into a closed overlay drawer on narrow windows and opens it explicitly', () => {
    stubBackend();
    setViewport(820);
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Narrow thread', draft: 'Hi' });
    const { container } = render(<ChatView />);
    expect(screen.queryByRole('complementary', { name: 'Chat history' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle conversation history' }));
    const aside = screen.getByRole('complementary', { name: 'Chat history' });
    expect(aside.className).toContain('absolute');
    expect(container.textContent).toContain('Sessions and Chat history');
    // Choosing a conversation closes the drawer again.
    fireEvent.click(within(aside).getAllByRole('button', { name: /Narrow thread/ })[0]);
    expect(screen.queryByRole('complementary', { name: 'Chat history' })).toBeNull();
  });

  it('opens Creations only when the user toggles it and remembers the desktop preference', async () => {
    stubBackend();
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Panel test', draft: 'A harbor' });
    render(<ChatView />);
    const toggle = screen.getByRole('button', { name: 'Creations · 0' });
    fireEvent.click(toggle);
    expect(screen.getByRole('complementary', { name: 'Creations' })).toBeTruthy();
    expect(localStorage.getItem(CREATIONS_STORAGE_KEY)).toBe('true');
    expect(screen.getByRole('button', { name: 'Creations · 0' }).getAttribute('aria-pressed')).toBe('true');
    // Generate a result: the panel must not open/close by itself.
    fireEvent.click(screen.getByRole('button', { name: 'Close Creations' }));
    expect(localStorage.getItem(CREATIONS_STORAGE_KEY)).toBe('false');
    fireEvent.change(screen.getByRole('textbox', { name: 'Creative brief' }), { target: { value: 'A harbor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    // Remote request opens the plan review dialog (not a generation yet).
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Creation 01' })).toBeTruthy());
    expect(screen.queryByRole('complementary', { name: 'Creations' })).toBeNull();
    // The header count reflects the new result.
    expect(screen.getByRole('button', { name: 'Creations · 1' })).toBeTruthy();
  });

  it('restores a remembered desktop Creations preference on reload but keeps drawers closed when narrow', () => {
    stubBackend();
    localStorage.setItem(CREATIONS_STORAGE_KEY, 'true');
    useCreationsPreference.setState({ desktopOpen: true, open: true });
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Remembered', draft: '' });
    setViewport(1440);
    const wide = render(<ChatView />);
    expect(screen.getByRole('complementary', { name: 'Creations' })).toBeTruthy();
    wide.unmount();
    useCreationsPreference.setState({ desktopOpen: false, open: false });
    setViewport(1024);
    render(<ChatView />);
    expect(screen.queryByRole('complementary', { name: 'Creations' })).toBeNull();
  });

  it('renders the Creations drawer as an overlay under 1150px', () => {
    stubBackend();
    setViewport(1024);
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Drawer', draft: '' });
    render(<ChatView />);
    fireEvent.click(screen.getByRole('button', { name: 'Creations · 0' }));
    const panel = screen.getByRole('complementary', { name: 'Creations' });
    expect(panel.className).toContain('absolute');
    expect(localStorage.getItem(CREATIONS_STORAGE_KEY)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close Creations' }));
    expect(screen.queryByRole('complementary', { name: 'Creations' })).toBeNull();
  });

  it('resolves Home handoff model values against the available options', () => {
    const options = [
      { value: 'fal_ai::flux-schnell', connectionId: 'fal_ai', model: 'flux-schnell', label: 'Fal.ai · flux-schnell', source: 'cloud' as const, uploadDisclosure: '' },
      { value: 'local::sd15.safetensors', connectionId: 'local', model: 'sd15.safetensors', label: 'Local · SD', source: 'local' as const, uploadDisclosure: '' },
    ];
    expect(resolveHandoffModel('', options)).toBe('auto');
    expect(resolveHandoffModel('fal_ai::flux-schnell', options)).toBe('fal_ai::flux-schnell');
    expect(resolveHandoffModel('local::sd15.safetensors', options)).toBe('local::sd15.safetensors');
    expect(resolveHandoffModel('local::other.safetensors', options)).toBe('auto');
    expect(resolveHandoffModel('gone::model', options)).toBe('auto');
  });
});

describe('ChatView composition flow', () => {
  it('submits a prompt, shows the result and data line, and keeps results inside the conversation', async () => {
    const { calls } = stubBackend();
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Harbor', draft: '' });
    render(<ChatView />);
    const textarea = screen.getByRole('textbox', { name: 'Creative brief' });
    fireEvent.change(textarea, { target: { value: 'A quiet harbor at dawn' } });
    expect(screen.getByRole('button', { name: 'Generate' }).hasAttribute('disabled')).toBe(false);
    fireEvent.keyDown(textarea, { key: 'Enter' });
    // A remote provider request is confirmed through the plan review dialog first.
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Review remote generation');
    expect(calls.filter((call) => call.url === '/api/v1/creative/submit')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Creation 01' })).toBeTruthy());
    expect(screen.getAllByText('A quiet harbor at dawn').length).toBeGreaterThan(0);
    expect(screen.getByText('Your image is ready. Select it to refine, vary or use it as a reference.')).toBeTruthy();
    expect(screen.getByText('Fal.ai · flux-schnell · 1 image · 1:1')).toBeTruthy();
    const submit = calls.find((call) => call.url === '/api/v1/creative/submit')!;
    expect(JSON.parse(submit.body!)).toMatchObject({ action: 'txt2img', prompt: 'A quiet harbor at dawn', model: 'flux-schnell', connection_id: 'fal_ai' });
    // Actions are available on the finished result.
    const actions = screen.getByRole('group', { name: 'Result actions' });
    for (const label of ['Edit', 'Variation', 'Reference', 'Download', 'Copy']) {
      expect(within(actions).getByRole('button', { name: label })).toBeTruthy();
    }
  });

  it('shows the honest no-model state with a Settings link and disables generation', () => {
    stubBackend();
    useCreationSetupStore.setState({ providers: [], models: [], loading: false, error: null });
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'No model', draft: 'A harbor' });
    render(<ChatView />);
    expect(screen.getByText('No image model is available. Set up a cloud provider or start a local engine with a validated model in Settings.')).toBeTruthy();
    const send = screen.getByRole('button', { name: 'Generate' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(screen.getByLabelText('Model').hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
    expect(window.location.hash).toContain('settings');
  });

  it('dispatches a single local request without a plan dialog', async () => {
    const { calls } = stubBackend();
    useCreationSetupStore.setState({ providers: [], models: [localModel], loading: false, error: null });
    useEngineStore.setState({ instances: [localEngine], isLoading: false, hasLoaded: true, error: null });
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Local', draft: '' });
    render(<ChatView />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Creative brief' }), { target: { value: 'Sketch a lighthouse' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Creation 01' })).toBeTruthy());
    const submit = calls.find((call) => call.url === '/api/v1/creative/submit')!;
    expect(JSON.parse(submit.body!)).toMatchObject({ action: 'txt2img', connection_id: 'comfyui-managed', model: 'sd15.safetensors' });
  });

  it('supports drag-and-drop reference upload, replacement notice and reference chip removal', async () => {
    stubBackend();
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Refs', draft: '' });
    render(<ChatView />);
    const form = screen.getByRole('form', { name: 'Creative brief' });
    const image = new File(['x'], 'photo.png', { type: 'image/png' });
    fireEvent.drop(form, { dataTransfer: { files: [image] } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove reference upload.png' })).toBeTruthy());
    // The composer placeholder switches to the reference wording.
    expect(screen.getByRole('textbox', { name: 'Creative brief' }).getAttribute('placeholder')).toBe('Describe how to change the reference…');
    // Applying a different reference replaces the single supported one with a notice.
    act(() => { useChatStore.getState().setReference(useChatStore.getState().conversations[0].id, { assetId: 'asset-upload-2', name: 'other.png', previewUrl: '/api/v1/assets/asset-upload-2/content' }); });
    // The reference chip shows the current reference and can be removed.
    expect(screen.getByRole('button', { name: 'Remove reference other.png' })).toBeTruthy();
    expect(useChatStore.getState().conversations[0].reference?.assetId).toBe('asset-upload-2');
    fireEvent.click(screen.getByRole('button', { name: 'Remove reference other.png' }));
    expect(useChatStore.getState().conversations[0].reference).toBeNull();
  });

  it('rejects non-image drops with an honest notice', () => {
    stubBackend();
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Refs', draft: '' });
    render(<ChatView />);
    const form = screen.getByRole('form', { name: 'Creative brief' });
    fireEvent.drop(form, { dataTransfer: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } });
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('Only image files can be attached as references.'))).toBe(true);
  });

  it('reports an upload failure without inventing a reference', async () => {
    stubBackend({ uploadStatus: 413 });
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Refs', draft: '' });
    render(<ChatView />);
    const form = screen.getByRole('form', { name: 'Creative brief' });
    fireEvent.drop(form, { dataTransfer: { files: [new File(['x'], 'big.png', { type: 'image/png' })] } });
    await waitFor(() => expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('Could not upload big.png'))).toBe(true));
    expect(useChatStore.getState().conversations[0].reference).toBeNull();
  });

  it('runs a batch from the plan dialog and shows numbered results', async () => {
    const { calls } = stubBackend();
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Batch', draft: '' });
    render(<ChatView />);
    fireEvent.change(screen.getByLabelText('Count'), { target: { value: '2' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Creative brief' }), { target: { value: 'Two moods' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Review batch generation');
    expect(dialog.textContent).toContain('2 images');
    expect(dialog.textContent).toContain('Unavailable · no quote contract for this provider; no price is estimated here.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Creation 02' })).toBeTruthy());
    expect(calls.filter((call) => call.url === '/api/v1/creative/submit')).toHaveLength(2);
    expect(screen.getByRole('list', { name: '2 images' })).toBeTruthy();
    expect(screen.getByText('Ready · 2 images. Select one to refine, vary or use it as a reference.')).toBeTruthy();
    expect(screen.getByText('Fal.ai · flux-schnell · 2 images · 1:1')).toBeTruthy();
  });

  it('revising the plan sends nothing and keeps the draft', () => {
    const { calls } = stubBackend();
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Revise', draft: '' });
    render(<ChatView />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Creative brief' }), { target: { value: 'Hold on' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Revise plan' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.some((call) => call.url === '/api/v1/creative/submit')).toBe(false);
    expect(useChatStore.getState().conversations[0].draft).toBe('Hold on');
    expect(useChatStore.getState().conversations[0].messages).toHaveLength(0);
  });

  it('shows a live execution state with cancel and cancels via the documented endpoint', async () => {
    stubBackend({ taskStatus: 'running', outputs: {} });
    useCreationSetupStore.setState({ providers: [], models: [localModel], loading: false, error: null });
    useEngineStore.setState({ instances: [localEngine], isLoading: false, hasLoaded: true, error: null });
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Running', draft: '' });
    render(<ChatView />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Creative brief' }), { target: { value: 'Long job' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    await waitFor(() => expect(screen.getByText('Image 1 of 1')).toBeTruthy());
    expect(screen.getAllByText('Generating…').length).toBeGreaterThan(0);
    // The composer swaps send for a stop button while busy.
    expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel generation' })); });
    await waitFor(() => expect(screen.getByText('Cancellation requested · awaiting outcome')).toBeTruthy());
    const job = useChatStore.getState().conversations[0].messages[1].job!;
    expect(job.cancelNotice).toBe('Remote work may continue.');
  });

  it('shows a failed generation with its reason and a retry action', async () => {
    stubBackend({ taskStatus: 'failed', outputs: {} });
    useCreationSetupStore.setState({ providers: [], models: [localModel], loading: false, error: null });
    useEngineStore.setState({ instances: [localEngine], isLoading: false, hasLoaded: true, error: null });
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Fail', draft: '' });
    render(<ChatView />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Creative brief' }), { target: { value: 'Do something' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    await waitFor(() => expect(screen.getByText('Generation did not produce an image.')).toBeTruthy());
    expect(screen.getByText('Image 1 · Failed')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Result actions' })).getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('queues a Home composer brief into a new Chat conversation and starts it once', async () => {
    const { calls } = stubBackend();
    useCreationSetupStore.setState({ providers: [falProvider], models: [], loading: false, error: null });
    useTabStore.getState().openTab('home', { id: 'home:1', title: 'Home' });
    render(<HomeComposer />);
    const textarea = screen.getByRole('textbox', { name: 'Creative brief' });
    fireEvent.change(textarea, { target: { value: 'Sunlit courtyard with plaster arch' } });
    fireEvent.change(screen.getByLabelText('Aspect ratio'), { target: { value: '3:2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send brief to Chat' }));
    const state = useChatStore.getState();
    expect(state.conversations).toHaveLength(1);
    expect(state.conversations[0]).toMatchObject({ title: 'Sunlit courtyard with plaster arch', draft: 'Sunlit courtyard with plaster arch' });
    expect(state.conversations[0].settings.ratio).toBe('1:1');
    expect(state.conversations[0].draftNotice).toBe('Aspect ratio 3:2 from Home is not supported; using 1:1.');
    expect(state.pendingAutoSubmit).toBe(state.conversations[0].id);
    expect(useTabStore.getState().tabs.some((tab) => tab.route === 'chat' && tab.title === 'Sunlit courtyard with plaster arch')).toBe(true);
    // Render the Chat view that receives the handoff: the remote request waits for plan review.
    cleanup();
    render(<ChatView />);
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain('Review remote generation'));
    expect(useChatStore.getState().pendingAutoSubmit).toBeNull();
    expect(calls.some((call) => call.url === '/api/v1/creative/submit')).toBe(false);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Generate' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Creation 01' })).toBeTruthy());
    expect(calls.filter((call) => call.url === '/api/v1/creative/submit')).toHaveLength(1);
    // The Home 3:2 ratio is not supported and is mapped with a visible notice.
    expect(useChatStore.getState().conversations[0].settings.ratio).toBe('1:1');
  });

  it('maps a Home local:: model choice onto the running local engine and normalizes a stale explicit model to Auto', async () => {
    stubBackend();
    useCreationSetupStore.setState({ providers: [], models: [localModel], loading: false, error: null });
    useEngineStore.setState({ instances: [localEngine], isLoading: false, hasLoaded: true, error: null });
    const id = useChatStore.getState().createConversation({
      title: 'Local handoff', draft: 'Sketch a lighthouse', settings: { model: 'local::sd15.safetensors' }, autoSubmit: true,
    });
    render(<ChatView />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Creation 01' })).toBeTruthy());
    expect(useChatStore.getState().conversations.find((item) => item.id === id)?.messages[1].job?.request).toMatchObject({
      connectionId: 'comfyui-managed', model: 'sd15.safetensors', source: 'local',
    });
    cleanup();
    // Re-seed capabilities: the first render's refresh overwrote stores from the mock.
    useCreationSetupStore.setState({ providers: [], models: [localModel], loading: false, error: null });
    useEngineStore.setState({ instances: [localEngine], isLoading: false, hasLoaded: true, error: null });
    // A stale explicit model has no matching option: it falls back to Auto with a notice.
    const stale = useChatStore.getState().createConversation({
      title: 'Stale handoff', draft: 'Another sketch', settings: { model: 'gone::model' }, autoSubmit: true,
    });
    stubBackend();
    render(<ChatView />);
    await waitFor(() => expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('The selection from Home is not available now'))).toBe(true));
    expect(useChatStore.getState().conversations.find((item) => item.id === stale)?.settings.model).toBe('auto');
  });

    it('shows the interrupted state and never resubmits after reload', async () => {
    const { calls } = stubBackend();
    const job = {
      id: 'job-left', status: 'running', stage: 'running',
      request: { prompt: 'Interrupted work', action: 'txt2img', connectionId: 'comfyui-managed', model: 'sd15.safetensors', modelLabel: 'Local · SD', source: 'local', ratio: '1:1', count: 1, reference: null, remote: false, uploadDisclosure: '' },
      tasks: [{ index: 0, taskId: null, status: 'queued' }], pending: true,
    };
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({
      version: 1, activeId: 'conv-i', conversations: [{
        id: 'conv-i', title: 'Interrupted', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), draft: '', settings: { model: 'auto', ratio: '1:1', count: 1 },
        messages: [{ id: 'msg-i', role: 'assistant', content: '', createdAt: new Date().toISOString(), job }],
      }],
    }));
    useChatStore.getState().hydrate();
    render(<ChatView />);
    await waitFor(() => expect(screen.getByText(/Nothing was resubmitted automatically/)).toBeTruthy());
    expect(calls.some((call) => call.url === '/api/v1/creative/submit')).toBe(false);
    expect(within(screen.getByRole('group', { name: 'Result actions' })).getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});

describe('ChatView Creations panel and result actions', () => {
  async function renderWithResult() {
    stubBackend();
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Panel', draft: '' });
    render(<ChatView />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Creative brief' }), { target: { value: 'A harbor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Generate' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Creation 01' })).toBeTruthy());
  }

  it('lists only the current conversation results in Creations and selects a result', async () => {
    await renderWithResult();
    // Add a second conversation with a result of its own: it must not appear here.
    const other = useChatStore.getState().createConversation({ title: 'Other thread' });
    useChatStore.setState((state) => ({
      conversations: state.conversations.map((conversation) => conversation.id === other
        ? { ...conversation, messages: [{ id: 'other-m', role: 'assistant' as const, content: '', createdAt: new Date().toISOString(), job: { id: 'oj', status: 'succeeded' as const, stage: '', request: { prompt: 'other', action: 'txt2img' as const, connectionId: 'fal_ai', model: 'm', modelLabel: 'M', source: 'cloud' as const, ratio: '1:1' as const, count: 1, reference: null, remote: true, uploadDisclosure: '' }, tasks: [{ index: 0, taskId: 'ot', status: 'succeeded' as const, result: { assetId: 'other-asset', imageUrl: '/api/v1/assets/other-asset/content' } }], pending: false } }] }
        : conversation),
    }));
    act(() => { useChatStore.getState().setActive(useChatStore.getState().conversations.find((item) => item.title === 'Panel')!.id); });
    fireEvent.click(screen.getByRole('button', { name: /^Creations · 1$/ }));
    const panel = screen.getByRole('complementary', { name: 'Creations' });
    expect(within(panel).getByText('In this chat · 1')).toBeTruthy();
    expect(within(panel).getAllByRole('button', { name: /^Creation \d+$/ })).toHaveLength(1);
    expect(panel.querySelector('img')?.getAttribute('src')).toBe('/api/v1/assets/asset-new/content');
    expect(panel.textContent).not.toContain('other-asset');
  });

  it('puts a result into the composer as the explicit reference from Edit image', async () => {
    await renderWithResult();
    fireEvent.click(screen.getByRole('button', { name: /^Creations · 1$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit image' }));
    const conversation = useChatStore.getState().conversations[0];
    expect(conversation.reference?.assetId).toBe('asset-new');
    expect(conversation.draft).toBe('Edit the image:');
    expect(screen.getByRole('button', { name: 'Remove reference Image 01' })).toBeTruthy();
  });

  it('previews a selected result and opens an unsent Session without copying history', async () => {
    await renderWithResult();
    fireEvent.click(screen.getByRole('button', { name: /^Creations · 1$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue in Session' }));
    const preview = screen.getByRole('dialog', { name: 'Continue in Session' });
    expect(useChatStore.getState().conversations).toHaveLength(1);
    fireEvent.click(within(preview).getByRole('button', { name: 'New Session' }));
    const [thread] = useChatStore.getState().conversations;
    expect(thread.session).toBe(true);
    expect(thread.messages).toHaveLength(0);
    expect(thread.reference?.assetId).toBe('asset-new');
    expect(useChatStore.getState().pendingAutoSubmit).toBeNull();
  });

  it('starts a new chat with an image as its only reference', async () => {
    await renderWithResult();
    fireEvent.click(screen.getByRole('button', { name: /^Creations · 1$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a new chat with this image' }));
    const state = useChatStore.getState();
    expect(state.conversations).toHaveLength(2);
    expect(state.activeId).toBe(state.conversations[0].id);
    expect(state.conversations[0].messages).toHaveLength(0);
    expect(state.conversations[0].reference?.assetId).toBe('asset-new');
  });

  it('uses a result as a reference from the message actions and variation fills a prompt', async () => {
    await renderWithResult();
    const actions = screen.getByRole('group', { name: 'Result actions' });
    fireEvent.click(within(actions).getByRole('button', { name: 'Variation' }));
    let conversation = useChatStore.getState().conversations[0];
    expect(conversation.reference?.assetId).toBe('asset-new');
    expect(conversation.draft).toBe('Explore another variation of this image.');
    fireEvent.click(within(actions).getByRole('button', { name: 'Reference' }));
    conversation = useChatStore.getState().conversations[0];
    expect(conversation.reference?.name).toBe('Image 1');
  });
});

describe('ChatView reference picker and cross-conversation boundaries', () => {
  it('picks an image from another conversation as a reference without sharing its messages', async () => {
    stubBackend({ assets: [{ id: 'ws-asset', filename: 'workspace.png', media_type: 'image', mime_type: 'image/png', width: 100, height: 100, byte_size: 1, file_exists: true, created_at: new Date().toISOString() }] });
    useChatStore.getState().hydrate();
    const first = useChatStore.getState().createConversation({ title: 'Thread A' });
    useChatStore.getState().setDraft(first, 'Secret draft from A');
    useChatStore.setState((state) => ({
      conversations: state.conversations.map((conversation) => conversation.id === first
        ? { ...conversation, messages: [{ id: 'a-m', role: 'assistant' as const, content: 'Secret reply from A', createdAt: new Date().toISOString(), job: { id: 'aj', status: 'succeeded' as const, stage: '', request: { prompt: 'Secret prompt A', action: 'txt2img' as const, connectionId: 'fal_ai', model: 'm', modelLabel: 'M', source: 'cloud' as const, ratio: '1:1' as const, count: 1, reference: null, remote: true, uploadDisclosure: '' }, tasks: [{ index: 0, taskId: 'at', status: 'succeeded' as const, result: { assetId: 'asset-a', imageUrl: '/api/v1/assets/asset-a/content' } }], pending: false } }] }
        : conversation),
    }));
    const second = useChatStore.getState().createConversation({ title: 'Thread B' });
    render(<ChatView />);
    expect(screen.queryByText('Secret reply from A')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add reference' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Choose a reference');
    // Workspace tab lists media from the other conversation explicitly.
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Workspace' }));
    await waitFor(() => expect(within(dialog).getByText('Used in Thread A')).toBeTruthy());
    expect(within(dialog).getByText('Choosing media from another conversation shares only that image, never its messages.')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Reference Thread A · Image 01' })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reference Thread A · Image 01' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const active = useChatStore.getState().conversations.find((item) => item.id === second)!;
    expect(active.reference).toMatchObject({ assetId: 'asset-a', sourceConversationId: first });
    // Only the reference is shared; the other conversation's transcript stays out.
    expect(active.messages).toHaveLength(0);
    expect(screen.queryByText('Secret reply from A')).toBeNull();
    expect(screen.queryByText('Secret draft from A')).toBeNull();
  });

  it('offers this conversation results and upload inside the picker', async () => {
    stubBackend();
    useChatStore.getState().hydrate();
    useChatStore.getState().createConversation({ title: 'Picker', draft: '' });
    render(<ChatView />);
    fireEvent.click(screen.getByRole('button', { name: 'Add reference' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('No results in this conversation yet.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Upload' }));
    const input = within(dialog).getByLabelText('Upload image') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'up.png', { type: 'image/png' })] } });
    await waitFor(() => expect(useChatStore.getState().conversations[0].reference?.assetId).toBe('asset-upload'));
  });
});

it('enters Ask in a Session and clears it on New Chat', () => {
  stubBackend();
  setViewport(1440);
  useChatStore.getState().hydrate();
  useChatStore.getState().createConversation();
  render(<ChatView />);
  fireEvent.click(screen.getByRole('button', { name: 'New Session' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Ask' }));
  expect(useChatStore.getState().conversations[0].asking).toBe(true);
  fireEvent.click(screen.getAllByRole('button', { name: 'New Chat' })[0]);
  expect(screen.queryByRole('switch', { name: 'Ask' })).toBeNull();
  expect(useChatStore.getState().conversations[0].session).toBe(false);
});
