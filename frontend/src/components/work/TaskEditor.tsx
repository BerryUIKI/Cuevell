import { useState } from 'react';
import { resolveNotes, type Brief, type Note, type Planner } from '../../api/agentWorkspace';
import { useUiText } from '../../i18n/useUiText';
import { localModelAvailable, localModelFilename, useCreationSetupStore } from '../../stores/useCreationSetupStore';
import { Button } from '../ui/Button';
import { Select, TextArea } from '../ui/Field';

interface Props {
  initial: Brief;
  notes: Note[];
  save: (brief: Brief) => void;
  cancel: () => void;
}

export function TaskEditor({ initial, notes, save, cancel }: Props) {
  const ui = useUiText();
  const [brief, setBrief] = useState(initial);
  const models = useCreationSetupStore((state) => state.models);
  const names = [...new Set(models.filter((m) => m.is_ready && localModelAvailable(m, 'comfyui')).map(localModelFilename))];
  const stale = !resolveNotes(brief.notes, notes);
  return (
    <section className="space-y-4 rounded-card border border-line bg-panel p-5 text-sm">
      <TextArea value={brief.goal} aria-label={ui('ui_agent_goal')} maxLength={4000}
        onChange={(e) => setBrief({ ...brief, goal: e.target.value })} />
      <Select aria-label={ui('aw_planner')} value={brief.planner ?? 'brief'}
        onChange={(e) => setBrief({ ...brief, planner: e.target.value as Planner })}>
        <option value="offline">{ui('aw_offline')}</option>
        <option value="llama">{ui('aw_llama')}</option>
        <option value="brief">{ui('aw_brief')}</option>
      </Select>
      {brief.planner === 'llama' && <p className="text-secondary">{ui('aw_local_input')}</p>}
      <div className="space-y-2 rounded-control bg-bg p-3">
        <label htmlFor="agent-corrections" className="block font-medium">{ui('aw_quality')}</label>
        <Select id="agent-corrections" value={brief.corrections ?? 0}
          onChange={(e) => setBrief({ ...brief, corrections: Number(e.target.value) })}>
          <option value={0}>{ui('aw_disabled')}</option>
          {[1, 2, 3].map((n) => <option key={n} value={n}>{ui('aw_limit', { n })}</option>)}
        </Select>
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={brief.background ?? false}
            onChange={(e) => setBrief({ ...brief, background: e.target.checked })} />
          {ui('aw_background')}
        </label>
        {!!brief.corrections && <p className="text-xs text-secondary">{ui('aw_quality_hint')}</p>}
      </div>
      <p className="text-secondary">{ui('aw_policy')}</p>
      <div className="flex flex-wrap gap-2">
        <Select aria-label={ui('aw_model')} value={brief.model ?? ''}
          onChange={(e) => setBrief({ ...brief, model: e.target.value || null })}>
          <option value="">{ui('aw_brief_only')}</option>
          {brief.model && !names.includes(brief.model) && <option disabled>{brief.model}</option>}
          {names.map((name) => <option key={name}>{name}</option>)}
        </Select>
        {brief.model && <>
          <Select aria-label={ui('aw_images')} value={brief.images}
            onChange={(e) => setBrief({ ...brief, images: Number(e.target.value) })}>
            {[1, 2, 3, 4].map((n) => <option key={n}>{n}</option>)}
          </Select>
          <Select aria-label={ui('aw_ratio')} value={brief.ratio}
            onChange={(e) => setBrief({ ...brief, ratio: e.target.value })}>
            {['1:1', '16:9', '9:16'].map((ratio) => <option key={ratio}>{ratio}</option>)}
          </Select>
        </>}
      </div>
      {stale && <Button onClick={() => setBrief({ ...brief, notes: [] })}>{ui('aw_reset_notes')}</Button>}
      {notes.filter((n) => n.enabled).map(({ id, revision, body }) => {
        const checked = brief.notes.some((p) => p.id === id && p.revision === revision);
        return <label key={id} className="flex items-start gap-3 break-words">
          <input type="checkbox" checked={checked} disabled={stale || (!checked && brief.notes.length >= 8)}
            onChange={() => setBrief({ ...brief, notes: checked
              ? brief.notes.filter((pin) => pin.id !== id) : [...brief.notes, { id, revision }] })} />
          <span className="min-w-0">{body}</span>
        </label>;
      })}
      <div className="flex gap-2">
        <Button variant="primary" disabled={stale || !brief.goal.trim() || Boolean(brief.model && !names.includes(brief.model))}
          onClick={() => save(brief)}>{ui('aw_review_plan')}</Button>
        <Button variant="ghost" onClick={cancel}>{ui('ui_cancel')}</Button>
      </div>
    </section>
  );
}
