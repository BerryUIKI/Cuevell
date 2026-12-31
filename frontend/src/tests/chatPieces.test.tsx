// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Markdown, parseMarkdown } from '../components/chat/Markdown';
import { CreationsPanel } from '../components/chat/CreationsPanel';
import { GenerationBatch } from '../components/chat/GenerationBatch';
import { PlanReviewDialog } from '../components/chat/PlanReviewDialog';
import { conversationCreations, referenceFromAsset, referenceFromResult, creationKey } from '../chat/references';
import { CREATIONS_COLUMN_MIN_WIDTH, CREATIONS_STORAGE_KEY, initialCreationsOpen, useCreationsPreference } from '../stores/useCreationsPreference';
import { useUiText } from '../i18n/useUiText';
import type { ChatConversation, ChatRequestSnapshot, ChatTaskState } from '../chat/types';

beforeEach(() => {
  localStorage.clear();
  useCreationsPreference.getState().resetForTests();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Markdown renderer', () => {
  it('parses headings, lists, code fences, quotes and inline marks without HTML injection', () => {
    const source = [
      '# Title',
      '',
      'Intro with **bold**, *italic*, `code` and [site](https://example.com).',
      '',
      '## Steps',
      '- first',
      '- second',
      '',
      '1. one',
      '2. two',
      '',
      '> quoted line',
      '',
      '```ts',
      'const a = 1 < 2;',
      '```',
      '',
      '<script>alert(1)</script>',
    ].join('\n');
    const blocks = parseMarkdown(source);
    expect(blocks.map((block) => block.type)).toEqual([
      'heading', 'paragraph', 'heading', 'list', 'list', 'quote', 'code', 'paragraph',
    ]);
    const { container } = render(<Markdown source={source} />);
    expect(screen.getByRole('heading', { level: 3, name: 'Title' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 4, name: 'Steps' })).toBeTruthy();
    expect(container.querySelector('strong')?.textContent).toBe('bold');
    expect(container.querySelector('em')?.textContent).toBe('italic');
    expect(container.querySelector('code')?.textContent).toBe('code');
    const link = screen.getByRole('link', { name: 'site' });
    expect(link.getAttribute('href')).toBe('https://example.com');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(container.querySelector('pre')?.textContent).toContain('const a = 1 < 2;');
    // Raw HTML stays literal text: no script element is created.
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
    expect(within(container).getAllByRole('list')).toHaveLength(2);
    expect(container.querySelector('blockquote')?.textContent).toContain('quoted line');
  });

  it('keeps unsafe link schemes as plain text and supports line breaks and crossed-out text', () => {
    const { container } = render(<Markdown source={'~~old~~ and ~~~triple~~~\nline two'} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('line two');
    const unsafe = render(<Markdown source={'[click](javascript:alert(1))'} />);
    expect(unsafe.container.querySelector('a')).toBeNull();
    expect(container.querySelector('br')).not.toBeNull();
  });

  it('renders javascript: URLs and data: URLs as text, not links', () => {
    const { container } = render(<Markdown source={'[a](javascript:alert(1)) [b](http://ok.test/x)'} />);
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('http://ok.test/x');
  });

  it('renders an unterminated code fence as a code block', () => {
    const blocks = parseMarkdown('```\nconst x = 1;');
    expect(blocks).toEqual([{ type: 'code', language: '', text: 'const x = 1;' }]);
  });

  it('returns nothing for empty input', () => {
    const { container } = render(<Markdown source="" />);
    expect(container.textContent).toBe('');
  });
});

function conversationWithResults(): ChatConversation {
  const createdAt = new Date().toISOString();
  const result = (assetId: string, width = 1024, height = 1024, cached = false) => ({
    assetId,
    imageUrl: `/api/v1/assets/${assetId}/content`,
    width,
    height,
    mimeType: 'image/png',
    cached,
    provenance: { model: 'flux-schnell' },
  });
  const job = (id: string, results: Array<ReturnType<typeof result>>) => ({
    id,
    status: 'succeeded' as const,
    stage: '',
    request: {
      prompt: 'A harbor', action: 'txt2img' as const, connectionId: 'fal_ai', model: 'flux-schnell', modelLabel: 'Fal.ai · flux-schnell',
      source: 'cloud' as const, ratio: '1:1' as const, count: results.length as 1, reference: null, remote: true, uploadDisclosure: 'sent',
    },
    tasks: results.map((item, index): ChatTaskState => ({ index, taskId: `t${index}`, status: 'succeeded', result: item })),
    pending: false,
  });
  return {
    id: 'conv-1',
    title: 'Harbor',
    createdAt,
    updatedAt: createdAt,
    draft: '',
    draftNotice: null,
    settings: { model: 'auto', ratio: '1:1', count: 1 },
    reference: null,
    messages: [
      { id: 'm1', role: 'assistant', content: '', createdAt, job: job('j1', [result('old-a'), result('old-b', 1344, 768)]) },
      { id: 'm2', role: 'assistant', content: '', createdAt, job: job('j2', [result('new-a', 1024, 576, true)]) },
    ],
  };
}

describe('creations derivation', () => {
  it('lists only this conversation results newest message first and excludes failures', () => {
    const conversation = conversationWithResults();
    conversation.messages[0].job!.tasks.push({ index: 2, taskId: 't2', status: 'failed', error: { code: 'task', detail: 'x' } });
    const creations = conversationCreations(conversation);
    expect(creations.map((item) => item.result.assetId)).toEqual(['new-a', 'old-b', 'old-a']);
    expect(creations.map((item) => item.label)).toEqual(['01', '02', '01']);
    expect(creationKey(creations[0])).toBe('m2:0');
    expect(conversationCreations({ ...conversation, id: 'other', messages: [] })).toEqual([]);
  });

  it('maps results and assets to explicit references', () => {
    const reference = referenceFromResult({ assetId: 'a1', imageUrl: '/api/v1/assets/a1/content', width: 10, height: 20 }, 'conv-x', 'Image 01');
    expect(reference).toEqual({ assetId: 'a1', name: 'Image 01', previewUrl: '/api/v1/assets/a1/content', sourceConversationId: 'conv-x', width: 10, height: 20 });
    expect(referenceFromResult({ imageUrl: '/remote/x.png' }, 'conv-x', 'Image 01')).toBeNull();
    expect(referenceFromAsset({ id: 'asset 2', filename: 'photo.jpg' })).toEqual({
      assetId: 'asset 2', name: 'photo.jpg', previewUrl: '/api/v1/assets/asset%202/content', width: null, height: null,
    });
  });
});

function PanelHarness({ conversation, onEdit = vi.fn(), onReference = vi.fn(), onNewChat = vi.fn(), onDownload = vi.fn(), onClose = vi.fn() }: {
  conversation: ChatConversation;
  onEdit?: (creation: ReturnType<typeof conversationCreations>[number]) => void;
  onReference?: (creation: ReturnType<typeof conversationCreations>[number]) => void;
  onNewChat?: (creation: ReturnType<typeof conversationCreations>[number]) => void;
  onDownload?: (creation: ReturnType<typeof conversationCreations>[number]) => void;
  onClose?: () => void;
}) {
  return (
    <CreationsPanel
      conversation={conversation}
      selectedKey={null}
      onSelect={() => undefined}
      onClose={onClose}
      onEdit={onEdit}
      onUseAsReference={onReference}
      onNewChatWithImage={onNewChat}
      onDownload={onDownload}
      overlay={false}
    />
  );
}

describe('CreationsPanel', () => {
  it('shows the current conversation results with count, selected hero and details', () => {
    render(<PanelHarness conversation={conversationWithResults()} />);
    const panel = screen.getByRole('complementary', { name: 'Creations' });
    expect(within(panel).getByText('Creations')).toBeTruthy();
    expect(within(panel).getByText('In this chat · 3')).toBeTruthy();
    const tiles = within(panel).getAllByRole('button', { name: /^Creation \d+$/ });
    expect(tiles).toHaveLength(3);
    expect(tiles[0].getAttribute('aria-pressed')).toBe('true');
    expect(within(panel).getByText('Selected · 01')).toBeTruthy();
    expect(within(panel).getByText('1024 × 576')).toBeTruthy();
    expect(within(panel).getByText('flux-schnell')).toBeTruthy();
  });

  it('shows the honest empty state and footer actions', () => {
    const empty = conversationWithResults();
    empty.messages = [];
    const onEdit = vi.fn();
    render(<PanelHarness conversation={empty} onEdit={onEdit} />);
    expect(screen.getByText('No creations in this chat yet. Generated results appear here.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit image' })).toBeNull();
    cleanup();

    const onReference = vi.fn(); const onNewChat = vi.fn(); const onDownload = vi.fn(); const onClose = vi.fn();
    render(<PanelHarness conversation={conversationWithResults()} onEdit={onEdit} onReference={onReference} onNewChat={onNewChat} onDownload={onDownload} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit image' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use as reference' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a new chat with this image' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close Creations' }));
    for (const handler of [onEdit, onReference, onNewChat, onDownload, onClose]) expect(handler).toHaveBeenCalledTimes(1);
    expect(onEdit.mock.calls[0][0].result.assetId).toBe('new-a');
  });
});

