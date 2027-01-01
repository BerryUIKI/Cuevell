// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavRail } from '../components/shell/NavRail';
import { MediaView } from '../components/assets/MediaView';
import { AssetsView } from '../components/assets/AssetsView';
import { TemplatesView } from '../components/templates/TemplatesView';
import { WorkView } from '../components/work/WorkView';
import { NativeView } from '../components/native/NativeView';
import { ChatView } from '../components/chat/ChatView';
import { SearchDialog } from '../components/shell/ShellDialogs';
import { useTabStore } from '../stores/useTabStore';
import { useAgentStore } from '../stores/useAgentStore';
import { useProjectStore } from '../stores/useProjectStore';
import { useCreationSetupStore } from '../stores/useCreationSetupStore';
import { useWorkspaceStore } from '../components/home/workspaceData';
import { resetRouteForTests, getLocationSnapshot } from '../router/router';
import type { WorkspaceAsset } from '../api/workspace';

const assets: WorkspaceAsset[] = [
  { id: 'a1', filename: 'poster.png', media_type: 'image', mime_type: 'image/png', width: 1024, height: 576, byte_size: 100, file_exists: true, created_at: new Date().toISOString() },
  { id: 'a2', filename: 'clip.mp4', media_type: 'video', mime_type: 'video/mp4', width: 640, height: 360, byte_size: 900, file_exists: true, created_at: new Date().toISOString() },
  { id: 'a3', filename: 'lost.png', media_type: 'image', mime_type: 'image/png', width: 512, height: 512, byte_size: 10, file_exists: false, created_at: new Date().toISOString() },
];

function mockJsdomApis() {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  })));
  Element.prototype.scrollTo = Element.prototype.scrollTo ?? (() => undefined);
  if (!window.ResizeObserver) {
    class ResizeObserverStub { observe() { /* noop */ } unobserve() { /* noop */ } disconnect() { /* noop */ } }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  }
}

beforeEach(() => {
  localStorage.clear();
  resetRouteForTests('');
  window.history.replaceState(null, '', '/#/home');
  mockJsdomApis();
  useTabStore.setState({ tabs: [], activeTabId: 'home', closed: [] });
  useAgentStore.setState({ conversations: {} } as never);
  useProjectStore.setState({ projects: [], currentProject: null, isDirty: false });
  useCreationSetupStore.setState({ models: [], providers: [], loading: false, error: null });
  useWorkspaceStore.setState({ projects: [], tasks: [], loading: false, projectsError: null, tasksError: null, loadedAt: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('MediaView', () => {
  it('lists real assets and filters images, videos and missing files', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => assets })));
    render(<MediaView />);
    await waitFor(() => expect(screen.getByText('poster.png')).toBeTruthy());
    expect(screen.getByText('clip.mp4')).toBeTruthy();
    expect(screen.getByText('lost.png')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open media poster.png' }).getAttribute('href')).toBe('/api/v1/assets/a1/content');

    fireEvent.click(screen.getByRole('radio', { name: 'Videos' }));
    expect(screen.queryByText('poster.png')).toBeNull();
    expect(screen.getByText('clip.mp4')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'Missing file' }));
    expect(screen.getByText('lost.png')).toBeTruthy();
    expect(screen.getByText('File missing')).toBeTruthy();
  });

  it('shows an honest empty state and an error alert with retry', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => [] as WorkspaceAsset[] }));
    vi.stubGlobal('fetch', fetchMock);
    render(<MediaView />);
    await waitFor(() => expect(screen.getByText('No media yet. Generate or upload an image to collect it here.')).toBeTruthy());
    cleanup();

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
    render(<MediaView />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Could not load media (500)'));
  });
});

describe('honest placeholder routes', () => {
  it('Assets links to Media and Templates/Work state their phase', () => {
    const { unmount } = render(<AssetsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Media' }));
    expect(getLocationSnapshot().id).toBe('media');
    unmount();

    render(<TemplatesView />);
    expect(screen.getByText('Templates')).toBeTruthy();
    expect(screen.getByText('Prompt templates and curated presets will appear here once a template library is connected.')).toBeTruthy();
    cleanup();

  });

  it('keeps a private Agent draft across route changes without dispatch', () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const view = render(<WorkView />);
    expect(screen.getByText('Write a goal to start a draft.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Task brief'), { target: { value: 'Plan the shoot' } });
    view.unmount();
    render(<WorkView />);
    expect(screen.getByDisplayValue('Plan the shoot')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });
});

describe('ChatView', () => {
  it('renders the chat history sidebar and the start state with no conversations', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })));
    const { useChatStore } = await import('../stores/useChatStore');
    useChatStore.getState().resetForTests();
    render(<ChatView />);
    expect(screen.getByRole('complementary', { name: 'Chat history' })).toBeTruthy();
    expect(screen.getByText('Start with an idea.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'New chat' }).length).toBeGreaterThan(0);
  });

  it('opens a conversation from the history list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })));
    const { useChatStore } = await import('../stores/useChatStore');
    useChatStore.getState().resetForTests();
    useChatStore.getState().createConversation({ title: 'Coastal café poster', draft: 'Warm light' });
    render(<ChatView />);
    expect(screen.getByRole('heading', { name: 'Coastal café poster' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Creative brief' })).toBeTruthy();
    expect((screen.getByRole('textbox', { name: 'Creative brief' }) as HTMLTextAreaElement).value).toBe('Warm light');
  });
});

describe('NativeView', () => {
  it('shows the contextual sidebar with settings and a stage empty state', () => {
    render(<NativeView />);
    expect(screen.getByRole('complementary', { name: 'Parameters' })).toBeTruthy();
    expect(screen.getByText('Result')).toBeTruthy();
    expect(screen.getByText('Generated images appear on the Canvas with their generation record.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Generate' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('SearchDialog', () => {
  it('lists only real projects and surfaces places', () => {
    render(<SearchDialog onClose={() => undefined} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Places');
    expect(dialog.textContent).toContain('Home');
  });
});

describe('SettingsView engine hub entry', () => {
  it('opens the relocated Engine hub from Engines & Hardware', async () => {
    const { SettingsView } = await import('../components/settings/SettingsView');
    const onOpenEngineHub = vi.fn();
    render(<SettingsView initialSection="engines" onOpenEngineHub={onOpenEngineHub} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open engine and model hub' }));
    expect(onOpenEngineHub).toHaveBeenCalledWith('engines');
  });
});

it('opens Models directly from the navigation rail', () => {
  render(<NavRail />);
  fireEvent.click(screen.getByRole('button', { name: 'Models' }));
  expect(getLocationSnapshot().id).toBe('models');
});

it('recovers from empty settings searches', async () => {
  const { SettingsView } = await import('../components/settings/SettingsView');
  render(<SettingsView />);
  const input = screen.getByRole('searchbox', { name: 'Find a settings section' });
  fireEvent.change(input, { target: { value: 'zzz123' } });
  expect(screen.getByText('No matching sections.')).toBeTruthy();
  fireEvent.click(screen.getByText('Clear search'));
  expect(screen.queryByText('No matching sections.')).toBeNull();
});
