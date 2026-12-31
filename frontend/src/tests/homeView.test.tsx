// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeView } from '../components/home/HomeView';
import { useWorkspaceStore, recentTasks, recentProjects } from '../components/home/workspaceData';
import { useHomePreferences } from '../stores/useHomePreferences';
import { useProjectStore } from '../stores/useProjectStore';
import { useTabStore } from '../stores/useTabStore';
import { useCreationSetupStore } from '../stores/useCreationSetupStore';
import { useNavigationStore } from '../stores/useNavigationStore';
import { resetRouteForTests, getLocationSnapshot } from '../router/router';
import { THEME_STORAGE_KEY } from '../theme/theme';
import type { Project } from '../types/project';
import type { TaskHistoryItem } from '../api/workspace';

const project = (id: string, name: string, updated: string): Project => ({
  id, name, revision: 1, version: 1, created_at: updated, updated_at: updated,
  canvas: { version: 1, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
});
const task = (id: string, prompt: string, created: string, projectId: string): TaskHistoryItem => ({
  id, run_id: `r-${id}`, node_type: 'creative', status: 'succeeded', params: { prompt, action: 'txt2img' },
  outputs: { success: true, asset_id: `asset-${id}`, image_url: `/api/v1/assets/asset-${id}/content` },
  created_at: created, project_id: projectId,
});

const projects = [
  project('p1', 'Summer campaign', '2026-12-31T08:00:00Z'),
  project('p2', 'Material lab', '2026-12-30T08:00:00Z'),
];
const tasks = [
  task('t1', 'Sunlit courtyard with plaster arch', '2026-12-31T11:22:00Z', 'p1'),
  task('t2', 'Amber glass bottle on dark stone', '2026-12-31T11:06:00Z', 'p2'),
];

function mockFetch(options: { fail?: boolean } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/projects' && init?.method === 'POST') {
      return { ok: true, status: 201, json: async () => project('p-new', 'New project', '2026-12-31T12:00:00Z') };
    }
    if (url === '/api/v1/projects') {
      if (options.fail) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => projects };
    }
    if (url.startsWith('/api/v1/tasks/history')) {
      if (options.fail) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => tasks };
    }
    if (url === '/api/v1/tasks/active') return { ok: true, status: 200, json: async () => ({ active_tasks_count: 0, tasks: [] }) };
    if (url === '/api/v1/cloud/providers') return { ok: true, status: 200, json: async () => [] };
    if (url === '/api/v1/models') return { ok: true, status: 200, json: async () => [] };
    if (url.startsWith('/api/v1/assets')) return { ok: true, status: 200, json: async () => [] };
    return { ok: true, status: 200, json: async () => [] };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  localStorage.clear();
  resetRouteForTests('');
  window.history.replaceState(null, '', '/#/home');
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  })));
  useWorkspaceStore.setState({ projects: [], tasks: [], loading: false, projectsError: null, tasksError: null, loadedAt: null });
  useHomePreferences.setState({ compact: false, showDiscover: true, showProjects: true, view: 'grid', pinned: [], hidden: [] });
  useProjectStore.setState({ projects: [], currentProject: null, isDirty: false });
  useTabStore.setState({ tabs: [], activeTabId: 'home', closed: [] });
  useCreationSetupStore.setState({ models: [], providers: [], loading: false, error: null });
  useNavigationStore.setState({ activeView: 'home', viewHistory: ['home'] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Home workspace data', () => {
  it('keeps only successful tasks with outputs and maps types from actions', () => {
    const items = recentTasks([
      { ...tasks[0], id: 'ok' },
      { ...tasks[0], id: 'failed', status: 'failed' },
      { ...tasks[0], id: 'no-output', outputs: {} },
      { ...tasks[1], id: 'video', params: { prompt: 'Animate', action: 'text2video' } },
      { ...tasks[1], id: 'native', node_type: 'llm', params: { prompt: 'Expand' } },
    ], projects, new Set());
    expect(items.map((item) => [item.id, item.type])).toEqual([
      ['task:ok', 'Canvas'], ['task:video', 'Chat'], ['task:native', 'Native'],
    ]);
    expect(items[0].imageUrl).toBe('/api/v1/assets/asset-t1/content');
  });

  it('builds project recents with the newest task thumbnail and applies hidden ids', () => {
    const items = recentProjects(projects, tasks, new Set(['project:p2']));
    expect(items.map((item) => item.id)).toEqual(['project:p1']);
    expect(items[0].imageUrl).toBe('/api/v1/assets/asset-t1/content');
    expect(recentProjects(projects, tasks, new Set(['project:p1', 'project:p2']))).toEqual([]);
  });
});

