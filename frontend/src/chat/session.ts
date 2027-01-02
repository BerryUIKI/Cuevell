import type { ChatConversation } from './types';

export function sessionContext(thread: ChatConversation): string {
  if (!thread.session) return '';
  return thread.messages.filter(turn => !turn.job && turn.content.trim())
    .slice(-8).map(turn => `${turn.role}: ${turn.content}`).join('\n').slice(-4000);
}

export function generationPrompt(thread: ChatConversation): string {
  const context = sessionContext(thread);
  const prompt = thread.draft.trim();
  return context ? `Earlier creative direction:\n${context}\nCurrent image request: ${prompt}` : prompt;
}
