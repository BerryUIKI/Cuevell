import { expect, it, vi } from 'vitest';
import { generationPrompt, sessionContext } from '../chat/session';
import { useChatStore } from '../stores/useChatStore';
import { fetchWithSession } from '../api/session';

vi.mock('../api/session', () => ({ fetchWithSession: vi.fn() }));

it('keeps Ask and its advice in one Session and never queues generation', async () => {
  const store = useChatStore.getState();
  const id = store.createConversation({ session: true, draft: 'Which light?' });
  store.toggleAsk(id);
  expect(store.submitPrompt(id)).toBe(false);
  vi.mocked(fetchWithSession).mockResolvedValueOnce(Response.json({ text: 'Soft amber' }));
  expect(await store.requestText(id, 'ask')).toBe(true);
  expect(fetchWithSession).toHaveBeenCalledTimes(1);
  store.toggleAsk(id);
  store.setDraft(id, 'Apply it');
  const session = useChatStore.getState().conversations[0];
  expect(generationPrompt(session)).toContain('Soft amber');
  expect(session.messages.every(turn => !turn.job)).toBe(true);
  expect(sessionContext({ ...session, session: false })).toBe('');
  const fresh = store.createConversation({ draft: 'Blue' });
  expect(generationPrompt(useChatStore.getState().conversations[0])).toBe('Blue');
  expect(await store.requestText(fresh, 'ask')).toBe(false);
  vi.mocked(fetchWithSession).mockRejectedValueOnce(new Error('offline'));
  expect(await store.requestText(fresh, 'enhance')).toBe(false);
  expect(useChatStore.getState().conversations[0].draft).toBe('Blue');
});