describe('HomeView', () => {
  it('features Chat, Canvas and Agent while preserving the work route', async () => {
    mockFetch();
    render(<HomeView />);
    await screen.findByText('Sunlit courtyard with plaster arch');
    const entry = screen.getByRole('button', { name: 'Agent Start a task' });
    const labels = Array.from(entry.parentElement!.children, (item) => item.querySelector('span.block')?.textContent);
    expect(labels).toEqual(['Chat', 'Canvas', 'Agent']);
    fireEvent.click(entry);
    expect(getLocationSnapshot().id).toBe('work');
  });


  it('renders real projects and recent tasks, filters by type and switches views', async () => {
    const fetchMock = mockFetch();
    render(<HomeView />);
    await waitFor(() => expect(screen.getByText('Sunlit courtyard with plaster arch')).toBeTruthy());
    expect(screen.getByText('Amber glass bottle on dark stone')).toBeTruthy();
    expect(screen.getAllByText('Summer campaign').length).toBeGreaterThan(0);

    const filter = screen.getByLabelText('Filter creations') as HTMLSelectElement;
    fireEvent.change(filter, { target: { value: 'Project' } });
    expect(screen.queryByText('Sunlit courtyard with plaster arch')).toBeNull();
    expect(screen.getByLabelText(/Open Summer campaign · Project/)).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'List' }));
    expect(useHomePreferences.getState().view).toBe('list');
    expect(screen.getByRole('radio', { name: 'List' }).getAttribute('aria-checked')).toBe('true');

    // Recent items and the project tile both come from the two fetches.
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/v1/projects')).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/v1/tasks/history'))).toBe(true);
  });

  it('pins and hides recent items from the item menu, then restores hidden items', async () => {
    mockFetch();
    render(<HomeView />);
    await waitFor(() => expect(screen.getByText('Sunlit courtyard with plaster arch')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'More actions for Sunlit courtyard with plaster arch' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from recent' }));
    await waitFor(() => expect(screen.queryByText('Sunlit courtyard with plaster arch')).toBeNull());
    expect(useHomePreferences.getState().hidden).toEqual(['task:t1']);
    expect(screen.getByText('1 items hidden from recent. Restore in Customize.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(useHomePreferences.getState().hidden).toEqual([]);
    expect(screen.getByText('Sunlit courtyard with plaster arch')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'More actions for Amber glass bottle on dark stone' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to top' }));
    expect(useHomePreferences.getState().pinned).toEqual(['task:t2']);
  });

  it('shows empty and error states instead of mock content', async () => {
    mockFetch({ fail: true });
    render(<HomeView />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Could not load Home (HTTP 503)'));
    expect(screen.getByText('No recent items')).toBeTruthy();
    expect(screen.getByText('No projects yet')).toBeTruthy();
  });

  it('opens Customize Home and persists theme, density and section toggles', async () => {
    mockFetch();
    render(<HomeView />);
    await waitFor(() => expect(screen.getByText('Sunlit courtyard with plaster arch')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Customize' }));
    const dialog = screen.getByRole('dialog', { name: 'Customize Home' });
    fireEvent.click(within(dialog).getByRole('radio', { name: /Dark/ }));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.getAttribute('data-resolved-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    fireEvent.click(within(dialog).getByRole('switch', { name: /Show Projects/ }));
    expect(useHomePreferences.getState().showProjects).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog', { name: 'Customize Home' })).toBeNull();
  });

  it('creates a project from the New project dialog through the project store', async () => {
    mockFetch();
    render(<HomeView />);
    await waitFor(() => expect(screen.getByText('Sunlit courtyard with plaster arch')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    const dialog = screen.getByRole('dialog', { name: 'New project' });
    const input = within(dialog).getByLabelText('Project name');
    fireEvent.change(input, { target: { value: 'Autumn lookbook' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create project' }));
    await waitFor(() => expect(useProjectStore.getState().currentProject?.id).toBe('p-new'));
  });
});

describe('HomeComposer', () => {
  it('disables send until a brief is entered and opens a Chat tab on Enter', async () => {
    mockFetch();
    render(<HomeView />);
    await waitFor(() => expect(screen.getByText('Sunlit courtyard with plaster arch')).toBeTruthy());
    const textarea = screen.getByRole('textbox', { name: 'Creative brief' }) as HTMLTextAreaElement;
    const send = screen.getByRole('button', { name: 'Send brief to Chat' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);

    fireEvent.change(textarea, { target: { value: 'A quiet coastal village at dawn' } });
    expect(send.disabled).toBe(false);
    fireEvent.keyDown(textarea, { key: 'Enter' });

    expect(useTabStore.getState().tabs[0]).toMatchObject({ route: 'chat', title: 'A quiet coastal village at dawn' });
    expect(useTabStore.getState().activeTabId).toMatch(/^chat:/);
    expect(getLocationSnapshot().id).toBe('chat');
  });

  it('opens the reference and command dialogs from @ and / input', async () => {
    mockFetch();
    render(<HomeView />);
    await waitFor(() => expect(screen.getByText('Sunlit courtyard with plaster arch')).toBeTruthy());
    const textarea = screen.getByRole('textbox', { name: 'Creative brief' });

    fireEvent.change(textarea, { target: { value: '@' } });
    fireEvent.input(textarea);
    expect(screen.getByRole('dialog', { name: 'Add reference' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add reference' })).toBeNull());

    fireEvent.change(textarea, { target: { value: '/' } });
    fireEvent.input(textarea);
    expect(screen.getByRole('dialog', { name: 'Commands' })).toBeTruthy();
  });
});
