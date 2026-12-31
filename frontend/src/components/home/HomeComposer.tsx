import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, Plus, X } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { useShallow } from 'zustand/react/shallow';
import { useCreationSetupStore, modelsForProvider, providerConnection } from '../../stores/useCreationSetupStore';
import { useProjectStore } from '../../stores/useProjectStore';
import { useTabStore } from '../../stores/useTabStore';
import { go } from '../../router/router';
import { assetContentUrl, listWorkspaceAssets, uploadReference, type WorkspaceAsset } from '../../api/workspace';
import { useChatStore } from '../../stores/useChatStore';
import { CHAT_RATIOS, type ChatRatio } from '../../chat/types';
import { Button } from '../ui/Button';
import { Select } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { cn } from '../../utils/cn';

export interface ComposerDraft {
  prompt: string;
  model: string;
  ratio: string;
  referenceAssetIds: string[];
  referenceNames: string[];
}

interface ReferenceChip {
  key: string;
  name: string;
  /** Uploaded asset id (persisted) or null while uploading. */
  assetId: string | null;
  previewUrl: string;
  uploading: boolean;
  error: string | null;
}

const RATIOS = ['1:1', '3:2', '16:9', '9:16'];
/** Decorative thumbnail; the chip label names the reference. */
const DECORATIVE = '';

/**
 * Map a Home ratio to a documented Chat ratio. A ratio the backend map does
 * not support (Home offers 3:2) is replaced by 1:1 with a translated notice.
 */
function chatRatioFor(ratio: string, ui: ReturnType<typeof useUiText>): { ratio: ChatRatio; notice: string | null } {
  if ((CHAT_RATIOS as readonly string[]).includes(ratio)) return { ratio: ratio as ChatRatio, notice: null };
  return { ratio: '1:1', notice: ui('ui_chat_handoff_note_ratio', { ratio, fallback: '1:1' }) };
}

/**
 * Starts a Chat conversation for a submitted brief. The conversation is
 * created in the chat store with the prompt, settings and explicit reference
 * parked in the composer; ChatView submits it once when it becomes active
 * (Home always opens a new chat, per the product flow).
 */
function startChat(draft: ComposerDraft, ui: ReturnType<typeof useUiText>): void {
  const store = useChatStore.getState();
  store.hydrate();
  const model = draft.model || 'auto';
  const { ratio, notice: ratioNotice } = chatRatioFor(draft.ratio, ui);
  const reference = draft.referenceAssetIds[0]
    ? {
        assetId: draft.referenceAssetIds[0],
        name: draft.referenceNames[0] || draft.referenceAssetIds[0],
        previewUrl: `/api/v1/assets/${encodeURIComponent(draft.referenceAssetIds[0])}/content`,
      }
    : null;
  const id = store.createConversation({
    title: draft.prompt.trim().slice(0, 36),
    draft: draft.prompt,
    settings: { model, ratio },
    reference,
    autoSubmit: true,
  });
  store.setDraftNotice(id, ratioNotice);
  // The notice is only useful while the parked draft is still in the composer;
  // the auto-submit clears it when the request goes out.
  useTabStore.getState().openTab('chat', { id: `chat:${Date.now()}`, title: draft.prompt.slice(0, 36) || undefined });
  go('chat');
}

