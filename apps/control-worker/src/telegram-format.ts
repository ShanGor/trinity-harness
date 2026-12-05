import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table';
import { gfmTable } from 'micromark-extension-gfm-table';

type MarkdownNode = ReturnType<typeof fromMarkdown>['children'][number];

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

export function formatTelegramReply(text: string, markdown: boolean): { html: string } {
  const plain = (): { html: string } => ({ html: `<p>${inlineText(text)}</p>` });
  if (!markdown) return plain();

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

  try {
    const ast = fromMarkdown(text, {
      extensions: [gfmTable()],
      mdastExtensions: [gfmTableFromMarkdown()],
    });
    const html = ast.children.map((node) => render(node, 1)).join('');
    return !html.trim() || limitExceeded || blocks > 500 ? plain() : { html };
  } catch {
    return plain();
  }
}
