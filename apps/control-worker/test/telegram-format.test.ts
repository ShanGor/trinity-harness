import { expect, it } from 'vitest';
import { formatTelegramCaption, formatTelegramReply } from '../src/telegram-format.js';

it('uses caption-compatible HTML for Markdown blocks and inline formatting', () => {
  expect(
    formatTelegramCaption(
      '# Heading\n\n**bold** and *italic* with `code`\nnext line\n\n- one\n- two\n\n3. three\n4. four\n\n```js\na < b\n```',
    ),
  ).toBe(
    '<b>Heading</b>\n\n<b>bold</b> and <i>italic</i> with <code>code</code>\nnext line\n\n' +
      '• one\n• two\n\n3. three\n4. four\n\n<pre><code class="language-js">a &lt; b</code></pre>',
  );
});

it('keeps tables readable without unsupported caption tags', () => {
  const table = '| A | B |\n| --- | --- |\n| 1 | 2 |';
  expect(formatTelegramCaption(table)).toBe(`<pre>${table}</pre>`);
});

it('flattens nested caption quotations and separates subsequent blocks', () => {
  expect(formatTelegramCaption('> outer\n>\n> > **inner**\n\nAfter')).toBe(
    '<blockquote>outer\n\n<b>inner</b></blockquote>\n\nAfter',
  );
});

it('escapes raw caption HTML and excludes unsafe link targets', () => {
  expect(formatTelegramCaption('[unsafe](javascript:alert%281%29) **safe** & <b>literal</b>')).toBe(
    'unsafe <b>safe</b> &amp; &lt;b&gt;literal&lt;/b&gt;',
  );
});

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
