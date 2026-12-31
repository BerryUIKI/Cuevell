// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { useTabStore } from '../stores/useTabStore';
import { useHomePreferences } from '../stores/useHomePreferences';

const initialTabs = useTabStore.getState();
const initialHome = useHomePreferences.getState();

describe('useTabStore', () => {
  beforeEach(() => {
    useTabStore.setState({ ...initialTabs, tabs: [], activeTabId: 'home', closed: [] });
  });

  it('opens, focuses and closes tabs, falling back to Home', () => {
    const store = useTabStore.getState();
    store.openTab('chat', { id: 'chat:1', title: 'First brief' });
    store.openTab('canvas');
    let state = useTabStore.getState();
    expect(state.tabs.map((tab) => tab.id)).toEqual(['chat:1', 'canvas']);
    expect(state.activeTabId).toBe('canvas');

    store.focusTab('chat:1');
    expect(useTabStore.getState().activeTabId).toBe('chat:1');

    const closed = useTabStore.getState().closeTab('chat:1');
    expect(closed?.title).toBe('First brief');
    state = useTabStore.getState();
    expect(state.tabs.map((tab) => tab.id)).toEqual(['canvas']);
    expect(state.activeTabId).toBe('canvas');

    useTabStore.getState().closeTab('canvas');
    expect(useTabStore.getState().activeTabId).toBe('home');
  });

  it('merges duplicate route tabs and updates their title', () => {
    const store = useTabStore.getState();
    store.openTab('canvas');
    store.openTab('canvas');
    expect(useTabStore.getState().tabs).toHaveLength(1);
    store.openTab('project', { title: 'Red horizon' });
    store.openTab('project', { title: 'Summer campaign' });
    const tabs = useTabStore.getState().tabs;
    expect(tabs).toHaveLength(2);
    expect(tabs.find((tab) => tab.id === 'project')?.title).toBe('Summer campaign');
  });

  it('restores the most recently closed tab', () => {
    const store = useTabStore.getState();
    store.openTab('native');
    store.openTab('media');
    store.closeTab('media');
    store.closeTab('native');
    const restored = useTabStore.getState().restoreClosed();
    expect(restored?.route).toBe('native');
    expect(useTabStore.getState().activeTabId).toBe('native');
    expect(useTabStore.getState().tabs.map((tab) => tab.id)).toEqual(['native']);
    useTabStore.getState().restoreClosed();
    expect(useTabStore.getState().tabs.map((tab) => tab.id)).toEqual(['native', 'media']);
  });

  it('syncs an external route to an existing or new tab', () => {
    const store = useTabStore.getState();
    store.syncRoute('home');
    expect(useTabStore.getState().activeTabId).toBe('home');

    store.syncRoute('media');
    expect(useTabStore.getState().tabs).toEqual([{ id: 'media', route: 'media', title: undefined }]);
    expect(useTabStore.getState().activeTabId).toBe('media');

    store.openTab('chat', { id: 'chat:9', title: 'Thread' });
    store.focusTab('media');
    store.syncRoute('chat');
    expect(useTabStore.getState().activeTabId).toBe('chat:9');
  });
});

describe('useHomePreferences', () => {
  beforeEach(() => {
    localStorage.clear();
    useHomePreferences.setState({
      ...initialHome, compact: false, showDiscover: true, showProjects: true, view: 'grid', pinned: [], hidden: [],
    });
  });

  it('toggles pin and hide without deleting items', () => {
    useHomePreferences.getState().togglePin('task:1');
    expect(useHomePreferences.getState().isPinned('task:1')).toBe(true);
    useHomePreferences.getState().togglePin('task:1');
    expect(useHomePreferences.getState().isPinned('task:1')).toBe(false);

    useHomePreferences.getState().toggleHidden('task:2');
    expect(useHomePreferences.getState().isHidden('task:2')).toBe(true);
    useHomePreferences.getState().toggleHidden('task:3');
    expect(useHomePreferences.getState().hidden).toEqual(['task:2', 'task:3']);
    useHomePreferences.getState().restoreHidden();
    expect(useHomePreferences.getState().hidden).toEqual([]);
  });

  it('persists preferences to localStorage', () => {
    useHomePreferences.getState().setView('list');
    useHomePreferences.getState().setCompact(true);
    useHomePreferences.getState().togglePin('task:9');
    const stored = JSON.parse(localStorage.getItem('cuevell.home') || '{}');
    expect(stored.view).toBe('list');
    expect(stored.compact).toBe(true);
    expect(stored.pinned).toEqual(['task:9']);
  });
});
