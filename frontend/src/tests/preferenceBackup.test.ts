import { describe, expect, it } from 'vitest';
import { readSnapshot, snapshot } from '../components/settings/PreferenceBackup';

describe('local preferences', () => {
  it('round trips only theme and language', () => {
    const value = snapshot();
    expect(Object.keys(value).sort()).toEqual(['language', 'theme', 'version']);
    expect(readSnapshot(JSON.stringify(value))).toEqual(value);
  });
  it.each([{ version: 2 }, { theme: 'other' }, { language: {} }, { token: 'x' },
    { permission: true }, { payer: 'external' }])('rejects unsupported data %o', (change) => {
    expect(readSnapshot(JSON.stringify({ ...snapshot(), ...change }))).toBeNull();
  });
  it('rejects malformed files', () => expect(readSnapshot('{')).toBeNull());
});
