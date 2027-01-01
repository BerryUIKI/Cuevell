// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TemplatesView } from '../components/templates/TemplatesView';
import { useChatStore } from '../stores/useChatStore';

afterEach(() => {
  cleanup();
  useChatStore.getState().resetForTests();
  vi.unstubAllGlobals();
});

it('opens the selected revision as an unsent draft and preserves the prior chat', () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  useChatStore.getState().hydrate();
  useChatStore.getState().createConversation({ draft: 'untouched' });
  render(<TemplatesView />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'a lily' } });
  fireEvent.click(screen.getAllByText('Open draft in Chat')[0]);
  const state = useChatStore.getState();
  expect(state.conversations[0].draft).toContain('Photograph a lily');
  expect(state.conversations[1].draft).toBe('untouched');
  expect(state.pendingAutoSubmit).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
