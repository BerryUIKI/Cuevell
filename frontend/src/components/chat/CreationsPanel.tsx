import { Download, Images, Plus, WandSparkles, X } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { Button } from '../ui/Button';
import { conversationCreations, creationKey, resultMediaUrl, type ConversationCreation } from '../../chat/references';
import type { ChatConversation, ChatResult } from '../../chat/types';
import { cn } from '../../utils/cn';

/** Decorative thumbnail; the button carries the accessible label. */
const DECORATIVE = '';

interface CreationsPanelProps {
  conversation: ChatConversation;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onClose: () => void;
  onEdit: (creation: ConversationCreation) => void;
  onUseAsReference: (creation: ConversationCreation) => void;
  onContinue?: (creation: ConversationCreation) => void;
  onNewChatWithImage: (creation: ConversationCreation) => void;
  onDownload: (creation: ConversationCreation) => void;
  /** Overlay drawer for narrow windows (<= 1150px). */
  overlay: boolean;
}

function sourceModel(result: ChatResult): string {
  const provenance = result.provenance;
  if (!provenance) return '';
  return typeof provenance.model === 'string' ? provenance.model : '';
}

/**
 * Right-hand Creations inspector (study: 282px, `--panel`, 1px left line,
 * 20px padding). Shows only the current conversation's results.
 */
export function CreationsPanel({
  conversation, selectedKey, onSelect, onClose, onEdit, onUseAsReference, onContinue, onNewChatWithImage, onDownload, overlay,
}: CreationsPanelProps) {
  const ui = useUiText();
  const creations = conversationCreations(conversation);
  const selected = creations.find((item) => creationKey(item) === selectedKey) ?? creations[0] ?? null;
  const dimensions = selected && selected.result.width && selected.result.height
    ? `${selected.result.width} × ${selected.result.height}`
    : '';

  return (
    <aside
      aria-label={ui('ui_chat_creations_panel_label')}
      className={cn(
        'flex min-h-0 w-[282px] shrink-0 flex-col overflow-hidden border-l border-line bg-panel p-5',
        overlay && 'absolute inset-y-0 right-0 z-40 shadow-[var(--shadow-dialog)]',
      )}
    >
      <div className="flex items-center gap-1">
        <h2 className="mr-auto text-[17px] font-[590] tracking-[-0.02em] text-text">{ui('ui_chat_creations')}</h2>
        <Button variant="ghost" size="icon-sm" icon={X} aria-label={ui('ui_chat_creations_close')} onClick={onClose} />
      </div>
      <p className="mb-0 mt-[23px] block px-1.5 text-xs text-secondary">
        {ui('ui_chat_creations_count', { count: creations.length })}
      </p>

      {creations.length === 0 ? (
        <p className="mt-4 rounded-control border border-dashed border-line px-4 py-6 text-center text-sm text-secondary">
          {ui('ui_chat_creations_empty')}
        </p>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-auto">
            <div className="mt-2 grid grid-cols-2 gap-2">
              {creations.map((creation) => {
                const key = creationKey(creation);
                const active = selected !== null && creationKey(selected) === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onSelect(key)}
                    aria-pressed={active}
                    aria-label={ui('ui_chat_creations_result', { label: creation.label })}
                    className={cn(
                      'cv-focus-ring relative block overflow-hidden rounded-[10px] bg-hover transition-shadow duration-fast',
                      active ? 'outline outline-2 outline-offset-1 outline-focus' : 'hover:outline hover:outline-1 hover:outline-line',
                    )}
                  >
                    <img src={resultMediaUrl(creation.result)} alt={DECORATIVE} loading="lazy" className="block aspect-[1.51] w-full object-cover" />
                  </button>
                );
              })}
            </div>

            {selected && (
              <>
                <p className="mb-[10px] mt-[23px] block px-1.5 text-xs text-secondary">
                  {ui('ui_chat_creations_selected', { label: selected.label })}
                </p>
                <img
                  src={resultMediaUrl(selected.result)}
                  alt={DECORATIVE}
                  className="mb-3.5 block aspect-[1.51] w-full rounded-[13px] object-cover"
                />
                {sourceModel(selected.result) && (
                  <dl className="mb-4 grid grid-cols-[auto_1fr] gap-2.5 border-b border-line pb-4 text-[13px]">
                    <dt className="text-secondary">{ui('ui_chat_creations_source')}</dt>
                    <dd className="truncate text-right font-data text-[12px] text-text">{sourceModel(selected.result)}</dd>
                    {dimensions && (
                      <>
                        <dt className="text-secondary">{ui('ui_chat_creations_dimensions')}</dt>
                        <dd className="text-right font-data text-[12px] text-text">{dimensions}</dd>
                      </>
                    )}
                  </dl>
                )}
              </>
            )}
          </div>

          {selected && (
            <div className="mt-1 space-y-1 border-t border-line pt-3">
              <button
                type="button"
                onClick={() => onEdit(selected)}
                className="cv-focus-ring flex h-10 w-full items-center justify-center gap-2 rounded-control bg-text px-3 text-[13px] font-medium text-panel transition-opacity duration-fast hover:opacity-90"
              >
                <WandSparkles className="h-4 w-4" aria-hidden="true" strokeWidth={1.75} />
                {ui('ui_chat_creations_edit')}
              </button>
              <PanelRow icon={Images} label={ui('ui_chat_creations_reference')} onClick={() => onUseAsReference(selected)} />
              <PanelRow icon={Download} label={ui('ui_chat_creations_download')} onClick={() => onDownload(selected)} />
              {onContinue && <PanelRow icon={Plus} label={ui('ui_chat_continue')} onClick={() => onContinue(selected)} />}
              <PanelRow icon={Plus} label={ui('ui_chat_creations_new_chat')} onClick={() => onNewChatWithImage(selected)} />
            </div>
          )}
        </>
      )}
    </aside>
  );
}

function PanelRow({ icon: Icon, label, onClick }: { icon: typeof Images; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="cv-focus-ring flex w-full items-center gap-2 rounded-control px-2 py-[9px] text-left text-[13px] font-medium text-text transition-colors duration-fast hover:bg-hover"
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" strokeWidth={1.75} />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}