export function HomeComposer({ onOpenCustomize: _onOpenCustomize }: { onOpenCustomize?: () => void }) {
  const ui = useUiText();
  const { providers, models, refresh } = useCreationSetupStore(useShallow((state) => ({
    providers: state.providers, models: state.models, refresh: state.refresh,
  })));
  const projectId = useProjectStore((state) => state.currentProject?.id ?? null);
  const [prompt, setPrompt] = useState('');
  const [modelValue, setModelValue] = useState('auto');
  const [ratio, setRatio] = useState('1:1');
  const [refs, setRefs] = useState<ReferenceChip[]>([]);
  const [attachOpen, setAttachOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [pickOpen, setPickOpen] = useState<'recent' | 'project' | null>(null);
  const [recentAssets, setRecentAssets] = useState<WorkspaceAsset[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Autosize textarea from 48px up to 120px (Home study).
  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.max(48, Math.min(node.scrollHeight, 120))}px`;
  }, [prompt]);

  const modelOptions = useMemo(() => {
    const options: Array<{ value: string; label: string }> = [];
    for (const provider of providers) {
      if (!provider.is_configured) continue;
      for (const model of modelsForProvider(provider, 'txt2img')) {
        options.push({ value: `${providerConnection(provider.id)}::${model}`, label: `${provider.name} · ${model}` });
      }
    }
    for (const model of models) {
      if (model.category === 'checkpoint' && model.is_ready) {
        const name = model.file_path.split(/[\\/]/).pop() || model.name;
        options.push({ value: `local::${name}`, label: `${model.name} · ${name}` });
      }
    }
    return options;
  }, [providers, models]);

  // If the selected model disappears (provider removed), fall back to Auto.
  useEffect(() => {
    if (modelValue !== 'auto' && !modelOptions.some((option) => option.value === modelValue)) setModelValue('auto');
  }, [modelValue, modelOptions]);

  const addFiles = useCallback(async (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (images.length < files.length) setNotice(ui('ui_composer_images_only'));
    for (const file of images) {
      const key = `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const previewUrl = URL.createObjectURL(file);
      setRefs((current) => [...current, { key, name: file.name, assetId: null, previewUrl, uploading: true, error: null }]);
      try {
        const asset = await uploadReference(file, projectId);
        setRefs((current) => current.map((ref) => ref.key === key ? { ...ref, assetId: asset.id, uploading: false } : ref));
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'Upload failed';
        setRefs((current) => current.map((ref) => ref.key === key ? { ...ref, uploading: false, error: message } : ref));
        setNotice(ui('ui_composer_upload_failed', { name: file.name, message }));
      }
    }
  }, [projectId, ui]);

  const removeRef = (key: string) => {
    setRefs((current) => {
      const target = current.find((ref) => ref.key === key);
      if (target?.previewUrl.startsWith('blob:')) URL.revokeObjectURL(target.previewUrl);
      return current.filter((ref) => ref.key !== key);
    });
  };

  const addAssetRef = (asset: WorkspaceAsset) => {
    setRefs((current) => {
      if (current.some((ref) => ref.assetId === asset.id)) return current;
      return [...current, {
        key: `asset:${asset.id}`, name: asset.filename, assetId: asset.id,
        previewUrl: assetContentUrl(asset.id), uploading: false, error: null,
      }];
    });
    setPickOpen(null);
    textareaRef.current?.focus();
  };

  const openPicker = async (kind: 'recent' | 'project') => {
    setAttachOpen(false);
    setPickOpen(kind);
    try {
      const assets = await listWorkspaceAssets(kind === 'project' ? projectId : null);
      setRecentAssets(assets.filter((asset) => asset.media_type === 'image' || (asset.mime_type || '').startsWith('image/')));
    } catch {
      setRecentAssets([]);
    }
  };

  const uploading = refs.some((ref) => ref.uploading);
  const readyRefs = refs.filter((ref) => ref.assetId);
  const canSend = (prompt.trim().length > 0 || readyRefs.length > 0 || refs.length > 0) && !uploading;

  const submit = () => {
    if (!prompt.trim() && refs.length === 0) return;
    if (uploading) return;
    const [connectionId, model] = modelValue.includes('::') ? modelValue.split('::') : ['', ''];
    startChat({
      prompt: prompt.trim(),
      model: connectionId ? `${connectionId}::${model}` : '',
      ratio,
      referenceAssetIds: readyRefs.map((ref) => ref.assetId!).filter(Boolean),
      referenceNames: refs.map((ref) => ref.name),
    }, ui);
    setPrompt('');
    for (const ref of refs) if (ref.previewUrl.startsWith('blob:')) URL.revokeObjectURL(ref.previewUrl);
    setRefs([]);
    setNotice(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSend) submit();
    }
  };

  const onInput = () => {
    if (prompt === '@') {
      setPrompt('');
      setAttachOpen(true);
    } else if (prompt === '/') {
      setPrompt('');
      setCommandOpen(true);
    }
  };

  return (
    <>
      <form
        onSubmit={(event) => { event.preventDefault(); submit(); }}
        className="fixed bottom-[44px] left-[calc(50%+32px)] z-20 w-[min(780px,calc(100%-var(--rail-width)-40px))] -translate-x-1/2 rounded-dialog border border-line bg-panel p-3 shadow-composer transition-colors duration-fast focus-within:border-focus max-md:left-[calc(50%+var(--rail-width)/2)] max-md:w-[calc(100%-var(--rail-width)-24px)]"
        aria-label={ui('ui_composer_label')}
      >
        {refs.length > 0 && (
          <div className="mb-1 flex gap-2 overflow-x-auto pb-1">
            {refs.map((ref) => (
              <button
                key={ref.key}
                type="button"
                onClick={() => removeRef(ref.key)}
                aria-label={ui('ui_composer_ref_remove', { name: ref.name })}
                title={ref.error ?? ui('ui_composer_ref_remove', { name: ref.name })}
                className={cn(
                  'cv-focus-ring flex max-w-[240px] shrink-0 items-center gap-1.5 rounded-control border px-2 py-1 text-[13px] transition-colors duration-fast',
                  ref.error ? 'border-danger text-danger' : 'border-line bg-bg text-text hover:bg-hover',
                  ref.uploading && 'opacity-60',
                )}
              >
                <img src={ref.previewUrl} alt={DECORATIVE} className="h-[38px] w-[38px] rounded-[6px] object-cover" />
                <span className="truncate">{ref.name}</span>
                <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" strokeWidth={1.75} />
              </button>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          aria-label={ui('ui_composer_label')}
          placeholder={refs.length ? ui('ui_composer_placeholder_refs') : ui('ui_composer_placeholder')}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onInput={onInput}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            if (files.length) {
              event.preventDefault();
              void addFiles(files);
            }
          }}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            void addFiles(Array.from(event.dataTransfer.files));
          }}
          className="block h-[48px] w-full resize-none border-0 bg-transparent px-[9px] py-1.5 text-base leading-relaxed text-text outline-none placeholder:text-secondary"
        />

        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="icon-sm"
            icon={Plus}
            aria-label={ui('ui_composer_attach')}
            title={ui('ui_composer_attach')}
            onClick={() => setAttachOpen(true)}
            className="bg-hover text-text"
          />
          <Select
            aria-label={ui('ui_composer_model')}
            value={modelValue}
            onChange={(event) => setModelValue(event.target.value)}
            className="h-8 max-w-[220px] bg-hover text-[13px]"
            title={modelOptions.length === 0 ? ui('ui_composer_model_none_hint') : undefined}
          >
            <option value="auto">{ui('ui_composer_model_auto')}</option>
            {modelOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
          <Select
            aria-label={ui('ui_composer_ratio')}
            value={ratio}
            onChange={(event) => setRatio(event.target.value)}
            className="h-8 bg-hover text-[13px]"
          >
            {RATIOS.map((value) => <option key={value} value={value}>{value}</option>)}
          </Select>
          <span className="ml-auto hidden items-center gap-2 text-xs text-secondary sm:flex">
            <button type="button" onClick={() => setAttachOpen(true)} className="cv-focus-ring rounded-[6px] px-1 hover:text-text">
              {ui('ui_composer_hint_ref')}
            </button>
            <button type="button" onClick={() => setCommandOpen(true)} className="cv-focus-ring rounded-[6px] px-1 hover:text-text">
              {ui('ui_composer_hint_command')}
            </button>
          </span>
          <Button
            type="submit"
            variant="primary"
            size="icon"
            icon={ArrowUp}
            aria-label={ui('ui_composer_send')}
            title={canSend ? ui('ui_composer_send') : ui('ui_composer_send_disabled')}
            disabled={!canSend}
            className="h-9 w-9 rounded-control bg-text text-panel disabled:opacity-45"
          />
        </div>
        {notice && <p role="status" className="mt-2 text-xs text-warning">{notice}</p>}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            void addFiles(files);
          }}
        />
      </form>

      {attachOpen && (
        <Modal title={ui('ui_composer_attach_title')} onClose={() => setAttachOpen(false)}>
          <div className="flex flex-col gap-1">
            <PickRow label={ui('ui_composer_choice_upload')} onClick={() => { setAttachOpen(false); fileRef.current?.click(); }} />
            <PickRow label={ui('ui_composer_choice_recent')} onClick={() => void openPicker('recent')} />
            <PickRow label={ui('ui_composer_choice_project')} onClick={() => void openPicker('project')} />
          </div>
        </Modal>
      )}

      {commandOpen && (
        <Modal title={ui('ui_composer_command_title')} onClose={() => setCommandOpen(false)}>
          <div className="flex flex-col gap-1">
            <PickRow label={ui('ui_composer_command_chat')} onClick={() => { setCommandOpen(false); go('chat'); }} />
            <PickRow label={ui('ui_composer_command_native')} onClick={() => { setCommandOpen(false); go('native'); }} />
            <PickRow label={ui('ui_composer_command_canvas')} onClick={() => { setCommandOpen(false); go('canvas'); }} />
            <PickRow label={ui('ui_composer_command_projects')} onClick={() => { setCommandOpen(false); go('project'); }} />
            <PickRow label={ui('ui_composer_command_settings')} onClick={() => { setCommandOpen(false); go('settings'); }} />
          </div>
        </Modal>
      )}

      {pickOpen && (
        <Modal title={ui('ui_composer_attach_title')} onClose={() => setPickOpen(null)}>
          {recentAssets.length === 0 ? (
            <p className="text-sm text-secondary">{ui('ui_composer_choice_none')}</p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {recentAssets.slice(0, 24).map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => addAssetRef(asset)}
                  className="cv-focus-ring group overflow-hidden rounded-control border border-line bg-bg text-left transition-colors duration-fast hover:border-focus"
                  aria-label={asset.filename}
                >
                  <img src={assetContentUrl(asset.id)} alt={DECORATIVE} loading="lazy" className="aspect-[1.3] w-full object-cover" />
                  <span className="block truncate px-2 py-1.5 text-xs text-secondary">{asset.filename}</span>
                </button>
              ))}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}

function PickRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="cv-focus-ring w-full rounded-control px-3 py-3 text-left text-sm text-text transition-colors duration-fast hover:bg-hover"
    >
      {label}
    </button>
  );
}

