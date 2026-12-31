/**
 * Pure derivation from generation jobs to display state.
 * All user-facing text is passed in through a translator so the store and this
 * module stay independent of React and the i18n catalog.
 */
import type { UiMessageKey, MessageValues } from '../i18n/useUiText';
import type { TaskStatus } from '../types/task';
import {
  isTerminalStatus,
  type ChatCount,
  type ChatFailure,
  type ChatJob,
  type ChatJobStatus,
  type ChatRequestSnapshot,
  type ChatResult,
  type ChatTaskState,
} from './types';

export type ChatTranslator = (key: UiMessageKey, values?: MessageValues) => string;

const SUCCESS = new Set(['succeeded', 'cached']);

export function isSuccessTask(task: ChatTaskState): boolean {
  return SUCCESS.has(task.status);
}

/** Whether a task is still in flight or waiting for a result. */
export function taskIsActive(task: ChatTaskState): boolean {
  return !isTerminalStatus(task.status);
}

/** Completed results of a job in task order. */
export function jobResults(job: ChatJob): ChatResult[] {
  return job.tasks
    .slice()
    .sort((a, b) => a.index - b.index)
    .filter((task) => isSuccessTask(task) && task.result)
    .map((task) => task.result as ChatResult);
}

/** Whether the job still expects updates. */
export function jobIsActive(job: ChatJob): boolean {
  return job.pending || job.status === 'submitting' || job.status === 'running';
}

/**
 * Final job status from per-task statuses.
 * - all succeeded/cached → succeeded
 * - some succeeded → partial
 * - none succeeded: all cancelled → cancelled; any interrupted/outcome-unknown
 *   → interrupted; otherwise failed
 */
export function deriveJobStatus(tasks: ChatTaskState[]): ChatJobStatus {
  if (tasks.length === 0 || tasks.some(taskIsActive)) {
    return tasks.some((task) => task.taskId) ? 'running' : 'submitting';
  }
  const ok = tasks.filter(isSuccessTask).length;
  if (ok === tasks.length) return 'succeeded';
  if (ok > 0) return 'partial';
  if (tasks.every((task) => task.status === 'cancelled' || task.status === 'cancel-requested')) return 'cancelled';
  if (tasks.some((task) => task.status === 'interrupted' || task.status === 'outcome-unknown')) return 'interrupted';
  if (tasks.some((task) => task.status === 'cancelled') && !tasks.some((task) => task.status === 'failed')) return 'cancelled';
  return 'failed';
}

/** Stage line for an in-flight job (queued / running / cancelling). */
export function jobStageLabel(job: ChatJob, t: ChatTranslator): string {
  if (job.status === 'submitting') return t('ui_chat_job_submitting');
  const active = job.tasks.filter(taskIsActive);
  if (active.some((task) => task.status === 'cancel-requested')) return t('ui_chat_job_cancel_requested');
  if (active.some((task) => task.status === 'running')) return t('ui_chat_job_running');
  if (active.length > 0) return t('ui_chat_job_queued');
  return '';
}

/** Notice shown under the stage line when cancellation was requested. */
export function jobCancelNotice(job: ChatJob, t: ChatTranslator): string | null {
  if (!job.cancelNotice) return null;
  if (job.status === 'succeeded' || job.status === 'partial') return t('ui_chat_job_completed_after_cancel');
  if (job.status === 'cancelled') return t('ui_chat_job_cancelled');
  return job.cancelNotice || t('ui_chat_job_cancel_notice_default');
}

/** One-line description of the resolved request shown under a result grid. */
export function batchLine(request: ChatRequestSnapshot, resultCount: number): string {
  const count = resultCount === 1 ? '1 image' : `${resultCount} images`;
  return `${request.modelLabel} · ${count} · ${request.ratio}`;
}

