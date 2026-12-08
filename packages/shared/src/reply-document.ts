import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import type { ReplyDocument } from '@trinity-harness/contracts';

/** Downloadable documents use the same conversion in every delivery adapter. */
export function renderReplyDocument(report: ReplyDocument): string {
  if (report.sourceFormat === 'html' || report.filename.endsWith('.md')) return report.content;
  const body = String(
    unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(remarkRehype)
      .use(rehypeStringify)
      .processSync(report.content),
  );
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; img-src data:; base-uri &#39;none&#39;; form-action &#39;none&#39;">' +
    '<title>Trinity report</title><style>' +
    'body{max-width:72rem;margin:2rem auto;padding:0 1rem;font:1rem/1.65 system-ui}' +
    'table{display:block;overflow:auto;border-collapse:collapse}' +
    'th,td{border:1px solid #bbb;padding:.4rem .6rem;text-align:start}' +
    'pre{padding:1rem;background:#f2f4f5;overflow:auto}img{max-width:100%}' +
    '</style></head><body>' +
    body +
    '</body></html>'
  );
}
