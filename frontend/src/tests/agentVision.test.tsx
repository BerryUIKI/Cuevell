// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fetchWithSession } from '../api/session';
import { TaskEditor } from '../components/work/TaskEditor';
import { VisualReport } from '../components/work/VisualReport';

vi.mock('../api/session', () => ({ fetchWithSession: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('probes local capability only on opt-in and clears consent without a render', async () => {
  const fetch = vi.mocked(fetchWithSession).mockResolvedValueOnce(Response.json(false));
  const save = vi.fn();
  render(<TaskEditor notes={[]} save={save} cancel={vi.fn()} initial={{
    goal: 'Poster', notes: [], project_id: null, model: 'local', ratio: '1:1', images: 1,
  }} />);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Review visual intent locally'));
  await screen.findByText(/Visual review unavailable/);
  expect(fetch.mock.calls[0][0]).toBe('/api/v1/agent/workspace/tasks/vision-ready');
  fireEvent.change(screen.getByLabelText('Local checkpoint'), { target: { value: '' } });
  fireEvent.click(screen.getByText('Save for review'));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ vision: false, model: null }));
});

it('displays separate observations and treats a suggested change as text only', () => {
  render(<VisualReport report={{
    subject: { verdict: 'match', evidence: 'A cyclist' },
    composition: { verdict: 'mismatch', evidence: 'Cropped wheel' },
    style: { verdict: 'unclear', evidence: 'Ambiguous lighting' },
    suggestion: 'Widen the framing',
  }} />);
  expect(screen.getByText('Cropped wheel')).toBeTruthy();
  expect(screen.getByText('Widen the framing')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(fetchWithSession).not.toHaveBeenCalled();
});
