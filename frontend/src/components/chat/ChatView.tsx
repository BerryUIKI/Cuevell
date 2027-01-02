import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Images, PanelLeft, Plus, X } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { useShallow } from 'zustand/react/shallow';
import { needsPlanReview, useChatStore } from '../../stores/useChatStore';
import { CREATIONS_COLUMN_MIN_WIDTH, useCreationsPreference } from '../../stores/useCreationsPreference';
import { useCreationSetupStore } from '../../stores/useCreationSetupStore';
import { useEngineStore } from '../../stores/useEngineStore';
import { useProjectStore } from '../../stores/useProjectStore';
import { useTabStore } from '../../stores/useTabStore';
import { go } from '../../router/router';
import { useVisibleRefresh } from '../../api/workspace';
import { uploadChatReference } from '../../api/chatGeneration';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { ChatSidebar } from './ChatSidebar';
import { ChatFeed } from './ChatFeed';
import { ChatComposer } from './ChatComposer';
import { CreationsPanel } from './CreationsPanel';
import { ReferencePicker } from './ReferencePicker';
import { PlanReviewDialog } from './PlanReviewDialog';
import { buildChatModelOptions } from '../../chat/capabilities';
import {
  creationKey,
  conversationCreations,
  referenceFromResult,
  type ConversationCreation,
} from '../../chat/references';
import { downloadChatResult } from '../../chat/download';
import {
  type ChatConversation,
  type ChatModelOption,
  type ChatRatio,
  type ChatReference,
  type ChatRequestSnapshot,
} from '../../chat/types';
import { jobIsActive } from '../../chat/summary';
import type { MessageActions } from './ChatMessage';

const NARROW_HISTORY_WIDTH = 900;

function viewportWidth(): number {
  return typeof window === 'undefined' ? 1440 : window.innerWidth;
}

function isNarrowHistory(width: number): boolean {
  return width <= NARROW_HISTORY_WIDTH;
}

