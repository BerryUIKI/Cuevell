import { expect, it } from 'vitest';
import { resolveNotes, scope } from '../api/agentWorkspace';

it('never substitutes changed, revoked or disabled notes', () => {
  const pin = { id: 'note', revision: 4 };
  const note = { ...pin, project_id: null, shared_with: 'one', body: 'blue', enabled: true };
  expect(resolveNotes([pin], [note])).toEqual(['blue']);
  expect(resolveNotes([pin], [])).toBeNull();
  expect(resolveNotes([pin], [{ ...note, revision: 5 }])).toBeNull();
  expect(resolveNotes([pin], [{ ...note, enabled: false }])).toBeNull();
  expect(scope(null)).toBe('');
  expect(scope('a&b')).toBe('?project_id=a%26b');
});
