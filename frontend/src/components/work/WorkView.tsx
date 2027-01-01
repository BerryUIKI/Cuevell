import { create } from 'zustand';
import { useRef, useState } from 'react';
import { request, scope, workspace, type Note } from '../../api/agentWorkspace';
import { useProjectStore } from '../../stores/useProjectStore';
import { AgentMemory } from './AgentMemory';
import { Button } from '../ui/Button';
import { Layers } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';

const useBrief = create<{ drafts: Record<string, string> }>(() => ({ drafts: {} }));

export function WorkView() {
  const project = useProjectStore((state) => state.currentProject);
  return <Workspace key={project?.id ?? ''} project={project?.id ?? null} name={project?.name} />;
}

function Workspace({ project, name }: { project: string | null; name?: string }) {
  const ui = useUiText();
  const key = 'draft:' + (project ?? '');
  const goal = useBrief((state) => state.drafts[key] ?? '');
  const edit = (value: string) => useBrief.setState(({ drafts }) => ({ drafts: { ...drafts, [key]: value } }));
  const [tab, setTab] = useState<'brief' | 'memory'>('brief');
  const [notes, setNotes] = useState<Note[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function run(operation?: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await operation?.();
      setNotes(await request<Note[]>(workspace + 'notes' + scope(project)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto w-full max-w-3xl overflow-auto px-6 py-16">
      <fieldset disabled={busy} className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Layers className="h-5 w-5 text-focus" aria-hidden="true" />
        <strong className="mr-auto text-sm text-text">{name ?? ui('aw_personal')}</strong>
        <Button aria-pressed={tab === 'brief'} variant={tab === 'brief' ? 'secondary' : 'ghost'}
          onClick={() => setTab('brief')}>{ui('ui_agent_goal')}</Button>
        <Button aria-pressed={tab === 'memory'} variant={tab === 'memory' ? 'secondary' : 'ghost'}
          onClick={() => { setTab('memory'); void run(); }}>{ui('aw_memory')}</Button>
      </div>
      {busy && <p role="status">{ui('ui_loading_workspace')}</p>}
      {error && <p role="alert" className="break-words text-danger">{error}</p>}
      {tab === 'memory' ? <AgentMemory project={project} notes={notes} run={run} /> : <>

      <h1 className="font-display text-3xl font-bold tracking-tight text-text">{ui('ui_agent_brief_title')}</h1>
      <p className="mt-2 text-sm text-secondary">{ui('ui_agent_brief_scope')}</p>
      <div className="mt-6 rounded-card border border-line bg-panel p-5">
        <label className="text-sm font-medium text-text" htmlFor="agent-goal">{ui('ui_agent_goal')}</label>
        <textarea id="agent-goal" value={goal} onChange={(event) => edit(event.target.value)}
          placeholder={ui('ui_agent_goal_hint')}
          className="cv-focus-ring mt-3 min-h-40 w-full resize-y rounded-control bg-bg p-4 text-text" />
        <p role="status" className="mt-3 text-sm text-secondary">
          {ui(goal.trim() ? 'ui_agent_brief_ready' : 'ui_agent_brief_empty')}
        </p>
      </div>
      </>}
      </fieldset>
    </main>
  );
}
