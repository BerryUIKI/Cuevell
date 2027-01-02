import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, Loader2, Plus, Square, X } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { Select } from '../ui/Field';
import { Button } from '../ui/Button';
import { cn } from '../../utils/cn';
import { CHAT_COUNTS, CHAT_RATIOS, type ChatConversation, type ChatModelOption, type ChatCount, type ChatRatio } from '../../chat/types';
import { countLabel } from '../../chat/summary';

/** Decorative thumbnail; the chip button names the reference. */
const DECORATIVE = '';

interface ChatComposerProps {
  conversation: ChatConversation;
  modelOptions: ChatModelOption[];
  busy: boolean;
  uploading: boolean;
  canSubmit: boolean;
  onDraftChange: (draft: string) => void;
  onSettingsChange: (settings: { model?: string; ratio?: ChatRatio; count?: ChatCount }) => void;
  onRemoveReference: () => void;
  onOpenReferencePicker: () => void;
  onDropImages: (files: File[]) => void;
  onSubmit: () => void;
  onAskToggle?: () => void;
  onEnhance?: () => void;
  onCancel: () => void;
  onOpenSettings: () => void;
}

const SELECT_CLASS = 'h-8 rounded-control border-transparent bg-hover pl-2.5 pr-7 text-[13px] hover:border-line';

/**
 * Creative composer from the Chat study: multiline prompt, one explicit
 * reference chip, model / ratio / count selects and a 36px send button.
 */
