import { createHash, randomUUID } from 'node:crypto';
import {
  BROWSER_LIMITS,
  webResearchObservationSchema,
  type BrowserBlock,
  type ToolContext,
  type WebResearchApiRoute,
  type WebResearchObservation,
  type WebResearchProviderFetchResult,
  type WebResearchProviderSearchResult,
} from '@trinity-harness/contracts';
import type { BlobStore } from '@trinity-harness/contracts';
import { canonicalBrowserJson } from './browser-artifacts.js';
import { webResearchArtifactUri, webResearchHash } from './web-research-artifacts.js';
import { isPublicWebResearchUrl } from './web-research-url.js';

const encoder = new TextEncoder();
const clip = (value: string, maximum: number): string =>
  Array.from(value).slice(0, maximum).join('');

interface NormalizeContext {
  sessionId: string;
  observationId: string;
  retrievedAt: string;
  route: WebResearchApiRoute;
}

export function normalizeSearchObservation(
  result: WebResearchProviderSearchResult,
  context: NormalizeContext,
): WebResearchObservation {
  const exclusions = [
    'Discovery only: snippets and summaries are provider data, not target-page reads.',
    'Search result ranking/authority is not a Trinity truth or claim-support score.',
    'Images and site icons were not retrieved.',
  ];
  let captureTruncated = false;
  const publicResults = result.results.filter((item) => {
    if (isPublicWebResearchUrl(item.url)) return true;
    exclusions.push('Non-public or invalid result URLs omitted.');
    return false;
  });
  const selected = publicResults.slice(0, 20);
  const discoveryResults = selected.map((item, index) => {
    const snippet = clip(item.snippet, 1000);
    const summary = clip(item.summary, 4000);
    if (snippet !== item.snippet || summary !== item.summary) captureTruncated = true;
    return {
      resultId: `r${index}`,
      title: clip(item.title, 1000),
      url: item.url,
      snippet,
      summary,
      siteName: item.siteName,
      date: item.date,
      rerankScore: item.rerankScore,
      authority: item.authority,
    };
  });
  const blocks: BrowserBlock[] = discoveryResults.map((item, index) => ({
    id: `b${index}`,
    kind: 'paragraph',
    text: [item.title, item.snippet, item.summary !== item.snippet ? item.summary : '']
      .filter(Boolean)
      .join('\n'),
    sectionId: null,
    links: [{ title: clip(item.title || item.siteName || 'Search result', 200), url: item.url }],
    ordinal: index,
  }));
  const payload = {
    kind: 'web-research-observation-v1' as const,
    observationId: context.observationId,
    sessionId: context.sessionId,
    operation: 'search' as const,
    evidenceClass: 'discovery' as const,
    provenance: {
      kind: 'deepseek-api' as const,
      operation: 'search' as const,
      providerConfigRevision: context.route.providerConfigRevision,
      rate: context.route.rate,
      finalUrl: null,
      targetStatus: null,
    },
    routeReason: context.route.reason,
    retrievedAt: context.retrievedAt,
    schemaVersion: 1 as const,
    adapterVersion: 1 as const,
    representation: 'search-discovery' as const,
    coverage: 'provider-results' as const,
    title: 'DeepSeek Search API discovery',
    blocks,
    discoveryResults,
    exclusions: [...new Set(exclusions)].slice(0, 30),
    captureTruncated,
    providerOverReturned: result.results.length > 20,
    providerSourceHash: result.providerSourceHash,
  };
  return fitObservation(payload);
}

