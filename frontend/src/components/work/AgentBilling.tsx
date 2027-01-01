import { useRef, useState } from 'react';
import { request } from '../../api/agentWorkspace';
import { useUiText } from '../../i18n/useUiText';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';

const account = 'cowbot/account/';
const amounts = ['available_usd', 'reserved_usd', 'total_spent_usd', 'credits_usd', 'credits_reserved_usd'] as const;
interface Statement {
  uid: string;
  totals: Record<typeof amounts[number], string>;
  task_charges: Array<{ task: string; request_id: string; reserved_usd: string; charged_usd: string | null }>;
  usage: { total: number; data: Array<{
    request_id: string | null; model: string; cost_usd: string; status_code: number;
    created_at: number; error_code: string | null;
  }> };
}

export function AgentBilling() {
  const ui = useUiText();
  const [report, setReport] = useState<Statement | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const lock = useRef(false);
  async function run(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setReport(null);
    setMessage('');
    setError('');
    try {
      await operation();
    } catch (err) {
      setError(err instanceof Error ? err.message : ui('ab_error'));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function read() {
    setReport(await request<Statement>(account + 'statement'));
  }
  async function logout() {
    const result = await request<{ remote_revocation: string; local_store_cleared: boolean }>(account + 'logout', 'POST');
    setMessage(ui(!result.local_store_cleared || result.remote_revocation === 'unconfirmed' ? 'ab_warning' : 'ab_out'));
  }
  async function reconcile() {
    const result = await request<{ settled: number; pending: number }>(account + 'reconcile', 'POST');
    setMessage(ui('ab_result', { ...result }));
    await read();
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-5 text-sm text-text">
      <h1 className="font-display text-2xl font-semibold">{ui('ab_title')}</h1>
      <p className="text-secondary">{ui('ab_hint')}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void run(read)}>{ui('ab_read')}</Button>
        {report && <Button onClick={() => void run(reconcile)}>{ui('ab_reconcile')}</Button>}
        <Button variant="ghost" onClick={() => void run(logout)}>{ui('ab_logout')}</Button>
      </div>
      {busy && <p role="status">{ui('ui_loading_workspace')}</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
      {!report && !busy && <form className="space-y-3 rounded-card border border-line bg-panel p-5"
        method="post" onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          e.currentTarget.reset();
          void run(async () => {
            const session = await request<{ state: string }>(account + 'login', 'POST',
              { username: data.get('username'), password: data.get('password') });
            if (session.state !== 'active') throw new Error(ui('ab_error'));
            await read();
          });
        }}>
        <Input autoComplete="username" required maxLength={256} name="username" aria-label={ui('ab_user')} placeholder={ui('ab_user')} />
        <Input autoComplete="current-password" required maxLength={1024} name="password" type="password"
          aria-label={ui('ab_password')} placeholder={ui('ab_password')} />
        <Button type="submit" variant="outline">{ui('ab_login')}</Button>
      </form>}
      {report && <>
        <p>{ui('ab_account', { uid: report.uid })}</p>
        <dl className="grid gap-3 sm:grid-cols-2">
          {amounts.map((field) => <div key={field} className="rounded-card border border-line bg-panel p-4">
            <dt className="text-secondary">{ui(`ab_${field}`)}</dt>
            <dd className="break-all text-lg font-semibold tabular-nums">{'$' + report.totals[field]}</dd>
          </div>)}
        </dl>
        <h2 className="font-semibold">{ui('ab_tasks')}</h2>
        {!report.task_charges.length && <p>{ui('ab_no_tasks')}</p>}
        {report.task_charges.map((row) => <article key={row.request_id} className="break-all border-b border-line pb-3">
          <strong>{row.task}</strong> · {row.request_id}
          <p>{ui('ab_hold', { amount: row.reserved_usd })} · {row.charged_usd === null
            ? ui('ab_pending') : ui('ab_charged', { amount: row.charged_usd })}</p>
        </article>)}
        <h2 className="font-semibold">{ui('ab_usage', { count: report.usage.data.length, total: report.usage.total })}</h2>
        {report.usage.total !== report.usage.data.length && <p>{ui('ab_partial')}</p>}
        {report.usage.data.map((row, i) => <article key={i} className="break-all border-b border-line pb-3">
          <strong>{row.model}</strong> · {'$' + row.cost_usd} · {row.status_code} {row.error_code}
          <p className="text-secondary">{new Date(row.created_at).toLocaleString()} · {row.request_id}</p>
        </article>)}
      </>}
    </fieldset>
  );
}
