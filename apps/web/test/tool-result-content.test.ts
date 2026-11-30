// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { webResearchResultSchema } from '@trinity-harness/contracts';
import { ToolResultContent } from '../src/tool-result-content';

it('shows DeepSeek discovery, provider evidence type, result links, and known request cost', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const content = JSON.stringify({
    kind: 'web-research-result-v1',
    operation: 'web_search',
    callId: 'research-call',
    sessionId: 'session-1',
    observationId: 'observation-1',
    artifactUri: 'blob://web-research/session/observation-1.json',
    evidenceClass: 'discovery',
    provenance: {
      kind: 'deepseek-api',
      operation: 'search',
      providerConfigRevision: 'deepseek:1:1',
      rate: { version: 'test-v1', currency: 'CNY', perSuccessfulRequest: '0.005' },
      finalUrl: null,
      targetStatus: null,
    },
    retrievalCost: { currency: 'CNY', amount: '0.00500000000000' },
    routeReason: 'preference-api',
    retrievedAt: new Date().toISOString(),
    title: 'DeepSeek Search API discovery',
    url: null,
    saved: false,
    representation: 'search-discovery',
    coverage: 'provider-results',
    captureTruncated: false,
    providerOverReturned: false,
    providerSourceHash: 'a'.repeat(64),
    exclusions: [],
    outline: [],
    discoveryResults: [
      {
        resultId: 'r0',
        title: 'Example result',
        url: 'https://example.com/article',
        snippet: 'A short search snippet.',
        summary: 'A provider summary.',
        siteName: 'Example',
        date: null,
        rerankScore: null,
        authority: null,
      },
    ],
    contentStatus: 'no-content-delivered',
    duplicateSuppressed: false,
    outputTruncated: false,
    blocks: [],
    receipt: [],
    continuation: null,
    effect: 'none',
  });
  const parsed = webResearchResultSchema.safeParse(JSON.parse(content) as unknown);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues));
  try {
    await act(async () => root.render(createElement(ToolResultContent, { content })));
    expect(container.textContent).toContain('DeepSeek Search API');
    expect(container.textContent).toContain('Discovery · page not read');
    expect(container.textContent).toContain('Retrieval cost · CNY 0.005');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com/article');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
