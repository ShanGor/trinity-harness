import { expect, it } from 'vitest';
import { formatTelegramReply } from '../src/telegram-format.js';

it('preserves inline formatting and code in rich HTML', () => {
  expect(
    formatTelegramReply(
      '😀 **bold** and [Source](https://example.com)\n\n```js\nconst x = "<";\n```',
      true,
    ),
  ).toEqual({
    html: '<p>😀 <b>bold</b> and <a href="https://example.com/">Source</a></p><pre><code class="language-js">const x = &quot;&lt;&quot;;</code></pre>',
  });
});

it('renders Markdown table headings, alignment, inline formatting and escaped pipes', () => {
  expect(
    formatTelegramReply(
      '| Item | Count |\n| :--- | ---: |\n| **A** \\| B | [2](https://example.com) |',
      true,
    ).html,
  ).toBe(
    '<table bordered><tr><th align="left">Item</th><th align="right">Count</th></tr>' +
      '<tr><td align="left"><b>A</b> | B</td><td align="right"><a href="https://example.com/">2</a></td></tr></table>',
  );
});

it('keeps untrusted HTML literal and excludes unsafe links and remote media', () => {
  expect(
    formatTelegramReply(
      '[link](javascript:alert%281%29) <b>literal</b> ![image](https://example.com/photo.png)',
      true,
    ),
  ).toEqual({ html: '<p>link &lt;b&gt;literal&lt;/b&gt; </p>' });
  expect(formatTelegramReply('**literal**\n<b>notice</b>', false)).toEqual({
    html: '<p>**literal**<br>&lt;b&gt;notice&lt;/b&gt;</p>',
  });
});

it('preserves a table wider than Telegram supports as literal text', () => {
  const line = (cell: string): string => `| ${Array<string>(21).fill(cell).join(' | ')} |`;
  const source = [line('head'), line('---'), line('cell')].join('\n');
  expect(formatTelegramReply(source, true).html).toBe(`<pre>${source}</pre>`);
});
