import { expect, it } from 'vitest';
import { formatTelegramReply } from '../src/telegram-format.js';

it('makes Telegram entities using UTF-16 offsets and keeps code literal', () => {
  const formatted = formatTelegramReply(
    '😀 **bold** and [Source](https://example.com)\n\n```js\nconst x = 1;\n```',
  );
  expect(formatted.text).toBe('😀 bold and Source\n\nconst x = 1;');
  expect(formatted.entities).toEqual([
    { type: 'bold', offset: 3, length: 4 },
    { type: 'text_link', offset: 12, length: 6, url: 'https://example.com/' },
    { type: 'pre', offset: 20, length: 12, language: 'js' },
  ]);
});

it('does not generate clickable entities for unsafe links or raw HTML', () => {
  expect(formatTelegramReply('[link](javascript:alert%281%29) <b>literal</b>')).toEqual({
    text: 'link <b>literal</b>',
  });
});
