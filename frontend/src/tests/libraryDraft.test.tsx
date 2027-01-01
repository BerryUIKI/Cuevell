// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TemplatesView } from '../components/templates/TemplatesView';
import { useChatStore } from '../stores/useChatStore';
import { MediaActions } from '../components/assets/MediaActions';
import { useCanvasStore } from '../stores/useCanvasStore';
import { useCreativeStore } from '../stores/useCreativeStore';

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


const asset = { id: 'one', filename: 'one.png', media_type: 'image', width: 400, height: 300,
  byte_size: 500, file_exists: true, created_at: '2026-01-01' };

it('keeps the selected asset identity and isolates each destination', () => {
  render(<MediaActions asset={asset} />);
  fireEvent.click(screen.getByText('Use in Native'));
  expect(useCreativeStore.getState().nativeReference?.assetId).toBe('one');
  expect(useCreativeStore.getState().referenceImage).toBeNull();
  expect(useCanvasStore.getState().nodes).toHaveLength(0);
  fireEvent.click(screen.getByText('Add to Canvas'));
  expect(useCanvasStore.getState().nodes[0].data.assetId).toBe('one');
  useCanvasStore.getState().undo();
  expect(useCanvasStore.getState().nodes).toHaveLength(0);
  fireEvent.click(screen.getByText('Chat'));
  expect(useChatStore.getState().conversations[0].reference?.assetId).toBe('one');
  expect(useChatStore.getState().pendingAutoSubmit).toBeNull();
});

it('does not offer missing files or videos as image references', () => {
  render(<><MediaActions asset={{ ...asset, file_exists: false }} />
    <MediaActions asset={{ ...asset, media_type: 'video' }} /></>);
  expect(screen.queryByRole('button')).toBeNull();
});
