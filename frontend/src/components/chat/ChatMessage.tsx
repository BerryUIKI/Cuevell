import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Layers, Plus, RefreshCw, Sparkles, WandSparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { BrandMark } from '../shell/BrandMark';
import { Markdown } from './Markdown';
import { GenerationBatch } from './GenerationBatch';
import { resultMediaUrl } from '../../chat/references';
import {
  assistantMarkdown,
  batchLine,
  canRetryJob,
  jobCancelNotice,
  jobIsActive,
  jobStageLabel,
  jobResults,
} from '../../chat/summary';
import type { ChatJob, ChatMessage, ChatReference, ChatResult } from '../../chat/types';
import { cn } from '../../utils/cn';

/** Decorative mark/label; the surrounding content names them. */
const DECORATIVE = '';

export interface MessageActions {
  onSelectResult: (messageId: string, resultIndex: number) => void;
  onEditResult: (message: ChatMessage, result: ChatResult, resultIndex: number) => void;
  onVariationResult: (message: ChatMessage, result: ChatResult, resultIndex: number) => void;
  onReferenceResult: (message: ChatMessage, result: ChatResult, resultIndex: number) => void;
  onDownloadResult: (message: ChatMessage, result: ChatResult, resultIndex: number) => void;
  onRetry: (messageId: string) => void;
  onCancel: (messageId: string) => void;
  onNotice: (notice: string) => void;
}

interface ChatMessageProps {
  message: ChatMessage;
  selected: { messageId: string; resultIndex: number } | null;
  actions: MessageActions;
}

/** One user or assistant turn, matching the Chat study. */
export function ChatMessageItem({ message, selected, actions }: ChatMessageProps) {
  const ui = useUiText();
  if (message.role === 'user') {
    return (
      <div className="mt-4 flex flex-col items-end [@media(max-height:800px)]:mt-3">
        <div className="w-fit max-w-[82%] whitespace-pre-wrap rounded-[20px_20px_4px_20px] bg-hover px-[18px] py-[13px] text-[15px] leading-[1.5] text-text [overflow-wrap:anywhere] [@media(max-height:800px)]:px-[13px] [@media(max-height:800px)]:py-[9px]">
          {message.references?.map((reference) => (
            <ReferencePreview key={reference.assetId} reference={reference} className="mb-2 ml-auto" />
          ))}
          {message.content}
        </div>
      </div>
    );
  }
  return <AssistantTurn message={message} selected={selected} actions={actions} ui={ui} />;
}

function ReferencePreview({ reference, className }: { reference: ChatReference; className?: string }) {
  return (
    <img
      src={reference.previewUrl}
      alt={DECORATIVE}
      title={reference.name}
      className={cn('block h-[60px] w-[60px] rounded-[6px] object-cover', className)}
    />
  );
}

function AssistantTurn({ message, selected, actions, ui }: {
  message: ChatMessage;
  selected: { messageId: string; resultIndex: number } | null;
  actions: MessageActions;
  ui: ReturnType<typeof useUiText>;
}) {
  const job = message.job;
  const text = job ? assistantMarkdown(job, ui) : message.content;
  const active = job ? jobIsActive(job) : false;
  const results = job ? jobResults(job) : [];
  const selectedIndex = selected?.messageId === message.id ? selected.resultIndex : (results.length > 0 ? 0 : null);
  if (!job && !message.content) return null;
  return (
    <div className="mb-3.5 mt-[22px] [@media(max-height:800px)]:my-3">
      <div className="flex items-start gap-[11px] text-[15px] text-text">
        <BrandMark className="mt-0.5 h-[23px] w-auto shrink-0" label={DECORATIVE} />
        <div className="min-w-0 flex-1">
          {text && <Markdown source={text} />}
          {job && active && <GenerationStatus job={job} messageId={message.id} onCancel={actions.onCancel} />}
          {job && (
            <GenerationBatch
              tasks={job.tasks}
              selectedResultIndex={selectedIndex}
              onSelect={(resultIndex) => actions.onSelectResult(message.id, resultIndex)}
            />
          )}
          {job && results.length > 0 && (
            <p className="mb-1 mt-[13px] font-data text-[12px] leading-[20px] tracking-[0.03em] text-secondary">
              {batchLine(job.request, results.length)}
            </p>
          )}
          {job && !active && (
            <ResultActions
              job={job}
              message={message}
              results={results}
              actions={actions}
              ui={ui}
            />
          )}
          {job && (job.cancelNotice || job.notice) && !active && (
            <p role="status" className="mt-1 text-xs text-warning">
              {job.cancelNotice ? jobCancelNotice(job, ui) : job.notice}
            </p>
          )}
        </div>
      </div>
      {!job && message.content && <CopyReply text={message.content} />}
    </div>
  );
}

