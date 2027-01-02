import { useEffect, useRef } from 'react';
import { useUiText } from '../../i18n/useUiText';
import type { ChatConversation, ChatMessage } from '../../chat/types';
import { ChatMessageItem, type MessageActions } from './ChatMessage';

interface ChatFeedProps {
  conversation: ChatConversation;
  selected: { messageId: string; resultIndex: number } | null;
  actions: MessageActions;
}

/** Scrolling thread: user and assistant turns, or the empty state. */
export function ChatFeed({ conversation, selected, actions }: ChatFeedProps) {
  const ui = useUiText();
  const feedRef = useRef<HTMLDivElement>(null);
  const last = conversation.messages[conversation.messages.length - 1];
  const lastJob = last?.job;
  const activeCount = lastJob ? lastJob.tasks.map((task) => `${task.index}:${task.status}`).join(',') : '';

  useEffect(() => {
    const node = feedRef.current;
    if (!node) return;
    if (typeof node.scrollTo === 'function') {
      node.scrollTo({ top: node.scrollHeight });
    } else {
      node.scrollTop = node.scrollHeight;
    }
  }, [conversation.id, conversation.messages.length, activeCount]);

  return (
    <div ref={feedRef} className="min-h-0 flex-1 overflow-auto [scrollbar-gutter:stable_both-edges]">
      <div className="mx-auto w-full max-w-[704px] px-[18px] pb-3 pt-6 max-[1024px]:pt-3 [@media(max-height:800px)]:max-w-[590px] [@media(max-height:800px)]:pt-3">
        {conversation.messages.length === 0 ? (
          <div className="pb-4 pt-[14vh] text-center">
            <h1 className="font-display text-[34px] font-[730] leading-tight tracking-[-0.05em] text-text">
              {ui('ui_chat_empty_title')}
            </h1>
            <p className="mx-auto mt-4 max-w-[430px] text-sm leading-relaxed text-secondary">
              {ui(conversation.session ? 'ui_chat_session_hint' : 'ui_chat_empty_hint')}
            </p>
          </div>
        ) : (
          conversation.messages.map((message) => (
            <ChatMessageItem key={message.id} message={message} selected={selected} actions={actions} />
          ))
        )}
      </div>
    </div>
  );
}

export type { ChatMessage };
