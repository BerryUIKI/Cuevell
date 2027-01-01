import type { NodeDefinition } from '../../types/workflow';

export const textInput: NodeDefinition = {
  type: 'input.text',
  title: 'Text Input',
  category: 'input',
  description: 'Raw text or prompt input block',
  inputs: [],
  outputs: [{ id: 'text', name: 'Text Output', type: 'string' }],
  parameters: [
    {
      name: 'value',
      label: 'Prompt / Text',
      type: 'textarea',
      default: '',
      description: 'Enter text or prompt',
    },
  ],
};
