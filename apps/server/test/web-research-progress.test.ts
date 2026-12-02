import { expect, it } from 'vitest';
import { sessionEventSchema } from '@trinity-harness/contracts';

import { logEventToServerEvent } from '../src/server.js';

it('projects the prepared DeepSeek route during progress and the actual Browser route after fallback', () => {
  const meta = { eventId: crypto.randomUUID(), at: '2026-12-01T00:00:00.000Z', callId: 'search' };
  const call = sessionEventSchema.parse({
    ...meta,
    type: 'tool/call',
    name: 'browser',
    args: { operation: 'web_search', query: 'example query' },
    webResearchRoute: {
      kind: 'deepseek-api',
      operation: 'search',
      preference: 'auto',
      reason: 'auto-api',
      providerConfigRevision: 'deepseek:1:1',
      connectionId: crypto.randomUUID(),
      credentialVersionId: crypto.randomUUID(),
      rateLimitGroup: 'test',
      rate: { version: 'test', currency: 'CNY', perSuccessfulRequest: '0.005' },
    },
  });
  const result = sessionEventSchema.parse({
    ...meta,
    type: 'tool/result',
    value: {},
    isError: false,
    webResearchRoute: {
      kind: 'browser',
      operation: 'search',
      preference: 'auto',
      reason: 'auto-provider-error-fallback',
    },
  });

  expect(logEventToServerEvent('s', call)).toMatchObject({
    update: { title: 'DeepSeek Search API', status: 'in_progress' },
  });
  expect(logEventToServerEvent('s', result)).toMatchObject({
    update: { title: 'Browser · Google Search', status: 'completed' },
  });
});