export function failureText(failure: ChatFailure | null | undefined, t: ChatTranslator): string {
  if (!failure) return t('ui_chat_error_unknown');
  switch (failure.code) {
    case 'network':
      return t('ui_chat_error_network');
    case 'queue-full':
      return t('ui_chat_error_queue_full');
    case 'conflict':
      return t('ui_chat_error_conflict');
    case 'http': {
      const base = t('ui_chat_error_http', { status: failure.status ?? '?' });
      return failure.detail ? `${base} ${failure.detail}` : base;
    }
    case 'task': {
      const detail = failure.detail || failure.taskStatus || '';
      return detail ? t('ui_chat_error_task', { detail }) : t('ui_chat_error_unknown');
    }
    case 'interrupted':
      return failure.detail ? `${t('ui_chat_error_interrupted')} (${failure.detail})` : t('ui_chat_error_interrupted');
    case 'unavailable':
      return t('ui_chat_no_model');
    case 'model':
      return t('ui_chat_error_model_unavailable');
    case 'ratio':
      return t('ui_chat_error_ratio_unsupported', { ratio: failure.ratio ?? '', fallback: '1:1' });
    default:
      return failure.detail || t('ui_chat_error_unknown');
  }
}

/** Map a backend task status to a failure object for failed terminal tasks. */
export function failureFromTaskStatus(status: TaskStatus | string, detail: string | null, index: number): ChatFailure {
  if (status === 'interrupted' || status === 'outcome-unknown') {
    return { code: 'interrupted', detail: detail ?? undefined, taskStatus: status, index };
  }
  return { code: 'task', detail: detail ?? undefined, taskStatus: String(status), index };
}

function failedTasks(tasks: ChatTaskState[]): ChatTaskState[] {
  return tasks
    .slice()
    .sort((a, b) => a.index - b.index)
    .filter((task) => isTerminalStatus(task.status) && !isSuccessTask(task));
}

/**
 * Assistant Markdown for a job. Running jobs return '' (the stage line shows
 * the live state); terminal jobs describe the outcome truthfully.
 */
export function assistantMarkdown(job: ChatJob, t: ChatTranslator): string {
  if (job.status === 'submitting' || job.status === 'running') return '';
  const total = job.tasks.length;
  const results = jobResults(job);
  const ok = results.length;
  const failures = failedTasks(job.tasks);
  const lines: string[] = [];

  if (job.status === 'succeeded') {
    lines.push(ok === 1 ? t('ui_chat_text_ready_one') : t('ui_chat_text_ready_many', { count: ok }));
    if (results.some((result) => result.cached)) lines.push(t('ui_chat_text_ready_cached'));
  } else if (job.status === 'partial') {
    lines.push(t('ui_chat_text_partial', { ok, total }));
    lines.push('');
    for (const task of failures) {
      const reason = failureText(task.error, t);
      lines.push(`- ${t('ui_chat_text_failure_item', { index: task.index + 1, reason })}`);
    }
  } else if (job.status === 'cancelled') {
    lines.push(t('ui_chat_text_cancelled'));
  } else if (job.status === 'interrupted') {
    lines.push(t('ui_chat_text_interrupted'));
    const first = failures.find((task) => task.error?.detail);
    if (first?.error?.detail) lines.push('', first.error.detail);
  } else {
    lines.push(t('ui_chat_text_failed'));
    const reason = failures[0]?.error;
    if (reason) lines.push('', failureText(reason, t));
  }
  if (job.notice) lines.push('', job.notice);
  return lines.join('\n');
}

/** Retry is offered for any finished job that did not fully succeed. */
export function canRetryJob(job: ChatJob): boolean {
  return !jobIsActive(job) && job.status !== 'succeeded';
}

/** Suffix count text for the count select labels. */
export function countLabel(count: ChatCount, t: ChatTranslator): string {
  if (count === 1) return t('ui_chat_count_one');
  if (count === 2) return t('ui_chat_count_two');
  return t('ui_chat_count_four');
}