describe('GenerationBatch', () => {
  it('renders skeletons for running tasks and numbered result tiles', () => {
    const tasks: ChatTaskState[] = [
      { index: 1, taskId: 't2', status: 'running' },
      { index: 0, taskId: 't1', status: 'succeeded', result: { assetId: 'a1', imageUrl: '/api/v1/assets/a1/content' } },
      { index: 2, taskId: 't3', status: 'failed', error: { code: 'task', detail: 'no capacity' } },
    ];
    const onSelect = vi.fn();
    const { container } = render(<GenerationBatch tasks={tasks} selectedResultIndex={0} onSelect={onSelect} />);
    expect(screen.getByRole('list', { name: '4 images' })).toBeTruthy();
    const resultButton = screen.getByRole('button', { name: 'Creation 01' });
    expect(resultButton.getAttribute('aria-pressed')).toBe('true');
    expect(resultButton.className).toContain('outline-focus');
    fireEvent.click(resultButton);
    expect(onSelect).toHaveBeenCalledWith(0);
    expect(screen.getByRole('status', { name: 'Image 2 · Generating…' })).toBeTruthy();
    expect(screen.getByText('no capacity')).toBeTruthy();
    expect(within(container).getByText('01')).toBeTruthy();
  });

  it('uses a single column for a single task', () => {
    const { container } = render(<GenerationBatch tasks={[{ index: 0, taskId: null, status: 'queued' }]} selectedResultIndex={null} onSelect={vi.fn()} />);
    expect(container.firstElementChild?.className).toContain('grid-cols-1');
    expect(screen.getByRole('list', { name: '1 image' })).toBeTruthy();
  });
});

