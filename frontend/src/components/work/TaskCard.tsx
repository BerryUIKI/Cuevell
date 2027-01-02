import { useState } from 'react';
import { type Note, type Plan, resolveNotes } from '../../api/agentWorkspace';
import { VisualReport } from './VisualReport';
import { AgentImage } from './AgentImage';
import { useUiText } from '../../i18n/useUiText';
import { Button } from '../ui/Button';
import { DocumentActions } from './DocumentActions';
import { TextArea } from '../ui/Field';

export type Action = 'retry' | 'accept' | 'approve' | 'pause' | 'resume' | 'takeover' | 'deliver' | 'stop' | 'check';

interface Props {
  plan: Plan;
  stalled: boolean;
  notes: Note[];
  revise: () => void;
  act: (action: Action, delivery?: string) => void;
}

export function TaskCard({ plan, notes, revise, act, stalled }: Props) {
  const ui = useUiText();
  const [delivery, setDelivery] = useState('');
  const { brief, status, cursor, calls = [] } = plan;
  const bodies = resolveNotes(brief.notes, notes);
  const review = status === 'review';
  const attention = status === 'attention';
  const refining = status === 'refining';
  const imageIssue = attention && plan.outputs[plan.outputs.length - 1]?.inspection;
  const editable = review || attention || status === 'paused' || status === 'manual';
  const closed = status === 'completed' || status === 'stopped';
  const latest = new Map(plan.outputs.map((output, index) => [output.step, index]));
  const start = cursor ? (latest.get('brief') ?? 0) : plan.outputs.length;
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
      {!!brief.corrections && !closed && !cursor && <p className="text-xs text-secondary">
        {ui('aw_review_terms', { n: brief.corrections })}
      </p>}
      {!!plan.rounds?.length && <section className="space-y-2 border-l-2 border-line pl-3">
        <h3 className="font-semibold">{ui('aw_history')}</h3>
        {plan.rounds.map((round) => <div key={round.revision}>
          <p>{ui('aw_round', { revision: round.revision, result: ui(`aw_${round.result}`) })}</p>
          {round.findings.map((finding, i) => <p key={i} className="break-words text-xs text-secondary">{finding}</p>)}
        </div>)}
      </section>}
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
      {brief.vision && !closed && <p className="text-xs text-secondary">{ui('av_scope')}</p>}
      {review && !!cursor && brief.model && <div className="space-y-2 rounded-control bg-bg p-4">
        <h3 className="font-semibold">{ui('aw_render_input')}</h3>
        <pre className="whitespace-pre-wrap break-words font-sans">
          {[calls.find((c) => c.tool === 'prompt')?.items[0] ?? brief.goal, ...(bodies ?? [])].join('\n')}
        </pre>
      </div>}
      {plan.outputs.map((output, i) => {
        const earlier = output.step !== 'manual' && (i < start || output.status === 'rejected'
          || (output.step !== 'image' && latest.get(output.step) !== i));
        const card = (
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
            {output.inspection && <p className="text-sm">{output.inspection.findings.join(' ') || ui('av_technical')}</p>}
            {output.visual && <VisualReport report={output.visual} />}
            {output.visual_unavailable && <p role="status">{ui('av_unavailable')}</p>}
            {output.asset_id && <AgentImage key={output.asset_id} id={output.asset_id} project={brief.project_id} />}
          </section>
        );
        return earlier ? <details key={i} className="rounded-control border border-line p-3">
          <summary className="cursor-pointer text-xs text-secondary">
            {ui('aw_previous', { step: ui(`aw_${output.step}`), revision: output.revision })}
          </summary>
          {card}
        </details> : card;
      }).reverse()}
      {status === 'manual' && <TextArea aria-label={ui('aw_delivery')} placeholder={ui('aw_delivery')}
        maxLength={4000} value={delivery} onChange={(event) => setDelivery(event.target.value)} />}
      {stalled && <p role="alert" className="text-danger">{ui('aw_stalled')}</p>}
      {!closed && <div className="flex flex-wrap gap-2">
        {review && <Button variant="primary" disabled={!bodies} onClick={() => act('approve')}>
          {ui(cursor ? 'aw_approve_image' : calls.length ? 'aw_approve_tools' : 'aw_approve_brief')}
        </Button>}
        {attention && (!imageIssue || imageIssue.readable) && <Button disabled={!bodies} onClick={() => act('accept')}>{ui('aw_accept')}</Button>}
        {imageIssue && <Button onClick={() => act('retry')}>{ui('aw_retry')}</Button>}
        {(review || refining) && <Button onClick={() => act('pause')}>{ui('aw_pause')}</Button>}
        {(status === 'paused' || status === 'manual') && <Button onClick={() => act('resume')}>{ui(plan.pending ? 'aw_continue' : 'aw_resume')}</Button>}
        {editable && <Button onClick={revise}>{ui('aw_edit')}</Button>}
        {(review || attention || refining || status === 'paused') && <Button onClick={() => act('takeover')}>{ui('aw_takeover')}</Button>}
        {status === 'manual' && <Button disabled={!delivery.trim()} onClick={() => act('deliver', delivery)}>{ui('aw_deliver')}</Button>}
        {(stalled || status === 'blocked' || (status === 'running' && !brief.corrections)) && <Button onClick={() => act('check')}>{ui('aw_check')}</Button>}
        <Button variant="ghost" onClick={() => { if (window.confirm(ui('aw_confirm_stop'))) act('stop'); }}>{ui('aw_stop')}</Button>
      </div>}
    </article>
  );
}
