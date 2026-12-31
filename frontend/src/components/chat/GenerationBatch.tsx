import { useUiText } from '../../i18n/useUiText';
import type { ChatResult, ChatTaskState } from '../../chat/types';
import { resultMediaUrl } from '../../chat/references';
import { isSuccessTask, taskIsActive } from '../../chat/summary';
import { cn } from '../../utils/cn';
import type { UiMessageKey } from '../../i18n/useUiText';

/** Decorative preview; the result button carries the accessible label. */
const DECORATIVE = '';

interface GenerationBatchProps {
  tasks: ChatTaskState[];
  selectedResultIndex: number | null;
  onSelect: (resultIndex: number) => void;
}

const STATE_KEY: Record<string, UiMessageKey> = {
  queued: 'ui_chat_task_queued',
  running: 'ui_chat_task_running',
  'cancel-requested': 'ui_chat_task_cancel_requested',
  failed: 'ui_chat_task_failed',
  cancelled: 'ui_chat_task_cancelled',
  interrupted: 'ui_chat_task_interrupted',
  'outcome-unknown': 'ui_chat_task_interrupted',
};

/**
 * Result grid for one generation turn: skeletons while tasks run, media
 * previews as they finish, and an honest failure state per image.
 */
export function GenerationBatch({ tasks, selectedResultIndex, onSelect }: GenerationBatchProps) {
  const ui = useUiText();
  const ordered = tasks.slice().sort((a, b) => a.index - b.index);
  if (ordered.length === 0) return null;
  const single = ordered.length === 1;
  const batchLabel = single ? ui('ui_chat_count_one') : ordered.length === 2 ? ui('ui_chat_count_two') : ui('ui_chat_count_four');
  return (
    <div
      role="list"
      aria-label={batchLabel}
      className={single ? 'mt-3 grid grid-cols-1 gap-[7px]' : 'mt-3 grid grid-cols-2 gap-[7px]'}
    >
      {ordered.map((task) => {
        const finished = isSuccessTask(task) && task.result;
        const active = taskIsActive(task);
        const label = String(task.index + 1).padStart(2, '0');
        return (
          <div key={task.index} role="listitem" className="min-w-0">
            {finished && task.result ? (
              <ResultTile
                result={task.result}
                label={label}
                resultIndex={task.index}
                selected={selectedResultIndex === task.index}
                onSelect={() => onSelect(task.index)}
              />
            ) : active ? (
              <SkeletonTile label={ui(STATE_KEY[task.status] ?? 'ui_chat_task_running', { index: task.index + 1 })} />
            ) : (
              <div
                role="status"
                className="flex aspect-[1.51] w-full flex-col items-start justify-center gap-1.5 rounded-[13px] border border-dashed border-line bg-bg px-4 text-left text-xs text-secondary"
              >
                <span className="font-medium text-text">
                  {ui(STATE_KEY[task.status] ?? 'ui_chat_task_failed', { index: task.index + 1 })}
                </span>
                {task.error?.detail && <span className="line-clamp-2 [overflow-wrap:anywhere]">{task.error.detail}</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ResultTile({ result, label, resultIndex, selected, onSelect }: {
  result: ChatResult;
  label: string;
  resultIndex: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const ui = useUiText();
  const url = resultMediaUrl(result);
  const isVideo = Boolean(result.videoUrl);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={ui('ui_chat_creations_result', { label })}
      data-result-index={resultIndex}
      className={cn(
        'cv-focus-ring group relative block w-full overflow-hidden rounded-[13px] bg-hover transition-shadow duration-fast',
        selected ? 'outline outline-2 outline-offset-1 outline-focus' : 'hover:outline hover:outline-1 hover:outline-line',
      )}
    >
      {isVideo ? (
        <video src={url} muted playsInline preload="metadata" className="block aspect-[1.51] w-full object-cover" />
      ) : (
        <img src={url} alt={DECORATIVE} loading="lazy" decoding="async" className="block aspect-[1.51] w-full object-cover" />
      )}
      <span className="absolute bottom-2.5 left-2.5 rounded-[6px] bg-[#111b] px-1.5 py-0.5 font-data text-[12px] leading-[1.4] text-white">{label}</span>
    </button>
  );
}

function SkeletonTile({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="flex aspect-[1.51] w-full flex-col justify-end rounded-[13px] bg-hover p-3"
    >
      <span className="mb-2 block h-2 w-2/3 animate-pulse rounded-full bg-line motion-reduce:animate-none" />
    </div>
  );
}
