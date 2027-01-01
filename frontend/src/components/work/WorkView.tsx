import { create } from 'zustand';
import { useEffect, useRef, useState } from 'react';
import { request, scope, workspace, type Note, type Plan, type Brief } from '../../api/agentWorkspace';
import { useProjectStore } from '../../stores/useProjectStore';
import { AgentBilling } from './AgentBilling';
import { useAgentRounds } from './useAgentRounds';
import { TaskCard } from './TaskCard';
import { TaskEditor } from './TaskEditor';
import { AgentMemory } from './AgentMemory';
import { Button } from '../ui/Button';
import { Layers } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';

const useBrief = create<{ drafts: Record<string, string> }>(() => ({ drafts: {} }));

export function WorkView({ focusId = null }: { focusId?: string | null }) {
  const project = useProjectStore((state) => state.currentProject);
  return <Workspace focusId={focusId} key={project?.id ?? ''} project={project?.id ?? null} name={project?.name} />;
}

function Workspace({ project, name, focusId }: { focusId: string | null; project: string | null; name?: string }) {
  const ui = useUiText();
  const key = 'draft:' + (project ?? '');
  const goal = useBrief((state) => state.drafts[key] ?? '');
  const edit = (value: string) => useBrief.setState(({ drafts }) => ({ drafts: { ...drafts, [key]: value } }));
  const [tab, setTab] = useState<'brief' | 'memory' | 'tasks' | 'billing'>('brief');
  const [plans, setPlans] = useState<Plan[]>([]);
  const [editor, setEditor] = useState<{ brief: Brief; plan?: Plan } | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (!focusId || !/^[a-z0-9-]+$/i.test(focusId)) return;
    void run(async () => {
      const selected = await request<Plan>(workspace + 'tasks/' + focusId + scope(project));
      setPlans([selected]);
      setTab('tasks');
    });
  }, [focusId, project]);
  const stalled = useAgentRounds(tab === 'tasks' && !editor, plans, setPlans);
  async function run(operation?: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await operation?.();
      setNotes(await request<Note[]>(workspace + 'notes' + scope(project)));
    } catch (err) {
      setNotes([]);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function openTasks(prepare = false) {
    void run(async () => {
      const tasks = await request<Plan[]>(workspace + 'tasks' + scope(project));
      setPlans(tasks);
      setEditor(prepare ? { brief: { goal, planner: 'offline', corrections: 2, background: true, project_id: project, model: null, images: 1, ratio: '1:1', notes: [] } } : null);
      setTab('tasks');
    });
  }
  function submit(plan: Plan | undefined, command: object) {
    void run(async () => {
      const updated = await request<Plan>(workspace + 'tasks' + (plan ? '/' + plan.id : ''), 'POST',
        plan ? { project_id: project, revision: plan.revision, ...command } : command);
      setPlans((old) => [updated, ...old.filter((item) => item.id !== updated.id)]);
      setEditor(null);
      if (!plan) edit('');
    });
  }
  return (
    <main className="mx-auto w-full max-w-3xl overflow-auto px-6 py-16">
      <fieldset disabled={busy} className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Layers className="h-5 w-5 text-focus" aria-hidden="true" />
        <strong className="mr-auto text-sm text-text">{name ?? ui('aw_personal')}</strong>
        <Button aria-pressed={tab === 'brief'} variant={tab === 'brief' ? 'secondary' : 'ghost'}
          onClick={() => setTab('brief')}>{ui('ui_agent_goal')}</Button>
        <Button aria-pressed={tab === 'tasks'} variant={tab === 'tasks' ? 'secondary' : 'ghost'}
          onClick={() => openTasks()}>{ui('aw_tasks')}</Button>
        <Button aria-pressed={tab === 'memory'} variant={tab === 'memory' ? 'secondary' : 'ghost'}
          onClick={() => { setTab('memory'); void run(); }}>{ui('aw_memory')}</Button>
        <Button aria-pressed={tab === 'billing'} variant={tab === 'billing' ? 'secondary' : 'ghost'}
          onClick={() => { setError(''); setTab('billing'); }}>{ui('ab_tab')}</Button>
      </div>
      {tab === 'tasks' && typeof Notification !== 'undefined' && Notification.permission === 'default' &&
        <Button size="sm" variant="ghost" onClick={() => {
          void Notification.requestPermission().then((permission) => {
            if (permission !== 'granted') setError(ui('aw_alert_denied'));
          }).catch(() => setError(ui('aw_alert_denied')));
        }}>{ui('aw_enable_alerts')}</Button>}
      {busy && <p role="status">{ui('ui_loading_workspace')}</p>}
      {error && <p role="alert" className="break-words text-danger">{error}</p>}
      {tab === 'billing' ? <AgentBilling /> : tab === 'tasks' ? editor ? (
        <TaskEditor initial={editor.brief} notes={notes} cancel={() => setEditor(null)}
          save={(brief) => submit(editor.plan, editor.plan ? { action: 'revise', replacement: brief } : brief)} />
      ) : <>
        {!plans.length && !busy && !error && <p>{ui('aw_empty')}</p>}
        {plans.map((plan) => <TaskCard key={plan.id} plan={plan} notes={notes} stalled={stalled.includes(plan)}
          revise={() => setEditor({ plan, brief: plan.brief })}
          act={(action, delivery) => submit(plan, { action, delivery })} />)}
      </> : tab === 'memory' ? <AgentMemory project={project} notes={notes} run={run} /> : <>

      <h1 className="font-display text-3xl font-bold tracking-tight text-text">{ui('ui_agent_brief_title')}</h1>
      <p className="mt-2 text-sm text-secondary">{ui('ui_agent_brief_scope')}</p>
      <div className="mt-6 rounded-card border border-line bg-panel p-5">
        <label className="text-sm font-medium text-text" htmlFor="agent-goal">{ui('ui_agent_goal')}</label>
        <textarea id="agent-goal" maxLength={4000} value={goal} onChange={(event) => edit(event.target.value)}
          placeholder={ui('ui_agent_goal_hint')}
          className="cv-focus-ring mt-3 min-h-40 w-full resize-y rounded-control bg-bg p-4 text-text" />
        <p role="status" className="mt-3 text-sm text-secondary">
          {ui(goal.trim() ? 'ui_agent_brief_ready' : 'ui_agent_brief_empty')}
        </p>
        <Button className="mt-4" variant="primary" disabled={!goal.trim()} onClick={() => openTasks(true)}>
          {ui('aw_prepare')}
        </Button>
      </div>
      </>}
      </fieldset>
    </main>
  );
}
