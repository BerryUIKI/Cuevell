import { useUiText } from '../../i18n/useUiText';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import type { ChatRequestSnapshot } from '../../chat/types';
import { countLabel } from '../../chat/summary';

interface PlanReviewDialogProps {
  snapshot: ChatRequestSnapshot;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Study "Review plan" dialog for remote and batch requests. Shows the exact
 * request that will be sent. Cost and duration estimates have no documented
 * contract, so they are stated as unavailable rather than invented.
 */
export function PlanReviewDialog({ snapshot, onConfirm, onClose }: PlanReviewDialogProps) {
  const ui = useUiText();
  const title = snapshot.count > 1
    ? ui('ui_chat_plan_title_batch')
    : snapshot.remote
      ? ui('ui_chat_plan_title_remote')
      : ui('ui_chat_plan_title_local');
  return (
    <Modal title={title} onClose={onClose} widthClassName="max-w-[520px]">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-[13px]">
        <Row label={ui('ui_chat_plan_prompt')}><span className="block whitespace-pre-wrap [overflow-wrap:anywhere]">{snapshot.prompt}</span></Row>
        <Row label={ui('ui_chat_plan_target')}>{snapshot.remote ? ui('ui_chat_plan_cloud_route') : ui('ui_chat_plan_local_route')}</Row>
        <Row label={ui('ui_chat_plan_model')}><span className="font-data text-[12px]">{snapshot.modelLabel}</span></Row>
        <Row label={ui('ui_chat_plan_ratio')}>{snapshot.ratio}</Row>
        <Row label={ui('ui_chat_plan_count')}>{countLabel(snapshot.count, ui)}</Row>
        <Row label={ui('ui_chat_plan_reference')}>{snapshot.reference ? snapshot.reference.name : ui('ui_chat_plan_none')}</Row>
        <Row label={ui('ui_chat_plan_disclosure')}>
          {snapshot.remote
            ? ui('ui_chat_plan_upload_disclosure', { provider: snapshot.uploadDisclosure || snapshot.modelLabel })
            : ui('ui_chat_plan_local_disclosure')}
        </Row>
        {snapshot.remote && snapshot.uploadDisclosure && (
          <Row label={ui('ui_chat_plan_provider_disclosure')}>
            <span className="text-secondary">{snapshot.uploadDisclosure}</span>
          </Row>
        )}
        <Row label={ui('ui_chat_plan_estimate')}><span className="text-secondary">{ui('ui_chat_plan_estimate_unavailable')}</span></Row>
        <Row label={ui('ui_chat_plan_duration')}><span className="text-secondary">{ui('ui_chat_plan_duration_unavailable')}</span></Row>
      </dl>
      <p className="mt-4 text-xs text-secondary">{ui('ui_chat_plan_note')}</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onClose}>{ui('ui_chat_plan_cancel')}</Button>
        <Button variant="primary" onClick={onConfirm}>{ui('ui_chat_generate_dispatch')}</Button>
      </div>
    </Modal>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-secondary">{label}</dt>
      <dd className="m-0 min-w-0 text-right text-text">{children}</dd>
    </>
  );
}