function useViewportWidth(): number {
  const [width, setWidth] = useState(viewportWidth);
  useEffect(() => {
    const onResize = () => setWidth(viewportWidth());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}

/**
 * Resolve a Home composer model value (`connectionId::model`, or `local::name`)
 * against the chat model options. Unknown values fall back to Auto.
 */
export function resolveHandoffModel(value: string, options: ChatModelOption[]): string {
  if (!value) return 'auto';
  if (options.some((option) => option.value === value)) return value;
  // Home's local option value is `local::<filename>` without a connection id;
  // map it to the connection-scoped value Chat resolves against.
  if (value.startsWith('local::')) {
    const name = value.slice('local::'.length);
    const local = options.find((option) => option.source === 'local' && option.model === name);
    if (local) return local.value;
  }
  return 'auto';
}

/**
 * Desktop Chat Creation (Phase 2). Layout follows the approved chat study:
 * history sidebar (230px, drawer <= 900px), conversation center column and the
 * Creations inspector (282px, overlay drawer <= 1150px).
 */
export function ChatView() {
  const ui = useUiText();
  const viewport = useViewportWidth();
  const narrowHistory = isNarrowHistory(viewport);
  const creationsColumn = viewport >= CREATIONS_COLUMN_MIN_WIDTH;

  const { conversations, activeId, pendingAutoSubmit } = useChatStore(useShallow((state) => ({
    conversations: state.conversations, activeId: state.activeId, pendingAutoSubmit: state.pendingAutoSubmit,
  })));
  const { providers, models, refreshSetup } = useCreationSetupStore(useShallow((state) => ({
    providers: state.providers, models: state.models, refreshSetup: state.refresh,
  })));
  const engines = useEngineStore((state) => state.instances);
  const fetchInstances = useEngineStore((state) => state.fetchInstances);
  const projectId = useProjectStore((state) => state.currentProject?.id ?? null);
  const creationsOpen = useCreationsPreference((state) => state.open);

  const [historyOpen, setHistoryOpen] = useState(!narrowHistory);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [transfer, setTransfer] = useState<{ reference: ChatReference; request: ChatRequestSnapshot } | null>(null);
  const [planReview, setPlanReview] = useState<ChatRequestSnapshot | null>(null);
  const [selected, setSelected] = useState<{ messageId: string; resultIndex: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const noticeTimer = useRef<number | undefined>(undefined);
  const autoSubmitting = useRef<string | null>(null);

  const active = useMemo(
    () => conversations.find((conversation) => conversation.id === activeId) ?? null,
    [conversations, activeId],
  );

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 6000);
  }, []);
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  // Hydrate local conversations once and reconcile interrupted jobs (never resubmits).
  useEffect(() => {
    useChatStore.getState().hydrate();
    const restored = useChatStore.getState();
    if (!restored.activeId) restored.createConversation();
    useChatStore.getState().reconcile();
    void refreshSetup();
    void fetchInstances();
  }, [refreshSetup, fetchInstances]);

  // Narrow windows start with the history drawer closed and reset on breakpoint change.
  useEffect(() => {
    setHistoryOpen(!isNarrowHistory(viewport));
  }, [viewport]);

  // Creations is a drawer under 1150px: narrow opens are always explicit.
  useEffect(() => {
    if (creationsColumn) return;
    useCreationsPreference.setState({ open: false });
  }, [creationsColumn]);

  // Keep the header tab title in sync with the active conversation title.
  useEffect(() => {
    if (!active) return;
    const state = useTabStore.getState();
    const tab = state.tabs.find((item) => item.id === state.activeTabId);
    if (!tab || tab.route !== 'chat') return;
    state.setTabTitle(tab.id, active.title || ui('ui_chat_title_untitled'));
  }, [active, ui]);

  useVisibleRefresh(() => { void refreshSetup(); void fetchInstances(); }, 30000);

  // A conversation from a Home handoff submits its parked draft once.
  useEffect(() => {
    if (!pendingAutoSubmit || pendingAutoSubmit !== activeId) return;
    const conversation = useChatStore.getState().conversations.find((item) => item.id === pendingAutoSubmit);
    useChatStore.getState().clearAutoSubmit();
    if (!conversation || autoSubmitting.current === conversation.id) return;
    if (conversation.messages.length > 0 || jobIsActiveConversation(conversation)) return;
    const prompt = conversation.draft.trim();
    if (!prompt) return;
    autoSubmitting.current = conversation.id;
    const action = conversation.reference ? 'img2img' : 'txt2img';
    const options = buildChatModelOptions({
      providers: useCreationSetupStore.getState().providers,
      models: useCreationSetupStore.getState().models,
      engines: useEngineStore.getState().instances,
    }, action);
    if (options.length === 0) {
      showNotice(ui('ui_chat_no_model'));
      return;
    }
    // Normalize the Home model value (`local::name`, or a stale choice) to a
    // value Chat resolves against the live options before the snapshot is built.
    const resolvedModel = resolveHandoffModel(conversation.settings.model, options);
    if (resolvedModel !== conversation.settings.model) {
      useChatStore.getState().setSettings(conversation.id, { model: resolvedModel });
      if (conversation.settings.model !== 'auto' && resolvedModel === 'auto') {
        showNotice(ui('ui_chat_model_unavailable'));
      }
    }
    const snapshot = useChatStore.getState().previewRequest(conversation.id);
    if (!snapshot) return;
    if (needsPlanReview(snapshot)) {
      // Disclosure before remote inference: the user confirms in the dialog.
      setPlanReview(snapshot);
      return;
    }
    useChatStore.getState().submitSnapshot(conversation.id, snapshot);
  }, [pendingAutoSubmit, activeId, showNotice, ui]);

  const modelAction = active?.reference ? 'img2img' : 'txt2img';
  const modelOptions = useMemo(
    () => buildChatModelOptions({ providers, models, engines }, modelAction),
    [providers, models, engines, modelAction],
  );

  const startSession = () => {
    useChatStore.getState().createConversation({ session: true });
    setSelected(null);
    if (narrowHistory) setHistoryOpen(false);
  };

  if (!active) {
    return (
      <div className="relative flex min-h-0 flex-1">
        {historyOpen && (
          <ChatSidebar onSession={startSession}
            conversations={conversations}
            activeId={activeId}
            overlay={narrowHistory}
            onClose={() => setHistoryOpen(false)}
            onNew={() => { useChatStore.getState().createConversation(); }}
            onSelect={(id) => { useChatStore.getState().setActive(id); }}
            onRename={(id, title) => useChatStore.getState().renameConversation(id, title)}
            onDelete={(id) => useChatStore.getState().deleteConversation(id)}
          />
        )}
        <EmptyConversation
          narrowHistory={narrowHistory}
          historyOpen={historyOpen}
          onToggleHistory={() => setHistoryOpen((open) => !open)}
          onNew={() => useChatStore.getState().createConversation()}
        />
      </div>
    );
  }

  const busy = conversationBusy(active) || Boolean(active.textPending);
  const canSubmit = active.draft.trim().length > 0 && (active.asking || modelOptions.length > 0) && !busy && !uploading;
  const creationsCount = conversationCreations(active).length;
  const activeSelectedKey = selected ? `${selected.messageId}:${selected.resultIndex}` : null;

  const applyReference = (reference: ChatReference | null) => {
    const store = useChatStore.getState();
    const current = store.conversations.find((item) => item.id === active.id)?.reference;
    if (reference && current && current.assetId !== reference.assetId) {
      showNotice(ui('ui_chat_reference_replaced', { name: reference.name }));
    }
    store.setReference(active.id, reference);
  };

  const addFiles = async (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (images.length === 0) {
      showNotice(ui('ui_chat_reference_images_only'));
      return;
    }
    if (images.length < files.length) showNotice(ui('ui_chat_reference_images_only'));
    const file = images[0];
    setUploading(true);
    showNotice(ui('ui_chat_reference_uploading', { name: file.name }));
    try {
      const asset = await uploadChatReference(file, projectId);
      applyReference({
        assetId: asset.id,
        name: asset.filename,
        previewUrl: `/api/v1/assets/${encodeURIComponent(asset.id)}/content`,
        width: asset.width ?? null,
        height: asset.height ?? null,
      });
      showNotice(ui('ui_chat_reference_added', { name: asset.filename }));
    } catch (cause) {
      showNotice(ui('ui_chat_reference_upload_failed', { name: file.name, message: cause instanceof Error ? cause.message : ui('ui_chat_error_network') }));
    } finally {
      setUploading(false);
    }
  };

  const requestText = async (intent: 'ask' | 'enhance') => {
    if (!await useChatStore.getState().requestText(active.id, intent)) showNotice(ui('ui_chat_text_error'));
  };

  const onSubmit = () => {
    if (active.asking) {
      void requestText('ask');
      return;
    }
    const snapshot = useChatStore.getState().previewRequest(active.id);
    if (!snapshot) {
      showNotice(modelOptions.length === 0 ? ui('ui_chat_no_model') : ui('ui_chat_send_needs_prompt'));
      return;
    }
    if (needsPlanReview(snapshot)) {
      setPlanReview(snapshot);
      return;
    }
    useChatStore.getState().submitPrompt(active.id);
  };

  const editCreation = (creation: ConversationCreation) => {
    const reference = referenceFromResult(creation.result, creation.conversationId, `Image ${creation.label}`);
    if (!reference) { showNotice(ui('ui_chat_no_reference_action')); return; }
    if (creation.conversationId !== active.id) useChatStore.getState().setActive(creation.conversationId);
    applyReference(reference);
    if (!useChatStore.getState().conversations.find((item) => item.id === creation.conversationId)?.draft.trim()) {
      useChatStore.getState().setDraft(creation.conversationId, ui('ui_chat_edit_prompt'));
    }
  };

  const startNewChatWithImage = (creation: ConversationCreation) => {
    const reference = referenceFromResult(creation.result, creation.conversationId, `Image ${creation.label}`);
    if (!reference) { showNotice(ui('ui_chat_no_reference_action')); return; }
    const store = useChatStore.getState();
    store.createConversation({ reference });
    setSelected(null);
  };

  const download = async (creation: ConversationCreation) => {
    try {
      await downloadChatResult(creation.result, `cuevell-${creation.conversationId.slice(0, 8)}-${creation.label}`);
    } catch (cause) {
      showNotice(ui('ui_chat_download_failed', { message: cause instanceof Error ? cause.message : ui('ui_chat_error_network') }));
    }
  };

  const messageActions: MessageActions = {
    onSelectResult: (messageId, resultIndex) => setSelected({ messageId, resultIndex }),
    onEditResult: (_message, result, resultIndex) => {
      const reference = referenceFromResult(result, active.id, `Image ${resultIndex + 1}`);
      if (!reference) { showNotice(ui('ui_chat_no_reference_action')); return; }
      applyReference(reference);
      if (!useChatStore.getState().conversations.find((item) => item.id === active.id)?.draft.trim()) {
        useChatStore.getState().setDraft(active.id, ui('ui_chat_edit_prompt'));
      }
    },
    onVariationResult: (_message, result, resultIndex) => {
      const reference = referenceFromResult(result, active.id, `Image ${resultIndex + 1}`);
      if (!reference) { showNotice(ui('ui_chat_no_reference_action')); return; }
      applyReference(reference);
      useChatStore.getState().setDraft(active.id, ui('ui_chat_variation_prompt'));
    },
    onReferenceResult: (_message, result, resultIndex) => {
      const reference = referenceFromResult(result, active.id, `Image ${resultIndex + 1}`);
      if (!reference) { showNotice(ui('ui_chat_no_reference_action')); return; }
      applyReference(reference);
    },
    onDownloadResult: (_message, result, resultIndex) => {
      void downloadChatResult(result, `cuevell-${active.id.slice(0, 8)}-${resultIndex + 1}`).catch((cause: unknown) => {
        showNotice(ui('ui_chat_download_failed', { message: cause instanceof Error ? cause.message : ui('ui_chat_error_network') }));
      });
    },
    onRetry: (messageId) => {
      const started = useChatStore.getState().retryJob(active.id, messageId);
      if (!started) showNotice(ui('ui_chat_retry_unavailable'));
    },
    onCancel: (messageId) => { void useChatStore.getState().cancelJob(active.id, messageId); },
    onNotice: showNotice,
  };

  const activeJobMessageId = [...active.messages].reverse().find((message) => message.job && jobIsActive(message.job))?.id ?? null;

  return (
    <div className="relative flex min-h-0 flex-1">
      {historyOpen && (
        <ChatSidebar onSession={startSession}
          conversations={conversations}
          activeId={active.id}
          overlay={narrowHistory}
          onClose={() => setHistoryOpen(false)}
          onNew={() => { useChatStore.getState().createConversation(); if (narrowHistory) setHistoryOpen(false); setSelected(null); }}
          onSelect={(id) => { useChatStore.getState().setActive(id); setSelected(null); if (narrowHistory) setHistoryOpen(false); }}
          onRename={(id, title) => { useChatStore.getState().renameConversation(id, title); showNotice(ui('ui_chat_rename_saved')); }}
          onDelete={(id) => useChatStore.getState().deleteConversation(id)}
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
          {!historyOpen && (
            <Button variant="ghost" size="icon-sm" icon={PanelLeft} aria-label={ui('ui_chat_toggle_history')} title={ui('ui_chat_toggle_history')} onClick={() => setHistoryOpen(true)} />
          )}
          {!historyOpen && (
            <Button variant="ghost" size="icon-sm" icon={Plus} aria-label={ui('ui_chat_new')} title={ui('ui_chat_new')} onClick={() => useChatStore.getState().createConversation()} />
          )}
          <span className="rounded-control bg-hover px-2 py-1 text-xs text-secondary">{active.session ? ui('ui_chat_session') : ui('ui_chat_independent')}</span>
          <h1 className="min-w-0 flex-1 truncate text-[15px] font-medium text-text">{active.title || (active.session ? ui('ui_chat_session_new') : ui('ui_chat_title_untitled'))}</h1>
          <button
            type="button"
            onClick={() => useCreationsPreference.getState().toggle(creationsColumn)}
            aria-pressed={creationsOpen}
            aria-label={ui('ui_chat_creations_open', { count: creationsCount })}
            className="cv-focus-ring inline-flex items-center gap-1.5 rounded-[9px] px-2 py-1.5 text-[13px] text-text transition-colors duration-fast hover:bg-hover"
          >
            <Images className="h-[17px] w-[17px]" aria-hidden="true" strokeWidth={1.75} />
            <span>{ui('ui_chat_creations_open', { count: creationsCount })}</span>
          </button>
        </div>

        <ChatFeed conversation={active} selected={selected} actions={messageActions} />

        {notice && (
          <div role="status" className="mx-auto mb-1 flex w-[calc(100%-40px)] max-w-[706px] items-center gap-2 rounded-control border border-line bg-bg px-3 py-2 text-xs text-secondary">
            <span className="min-w-0 flex-1">{notice}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label={ui('ui_close')} className="cv-focus-ring rounded-[6px] p-0.5 hover:text-text">
              <X className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.75} />
            </button>
          </div>
        )}

        <ChatComposer
          conversation={active}
          modelOptions={modelOptions}
          busy={busy}
          uploading={uploading}
          canSubmit={canSubmit}
          onDraftChange={(draft) => useChatStore.getState().setDraft(active.id, draft)}
          onSettingsChange={(settings) => useChatStore.getState().setSettings(active.id, settings)}
          onRemoveReference={() => applyReference(null)}
          onOpenReferencePicker={() => setPickerOpen(true)}
          onDropImages={(files) => void addFiles(files)}
          onAskToggle={() => useChatStore.getState().toggleAsk(active.id)}
          onEnhance={() => void requestText('enhance')}
          onSubmit={onSubmit}
          onCancel={() => { if (activeJobMessageId) void useChatStore.getState().cancelJob(active.id, activeJobMessageId); }}
          onOpenSettings={() => go('settings')}
        />
      </div>

      {creationsOpen && (
        <CreationsPanel
          conversation={active}
          selectedKey={activeSelectedKey}
          onSelect={(key) => {
            const [messageId, index] = key.split(':');
            setSelected({ messageId, resultIndex: Number(index) });
          }}
          onClose={() => useCreationsPreference.getState().toggle(creationsColumn)}
          onEdit={editCreation}
          onUseAsReference={(creation) => {
            const reference = referenceFromResult(creation.result, creation.conversationId, `Image ${creation.label}`);
            if (reference) {
              if (creation.conversationId !== active.id) useChatStore.getState().setActive(creation.conversationId);
              applyReference(reference);
            } else {
              showNotice(ui('ui_chat_no_reference_action'));
            }
          }}
          onContinue={(creation) => {
            const reference = referenceFromResult(creation.result, creation.conversationId, 'Image ' + creation.label);
            const request = active.messages.find(item => item.id === creation.messageId)?.job?.request;
            if (reference && request) setTransfer({ reference, request });
            else showNotice(ui('ui_chat_no_reference_action'));
          }}
          onNewChatWithImage={startNewChatWithImage}
          onDownload={(creation) => void download(creation)}
          overlay={!creationsColumn}
        />
      )}

      {pickerOpen && (
        <ReferencePicker
          conversation={active}
          allConversations={conversations}
          projectId={projectId}
          onClose={() => setPickerOpen(false)}
          onChoose={(reference) => applyReference(reference)}
          onNotice={showNotice}
        />
      )}

      {transfer && (
        <Modal title={ui('ui_chat_continue')} onClose={() => setTransfer(null)}>
          <img src={transfer.reference.previewUrl} alt={transfer.reference.name} className="h-40 w-full rounded-control object-contain" />
          <p className="my-2 text-sm text-secondary">{transfer.request.modelLabel} · {transfer.request.ratio}</p>
          <p className="mb-4 max-h-24 overflow-auto break-words text-sm">{transfer.request.prompt}</p>
          <div className="flex max-h-52 flex-col gap-2 overflow-auto">
            <Button variant="primary" onClick={() => {
              useChatStore.getState().createConversation({
                session: true, reference: transfer.reference, settings: { ratio: transfer.request.ratio },
              });
              setTransfer(null);
              setSelected(null);
            }}>{ui('ui_chat_session_new')}</Button>
            {conversations.filter(item => item.session && !item.reference && !item.textPending && !conversationBusy(item)).map(item => (
              <Button key={item.id} variant="outline" onClick={() => {
                const store = useChatStore.getState();
                if (item.asking) store.toggleAsk(item.id);
                store.setReference(item.id, transfer.reference);
                store.setActive(item.id);
                setTransfer(null);
                setSelected(null);
              }}>{item.title || ui('ui_chat_session')}</Button>
            ))}
          </div>
        </Modal>
      )}
      {planReview && (
        <PlanReviewDialog
          snapshot={planReview}
          onConfirm={() => {
            const snapshot = planReview;
            setPlanReview(null);
            useChatStore.getState().submitSnapshot(active.id, snapshot);
          }}
          onClose={() => setPlanReview(null)}
        />
      )}
    </div>
  );
}

export function conversationBusy(conversation: ChatConversation): boolean {
  return conversation.messages.some((message) => message.job && jobIsActive(message.job));
}

function jobIsActiveConversation(conversation: ChatConversation): boolean {
  return conversationBusy(conversation);
}

function EmptyConversation({ narrowHistory, historyOpen, onToggleHistory, onNew }: {
  narrowHistory: boolean;
  historyOpen: boolean;
  onToggleHistory: () => void;
  onNew: () => void;
}) {
  const ui = useUiText();
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        {!historyOpen && (
          <Button variant="ghost" size="icon-sm" icon={PanelLeft} aria-label={ui('ui_chat_toggle_history')} title={ui('ui_chat_toggle_history')} onClick={onToggleHistory} />
        )}
        <h1 className="min-w-0 flex-1 truncate text-[15px] font-medium text-text">{ui('ui_chat_title_untitled')}</h1>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <h2 className="font-display text-[34px] font-[730] leading-tight tracking-[-0.05em] text-text">{ui('ui_chat_empty_title')}</h2>
        <p className="max-w-[430px] text-sm leading-relaxed text-secondary">{ui('ui_chat_empty_hint')}</p>
        <Button variant="primary" icon={Plus} onClick={onNew} className="rounded-control">{ui('ui_chat_new')}</Button>
        {narrowHistory && <span className="sr-only">{ui('ui_chat_sidebar_label')}</span>}
      </div>
    </div>
  );
}

export { creationKey };
export type { ChatRatio };
