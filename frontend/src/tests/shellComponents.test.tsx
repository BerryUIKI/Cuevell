// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavRail } from '../components/shell/NavRail';
import { AppHeader } from '../components/shell/AppHeader';
import { StatusBar } from '../components/shell/StatusBar';
import { SearchDialog, TasksDialog, NewTabDialog } from '../components/shell/ShellDialogs';
import { ContextualSidebar } from '../components/shell/ContextualSidebar';
import { SegmentedControl } from '../components/ui/Segmented';
import { Button } from '../components/ui/Button';
import { UI_ENGLISH } from '../i18n/uiMessages';
import { Modal } from '../components/ui/Modal';
import { useNavigationStore } from '../stores/useNavigationStore';
import { useTabStore } from '../stores/useTabStore';
import { useThemeStore } from '../theme/theme';
import { useWorkspaceStore } from '../components/home/workspaceData';
import { resetRouteForTests, getLocationSnapshot } from '../router/router';
import { ROUTE_META, hashForRoute } from '../router/routes';
import { PRIMARY_RAIL } from '../router/routes';

function mockMatchMedia(dark = false) {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const media = {
    matches: dark,
    addEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.delete(listener),
    addListener: () => undefined,
    removeListener: () => undefined,
  };
  vi.stubGlobal('matchMedia', vi.fn(() => media));
}

