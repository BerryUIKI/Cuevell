import { go } from '../router/router';
import { useChatStore } from '../stores/useChatStore';
import { useTabStore } from '../stores/useTabStore';
import type { ChatReference } from './types';

export function openDraft(title: string, draft: string, reference?: ChatReference) {
  const chat = useChatStore.getState();
  chat.hydrate();
  const id = chat.createConversation({ title, draft, reference, autoSubmit: false });
  useTabStore.getState().openTab('chat', { id: `chat:${id}`, title });
  go('chat');
}
