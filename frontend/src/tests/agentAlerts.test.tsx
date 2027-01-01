// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentAlerts } from '../components/work/AgentAlerts';
import { WorkView } from '../components/work/WorkView';
import { fetchWithSession } from '../api/session';
import { getLocationSnapshot } from '../router/router';

vi.mock('../api/session', () => ({ fetchWithSession: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('links a scoped alert to a single task and dismisses only that revision', async () => {
  const fetch = vi.mocked(fetchWithSession);
  fetch.mockResolvedValueOnce(Response.json([{ task_id: 'one', goal: 'Poster', status: 'completed', revision: 7 }]))
    .mockResolvedValueOnce(Response.json(true));
  render(<AgentAlerts project="a&b" />);
  fireEvent.click(await screen.findByText('View task'));
  await waitFor(() => expect(screen.queryByText('Poster')).toBeNull());
  expect(getLocationSnapshot().query.get('task')).toBe('one');
  expect(fetch.mock.calls[1][0]).toBe('/api/v1/agent/workspace/alerts/one?project_id=a%26b&revision=7');
  expect(fetch.mock.calls[1][1]?.method).toBe('DELETE');
});

it('opens a notification without requesting another execution', async () => {
  const fetch = vi.mocked(fetchWithSession);
  fetch.mockResolvedValueOnce(Response.json({
    id: 'one', status: 'completed', brief: { goal: 'Saved work', notes: [] }, outputs: [],
  })).mockResolvedValueOnce(Response.json([]));
  render(<WorkView focusId="one" />);
  await screen.findByText('Saved work');
  expect(fetch.mock.calls[0][0]).toBe('/api/v1/agent/workspace/tasks/one');
  expect(fetch.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true);
});

it('keeps private goal text out of system notifications', async () => {
  const shown = vi.fn();
  class DesktopNotice {
    static permission = 'granted';
    constructor(title: string, options: NotificationOptions) { shown(title, options); }
    close() {}
  }
  vi.stubGlobal('Notification', DesktopNotice);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  try {
    vi.mocked(fetchWithSession).mockResolvedValueOnce(Response.json([
      { task_id: 'demo', goal: 'Private text', status: 'completed', revision: 3 },
    ]));
    render(<AgentAlerts project={null} />);
    await screen.findByText('Private text');
    expect(shown).toHaveBeenCalledWith('Agent task', { body: 'Completed', tag: 'demo-3' });
  } finally {
    hidden.mockRestore();
    vi.unstubAllGlobals();
  }
});
