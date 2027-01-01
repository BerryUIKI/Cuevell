// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DocumentActions } from '../components/work/DocumentActions';
import { useChatStore } from '../stores/useChatStore';
import { useCanvasStore } from '../stores/useCanvasStore';
import { useCreativeStore } from '../stores/useCreativeStore';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useChatStore.getState().resetForTests();
});

it('passes only the selected prompt to one destination at a time without dispatch', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const old = useCreativeStore.getState().prompt;
  render(<DocumentActions title="Prompt" text={'# Image prompt\n\nWarm dawn'} prompt />);
  fireEvent.click(screen.getByText('Add to Canvas'));
  expect(useCanvasStore.getState().nodes[0].data).toMatchObject({ params: { value: 'Warm dawn' }, status: 'idle' });
  useCanvasStore.getState().undo();
  expect(useCanvasStore.getState().nodes).toHaveLength(0);
  fireEvent.click(screen.getByText('Use as Native prompt'));
  expect(useCreativeStore.getState().prompt).toBe(old);
  fireEvent.click(screen.getByText('Use as Native prompt'));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(useCreativeStore.getState().prompt).toBe('Warm dawn');
  fireEvent.click(screen.getByText('Open draft in Chat'));
  expect(useChatStore.getState().conversations[0].draft).toBe('Warm dawn');
  expect(useChatStore.getState().pendingAutoSubmit).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  useCreativeStore.getState().setPrompt(old);
});
