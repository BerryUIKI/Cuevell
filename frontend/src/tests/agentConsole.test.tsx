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