export function normalizeFetchObservation(
  result: WebResearchProviderFetchResult,
  requestedUrl: string,
  context: NormalizeContext,
): WebResearchObservation {
  const parsed = parseProviderMarkdown(result.content);
  const payload = {
    kind: 'web-research-observation-v1' as const,
    observationId: context.observationId,
    sessionId: context.sessionId,
    operation: 'fetch' as const,
    evidenceClass: 'provider-page' as const,
    provenance: {
      kind: 'deepseek-api' as const,
      operation: 'fetch' as const,
      providerConfigRevision: context.route.providerConfigRevision,
      rate: context.route.rate,
      requestedUrl,
      finalUrl: null,
      targetStatus: null,
    },
    routeReason: context.route.reason,
    retrievedAt: context.retrievedAt,
    schemaVersion: 1 as const,
    adapterVersion: 1 as const,
    representation: 'provider-markdown' as const,
    coverage: 'provider-extracted' as const,
    title: clip(result.title || requestedUrl, 1000),
    blocks: parsed.blocks,
    mediaReferences: parsed.mediaReferences.slice(0, 100),
    exclusions: [
      'Provider-extracted Markdown; no final URL, target HTTP status or browser rendering is known.',
      'Markdown image URLs are reference-only; no image bytes were retrieved.',
      ...parsed.exclusions,
    ].slice(0, 30),
    captureTruncated: parsed.truncated,
    providerOverReturned: false,
    providerSourceHash: result.providerSourceHash,
  };
  return fitObservation(payload);
}

type ObservationPayload = Omit<WebResearchObservation, 'hash'>;
function fitObservation(payload: ObservationPayload): WebResearchObservation {
  let captureTruncated = payload.captureTruncated;
  const fits = (): boolean =>
    encoder.encode(JSON.stringify({ ...payload, captureTruncated })).byteLength <=
    BROWSER_LIMITS.artifact - 80;
  while (!fits() && payload.blocks.length > 1) {
    payload.blocks.pop();
    captureTruncated = true;
  }
  while (!fits() && payload.discoveryResults?.length) {
    payload.discoveryResults.pop();
    captureTruncated = true;
  }
  while (!fits() && payload.mediaReferences?.length) {
    payload.mediaReferences.pop();
    captureTruncated = true;
  }
  if (!fits() && payload.blocks[0]) {
    payload.blocks[0].text = clip(payload.blocks[0].text, 1000);
    payload.blocks[0].links = payload.blocks[0].links.slice(0, 1);
    payload.blocks[0].rows = undefined;
    captureTruncated = true;
  }
  if (!fits()) throw new Error('Normalized provider evidence exceeds artifact metadata limits');
  const fitted = { ...payload, captureTruncated };
  return webResearchObservationSchema.parse({ ...fitted, hash: webResearchHash(fitted) });
}