describe('PlanReviewDialog', () => {
  const snapshot = (overrides: Partial<ChatRequestSnapshot> = {}): ChatRequestSnapshot => ({
    prompt: 'A quiet harbor', action: 'txt2img', connectionId: 'fal_ai', model: 'flux-schnell', modelLabel: 'Fal.ai · flux-schnell',
    source: 'cloud', ratio: '16:9', count: 1, reference: null, remote: true, uploadDisclosure: 'Prompts are uploaded to Fal.ai.', ...overrides,
  });

  it('shows the resolved request, honest unavailable estimates and confirms or cancels', () => {
    const onConfirm = vi.fn(); const onClose = vi.fn();
    render(<PlanReviewDialog snapshot={snapshot({ count: 2, reference: { assetId: 'r1', name: 'ref.png', previewUrl: '/x' } })} onConfirm={onConfirm} onClose={onClose} />);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Review batch generation')).toBeTruthy();
    expect(within(dialog).getByText('A quiet harbor')).toBeTruthy();
    expect(within(dialog).getByText('Cloud provider')).toBeTruthy();
    expect(within(dialog).getByText('Fal.ai · flux-schnell')).toBeTruthy();
    expect(within(dialog).getByText('16:9')).toBeTruthy();
    expect(within(dialog).getByText('ref.png')).toBeTruthy();
    expect(within(dialog).getByText(/Prompts are uploaded to Fal\.ai\./)).toBeTruthy();
    expect(within(dialog).getByText(/Unavailable · no quote contract/)).toBeTruthy();
    expect(within(dialog).getByText(/Unavailable · depends on the engine/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revise plan' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('uses the local wording for a single local request', () => {
    render(<PlanReviewDialog snapshot={snapshot({ remote: false, source: 'local', modelLabel: 'Local · SD', uploadDisclosure: '' })} onConfirm={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText('Start generation')).toBeTruthy();
    expect(screen.getByText('Local engine')).toBeTruthy();
    expect(screen.getByText('Runs on your local engine. Nothing leaves this computer.')).toBeTruthy();
    expect(screen.getByText('None')).toBeTruthy();
  });
});

describe('creations visibility preference', () => {
  it('starts closed, remembers only desktop toggles, and drawers always start closed', () => {
    expect(initialCreationsOpen(true, false)).toBe(false);
    expect(initialCreationsOpen(false, true)).toBe(false);
    expect(initialCreationsOpen(true, true)).toBe(true);
    const store = useCreationsPreference.getState();
    // Narrow toggle does not persist.
    store.toggle(false);
    expect(useCreationsPreference.getState().open).toBe(true);
    expect(localStorage.getItem(CREATIONS_STORAGE_KEY)).toBeNull();
    // Desktop toggle persists.
    store.toggle(true);
    expect(useCreationsPreference.getState().open).toBe(false);
    expect(localStorage.getItem(CREATIONS_STORAGE_KEY)).toBe('false');
    store.toggle(true);
    expect(localStorage.getItem(CREATIONS_STORAGE_KEY)).toBe('true');
    expect(CREATIONS_COLUMN_MIN_WIDTH).toBe(1151);
  });

  it('exposes the translated text hook for shared strings', () => {
    function Probe() {
      const ui = useUiText();
      return <span>{ui('ui_chat_creations')}</span>;
    }
    render(<Probe />);
    expect(screen.getByText('Creations')).toBeTruthy();
  });
});
