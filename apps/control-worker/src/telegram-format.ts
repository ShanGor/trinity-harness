import { renderReplyDocument } from '@trinity-harness/shared';
import type { PrivateMessageArtifact, ReplyDocument } from '@trinity-harness/contracts';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table';
import { gfmTable } from 'micromark-extension-gfm-table';

type MarkdownNode = ReturnType<typeof fromMarkdown>['children'][number];
type MarkdownDocument = ReturnType<typeof fromMarkdown>;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function inlineText(text: string): string {
  return escapeHtml(text).replace(/\r\n?|\n/g, '<br>');
}

function parseMarkdown(text: string): MarkdownDocument {
  return fromMarkdown(text, {
    extensions: [gfmTable()],
    mdastExtensions: [gfmTableFromMarkdown()],
  });
}

function renderMarkdown(text: string, ast: MarkdownDocument, caption = false): string | null {
  let blocks = 0;
  let limitExceeded = false;
  const render = (node: MarkdownNode, depth: number, inQuote = false): string => {
    if (depth > 16 || blocks > 500) {
      limitExceeded = true;
      return '';
    }

    const children = (): string =>
      'children' in node
        ? node.children
            .map((child) => render(child, depth + 1, inQuote || node.type === 'blockquote'))
            .join('')
        : '';
    const block = (tag: string, content: string, attributes = ''): string => {
      blocks++;
      // Document captions accept entity HTML, not rich-message block tags.
      if (caption) {
        if (tag === 'p') return `${content}\n\n`;
        if (/^h[1-6]$/.test(tag)) return `<b>${content}</b>\n\n`;
        if (tag === 'li') return `${content.trimEnd()}\n`;
        if (tag === 'ul' || tag === 'ol') return `${content.trimEnd()}\n\n`;
        if (tag === 'pre' || tag === 'blockquote') return `<${tag}>${content}</${tag}>\n\n`;
      }
      return `<${tag}${attributes}>${content}</${tag}>`;
    };

    switch (node.type) {
      case 'paragraph':
        return block('p', children());
      case 'heading':
        return block(`h${node.depth}`, children());
      case 'strong':
        return `<b>${children()}</b>`;
      case 'emphasis':
        return `<i>${children()}</i>`;
      case 'inlineCode':
        return `<code>${escapeHtml(node.value)}</code>`;
      case 'code': {
        const code = escapeHtml(node.value);
        const language = node.lang && /^[a-zA-Z0-9_+-]{1,24}$/.test(node.lang) ? node.lang : null;
        return block('pre', language ? `<code class="language-${language}">${code}</code>` : code);
      }
      case 'link': {
        const url = URL.canParse(node.url) ? new URL(node.url) : undefined;
        const label = children();
        return url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
          ? `<a href="${escapeHtml(url.href)}">${label}</a>`
          : label;
      }
      case 'list':
        if (caption)
          return block(
            node.ordered ? 'ol' : 'ul',
            node.children
              .map(
                (child, index) =>
                  `${node.ordered ? `${(node.start ?? 1) + index}.` : '•'} ${render(child, depth + 1, inQuote)}`,
              )
              .join(''),
          );
        return node.ordered
          ? block('ol', children(), ` start="${node.start ?? 1}"`)
          : block('ul', children());
      case 'listItem':
        return block('li', children());
      case 'blockquote':
        // Telegram caption entities do not allow nested quotations.
        if (caption && inQuote) return children();
        return block('blockquote', caption ? children().trimEnd() : children());
      case 'thematicBreak':
        blocks++;
        return caption ? '———\n\n' : '<hr/>';
      case 'table': {
        const widths = node.children.map((row) => row.children.length);
        if (caption || Math.max(...widths) > 20) {
          const source = text.slice(node.position?.start.offset, node.position?.end.offset);
          return block('pre', escapeHtml(source));
        }
        blocks += 1 + node.children.length;
        return `<table bordered>${node.children
          .map((row, index) => {
            const tag = index === 0 ? 'th' : 'td';
            const cells = row.children.map((cell, column) => {
              const align = node.align?.[column];
              const content = cell.children.map((child) => render(child, depth + 3)).join('');
              return `<${tag}${align ? ` align="${align}"` : ''}>${content}</${tag}>`;
            });
            return `<tr>${cells.join('')}</tr>`;
          })
          .join('')}</table>`;
      }
      case 'break':
        return caption ? '\n' : '<br>';
      case 'html':
      case 'text':
        return caption ? escapeHtml(node.value) : inlineText(node.value);
      default:
        return children();
    }
  };

  const html = ast.children.map((node) => render(node, 1)).join('');
  return !html.trim() || limitExceeded || blocks > 500 ? null : caption ? html.trimEnd() : html;
}

export function formatTelegramCaption(text: string): string {
  try {
    return renderMarkdown(text, parseMarkdown(text), true) ?? escapeHtml(text);
  } catch {
    return escapeHtml(text);
  }
}

export function formatTelegramReply(text: string, markdown: boolean): { html: string } {
  const plain = (): { html: string } => ({ html: `<p>${inlineText(text)}</p>` });
  if (!markdown) return plain();
  try {
    const html = renderMarkdown(text, parseMarkdown(text));
    return html === null ? plain() : { html };
  } catch {
    return plain();
  }
}

type TelegramChatReply =
  | { kind: 'message'; html: string }
  | { kind: 'document'; filename: string; document: Blob; caption: string };

const richTextLimit = 32_768;
const summaryLimit = 900;

function documentReply(
  text: string,
  caption: string,
  format: 'markdown' | 'html' = 'markdown',
): Extract<TelegramChatReply, { kind: 'document' }> {
  const filename = format === 'html' ? 'full-report.html' : 'full-report.md';
  return {
    kind: 'document',
    caption,
    ...telegramReportArtifact({ filename, sourceFormat: 'markdown', content: text }),
  };
}

function captionBeforeLimit(text: string): string {
  const paragraphs: string[] = [];
  let length = 0;
  for (const paragraph of text.trim().split(/\r?\n[ \t]*\r?\n/)) {
    if (length + paragraph.length > summaryLimit) break;
    paragraphs.push(paragraph);
    length += paragraph.length + 2;
  }
  return paragraphs.join('\n\n');
}

export function telegramReportArtifact(report: ReplyDocument): PrivateMessageArtifact {
  return {
    filename: report.filename,
    document: new Blob([renderReplyDocument(report)], {
      type: report.filename.endsWith('.html')
        ? 'text/html;charset=utf-8'
        : 'text/markdown;charset=utf-8',
    }),
  };
}

export function prepareTelegramChatReply(text: string): TelegramChatReply {
  try {
    const ast = parseMarkdown(text);

    if (text.length <= richTextLimit) {
      const html = renderMarkdown(text, ast);
      if (html !== null) return { kind: 'message', html };
    }

    const firstParagraph = ast.children.find((node) => node.type === 'paragraph')?.position;
    const preview =
      firstParagraph?.start.offset !== undefined && firstParagraph.end.offset !== undefined
        ? text.slice(firstParagraph.start.offset, firstParagraph.end.offset)
        : '';
    return documentReply(text, captionBeforeLimit(preview));
  } catch {
    // Preserve the committed answer verbatim when Telegram formatting is unavailable.
    return documentReply(text, '');
  }
}