export function ChatComposer({
  conversation, modelOptions, busy, uploading, canSubmit,
  onDraftChange, onSettingsChange, onRemoveReference, onOpenReferencePicker, onDropImages, onSubmit, onAskToggle, onEnhance, onCancel, onOpenSettings,
}: ChatComposerProps) {
  const ui = useUiText();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const reference = conversation.reference;
  const noModel = modelOptions.length === 0;
  const explicitMissing = conversation.settings.model !== 'auto' && !modelOptions.some((option) => option.value === conversation.settings.model);

  // Autosize from 54px up to 160px.
  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    const next = Math.max(54, Math.min(node.scrollHeight, 160));
    node.style.height = `${next}px`;
  }, [conversation.draft, conversation.id]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSubmit && !busy) onSubmit();
    }
  };

  const pickFiles = (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length > 0) onDropImages(list);
  };

  return (
    <div className="relative shrink-0 px-5 pb-5 pt-2.5">
      {noModel && !conversation.asking && (
        <div role="status" className="mx-auto mb-2 flex max-w-[706px] flex-wrap items-center gap-2 rounded-control border border-line bg-bg px-3 py-2 text-xs text-secondary">
          <span className="min-w-0 flex-1">{ui('ui_chat_no_model')}</span>
          <button type="button" onClick={onOpenSettings} className="cv-focus-ring rounded-[7px] px-1.5 py-0.5 font-medium text-focus hover:underline">
            {ui('ui_chat_open_settings')}
          </button>
        </div>
      )}
      {conversation.draftNotice && (
        <p role="status" className="mx-auto mb-2 max-w-[706px] text-xs text-warning">{conversation.draftNotice}</p>
      )}
      <form
        onSubmit={(event) => { event.preventDefault(); if (canSubmit && !busy) onSubmit(); }}
        aria-label={ui('ui_composer_label')}
        onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
        onDragLeave={(event) => { if (event.currentTarget.contains(event.relatedTarget as Node)) return; setDragOver(false); }}
        onDrop={(event) => { event.preventDefault(); setDragOver(false); pickFiles(event.dataTransfer.files); }}
        className={cn(
          'mx-auto w-full max-w-[706px] rounded-dialog border bg-panel p-3 shadow-[0_6px_24px_rgba(0,0,0,0.05)] transition-colors duration-fast [@media(max-height:800px)]:p-2',
          dragOver ? 'border-focus' : 'border-line focus-within:border-focus',
        )}
      >
        {reference && (
          <div id="refs" className="mb-1.5 flex items-center gap-2 overflow-hidden">
            <button
              type="button"
              onClick={onRemoveReference}
              aria-label={ui('ui_chat_reference_remove', { name: reference.name })}
              title={ui('ui_chat_reference_remove', { name: reference.name })}
              className="cv-focus-ring flex max-w-full items-center gap-1.5 overflow-hidden rounded-control border border-line bg-bg py-1 pl-1 pr-2 text-[13px] text-text transition-colors duration-fast hover:bg-hover"
            >
              <img src={reference.previewUrl} alt={DECORATIVE} className="h-[38px] w-[38px] shrink-0 rounded-[6px] object-cover" />
              <span className="truncate">{reference.name}</span>
              <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" strokeWidth={1.75} />
            </button>
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          aria-label={ui('ui_composer_label')}
          placeholder={reference ? ui('ui_chat_composer_prompt_ref') : ui('ui_chat_composer_prompt')}
          value={conversation.draft}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            if (files.length > 0) {
              event.preventDefault();
              pickFiles(files);
            }
          }}
          className="block min-h-[54px] w-full resize-none border-0 bg-transparent px-[9px] py-1.5 text-base leading-relaxed text-text outline-none placeholder:text-secondary"
        />

        <div className="mt-1 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenReferencePicker}
            aria-label={ui('ui_chat_attach')}
            title={ui('ui_chat_attach')}
            className="cv-focus-ring flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-hover text-text transition-colors duration-fast hover:bg-line/60"
          >
            <Plus className="h-4 w-4" aria-hidden="true" strokeWidth={1.75} />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              if (event.target.files) pickFiles(event.target.files);
              event.target.value = '';
            }}
          />
          <Select
            aria-label={ui('ui_chat_model')}
            value={explicitMissing ? 'auto' : conversation.settings.model}
            onChange={(event) => onSettingsChange({ model: event.target.value })}
            className={SELECT_CLASS}
            wrapperClassName="max-w-[220px]"
            disabled={noModel}
            title={noModel ? ui('ui_chat_no_model') : undefined}
          >
            <option value="auto">{ui('ui_composer_model_auto')}</option>
            {modelOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select>
          <Select
            aria-label={ui('ui_composer_ratio')}
            value={conversation.settings.ratio}
            onChange={(event) => onSettingsChange({ ratio: event.target.value as ChatRatio })}
            className={SELECT_CLASS}
          >
            {CHAT_RATIOS.map((ratio) => <option key={ratio} value={ratio}>{ratio}</option>)}
          </Select>
          <Select
            aria-label={ui('ui_chat_count_label')}
            value={String(conversation.settings.count)}
            onChange={(event) => onSettingsChange({ count: Number(event.target.value) as ChatCount })}
            className={SELECT_CLASS}
          >
            {CHAT_COUNTS.map((count) => <option key={count} value={count}>{countLabel(count, ui)}</option>)}
          </Select>
          {onEnhance && !conversation.asking && <Button type="button" size="icon-sm" variant="ghost" aria-label={ui('ui_chat_enhance')} title={ui('ui_chat_enhance')} onClick={onEnhance} disabled={busy || !conversation.draft.trim()}>✦</Button>}
          {conversation.session && <Button type="button" variant={conversation.asking ? 'primary' : 'outline'} role="switch" aria-checked={!!conversation.asking} disabled={busy} onClick={onAskToggle}>{ui('ui_chat_ask')}</Button>}
          <span className="ml-auto hidden items-center gap-2 text-xs text-secondary sm:flex">
            <span>{conversation.asking ? ui('ui_chat_ask_hint') : ui('ui_chat_composer_hint')}</span>
          </span>
          {conversation.textPending ? <span role="status">{ui('ui_chat_text_busy')}</span> : busy ? (
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label={ui('ui_chat_send_stop')}
              title={ui('ui_chat_send_stop')}
              onClick={onCancel}
              className="h-9 w-9 rounded-control"
            >
              <Square className="h-4 w-4" aria-hidden="true" strokeWidth={2} />
            </Button>
          ) : (
            <Button
              type="submit"
              variant="primary"
              size="icon"
              aria-label={conversation.asking ? ui('ui_chat_ask') : ui('ui_chat_send')}
              title={conversation.asking ? ui('ui_chat_ask') : canSubmit ? ui('ui_chat_send') : ui('ui_chat_send_needs_prompt')}
              disabled={!canSubmit || uploading}
              className="h-9 w-9 rounded-control bg-text text-panel disabled:opacity-45"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" strokeWidth={1.75} /> : <ArrowUp className="h-4 w-4" aria-hidden="true" strokeWidth={2} />}
            </Button>
          )}
        </div>
        {uploading && <p role="status" className="mt-1.5 text-xs text-secondary">{ui('ui_chat_reference_uploading', { name: reference?.name ?? '' })}</p>}
      </form>
    </div>
  );
}
