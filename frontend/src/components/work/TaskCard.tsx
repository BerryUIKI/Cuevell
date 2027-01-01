import { useState } from 'react';
import { type Note, type Plan, resolveNotes } from '../../api/agentWorkspace';
import { assetContentUrl } from '../../api/workspace';
import { useUiText } from '../../i18n/useUiText';
import { Button } from '../ui/Button';
import { DocumentActions } from './DocumentActions';
import { TextArea } from '../ui/Field';

export type Action = 'approve' | 'pause' | 'resume' | 'takeover' | 'deliver' | 'stop' | 'check';

interface Props {
  plan: Plan;
  notes: Note[];
  revise: () => void;
  act: (action: Action, delivery?: string) => void;
}

export function TaskCard({ plan, notes, revise, act }: Props) {
  const ui = useUiText();
  const [delivery, setDelivery] = useState('');
  const { brief, status, cursor, calls = [] } = plan;
  const bodies = resolveNotes(brief.notes, notes);
  const review = status === 'review';
  const editable = review || status === 'paused' || status === 'manual';
  const closed = status === 'completed' || status === 'stopped';
  const count = brief.model ? brief.images + 1 : 1;
  return (
    <article className="space-y-4 rounded-card border border-line bg-panel p-5 text-sm text-text">
      <header className="flex flex-wrap items-center justify-between gap-2 text-xs text-secondary">
        <strong className="rounded-full bg-hover px-3 py-1">{ui(`aw_${status}`)}</strong>
        <time dateTime={plan.updated_at}>{new Date(plan.updated_at).toLocaleString()}</time>
      </header>
      <h2 className="whitespace-pre-wrap break-words text-base font-semibold">{brief.goal}</h2>
      <p>{ui(plan.outputs[plan.outputs.length - 1]?.step === 'manual' ? 'aw_automatic' : 'aw_steps', { done: String(cursor), total: String(count) })}
        {brief.model && <span className="break-all"> · {brief.images} × {brief.ratio} · {brief.model}</span>}
      </p>
      {bodies?.map((body, index) => <blockquote key={index} className="break-words border-l-2 border-line pl-3 text-secondary">{body}</blockquote>)}
      {!bodies && !closed && <p role="alert" className="text-danger">{ui('aw_changed')}</p>}
      {!!calls.length && !closed && !cursor && (
        <section className="space-y-3 rounded-control bg-bg p-4">
          <h3 className="font-semibold">{ui('aw_documents')}</h3>
          <p className="text-xs text-secondary">{ui('aw_batch')}</p>
          {calls.map(({ tool, items }) => <div key={tool}>
            <h4 className="mb-1 font-medium">{ui(`aw_${tool}`)}</h4>
            <ol className="list-decimal space-y-1 pl-5">
              {items.map((item, i) => <li key={i} className="whitespace-pre-wrap break-words">{item}</li>)}
            </ol>
          </div>)}
        </section>
      )}
      {review && !!cursor && brief.model && <div className="space-y-2 rounded-control bg-bg p-4">
        <h3 className="font-semibold">{ui('aw_render_input')}</h3>
        <pre className="whitespace-pre-wrap break-words font-sans">
          {[calls.find((c) => c.tool === 'prompt')?.items[0] ?? brief.goal, ...(bodies ?? [])].join('\n')}
        </pre>
      </div>}
      {plan.outputs.map((output, i) => (
        <section key={i} className="space-y-2 rounded-control bg-bg p-3">
          <p className="break-all text-xs text-secondary">
            {ui('aw_output', {
              step: ui(`aw_${output.step}`),
              status: output.status === 'completed' ? ui('aw_completed') : output.status,
              revision: output.revision,
            })} {output.run_id}
          </p>
          {output.text && <>
            <pre className="whitespace-pre-wrap break-words font-sans">{output.text}</pre>
            <a className="underline" download={plan.id + '-' + i + '.md'}
              href={'data:text/markdown;charset=utf-8,' + encodeURIComponent(output.text)}>{ui('aw_download')}</a>
            <DocumentActions title={ui(`aw_${output.step}`)} text={output.text} prompt={output.step === 'prompt'} />
          </>}
          {output.asset_id && <a download href={assetContentUrl(output.asset_id)}>
            <img alt={brief.goal} className="max-h-80 rounded-control" src={assetContentUrl(output.asset_id)} />
            {ui('aw_download')}
          </a>}
        </section>
      ))}
      {status === 'manual' && <TextArea aria-label={ui('aw_delivery')} placeholder={ui('aw_delivery')}
        maxLength={4000} value={delivery} onChange={(event) => setDelivery(event.target.value)} />}
      {!closed && <div className="flex flex-wrap gap-2">
        {review && <Button variant="primary" disabled={!bodies} onClick={() => act('approve')}>
          {ui(cursor ? 'aw_approve_image' : calls.length ? 'aw_approve_tools' : 'aw_approve_brief')}
        </Button>}
        {review && <Button onClick={() => act('pause')}>{ui('aw_pause')}</Button>}
        {(status === 'paused' || status === 'manual') && <Button onClick={() => act('resume')}>{ui('aw_resume')}</Button>}
        {editable && <Button onClick={revise}>{ui('aw_edit')}</Button>}
        {(review || status === 'paused') && <Button onClick={() => act('takeover')}>{ui('aw_takeover')}</Button>}
        {status === 'manual' && <Button disabled={!delivery.trim()} onClick={() => act('deliver', delivery)}>{ui('aw_deliver')}</Button>}
        {!editable && <Button onClick={() => act('check')}>{ui('aw_check')}</Button>}
        <Button variant="ghost" onClick={() => { if (window.confirm(ui('aw_confirm_stop'))) act('stop'); }}>{ui('aw_stop')}</Button>
      </div>}
    </article>
  );
}
