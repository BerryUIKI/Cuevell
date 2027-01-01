// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkView } from '../components/work/WorkView';
import { fetchWithSession } from '../api/session';

vi.mock('../api/session', () => ({ fetchWithSession: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('reads memory on demand and refreshes after saving a private note', async () => {
  const fetch = vi.mocked(fetchWithSession);
  fetch.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json([{ id: 'n', body: 'Blue', project_id: null, enabled: true }]));
  render(<WorkView />);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Memory'));
  await screen.findByText('Only saved notes appear here.', { exact: false });
  fireEvent.change(screen.getByLabelText('Memory note'), { target: { value: 'Blue' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText('Disable and revoke access');
  expect(fetch.mock.calls[1][1]?.body).toBe(JSON.stringify({
    project_id: null, body: 'Blue', shared_with: null, enabled: true,
  }));
});

it('saves a pinned brief before approving exactly one revision', async () => {
  const fetch = vi.mocked(fetchWithSession);
  const note = { id: 'n', revision: 2, enabled: true, body: 'Blue' };
  const brief = { goal: 'Poster', planner: 'offline', corrections: 2, background: true, project_id: null, model: null, images: 1, ratio: '1:1', notes: [{ id: 'n', revision: 2 }] };
  const plan = { id: 't', revision: 3, brief, cursor: 0, status: 'review', outputs: [] };
  for (const body of [[], [note], plan, [note], { ...plan, status: 'completed', cursor: 1 }, [note]]) {
    fetch.mockResolvedValueOnce(Response.json(body));
  }
  render(<WorkView />);
  fireEvent.change(screen.getByLabelText('Task brief'), { target: { value: 'Poster' } });
  fireEvent.click(screen.getByText('Set up task'));
  fireEvent.click(await screen.findByLabelText('Blue'));
  fireEvent.click(screen.getByText('Save for review'));
  fireEvent.click(await screen.findByText('Approve brief'));
  await screen.findByText('Completed');
  expect(fetch.mock.calls.filter(([, opts]) => opts?.method === 'POST').map(([url, opts]) =>
    [url, JSON.parse(String(opts?.body))])).toEqual([
    ['/api/v1/agent/workspace/tasks', brief],
    ['/api/v1/agent/workspace/tasks/t', { project_id: null, revision: 3, action: 'approve' }],
  ]);
});

it('opens Agent tasks independently of the global queue and blocks approval for revoked memory', async () => {
  const fetch = vi.mocked(fetchWithSession);
  const plan = {
    id: 'paused', revision: 4, status: 'paused', cursor: 0, outputs: [],
    brief: { goal: 'Paused task', notes: [{ id: 'source', revision: 1 }] },
  };
  for (const body of [[plan], [], { ...plan, status: 'review', revision: 5 }, []]) {
    fetch.mockResolvedValueOnce(Response.json(body));
  }
  render(<><button>Tasks</button><WorkView /></>);
  fireEvent.click(screen.getByRole('button', { name: 'Agent tasks' }));
  fireEvent.click(await screen.findByText('Return to review'));
  const approve = await screen.findByRole('button', { name: 'Approve brief' });
  expect((approve as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(approve);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).toEqual({ action: 'resume', project_id: null, revision: 4 });
});

it('reviews exact tool arguments before authorizing any document or image', async () => {
  const fetch = vi.mocked(fetchWithSession);
  const plan = {
    id: 'poster', revision: 2, status: 'review', cursor: 0, outputs: [],
    brief: { goal: 'Dawn', model: 'local.safetensors', notes: [], images: 1, ratio: '1:1' },
    calls: [{ tool: 'prompt', items: ['Dawn in amber'] }],
  };
  for (const body of [[plan], [], { ...plan, cursor: 1, revision: 3 }, []]) {
    fetch.mockResolvedValueOnce(Response.json(body));
  }
  render(<WorkView />);
  fireEvent.click(screen.getByText('Agent tasks'));
  await screen.findByText('Dawn in amber');
  expect(fetch).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText('Approve brief and tools'));
  await screen.findByText('Approve one local image');
  expect(screen.getByText('Dawn in amber')).toBeTruthy();
  expect(fetch.mock.calls.filter(([, opts]) => opts?.method === 'POST')).toHaveLength(1);
});

it('holds an unreadable image and prepares a retry without authorizing rendering', async () => {
  const fetch = vi.mocked(fetchWithSession);
  const plan = {
    id: 'art', revision: 5, status: 'attention', cursor: 1,
    outputs: [{ step: 'image', status: 'succeeded', revision: 3, inspection: { readable: false, findings: ['Unreadable'] } }],
    brief: { goal: 'Poster', model: 'local', notes: [], ratio: '1:1', images: 1, corrections: 2 },
  };
  for (const body of [[plan], [], { ...plan, status: 'review', revision: 6 }, []]) {
    fetch.mockResolvedValueOnce(Response.json(body));
  }
  render(<WorkView />);
  fireEvent.click(screen.getByText('Agent tasks'));
  await screen.findByText('Unreadable');
  expect(screen.queryByText('Accept with warnings')).toBeNull();
  fireEvent.click(screen.getByText('Prepare another render'));
  await screen.findByText('Approve one local image');
  expect(JSON.parse(String(fetch.mock.calls[2][1]?.body)).action).toBe('retry');
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('resumes review, rechecks a correction and stops at the next image approval', async () => {
  const fetch = vi.mocked(fetchWithSession);
  const plan = {
    id: 'resume', revision: 2, status: 'refining', cursor: 1, outputs: [],
    brief: { goal: 'Poster', project_id: null, model: 'demo', notes: [], images: 1, ratio: '1:1', corrections: 2 },
  };
  const rounds = [{ result: 'corrected', revision: 2, findings: ['Missing ratio'] }];
  for (const body of [[plan], [], { ...plan, revision: 3, rounds }, {
    ...plan, revision: 4, status: 'review', rounds: [...rounds, { revision: 3, result: 'passed', findings: [] }],
  }]) fetch.mockResolvedValueOnce(Response.json(body));
  render(<WorkView />);
  fireEvent.click(screen.getByText('Agent tasks'));
  await screen.findByText('Approve one local image', {}, { timeout: 4000 });
  expect(screen.getByText('Missing ratio')).toBeTruthy();
  expect(screen.getByText(/Checks passed/)).toBeTruthy();
  expect(fetch.mock.calls.slice(2).map(([, opts]) => JSON.parse(String(opts?.body)))).toEqual([
    { action: 'check', revision: 2, project_id: null },
    { action: 'check', revision: 3, project_id: null },
  ]);
});

it('halts on an interrupted local check instead of repeatedly dispatching', async () => {
  const fetch = vi.mocked(fetchWithSession);
  const plan = {
    id: 'interrupted', revision: 4, status: 'refining', cursor: 1, outputs: [],
    brief: { goal: 'Cover', project_id: 'local', model: null, notes: [], corrections: 2 },
  };
  fetch.mockResolvedValueOnce(Response.json([plan])).mockResolvedValueOnce(Response.json([]))
    .mockRejectedValueOnce(new Error('Offline'));
  render(<WorkView />);
  fireEvent.click(screen.getByText('Agent tasks'));
  await screen.findByText(/Automatic review interrupted/, {}, { timeout: 3000 });
  expect(screen.getByText('Check progress')).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('shows the latest correction first and keeps the original available for comparison', async () => {
  const fetch = vi.mocked(fetchWithSession);
  const plan = {
    id: 'history', revision: 5, status: 'completed', cursor: 1,
    brief: { goal: 'Five shots', project_id: null, notes: [] },
    outputs: [
      { step: 'shot_list', status: 'completed', revision: 1, text: 'Original' },
      { step: 'shot_list', status: 'completed', revision: 3, text: 'Corrected' },
    ],
  };
  fetch.mockResolvedValueOnce(Response.json([plan])).mockResolvedValueOnce(Response.json([]));
  render(<WorkView />);
  fireEvent.click(screen.getByText('Agent tasks'));
  const revised = await screen.findByText('Corrected');
  expect(revised.closest('details')).toBeNull();
  expect(screen.getByText('Original').closest('details')?.open).toBe(false);
  expect(screen.getAllByRole('group', { name: 'Shot list' })[0].closest('section')?.contains(revised)).toBe(true);
  fireEvent.click(screen.getByText(/Earlier output/));
  expect(screen.getByText('Original').closest('details')?.open).toBe(true);
});

it('observes background checks without posting another command', async () => {
  const fetch = vi.mocked(fetchWithSession);
  const plan = {
    id: 'work', revision: 2, status: 'refining', cursor: 1, outputs: [],
    brief: { goal: 'Poster', project_id: 'a&b', notes: [], background: true, corrections: 1 },
  };
  for (const body of [[plan], [], { ...plan, revision: 3, status: 'completed' }]) {
    fetch.mockResolvedValueOnce(Response.json(body));
  }
  render(<WorkView />);
  fireEvent.click(screen.getByText('Agent tasks'));
  await screen.findByText('Completed', {}, { timeout: 4000 });
  expect(fetch.mock.calls[2][0]).toBe('/api/v1/agent/workspace/tasks/work?project_id=a%26b');
  expect(fetch.mock.calls[2][1]?.method).toBe('GET');
});
