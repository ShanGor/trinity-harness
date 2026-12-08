import { describe, expect, it } from 'vitest';
import { renderReplyDocument } from '../src/reply-document.js';

describe('downloadable response documents', () => {
  it('preserves images, alt text, tables and links during Markdown conversion', () => {
    const html = renderReplyDocument({
      filename: 'full-report.html',
      sourceFormat: 'markdown',
      content:
        '# Report\n\n![Architecture](data:image/png;base64,YQ==)\n\n![External](https://example.com/diagram.png)\n\n[Source](https://example.com)\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n<script>alert(1)</script>',
    });
    expect(html).toContain('<img src="data:image/png;base64,YQ==" alt="Architecture">');
    expect(html).toContain('<img src="https://example.com/diagram.png" alt="External">');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('<table>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('img-src data:');
  });
  it.each(['markdown', 'html'] as const)('preserves authored %s bytes', (sourceFormat) => {
    const content = '  <svg>diagram</svg>\n';
    expect(
      renderReplyDocument({
        filename: sourceFormat === 'html' ? 'full-report.html' : 'full-report.md',
        sourceFormat,
        content,
      }),
    ).toBe(content);
  });
});
