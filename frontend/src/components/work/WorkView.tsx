import { create } from 'zustand';
import { Layers } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';

interface Brief {
  goal: string;
  edit: (goal: string) => void;
}

// Keep unsent text in window memory across route changes.
const useBrief = create<Brief>((set) => ({ goal: '', edit: (goal) => set({ goal }) }));

export function WorkView() {
  const ui = useUiText();
  const { goal, edit } = useBrief();
  return (
    <main className="mx-auto w-full max-w-3xl overflow-auto px-6 py-16">
      <Layers className="mb-5 h-7 w-7 text-focus" aria-hidden="true" />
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
    </main>
  );
}