function GenerationStatus({ job, messageId, onCancel }: { job: ChatJob; messageId: string; onCancel: (messageId: string) => void }) {
  const ui = useUiText();
  const stage = jobStageLabel(job, ui);
  const cancellable = job.tasks.some((task) => task.taskId && !['succeeded', 'cached', 'failed', 'cancelled', 'interrupted', 'outcome-unknown'].includes(task.status) && task.status !== 'cancel-requested');
  const cancelling = job.tasks.some((task) => task.status === 'cancel-requested');
  return (
    <div role="status" className="mt-3 flex flex-wrap items-center gap-3 text-xs text-secondary">
      <span className="inline-flex items-center gap-1.5">
        <RefreshCw className={cn('h-3.5 w-3.5', !cancelling && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" strokeWidth={1.75} />
        <span>{stage || ui('ui_chat_job_submitting')}</span>
      </span>
      <span className="font-data text-[12px] tracking-[0.03em]">
        {ui('ui_chat_task_progress', {
          index: Math.min(job.tasks.filter((task) => task.taskId).length || 1, job.request.count),
          total: job.request.count,
        })}
      </span>
      {cancellable && (
        <button
          type="button"
          onClick={() => onCancel(messageId)}
          className="cv-focus-ring rounded-[7px] px-2 py-1 text-[13px] font-medium text-secondary transition-colors duration-fast hover:bg-hover hover:text-text"
        >
          {ui('ui_chat_job_cancel')}
        </button>
      )}
    </div>
  );
}

const ACTION_CLASS =
  'cv-focus-ring inline-flex items-center gap-1.5 rounded-[8px] px-2 py-1.5 text-[13px] text-secondary transition-colors duration-fast hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-45';

function ResultActions({ job, message, results, actions, ui }: {
  job: ChatJob;
  message: ChatMessage;
  results: ChatResult[];
  actions: MessageActions;
  ui: ReturnType<typeof useUiText>;
}) {
  const primary = results[0];
  const primaryIndex = primary ? job.tasks.find((task) => task.result === primary)?.index ?? 0 : 0;
  const hasResult = Boolean(primary);
  const retryable = canRetryJob(job);
  return (
    <div role="group" aria-label={ui('ui_chat_message_actions')} className="mb-5 mt-1.5 flex flex-wrap items-center gap-[3px]">
      {hasResult && (
        <>
          <ActionButton icon={WandSparkles} label={ui('ui_chat_action_edit')} onClick={() => actions.onEditResult(message, primary, primaryIndex)} />
          <ActionButton icon={Sparkles} label={ui('ui_chat_action_variation')} onClick={() => actions.onVariationResult(message, primary, primaryIndex)} />
          <ActionButton icon={Layers} label={ui('ui_chat_action_reference')} onClick={() => actions.onReferenceResult(message, primary, primaryIndex)} />
          <ActionButton icon={Download} label={ui('ui_chat_action_download')} onClick={() => actions.onDownloadResult(message, primary, primaryIndex)} />
        </>
      )}
      {retryable && <ActionButton icon={RefreshCw} label={ui('ui_chat_action_retry')} onClick={() => actions.onRetry(message.id)} />}
      {results.length > 0 && <CopyResultButton results={results} label={ui('ui_chat_action_copy')} copiedLabel={ui('ui_chat_action_copied')} onNotice={actions.onNotice} />}
      {!hasResult && results.length === 0 && !retryable && <ActionButton icon={Plus} label={ui('ui_chat_action_more')} disabled />}
    </div>
  );
}

function ActionButton({ icon: Icon, label, onClick, disabled }: { icon: LucideIcon; label: string; onClick?: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={ACTION_CLASS}>
      <Icon className="h-[16px] w-[16px]" aria-hidden="true" strokeWidth={1.75} />
      <span>{label}</span>
    </button>
  );
}

function CopyResultButton({ results, label, copiedLabel, onNotice }: {
  results: ChatResult[];
  label: string;
  copiedLabel: string;
  onNotice: (notice: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    const lines = results
      .map((result) => resultMediaUrl(result))
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      setCopied(true);
    } catch {
      onNotice(lines);
    }
  };
  return (
    <button type="button" onClick={() => void copy()} className={ACTION_CLASS}>
      {copied ? <Check className="h-[16px] w-[16px]" aria-hidden="true" strokeWidth={1.75} /> : <Copy className="h-[16px] w-[16px]" aria-hidden="true" strokeWidth={1.75} />}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
}

function CopyReply({ text }: { text: string }) {
  const ui = useUiText();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable (non-secure context); nothing is claimed.
    }
  };
  return (
    <div className="ml-[34px] mt-1.5">
      <button type="button" onClick={() => void copy()} className={ACTION_CLASS} aria-label={ui('ui_chat_copy_message')}>
        {copied ? <Check className="h-[16px] w-[16px]" aria-hidden="true" strokeWidth={1.75} /> : <Copy className="h-[16px] w-[16px]" aria-hidden="true" strokeWidth={1.75} />}
        <span>{copied ? ui('ui_chat_action_copied') : ui('ui_chat_action_copy')}</span>
      </button>
    </div>
  );
}