interface ParsedMarkdown {
  blocks: BrowserBlock[];
  mediaReferences: { url: string; alt: string; status: 'reference-only' }[];
  exclusions: string[];
  truncated: boolean;
}
function parseProviderMarkdown(markdown: string): ParsedMarkdown {
  const blocks: BrowserBlock[] = [];
  const mediaReferences: { url: string; alt: string; status: 'reference-only' }[] = [];
  const exclusions: string[] = [];
  let truncated = false;
  let sectionId: string | null = null;
  let paragraph: string[] = [];
  let code: string[] | null = null;
  let table: string[] = [];
  const push = (block: Omit<BrowserBlock, 'id'>): void => {
    if (blocks.length >= 1000) {
      truncated = true;
      return;
    }
    const id = `b${blocks.length}`;
    if (block.text.length > 64_000) {
      block.text = clip(block.text, 64_000);
      truncated = true;
    }
    blocks.push({ ...block, id });
    if (block.kind === 'heading') sectionId = id;
  };
  const flushParagraph = (): void => {
    if (!paragraph.length) return;
    const text = paragraph.join('\n').trim();
    paragraph = [];
    if (text) push(inlineBlock(text, 'paragraph', sectionId, mediaReferences, exclusions));
  };
  const flushTable = (): void => {
    if (!table.length) return;
    const lines = table;
    table = [];
    const rows = lines.map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim()),
    );
    const hasHeader =
      rows.length > 1 && rows[1]!.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s/g, '')));
    const body = hasHeader ? [rows[0]!, ...rows.slice(2)] : rows;
    const structured = body.map((row, rowIndex) =>
      row.slice(0, 40).map((cell) => ({
        text: clip(cell, 10_000),
        header: hasHeader && rowIndex === 0,
      })),
    );
    push({
      kind: 'table',
      text: body.map((row) => row.join(' | ')).join('\n'),
      sectionId,
      links: [],
      rows: structured.slice(0, 100),
    });
    if (body.length > 100 || body.some((row) => row.length > 40)) truncated = true;
  };
  const sanitized = markdown
    .replace(/\r\n?/g, '\n')
    .replace(/<(script|style|iframe|object|embed|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, () => {
      exclusions.push('Active/raw HTML blocks omitted.');
      return '';
    });
  for (const line of sanitized.split('\n')) {
    if (/^\s*```/.test(line)) {
      flushParagraph();
      flushTable();
      if (code === null) code = [];
      else {
        push({ kind: 'code', text: code.join('\n'), sectionId, links: [] });
        code = null;
      }
      continue;
    }
    if (code !== null) {
      code.push(line);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushParagraph();
      table.push(line);
      continue;
    }
    flushTable();
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    if (
      /<\/?(?:script|style|iframe|object|embed|form|input|textarea|button|meta|link)\b/i.test(line)
    ) {
      exclusions.push('Active/raw HTML lines omitted.');
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      const inline = inlineBlock(
        heading[2]!.trim(),
        'heading',
        sectionId,
        mediaReferences,
        exclusions,
      );
      push({ ...inline, level: heading[1]!.length as 1 | 2 | 3 | 4 | 5 | 6 });
      continue;
    }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
    if (item) {
      flushParagraph();
      push(inlineBlock(item[1]!.trim(), 'list_item', sectionId, mediaReferences, exclusions));
      continue;
    }
    paragraph.push(line);
  }
  if (code !== null) {
    push({ kind: 'code', text: code.join('\n'), sectionId, links: [] });
    exclusions.push('Unclosed code fence preserved as text.');
  }
  flushParagraph();
  flushTable();
  if (!blocks.length && markdown.trim()) {
    push({
      kind: 'paragraph',
      text: 'Provider content was omitted by the safe Markdown normalizer.',
      sectionId: null,
      links: [],
    });
  }
  return { blocks, mediaReferences, exclusions: [...new Set(exclusions)], truncated };
}

function inlineBlock(
  source: string,
  kind: BrowserBlock['kind'],
  sectionId: string | null,
  mediaReferences: { url: string; alt: string; status: 'reference-only' }[],
  exclusions: string[],
): Omit<BrowserBlock, 'id'> {
  const links: BrowserBlock['links'] = [];
  let text = source.replace(
    /!\[([^\]]*)\]\((\S+?)(?:\s+["'][^"']*["'])?\)/g,
    (_match, alt: string, url: string) => {
      if (isPublicWebResearchUrl(url) && mediaReferences.length < 100)
        mediaReferences.push({ url, alt: clip(alt, 1000), status: 'reference-only' });
      else exclusions.push('Invalid/non-public image references omitted.');
      return alt ? `[Image: ${alt}]` : '[Image]';
    },
  );
  text = text.replace(
    /\[([^\]]+)\]\((\S+?)(?:\s+["'][^"']*["'])?\)/g,
    (_match, label: string, url: string) => {
      if (isPublicWebResearchUrl(url) && links.length < 20)
        links.push({ title: clip(label, 200), url });
      else exclusions.push('Invalid/non-public link references omitted.');
      return label;
    },
  );
  // Persist text only. Tags never become active HTML in evidence or Sources UI.
  text = text.replace(/<[^>]+>/g, '');
  return { kind, text, sectionId, links };
}

export async function persistWebResearchObservation(
  observation: WebResearchObservation,
  blobs: BlobStore,
  ctx: Pick<ToolContext, 'sessionId' | 'signal'>,
): Promise<string> {
  const uri = webResearchArtifactUri(ctx.sessionId, observation.observationId);
  if (await blobs.getMeta(uri)) throw new Error('Web research observation ID collision');
  const bytes = encoder.encode(JSON.stringify(observation));
  if (bytes.byteLength > BROWSER_LIMITS.artifact) throw new Error('Web research artifact overflow');
  ctx.signal?.throwIfAborted();
  await blobs.put(uri.slice(7), bytes, { mimeType: 'application/json' });
  ctx.signal?.throwIfAborted();
  return uri;
}

export function newWebResearchObservationId(newId: () => string = randomUUID): string {
  return newId();
}

export function providerResponseHash(value: unknown): string {
  return createHash('sha256').update(canonicalBrowserJson(value)).digest('hex');
}
