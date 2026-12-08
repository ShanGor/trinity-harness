import { describe, expect, it } from 'vitest';
import { ResponseTextStream } from '../src/llm/response-stream.js';

describe('terminal response text projection', () => {
  it.each([1, 2, 7, 1000])(
    'decodes text across chunks of %i characters without exposing source',
    (size) => {
      const text = 'Hello.\n"Quoted" \\ slash 中文 🚀';
      for (const value of [
        { text, document: { content: 'PRIVATE_DOCUMENT_TEXT' } },
        { document: { text: 'NESTED_TEXT', content: 'PRIVATE_DOCUMENT_TEXT' }, text },
      ]) {
        const input = JSON.stringify(value);
        const stream = new ResponseTextStream();
        let output = '';
        for (let i = 0; i < input.length; i += size)
          output += stream.append(input.slice(i, i + size));
        expect(output).toBe(text);
      }
    },
  );
  it('decodes escaped Unicode, keys and split surrogate pairs', () => {
    const input = '{"te\\u0078t":"Hi \\ud83d\\ude80 \\u4e2d"}';
    const stream = new ResponseTextStream();
    const chunks = [...input].map((char) => stream.append(char));
    expect(chunks.join('')).toBe('Hi 🚀 中');
    expect(chunks).not.toContain('\ud83d');
  });
});