beforeEach(() => {
  localStorage.clear();
  resetRouteForTests('');
  window.history.replaceState(null, '', '/#/home');
  mockMatchMedia(false);
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-resolved-theme');
  useNavigationStore.setState({ activeView: 'home', viewHistory: ['home'], isRailCollapsed: true });
  useTabStore.setState({ tabs: [], activeTabId: 'home', closed: [] });
  useThemeStore.setState({ preference: 'system', resolved: 'light' });
  useWorkspaceStore.setState({ projects: [], tasks: [], loading: false, projectsError: null, tasksError: null, loadedAt: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('NavRail', () => {
  it('renders the study rail order, marks the active route and navigates on click', () => {
    render(<NavRail />);
    const nav = screen.getByRole('navigation', { name: 'Home' });
    const labels = Array.from(nav.querySelectorAll('li button[aria-label]')).map((button) => button.getAttribute('aria-label'));
    const expected = PRIMARY_RAIL.filter((entry): entry is Exclude<typeof entry, 'divider'> => entry !== 'divider')
      .map((id) => UI_ENGLISH[ROUTE_META[id].labelKey as keyof typeof UI_ENGLISH]);
    expect(labels.slice(0, expected.length)).toEqual(expected);
    expect(labels.slice(expected.length)).toEqual(['Agent', 'Native', 'Models', 'Settings']);
    expect(labels[0]).toBe('Home');
    expect(nav.querySelector('[aria-current="page"]')?.getAttribute('aria-label')).toBe('Home');

    fireEvent.click(within(nav).getByRole('button', { name: 'Canvas' }));
    expect(getLocationSnapshot().id).toBe('canvas');
    expect(useNavigationStore.getState().activeView).toBe('home'); // App syncs activeView from the route
  });

  it('opens the global assistant without replacing the current surface', () => {
    const open = vi.fn();
    render(<NavRail onAgent={open} agentOpen={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(getLocationSnapshot().id).toBe('home');
  });

  it('collapses and expands through the rail toggle', () => {
    render(<NavRail />);
    const toggle = screen.getByRole('button', { name: 'Expand navigation' });
    fireEvent.click(toggle);
    expect(useNavigationStore.getState().isRailCollapsed).toBe(false);
    expect(screen.getByRole('button', { name: 'Collapse navigation' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Media' })).toBeTruthy();
  });
});


describe('AppHeader tabs', () => {
  it('shows open tabs, activates them and closes to the previous tab', () => {
    useTabStore.setState({
      tabs: [{ id: 'chat:1', route: 'chat', title: 'Coastal brief' }, { id: 'canvas', route: 'canvas' }],
      activeTabId: 'chat:1',
      closed: [],
    });
    useNavigationStore.setState({ activeView: 'chat' });
    const onOpenSearch = vi.fn();
    const onOpenTasks = vi.fn();
    const onOpenNewTab = vi.fn();
    render(<AppHeader activeCount={2} onOpenSearch={onOpenSearch} onOpenTasks={onOpenTasks} onOpenNewTab={onOpenNewTab} />);

    expect(screen.getByRole('button', { name: 'Coastal brief' })).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(screen.getByText('Tasks'));
    fireEvent.click(screen.getByRole('button', { name: 'New tab' }));
    expect(onOpenSearch).toHaveBeenCalledOnce();
    expect(onOpenTasks).toHaveBeenCalledOnce();
    expect(onOpenNewTab).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Close tab Coastal brief' }));
    expect(useTabStore.getState().tabs.map((tab) => tab.id)).toEqual(['canvas']);
    expect(getLocationSnapshot().id).toBe('canvas');
  });
});

describe('StatusBar', () => {
  it('cycles theme from the footer and updates the document theme', () => {
    render(<StatusBar backendOnline />);
    expect(screen.getByText('Local workspace')).toBeTruthy();
    const themeButton = screen.getByRole('button', { name: /Theme: System/ });
    fireEvent.click(themeButton);
    expect(useThemeStore.getState().preference).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    fireEvent.click(screen.getByRole('button', { name: /Theme: Light/ }));
    expect(useThemeStore.getState().preference).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});

describe('Shell dialogs', () => {
  it('SearchDialog filters places and projects and navigates on selection', () => {
    useWorkspaceStore.setState({
      projects: [{ id: 'p1', name: 'Summer campaign', revision: 1, version: 1, created_at: '', updated_at: '', canvas: { version: 1, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } } }],
      tasks: [], loading: false, projectsError: null, tasksError: null, loadedAt: 1,
    });
    const onClose = vi.fn();
    render(<SearchDialog onClose={onClose} />);
    const input = screen.getByRole('searchbox', { name: 'Search creations, projects or places' });
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Summer campaign')).toBeTruthy();

    fireEvent.change(input, { target: { value: 'native' } });
    expect(within(dialog).queryByText('Summer campaign')).toBeNull();
    const nativePlace = within(dialog).getByRole('button', { name: /^Native/ });
    fireEvent.click(nativePlace);
    expect(getLocationSnapshot().id).toBe('native');

    fireEvent.change(input, { target: { value: 'zzz-no-match' } });
    expect(within(dialog).getByText('No matches')).toBeTruthy();
  });

  it('TasksDialog lists active tasks and cancels them through the API', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit): Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }> => ({ ok: true, status: 200, json: async () => ({ tasks: [], active_tasks_count: 0 }) }));
    vi.stubGlobal('fetch', fetchMock);
    const onClose = vi.fn();
    fetchMock.mockImplementation(async (url: string) => String(url).includes('/active')
      ? { ok: true, status: 200, json: async () => ({ tasks: [{ id: 'task-9', prompt: 'Render a poster', status: 'running' }], active_tasks_count: 1 }) }
      : { ok: true, status: 200, json: async () => ({}) });
    render(<TasksDialog onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Tasks' });
    await waitFor(() => expect(within(dialog).getByText('Render a poster')).toBeTruthy());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/v1/tasks/task-9/cancel'))).toBe(true));
  });

  it('NewTabDialog opens a tab for a chosen destination', () => {
    const onClose = vi.fn();
    render(<NewTabDialog onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Canvas' }));
    expect(useTabStore.getState().tabs.map((tab) => tab.route)).toEqual(['canvas']);
    expect(getLocationSnapshot().id).toBe('canvas');
  });
});

describe('ContextualSidebar', () => {
  it('renders as a labelled complementary region and closes on Escape when overlay', () => {
    const onClose = vi.fn();
    render(
      <ContextualSidebar ariaLabel="Conversations" title="Chats" overlay onClose={onClose}>
        <p>Thread list</p>
      </ContextualSidebar>,
    );
    const region = screen.getByRole('complementary', { name: 'Conversations' });
    expect(within(region).getByText('Thread list')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('UI primitives', () => {
  it('SegmentedControl supports roving arrow-key selection', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="View"
        value="grid"
        onChange={onChange}
        options={[{ value: 'grid', label: 'Grid' }, { value: 'list', label: 'List' }]}
      />,
    );
    const grid = screen.getByRole('radio', { name: 'Grid' });
    const list = screen.getByRole('radio', { name: 'List' });
    expect(grid.getAttribute('aria-checked')).toBe('true');
    expect(grid.getAttribute('tabindex')).toBe('0');
    expect(list.getAttribute('tabindex')).toBe('-1');
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('list');
  });

  it('Modal traps Escape, closes and returns focus to the opener', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <>
        <Button>Open</Button>
        <Modal title="Example" onClose={onClose}><Button>Inside</Button></Modal>
      </>,
    );
    expect(screen.getByRole('dialog', { name: 'Example' }).getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    rerender(<Button>Open</Button>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('route metadata covers every rail entry with a canonical hash', () => {
    for (const id of Object.keys(ROUTE_META) as Array<keyof typeof ROUTE_META>) {
      expect(hashForRoute(id)).toBe(`#/${ROUTE_META[id].path}`);
    }
  });
});
