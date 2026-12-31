import { useCallback, useEffect, useMemo, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { assetContentUrl, listWorkspaceAssets, type WorkspaceAsset } from '../../api/workspace';
import { uploadChatReference } from '../../api/chatGeneration';
import { referenceFromAsset, conversationCreations, resultMediaUrl, canReferenceResult } from '../../chat/references';
import type { ChatConversation, ChatReference } from '../../chat/types';
import { cn } from '../../utils/cn';

/** Decorative thumbnail; the button carries the accessible name. */
const DECORATIVE = '';

type PickerTab = 'current' | 'workspace' | 'upload';

interface ReferencePickerProps {
  conversation: ChatConversation;
  allConversations: ChatConversation[];
  projectId: string | null;
  onClose: () => void;
  onChoose: (reference: ChatReference) => void;
  onNotice: (notice: string) => void;
}

/**
 * Explicit reference picker. Sources:
 * - results created in this conversation,
 * - recent workspace media (including media from other conversations; choosing
 *   it shares only that image, never a transcript),
 * - an uploaded image (documented `/api/v1/creative/upload`).
 */
export function ReferencePicker({ conversation, allConversations, projectId, onClose, onChoose, onNotice }: ReferencePickerProps) {
  const ui = useUiText();
  const [tab, setTab] = useState<PickerTab>('current');
  const [assets, setAssets] = useState<WorkspaceAsset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const loadAssets = useCallback(async (signal?: AbortSignal) => {
    try {
      const list = await listWorkspaceAssets(null, { signal });
      setAssets(list.filter((asset) => asset.media_type === 'image' || (asset.mime_type || '').startsWith('image/')));
      setError(null);
    } catch (cause) {
      if (signal?.aborted) return;
      setError(cause instanceof Error ? cause.message.replace(/^HTTP /, '') : 'Unavailable');
      setAssets([]);
    }
  }, []);

  useEffect(() => {
    if (tab !== 'workspace') return;
    const controller = new AbortController();
    void loadAssets(controller.signal);
    return () => controller.abort();
  }, [tab, loadAssets]);

  const current = useMemo(() => conversationCreations(conversation).slice().reverse(), [conversation]);
  const otherConversations = useMemo(
    () => allConversations.filter((item) => item.id !== conversation.id && conversationCreations(item).length > 0),
    [allConversations, conversation.id],
  );
  const resultAssetIds = useMemo(() => new Set(current.map((item) => item.result.assetId).filter(Boolean)), [current]);
  const workspaceAssets = useMemo(
    () => (assets ?? []).filter((asset) => !resultAssetIds.has(asset.id)),
    [assets, resultAssetIds],
  );

  const choose = (reference: ChatReference) => {
    onChoose(reference);
    onClose();
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onNotice(ui('ui_chat_reference_images_only'));
      return;
    }
    setUploading(true);
    try {
      const asset = await uploadChatReference(file, projectId);
      choose(referenceFromAsset(asset));
    } catch (cause) {
      onNotice(ui('ui_chat_reference_upload_failed', { name: file.name, message: cause instanceof Error ? cause.message : 'Unavailable' }));
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal title={ui('ui_chat_attach_title')} onClose={onClose} widthClassName="max-w-[560px]">
      <div role="tablist" aria-label={ui('ui_chat_attach_title')} className="mb-3 flex gap-1 rounded-control bg-hover p-0.5">
        {([
          ['current', 'ui_chat_reference_tab_current'],
          ['workspace', 'ui_chat_reference_tab_workspace'],
          ['upload', 'ui_chat_reference_tab_upload'],
        ] as Array<[PickerTab, Parameters<typeof ui>[0]]>).map(([value, labelKey]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cn(
              'cv-focus-ring h-8 flex-1 rounded-[9px] px-3 text-[13px] font-medium transition-colors duration-fast',
              tab === value ? 'bg-panel text-text shadow-[0_1px_4px_rgba(0,0,0,0.08)]' : 'text-secondary hover:text-text',
            )}
          >
            {ui(labelKey)}
          </button>
        ))}
      </div>

      {tab === 'current' && (
        <div role="tabpanel">
          <p className="mb-2 text-xs text-secondary">{ui('ui_chat_reference_from_chat')}</p>
          {current.length === 0 ? (
            <p className="rounded-control border border-dashed border-line px-4 py-6 text-center text-sm text-secondary">{ui('ui_chat_reference_none_current')}</p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {current.map((creation) => (
                <button
                  key={`${creation.messageId}:${creation.resultIndex}`}
                  type="button"
                  onClick={() => choose({
                    assetId: creation.result.assetId!,
                    name: `Image ${creation.label}`,
                    previewUrl: resultMediaUrl(creation.result),
                    sourceConversationId: conversation.id,
                    width: creation.result.width ?? null,
                    height: creation.result.height ?? null,
                  })}
                  aria-label={ui('ui_chat_attach_preview', { name: `Image ${creation.label}` })}
                  className="cv-focus-ring overflow-hidden rounded-control border border-line bg-bg text-left transition-colors duration-fast hover:border-focus"
                >
                  <img src={resultMediaUrl(creation.result)} alt={DECORATIVE} className="aspect-[1.3] w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'workspace' && (
        <div role="tabpanel">
          <p className="mb-2 text-xs text-secondary">{ui('ui_chat_reference_from_workspace')}</p>
          {assets === null ? (
            <p role="status" className="px-2 py-4 text-sm text-secondary">{ui('ui_chat_attach_loading')}</p>
          ) : error ? (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-control border border-line px-3 py-2 text-sm text-danger">
              <span>{ui('ui_chat_attach_load_error', { status: error })}</span>
              <Button size="sm" variant="outline" onClick={() => { setAssets(null); void loadAssets(); }}>{ui('ui_retry')}</Button>
            </div>
          ) : workspaceAssets.length === 0 && otherConversations.length === 0 ? (
            <p className="rounded-control border border-dashed border-line px-4 py-6 text-center text-sm text-secondary">{ui('ui_chat_reference_none_workspace')}</p>
          ) : (
            <>
              {otherConversations.map((other) => (
                <section key={other.id} aria-label={other.title || ui('ui_chat_thread_untitled')} className="mb-4">
                  <h3 className="mb-1.5 text-xs font-medium text-secondary">
                    {ui('ui_chat_reference_used_by', { title: other.title || ui('ui_chat_thread_untitled') })}
                  </h3>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {conversationCreations(other).map((creation) => (canReferenceResult(creation.result) ? (
                      <button
                        key={`${creation.messageId}:${creation.resultIndex}`}
                        type="button"
                        onClick={() => choose({
                          assetId: creation.result.assetId!,
                          name: `Image ${creation.label}`,
                          previewUrl: resultMediaUrl(creation.result),
                          sourceConversationId: other.id,
                          width: creation.result.width ?? null,
                          height: creation.result.height ?? null,
                        })}
                        aria-label={ui('ui_chat_attach_preview', { name: `${other.title || ui('ui_chat_thread_untitled')} · Image ${creation.label}` })}
                        className="cv-focus-ring overflow-hidden rounded-control border border-line bg-bg text-left transition-colors duration-fast hover:border-focus"
                      >
                        <img src={resultMediaUrl(creation.result)} alt={DECORATIVE} loading="lazy" className="aspect-[1.3] w-full object-cover" />
                      </button>
                    ) : null))}
                  </div>
                </section>
              ))}
              {workspaceAssets.length > 0 && (
                <section aria-label={ui('ui_chat_reference_from_workspace')}>
                  <h3 className="mb-1.5 text-xs font-medium text-secondary">{ui('ui_chat_reference_from_workspace')}</h3>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {workspaceAssets.slice(0, 36).map((asset) => (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => choose(referenceFromAsset(asset))}
                        aria-label={ui('ui_chat_attach_preview', { name: asset.filename })}
                        className="cv-focus-ring overflow-hidden rounded-control border border-line bg-bg text-left transition-colors duration-fast hover:border-focus"
                      >
                        <img src={assetContentUrl(asset.id)} alt={DECORATIVE} loading="lazy" className="aspect-[1.3] w-full object-cover" />
                        <span className="block truncate px-2 py-1.5 text-xs text-secondary">{asset.filename}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              <p className="mt-3 flex items-start gap-1.5 text-xs text-secondary">
                <ImageIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" strokeWidth={1.75} />
                <span>{ui('ui_chat_reference_cross_note')}</span>
              </p>
            </>
          )}
        </div>
      )}

      {tab === 'upload' && (
        <div role="tabpanel" className="space-y-2">
          <Input
            type="file"
            accept="image/*"
            aria-label={ui('ui_chat_reference_upload')}
            disabled={uploading}
            onChange={(event) => void upload(event.target.files?.[0])}
            className="h-auto py-2"
          />
          <p className="text-xs text-secondary">{ui('ui_chat_reference_upload_hint')}</p>
          {uploading && <p role="status" className="text-xs text-secondary">{ui('ui_chat_reference_uploading', { name: '' })}</p>}
        </div>
      )}
    </Modal>
  );
}
