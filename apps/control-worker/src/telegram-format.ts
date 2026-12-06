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

function renderMarkdown(text: string, ast: MarkdownDocument): string | null {
  let blocks = 0;
  let limitExceeded = false;
  const render = (node: MarkdownNode, depth: number): string => {
    if (depth > 16 || blocks > 500) {
      limitExceeded = true;
      return '';
    }

    const children = (): string =>
      'children' in node ? node.children.map((child) => render(child, depth + 1)).join('') : '';
    const block = (tag: string, content: string, attributes = ''): string => {
      blocks++;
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
        return node.ordered
          ? block('ol', children(), ` start="${node.start ?? 1}"`)
          : block('ul', children());
      case 'listItem':
        return block('li', children());
      case 'blockquote':
        return block('blockquote', children());
      case 'thematicBreak':
        blocks++;
        return '<hr/>';
      case 'table': {
        const widths = node.children.map((row) => row.children.length);
        if (Math.max(...widths) > 20) {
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
        return '<br>';
      case 'html':
      case 'text':
        return inlineText(node.value);
      default:
        return children();
    }
  };

  const html = ast.children.map((node) => render(node, 1)).join('');
  return !html.trim() || limitExceeded || blocks > 500 ? null : html;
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
const reportMarker = /^<!-- trinity-telegram-report:(markdown|html) -->$/;

function documentReply(
  text: string,
  caption: string,
  format: 'markdown' | 'html' = 'markdown',
): Extract<TelegramChatReply, { kind: 'document' }> {
  if (format === 'html') {
    // Build passive HTML from Markdown. Never upload arbitrary model-authored HTML.
    const body = renderMarkdown(text, parseMarkdown(text)) ?? `<pre>${escapeHtml(text)}</pre>`;
    return {
      kind: 'document',
      filename: 'full-report.html',
      document: new Blob(
        [
          '<!doctype html><html><head><meta charset="utf-8">' +
            '<meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<title>Trinity report</title><style>' +
            'body{max-width:72rem;margin:2rem auto;padding:0 1rem;font:1rem/1.65 system-ui}' +
            'table{display:block;overflow:auto;border-collapse:collapse}' +
            'th,td{border:1px solid #bbb;padding:.4rem .6rem;text-align:start}' +
            'pre{padding:1rem;background:#f2f4f5;overflow:auto}' +
            '</style></head>' +
            `<body>${body}</body></html>`,
        ],
        { type: 'text/html;charset=utf-8' },
      ),
      caption,
    };
  }
  return {
    kind: 'document',
    filename: 'full-report.md',
    document: new Blob([text], { type: 'text/markdown;charset=utf-8' }),
    caption,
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
  const reply = documentReply(
    report.markdown,
    '',
    report.filename === 'full-report.html' ? 'html' : 'markdown',
  );
  return { filename: reply.filename, document: reply.document };
}

export function prepareTelegramChatReply(text: string): TelegramChatReply {
  try {
    const ast = parseMarkdown(text);
    for (const node of ast.children) {
      if (node.type !== 'html') continue;
      const format = reportMarker.exec(node.value)?.[1];
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (!format || start === undefined || end === undefined) continue;
      const summary = text.slice(0, start).trim();
      const report = text.slice(end).trim();
      if (!summary || !report) continue;
      const caption = captionBeforeLimit(summary);
      // Keep any summary overflow in the document.
      const body = caption === summary ? report : `${summary}\n\n${report}`;
      return documentReply(body, caption, format === 'html' ? 'html' : 'markdown');
    }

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
