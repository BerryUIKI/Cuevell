import { expect, it } from 'vitest';
import { cloudChoices } from '../components/hub/ModelReview';

const provider = {
  id: 'demo', name: 'Studio', is_configured: true, supported_models: ['flux-a', 'sdxl-a'],
  capabilities: ['txt2img'], upload_disclosure: '',
};

it('excludes disconnected providers and unsupported image inputs', () => {
  expect(cloudChoices('flux', [provider], true)).toEqual([]);
  expect(cloudChoices('flux', [{ ...provider, is_configured: false }], false)).toEqual([]);
  expect(cloudChoices('unknown', [provider], false)).toEqual([]);
});

it('offers every compatible provider explicitly with its exact model', () => {
  const other = { ...provider, id: 'second' };
  expect(cloudChoices('FLUX', [provider, other], false)).toEqual([
    { provider, name: 'flux-a' }, { provider: other, name: 'flux-a' },
  ]);
});
