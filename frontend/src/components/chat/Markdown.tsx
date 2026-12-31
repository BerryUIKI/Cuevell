import { Fragment, type ReactNode } from 'react';

/**
 * Dependency-free, safe Markdown renderer for assistant replies.
 *
 * Builds React nodes directly; it never injects HTML (`dangerouslySetInnerHTML`
 * is not used), so message content cannot execute scripts or smuggle markup.
 * Supported block syntax: fenced code, headings, blockquotes, ordered and
 * unordered lists, horizontal rules, paragraphs. Inline: bold, italic, inline
 * code, links (http/https only) and hard line breaks.
 */

type Block =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; language: string; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'rule' };

const FENCE = /^```\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const UL_ITEM = /^\s{0,3}[-*+]\s+(.*)$/;
const OL_ITEM = /^\s{0,3}\d+[.)]\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;

/** Tokenize Markdown text into blocks. */
export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === '') {
      index += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const language = fence[1] || '';
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^```\s*$/.test(lines[index])) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1; // closing fence (or end)
      blocks.push({ type: 'code', language, text: code.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      index += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
      index += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const quote: string[] = [];
      while (index < lines.length) {
        const match = QUOTE.exec(lines[index]);
        if (!match) break;
        quote.push(match[1]);
        index += 1;
      }
      blocks.push({ type: 'quote', text: quote.join('\n') });
      continue;
    }
    if (UL_ITEM.test(line) || OL_ITEM.test(line)) {
      const ordered = OL_ITEM.test(line);
      const item = ordered ? OL_ITEM : UL_ITEM;
      const items: string[] = [];
      while (index < lines.length) {
        const match = item.exec(lines[index]);
        if (match) {
          items.push(match[1]);
          index += 1;
          // Continuation lines indented under the item.
          while (index < lines.length && /^\s{2,}\S/.test(lines[index]) && !item.test(lines[index])) {
            items[items.length - 1] += ` ${lines[index].trim()}`;
            index += 1;
          }
        } else if (lines[index].trim() === '') {
          // A blank line ends the list unless the next line is another item.
          const next = lines[index + 1];
          if (next !== undefined && item.test(next)) {
            index += 1;
            continue;
          }
          break;
        } else {
          break;
        }
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    const paragraph: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() !== '' &&
      !FENCE.test(lines[index]) &&
      !HEADING.test(lines[index]) &&
      !RULE.test(lines[index]) &&
      !QUOTE.test(lines[index]) &&
      !UL_ITEM.test(lines[index]) &&
      !OL_ITEM.test(lines[index])
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push({ type: 'paragraph', text: paragraph.join('\n') });
  }
  return blocks;
}

const INLINE = /`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_|\[[^\]]+\]\((?:https?:\/\/)[^)\s]+\)/g;

/** Inline formatting within one paragraph or item. */
export function renderInline(text: string, keyPrefix: string): ReactNode[] {
  // Each call owns its regex state: recursive calls must not reset the
  // iterator position of an enclosing call (that would loop forever).
  const pattern = new RegExp(INLINE.source, 'g');
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let token = 0;
  const pushPlain = (plain: string, key: string) => {
    const lines = plain.split('\n');
    lines.forEach((line, lineIndex) => {
      if (lineIndex > 0) nodes.push(<br key={`${key}-br-${lineIndex}`} />);
      if (line) nodes.push(<Fragment key={`${key}-t-${lineIndex}`}>{line}</Fragment>);
    });
  };
  while ((match = pattern.exec(text)) !== null) {
    if (match[0].length === 0) {
      pattern.lastIndex += 1;
      if (pattern.lastIndex >= text.length) break;
      continue;
    }
    if (match.index > lastIndex) pushPlain(text.slice(lastIndex, match.index), `${keyPrefix}-p${token}`);
    const raw = match[0];
    const key = `${keyPrefix}-i${token}`;
    if (raw.startsWith('`')) {
      nodes.push(
        <code key={key} className="rounded-[5px] border border-line bg-bg px-1.5 py-0.5 font-data text-[0.86em] text-text">
          {raw.slice(1, -1)}
        </code>,
      );
    } else if (raw.startsWith('**') || raw.startsWith('__')) {
      nodes.push(<strong key={key} className="font-[620] text-text">{renderInline(raw.slice(2, -2), key)}</strong>);
    } else if (raw.startsWith('[')) {
      const separator = raw.indexOf('](');
      const label = raw.slice(1, separator);
      const href = raw.slice(separator + 2, -1);
      nodes.push(
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="cv-focus-ring break-all text-focus underline underline-offset-2"
        >
          {renderInline(label, key)}
        </a>,
      );
    } else {
      nodes.push(<em key={key}>{renderInline(raw.slice(1, -1), key)}</em>);
    }
    lastIndex = match.index + raw.length;
    token += 1;
  }
  if (lastIndex < text.length) pushPlain(text.slice(lastIndex), `${keyPrefix}-p${token}`);
  return nodes;
}

export function Markdown({ source, className }: { source: string; className?: string }) {
  const blocks = parseMarkdown(source);
  return (
    <div className={className ?? 'text-[15px] leading-[1.55] text-text [overflow-wrap:anywhere]'}>
      {blocks.map((block, index) => {
        const key = `md-${index}`;
        switch (block.type) {
          case 'heading': {
            const size = block.level === 1 ? 'text-[19px]' : block.level === 2 ? 'text-[17px]' : 'text-[15px]';
            // Markdown embeddings start at h3 so a reply never competes with the page title.
            const HeadingTag = (block.level === 1 ? 'h3' : block.level === 2 ? 'h4' : 'h5') as 'h3' | 'h4' | 'h5';
            return (
              <HeadingTag key={key} className={`mb-1.5 mt-3 first:mt-0 ${size} font-[590] tracking-[-0.02em] text-text`}>
                {renderInline(block.text, key)}
              </HeadingTag>
            );
          }
          case 'code':
            return (
              <pre key={key} className="my-2 overflow-x-auto rounded-control border border-line bg-bg p-3 font-data text-[13px] leading-[1.5] text-text">
                <code>{block.text}</code>
              </pre>
            );
          case 'list': {
            const items = block.items.map((item, itemIndex) => (
              <li key={`${key}-${itemIndex}`} className="pl-1">{renderInline(item, `${key}-${itemIndex}`)}</li>
            ));
            return block.ordered ? (
              <ol key={key} className="my-2 list-decimal space-y-1 pl-5">{items}</ol>
            ) : (
              <ul key={key} className="my-2 list-disc space-y-1 pl-5">{items}</ul>
            );
          }
          case 'quote':
            return (
              <blockquote key={key} className="my-2 border-l-2 border-line pl-3 text-secondary">
                {renderInline(block.text, key)}
              </blockquote>
            );
          case 'rule':
            return <hr key={key} className="my-3 border-line" />;
          default:
            return (
              <p key={key} className="mb-2 last:mb-0">
                {renderInline(block.text, key)}
              </p>
            );
        }
      })}
    </div>
  );
}
