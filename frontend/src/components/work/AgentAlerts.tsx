import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { request, scope, workspace } from '../../api/agentWorkspace';
import { useUiText } from '../../i18n/useUiText';
import { go } from '../../router/router';
import { Button } from '../ui/Button';

interface Notice {
  revision: number;
  task_id: string;
  goal: string;
  status: 'attention' | 'completed' | 'blocked' | 'review';
}

export function AgentAlerts({ project }: { project: string | null }) {
  const ui = useUiText();
  const [items, setItems] = useState<Notice[]>([]);
  const [error, setError] = useState(false);
  const notice = items[0];
  useEffect(() => {
    let closed = false;
    let timer: number;
    const announced = new Set<string>();
    const notifications = new Set<Notification>();
    const path = workspace + 'alerts' + scope(project);
    async function read() {
      try {
        const rows = await request<Notice[]>(path);
        if (closed || !Array.isArray(rows)) return;
        setItems(rows);
        const first = rows[0];
        if (!first || !document.hidden || typeof Notification === 'undefined'
          || Notification.permission !== 'granted') return;
        const tag = first.task_id + '-' + first.revision;
        if (announced.has(tag)) return;
        announced.add(tag);
        const alert = new Notification(ui('aw_alert'), { body: ui(`aw_${first.status}`), tag });
        notifications.add(alert);
        alert.onclose = () => notifications.delete(alert);
        alert.onclick = () => {
          if (!closed) window.focus();
          alert.close();
        };
      } catch {
        // Local service or native notifications may be unavailable. Keep the inbox.
      } finally {
        if (!closed) timer = window.setTimeout(read, 5000);
      }
    }
    void read();
    return () => {
      closed = true;
      clearTimeout(timer);
      notifications.forEach((alert) => alert.close());
    };
  }, [project, ui]);

  if (!notice) return null;
  async function dismiss() {
    setError(false);
    try {
      const query = new URLSearchParams(scope(project));
      query.set('revision', String(notice.revision));
      await request(workspace + 'alerts/' + encodeURIComponent(notice.task_id) + '?' + query, 'DELETE');
      setItems((old) => old.filter((item) => item.task_id !== notice.task_id || item.revision !== notice.revision));
    } catch {
      setError(true);
    }
  }
  return (
    <aside aria-live="polite" className="fixed bottom-10 right-5 z-40 w-80 space-y-2 rounded-card border border-line bg-panel p-4 text-sm text-text shadow-lg">
      <strong className="flex items-center gap-2">
        <Bell size={16} aria-hidden="true" />{ui('aw_alert')} · {ui(`aw_${notice.status}`)}
      </strong>
      <p className="line-clamp-2 break-words text-secondary">{notice.goal}</p>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" onClick={() => {
          go('work', { query: { task: notice.task_id, revision: String(notice.revision) } });
          void dismiss();
        }}>{ui('aw_open_task')}</Button>
        <Button size="sm" variant="ghost" onClick={() => void dismiss()}>{ui('aw_dismiss')}</Button>
      </div>
      {error && <p role="alert">{ui('aw_dismiss_failed')}</p>}
    </aside>
  );
}
