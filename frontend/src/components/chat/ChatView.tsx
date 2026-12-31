import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, MessageCircle, PanelLeft, Plus } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { useAgentStore } from '../../stores/useAgentStore';
import { useProjectStore } from '../../stores/useProjectStore';
import { useTabStore } from '../../stores/useTabStore';
import { fetchWithSession } from '../../api/session';
import { Button } from '../ui/Button';
import { ContextualSidebar } from '../shell/ContextualSidebar';
import { BrandMark } from '../shell/BrandMark';
import { formatRelativeTime } from '../../i18n/format';
import type { AgentChatMessage } from '../../types/creative';
import { cn } from '../../utils/cn';
import type { ComposerDraft } from '../home/HomeComposer';

/** Threads are keyed by tab id (`chat:<ms>`), or the default `chat` thread. */
function threadKey(tabId: string): string {
  return tabId === 'chat' ? 'chat:default' : tabId;
}

const TITLE_LIMIT = 38;
/** Decorative mark next to an assistant reply. */
const DECORATIVE = '';

export function ChatView() {
  const ui = useUiText();
  const activeTabId = useTabStore((state) => state.activeTabId);
  const tab = useTabStore((state) => state.tabs.find((item) => item.id === state.activeTabId));
  const key = threadKey(activeTabId === 'home' ? 'chat' : activeTabId);
  const conversation = useAgentStore((state) => state.conversations[key]);
  const projectId = useProjectStore((state) => state.currentProject?.id);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const feedRef = useRef<HTMLDivElement>(null);
  const pendingPrompt = useRef<string | null>(null);

  const messages = conversation?.messages ?? [];
  const title = tab?.title || messages.find((message) => message.role === 'user')?.content?.slice(0, TITLE_LIMIT) || ui('ui_chat_thread_untitled');

  const send = useCallback(async (text: string, referenceIds: string[] = []) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    const userMessage: AgentChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      created_at: new Date().toISOString(),
    };
    useAgentStore.getState().append(key, userMessage);
    try {
      const response = await fetchWithSession('/api/v1/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          conversation_id: conversation?.id,
          selected_asset_id: referenceIds[0],
          project_id: projectId,
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { conversation_id: string; message: AgentChatMessage; agent_mode?: AgentChatMessage['agent_mode']; agent_notice?: string | null };
      useAgentStore.getState().setIdentity(key, data.conversation_id);
      useAgentStore.getState().append(key, { ...data.message, agent_mode: data.agent_mode, agent_notice: data.agent_notice });
    } catch (cause) {
      setError(ui('ui_agent_request_failed_value', { value1: cause instanceof Error ? cause.message : 'Unable to connect to Agent service' }));
    } finally {
      setSending(false);
    }
  }, [conversation?.id, key, projectId, sending, ui]);

  // Brief submitted from the Home composer opens this thread with its first turn.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<ComposerDraft>).detail;
      if (!detail?.prompt) return;
      if (pendingPrompt.current === detail.prompt) return;
      pendingPrompt.current = detail.prompt;
      void send(detail.prompt, detail.referenceAssetIds);
    };
    window.addEventListener('cuevell:chat-draft', handler);
    return () => window.removeEventListener('cuevell:chat-draft', handler);
  }, [send]);

  // Restore durable history for the default thread when it is empty.
  useEffect(() => {
    if (conversation?.messages.length) return;
    const controller = new AbortController();
    const query = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
    void fetch(`/api/v1/agent/conversation${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as { conversation_id: string; messages: AgentChatMessage[] } | null;
      })
      .then((saved) => {
        if (saved && key === 'chat:default' && !useAgentStore.getState().conversations[key]?.messages.length) {
          useAgentStore.getState().restore(key, saved.conversation_id, saved.messages);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [conversation?.messages.length, key, projectId]);

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight });
  }, [messages.length, sending]);

  const threads = useMemo(() => {
    const tabs = useTabStore.getState().tabs.filter((item) => item.route === 'chat');
    return tabs.map((item) => ({ id: item.id, title: item.title || ui('ui_chat_thread_untitled') }));
  }, [tab, activeTabId, ui]);

  const newChat = () => {
    const id = `chat:${Date.now()}`;
    useTabStore.getState().openTab('chat', { id });
    setDraft('');
    setError(null);
  };

  const submit = () => {
    if (!draft.trim() || sending) return;
    void send(draft);
    setDraft('');
  };

  return (
    <div className="relative flex h-full min-h-0">
      {sidebarOpen && (
        <ContextualSidebar
          ariaLabel={ui('ui_chat_conversations')}
          overlay={false}
          onClose={undefined}
        >
          <div className="space-y-4 p-4">
            <Button variant="outline" icon={Plus} onClick={newChat} className="w-full justify-center rounded-control font-[550]">
              {ui('ui_chat_new')}
            </Button>
            <div>
              <p className="mb-1.5 px-1.5 text-xs text-secondary">{ui('ui_chat_conversations')}</p>
              <ul className="space-y-0.5">
                {threads.map((thread) => {
                  const active = thread.id === activeTabId;
                  return (
                    <li key={thread.id}>
                      <button
                        type="button"
                        onClick={() => useTabStore.getState().focusTab(thread.id)}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'cv-focus-ring flex w-full items-center gap-2 rounded-control px-2.5 py-2 text-left text-sm transition-colors duration-fast',
                          active ? 'bg-hover text-text' : 'text-secondary hover:bg-hover hover:text-text',
                        )}
                      >
                        <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" strokeWidth={1.75} />
                        <span className="truncate">{thread.title}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </ContextualSidebar>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
          <Button
            variant="ghost"
            size="icon-sm"
            icon={PanelLeft}
            aria-label={ui('ui_shell_toggle_sidebar')}
            aria-pressed={sidebarOpen}
            onClick={() => setSidebarOpen((open) => !open)}
          />
          <h1 className="min-w-0 flex-1 truncate text-[15px] font-medium text-text">{title}</h1>
          {messages.length > 0 && (
            <span className="hidden text-xs text-secondary sm:inline">{formatRelativeTime(messages[messages.length - 1].created_at)}</span>
          )}
        </div>

        <div ref={feedRef} className="min-h-0 flex-1 overflow-auto">
          <div className="mx-auto max-w-[704px] px-4 pb-4 pt-6">
            <p className="mb-5 rounded-control border border-line bg-bg px-3 py-2 text-xs text-secondary">{ui('ui_route_chat_phase')}</p>
            {messages.length === 0 && (
              <div className="pt-16 text-center">
                <h2 className="font-display text-[26px] font-[730] tracking-[-0.04em] text-text">{ui('ui_chat_thread_untitled')}</h2>
                <p className="mx-auto mt-2 max-w-sm text-sm text-secondary">{ui('ui_home_mode_chat')}</p>
              </div>
            )}
            {messages.map((message) => (
              <div key={message.id}>
                {message.role === 'user' ? (
                  <div className="ml-auto mt-4 w-fit max-w-[82%] whitespace-pre-wrap rounded-[20px_20px_4px_20px] bg-hover px-[18px] py-[13px] text-[15px] text-text [overflow-wrap:anywhere]">
                    {message.content}
                  </div>
                ) : (
                  <div className="mb-3.5 mt-5.5 flex items-start gap-3 text-[15px] text-text">
                    <BrandMark className="mt-0.5 h-[23px] w-auto shrink-0" label={DECORATIVE} />
                    <div className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {message.content}
                      {message.agent_notice && <p className="mt-1.5 text-xs text-secondary">{message.agent_notice}</p>}
                    </div>
                  </div>
                )}
              </div>
            ))}
            {sending && <p role="status" className="mt-4 text-xs text-secondary">…</p>}
            {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
          </div>
        </div>

        <form
          onSubmit={(event) => { event.preventDefault(); submit(); }}
          className="mx-auto mb-5 mt-2 w-[calc(100%-40px)] max-w-[706px] shrink-0 rounded-dialog border border-line bg-panel p-3 shadow-composer transition-colors duration-fast focus-within:border-focus"
          aria-label={ui('ui_composer_label')}
        >
          <textarea
            rows={2}
            aria-label={ui('ui_composer_label')}
            placeholder={ui('ui_composer_placeholder')}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            className="block min-h-[54px] w-full resize-none border-0 bg-transparent px-1 py-1 text-base text-text outline-none placeholder:text-secondary"
          />
          <div className="flex items-center justify-end">
            <Button
              type="submit"
              variant="primary"
              size="icon"
              icon={ArrowUp}
              aria-label={ui('ui_composer_send')}
              disabled={!draft.trim() || sending}
              className="h-9 w-9 rounded-control"
            />
          </div>
        </form>
      </div>
    </div>
  );
}

