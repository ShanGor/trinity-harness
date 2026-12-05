import { fromMarkdown } from 'mdast-util-from-markdown';

type Entity = {
  type: 'bold' | 'italic' | 'code' | 'pre' | 'text_link';
  offset: number;
  length: number;
  url?: string;
  language?: string;
};

interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  url?: string;
  lang?: string | null;
  ordered?: boolean | null;
  start?: number | null;
}

export function formatTelegramReply(markdown: string): { text: string; entities?: Entity[] } {
  let text = '';
  const entities: Entity[] = [];
  const addEntity = (
    type: Entity['type'],
    render: () => void,
    extra: Pick<Entity, 'url' | 'language'> = {},
  ): void => {
    const offset = text.length;
    render();
    if (text.length > offset)
      entities.push({ type, offset, length: text.length - offset, ...extra });
  };
  const render = (node: MarkdownNode, inline = false): void => {
    const children = (): void => node.children?.forEach((child) => render(child, inline));
    switch (node.type) {
      case 'strong':
      case 'emphasis':
      case 'heading':
        if (inline) children();
        else addEntity(node.type === 'emphasis' ? 'italic' : 'bold', children);
        break;
      case 'inlineCode':
      case 'code': {
        const language =
          node.lang && /^[a-zA-Z0-9_+-]{1,24}$/.test(node.lang) ? node.lang : undefined;
        if (inline) text += node.value ?? '';
        else
          addEntity(
            node.type === 'code' ? 'pre' : 'code',
            () => {
              text += node.value ?? '';
            },
            language ? { language } : {},
          );
        break;
      }
      case 'link': {
        const url = node.url && URL.canParse(node.url) ? new URL(node.url) : undefined;
        if (
          !inline &&
          url &&
          ['https:', 'http:'].includes(url.protocol) &&
          !url.username &&
          !url.password
        ) {
          addEntity('text_link', () => node.children?.forEach((child) => render(child, true)), {
            url: url.href,
          });
        } else children();
        break;
      }
      case 'list':
        node.children?.forEach((item, index) => {
          if (index) text += '\n';
          text += node.ordered ? `${(node.start ?? 1) + index}. ` : '• ';
          render(item);
        });
        break;
      case 'blockquote':
        text += '› ';
        children();
        break;
      case 'break':
        text += '\n';
        break;
      case 'html':
      case 'text':
        text += node.value ?? '';
        break;
      default:
        children();
    }
  };
  try {
    fromMarkdown(markdown).children.forEach((node, index) => {
      if (index) text += '\n\n';
      render(node);
    });
    // Telegram code entities cannot overlap other formatting.
    const code = entities.filter(({ type }) => type === 'code' || type === 'pre');
    const safe = entities.filter(
      (entity) =>
        entity.type === 'code' ||
        entity.type === 'pre' ||
        !code.some(
          (span) =>
            span.offset < entity.offset + entity.length &&
            entity.offset < span.offset + span.length,
        ),
    );
    if (!text.trim() || text.length > 4096 || safe.length > 100) return { text: markdown };
    return { text, ...(safe.length ? { entities: safe } : {}) };
  } catch {
    return { text: markdown };
  }
}
