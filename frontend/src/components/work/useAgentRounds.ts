import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { request, scope, workspace, type Plan } from '../../api/agentWorkspace';

// Issue only revision-bound checks. The scheduler can never approve a new render.
export function useAgentRounds(
  active: boolean, plans: Plan[], setPlans: Dispatch<SetStateAction<Plan[]>>,
) {
  const [stalled, setStalled] = useState<Plan[]>([]);
  const [lastImage, setLastImage] = useState('');
  const eligible = plans.filter((p) => (p.brief.corrections || p.brief.background) && !stalled.includes(p));
  const images = eligible.filter((p) => p.status === 'running' || (p.status === 'refining' && p.brief.background));
  const next = images.findIndex((p) => p.id === lastImage) + 1;
  const current = active ? eligible.find((p) => p.status === 'refining' && !p.brief.background) ?? images[next] ?? images[0] : undefined;

  useEffect(() => {
    if (!current) return;
    let disposed = false;
    const timer = window.setTimeout(async () => {
      try {
        const path = workspace + 'tasks/' + current.id;
        const updated = current.brief.background
          ? await request<Plan>(path + scope(current.brief.project_id))
          : await request<Plan>(path, 'POST', {
          action: 'check', revision: current.revision, project_id: current.brief.project_id,
        });
        if (disposed) return;
        if (updated.id !== current.id || updated.revision < current.revision ||
          (updated.revision === current.revision && current.status !== 'running' && !current.brief.background)) {
          throw new Error('Unexpected review revision');
        }
        if (current.status === 'running' || current.brief.background) setLastImage(current.id);
        setPlans((old) => old.map((plan) => plan === current ? updated : plan));
      } catch {
        if (!disposed) setStalled((old) => [...old.filter((p) => p.id !== current.id), current]);
      }
    }, current.status === 'running' || current.brief.background ? 1500 : 400);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [current, setPlans]);
  return stalled;
}
