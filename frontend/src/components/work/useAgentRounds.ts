import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { request, workspace, type Plan } from '../../api/agentWorkspace';

// Issue only revision-bound checks. The scheduler can never approve a new render.
export function useAgentRounds(
  active: boolean, plans: Plan[], setPlans: Dispatch<SetStateAction<Plan[]>>,
) {
  const [stalled, setStalled] = useState<Plan[]>([]);
  const [lastImage, setLastImage] = useState('');
  const eligible = plans.filter((p) => p.brief.corrections && !stalled.includes(p));
  const images = eligible.filter((p) => p.status === 'running');
  const next = images.findIndex((p) => p.id === lastImage) + 1;
  const current = active ? eligible.find((p) => p.status === 'refining') ?? images[next] ?? images[0] : undefined;

  useEffect(() => {
    if (!current) return;
    let disposed = false;
    const timer = window.setTimeout(async () => {
      try {
        const updated = await request<Plan>(workspace + 'tasks/' + current.id, 'POST', {
          action: 'check', revision: current.revision, project_id: current.brief.project_id,
        });
        if (disposed) return;
        if (updated.id !== current.id || updated.revision < current.revision ||
          (updated.revision === current.revision && current.status !== 'running')) {
          throw new Error('Unexpected review revision');
        }
        if (current.status === 'running') setLastImage(current.id);
        setPlans((old) => old.map((plan) => plan === current ? updated : plan));
      } catch {
        if (!disposed) setStalled((old) => [...old.filter((p) => p.id !== current.id), current]);
      }
    }, current.status === 'running' ? 2000 : 400);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [current, setPlans]);
  return stalled;
}
