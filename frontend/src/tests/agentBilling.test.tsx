// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkView } from '../components/work/WorkView';
import { fetchWithSession } from '../api/session';

vi.mock('../api/session', () => ({ fetchWithSession: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const statement = {
  uid: 'demo',
  totals: { available_usd: '9007199254740991.000001', reserved_usd: '1', total_spent_usd: '0', credits_usd: '0', credits_reserved_usd: '0' },
  task_charges: [{ task: 'Poster', request_id: 'r', reserved_usd: '0.000005', charged_usd: null }],
  usage: { total: 1, data: [] },
};

it('reads only on demand, preserves decimal strings and clears disconnected data', async () => {
  const fetch = vi.mocked(fetchWithSession);
  for (const response of [statement, { settled: 0, pending: 1 }, statement,
    { local_store_cleared: true, remote_revocation: 'unconfirmed' }]) {
    fetch.mockResolvedValueOnce(Response.json(response));
  }
  render(<WorkView />);
  fireEvent.click(screen.getByText('Billing'));
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Read statement'));
  await screen.findByText('$9007199254740991.000001');
  expect(screen.getByText(/Partial statement/)).toBeTruthy();
  expect(screen.getByText(/Reserved \$0.000005 · Pending/)).toBeTruthy();
  fireEvent.click(screen.getByText('Reconcile receipts'));
  await screen.findByText('0 newly settled · 1 pending');
  await screen.findByText('Account demo');
  expect(fetch.mock.calls[1][0]).toBe('/api/v1/cowbot/account/reconcile');
  expect(fetch.mock.calls[1][1]?.body).toBeUndefined();
  fireEvent.click(screen.getByText('Disconnect'));
  await screen.findByText(/Full sign-out could not be confirmed/);
  expect(screen.queryByText('Account demo')).toBeNull();
});

it('discards credentials after a failed login and never requests usage', async () => {
  const fetch = vi.mocked(fetchWithSession).mockResolvedValueOnce(Response.json({ detail: 'Denied' }, { status: 401 }));
  render(<WorkView />);
  fireEvent.click(screen.getByText('Billing'));
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'fixture' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'placeholder' } });
  fireEvent.click(screen.getByText('Connect and read statement'));
  await screen.findByText('Denied');
  expect(screen.queryByDisplayValue('placeholder')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});
