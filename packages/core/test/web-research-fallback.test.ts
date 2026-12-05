import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  WebResearchProviderError,
  type BlobStore,
  type BrowserAccessPort,
  type BrowserBinding,
  type BrowserCapture,
  type BrowserDriverPort,
  type BrowserRuntimePort,
  type TaskBudgetScope,
  type ToolContext,
  type WebResearchProviderPort,
} from '@trinity-harness/contracts';
import { MemorySessionStore } from '../src/session/memory-session-store.js';
import { createBrowserTool } from '../src/tools/browser.js';

function setup(preference: 'auto' | 'api', browserMode: 'runtime' | 'direct' = 'runtime') {
  const connectionId = randomUUID();
  const credentialVersionId = randomUUID();
  const promptId = randomUUID();
  const rate = { version: 'test-v1', currency: 'CNY', perSuccessfulRequest: '0.005' };
  const provider: WebResearchProviderPort = {
    capabilities: vi.fn(async () => ({
      providerConfigRevision: 'deepseek:1:1',
      connectionId,
      credentialVersionId,
      rateLimitGroup: 'test-account',
      rate,
    })),
    search: vi.fn(async () => {
      throw new WebResearchProviderError('INVALID_OUTPUT', 'invalid provider response', {
        outcome: 'unknown',
      });
    }),
    fetch: vi.fn(),
  };
  const taskBudget = {
    prepareWebRetrieval: vi.fn(
      async (input: Parameters<NonNullable<TaskBudgetScope['prepareWebRetrieval']>>[0]) => ({
        attemptId: input.attemptId,
        promptId,
        callId: input.callId,
        attempt: input.attempt,
        provider: 'deepseek-api' as const,
        operation: input.route.operation,
        providerConfigRevision: input.route.providerConfigRevision,
        stage: 'reserved' as const,
        outcome: 'unknown' as const,
        reservedCost: { currency: input.route.rate.currency, amount: '0.00500000000000' },
        rate: input.route.rate,
      }),
    ),
    recordWebRetrieval: vi.fn(async () => {}),
  } as unknown as TaskBudgetScope;
  const progress = vi.fn(async () => {});
  const runtimeResult = {
    isError: true,
    value: {
      kind: 'browser-error-v1' as const,
      operation: 'web_search',
      code: 'DRIVER_FAILED' as const,
      effect: 'none' as const,
      message: 'Browser unavailable in test fixture',
    },
  };
  const runtime: BrowserRuntimePort = { execute: vi.fn(async () => runtimeResult) };
  const browserBinding: BrowserBinding = {
    bindingId: 'binding',
    tabId: 'tab',
    documentRevision: 'revision',
    cliVersion: '1.0.0',
    browserVersion: 'Chrome-1',
    cliSession: 'owned-session',
  };
  const browserCapture: BrowserCapture = {
    schemaVersion: 1,
    extractorVersion: 'semantic-v1',
    url: 'https://www.google.com/search?q=public+research',
    title: 'Search results',
    publishedAt: null,
    readiness: 'ready',
    representation: 'article',
    scope: 'article',
    exclusions: [],
    blocks: [
      {
        id: 'b0',
        kind: 'paragraph',
        text: 'Search result',
        sectionId: null,
        links: [{ title: 'Source', url: 'https://example.com/source' }],
      },
    ],
    captureTruncated: false,
  };
  const access: BrowserAccessPort = {
    authorize: vi.fn(async (_sessionId, _operation, url) => ({
      ...browserBinding,
      ...(url ? { observedUrl: url } : {}),
    })),
  };
  const browserSurface = {
    context: {
      width: 800,
      height: 600,
      scrollX: 0,
      scrollY: 0,
      devicePixelRatio: 1,
      locale: 'en-US',
      timezone: 'UTC',
    },
    targets: [],
    truncated: false,
    privacyDenied: false,
  };
  const driver = {
    verify: vi.fn(async () => {}),
    navigate: vi.fn(async () => {}),
    capture: vi.fn(async () => browserCapture),
    surface: vi.fn(async () => browserSurface),
  } as unknown as BrowserDriverPort;
  const blobs = memoryBlobs();
  const store = new MemorySessionStore();
  const tool = createBrowserTool({
    store,
    blobs,
    ...(browserMode === 'runtime' ? { runtime } : { access, driver }),
    now: () => new Date('2026-11-30T00:00:00.000Z'),
    webResearch: {
      provider,
      limiter: { acquire: vi.fn(async () => true) },
      resolvePreference: async () => preference,
    },
  });
  const ctx = {
    sessionId: 'research-session',
    workspaceRoot: '/workspace',
    sandbox: {} as ToolContext['sandbox'],
    callId: 'research-call',
    userPromptId: promptId,
    tenantId: randomUUID(),
    authenticatedActor: randomUUID(),
    taskBudget,
    reportProgress: progress,
    permissionGranted: true,
  } satisfies ToolContext;
  return {
    access,
    ctx,
    driver,
    progress,
    provider,
    runtime,
    runtimeResult,
    store,
    taskBudget,
    tool,
  };
}

function memoryBlobs(): BlobStore {
  const data = new Map<string, Uint8Array>();
  return {
    put: async (key, bytes, options) => {
      const actualKey = key ?? randomUUID();
      const uri = `blob://${actualKey}`;
      data.set(uri, bytes);
      return { key: actualKey, uri, size: bytes.byteLength, mimeType: options.mimeType };
    },
    get: async (uri) => data.get(uri) ?? null,
    getMeta: async (uri) =>
      data.has(uri)
        ? {
            key: uri.slice('blob://'.length),
            uri,
            size: data.get(uri)!.byteLength,
            mimeType: 'application/json',
          }
        : null,
    delete: async (uri) => {
      data.delete(uri);
    },
  };
}

describe('Automatic Web Research fallback', () => {
  it.each(['PROVIDER_DENIED', 'PAGE_UNAVAILABLE', 'RATE_LIMITED', 'STALE_ROUTE'] as const)(
    'stops without Browser fallback on %s',
    async (code) => {
      const f = setup('auto');
      vi.mocked(f.provider.fetch).mockRejectedValue(new WebResearchProviderError(code, code));
      const args = { operation: 'web_fetch', url: 'https://93.184.216.34/page' } as const;
      const preparation = await f.tool.prepare!(args, f.ctx);
      const result = await f.tool.execute(args, { ...f.ctx, preparation });

      expect(f.provider.fetch).toHaveBeenCalledOnce();
      expect(f.runtime.execute).not.toHaveBeenCalled();
      expect(f.progress).not.toHaveBeenCalled();
      expect(result).toMatchObject({ isError: true, value: { code } });
      expect(result.value).not.toHaveProperty('providerFallback');
      expect(f.taskBudget.recordWebRetrieval).toHaveBeenLastCalledWith(
        expect.objectContaining({ stage: 'settled', outcome: 'not-billable' }),
      );
    },
  );

  it('shows the provider failure, uses Browser, and retains an unknown charge', async () => {
    const f = setup('auto');
    const args = { operation: 'web_search', query: 'public research' } as const;
    const preparation = await f.tool.prepare!(args, f.ctx);
    const result = await f.tool.execute(args, { ...f.ctx, preparation });

    expect(f.progress).toHaveBeenCalledWith(
      'DeepSeek search failed with INVALID_OUTPUT; continuing with Browser in automatic mode.',
    );
    expect(f.runtime.execute).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      isError: true,
      value: {
        providerFallback: {
          provider: 'deepseek-api',
          operation: 'search',
          errorCode: 'INVALID_OUTPUT',
        },
      },
    });
    expect(f.taskBudget.recordWebRetrieval).toHaveBeenLastCalledWith(
      expect.objectContaining({ stage: 'unknown', outcome: 'unknown', reason: 'invalid_output' }),
    );
  });

  it('includes provider failure metadata in direct Browser results', async () => {
    const f = setup('auto', 'direct');
    const args = { operation: 'web_search', query: 'public research' } as const;
    const preparation = await f.tool.prepare!(args, f.ctx);
    const result = await f.tool.execute(args, { ...f.ctx, preparation });

    expect(result).toMatchObject({
      isError: false,
      value: {
        kind: 'browser-result-v1',
        providerFallback: {
          provider: 'deepseek-api',
          operation: 'search',
          errorCode: 'INVALID_OUTPUT',
        },
      },
    });
    expect(f.access.authorize).toHaveBeenCalled();
    expect(f.driver.navigate).toHaveBeenCalledOnce();
  });

  it('keeps an explicit API preference forced after provider failure', async () => {
    const f = setup('api');
    const args = { operation: 'web_search', query: 'public research' } as const;
    const preparation = await f.tool.prepare!(args, f.ctx);
    const result = await f.tool.execute(args, { ...f.ctx, preparation });

    expect(f.progress).not.toHaveBeenCalled();
    expect(f.runtime.execute).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      isError: true,
      value: { code: 'INVALID_OUTPUT' },
    });
    expect(f.taskBudget.recordWebRetrieval).toHaveBeenLastCalledWith(
      expect.objectContaining({ stage: 'unknown', outcome: 'unknown' }),
    );
  });

  it('does not mark a Browser operation cancelled during fallback as completed fallback', async () => {
    const f = setup('auto');
    vi.mocked(f.runtime.execute).mockResolvedValue({
      isError: true,
      value: {
        kind: 'browser-error-v1',
        operation: 'web_search',
        code: 'CANCELLED',
        effect: 'none',
        message: 'Browser fallback was cancelled',
      },
    });
    const args = { operation: 'web_search', query: 'public research' } as const;
    const preparation = await f.tool.prepare!(args, f.ctx);
    const result = await f.tool.execute(args, { ...f.ctx, preparation });

    expect(result).toMatchObject({ isError: true, value: { code: 'CANCELLED' } });
    expect(result.value).not.toHaveProperty('providerFallback');
    expect(f.runtime.execute).toHaveBeenCalledOnce();
  });

  it('does not label a cancelled preflight fallback as a Browser attempt', async () => {
    const f = setup('auto');
    const args = { operation: 'web_search', query: 'public research' } as const;
    const controller = new AbortController();
    controller.abort();
    const preparation = {
      effect: { kind: 'navigation' as const, scope: 'browser' as const },
      webResearch: {
        route: {
          kind: 'browser' as const,
          operation: 'search' as const,
          preference: 'auto' as const,
          reason: 'auto-provider-error-fallback' as const,
        },
      },
    };
    const result = await f.tool.execute(args, {
      ...f.ctx,
      preparation,
      signal: controller.signal,
    });

    expect(result).toMatchObject({ isError: true, value: { code: 'CANCELLED' } });
    expect(result.value).not.toHaveProperty('providerFallback');
    expect(f.runtime.execute).not.toHaveBeenCalled();
  });
});

it('keeps public research on the API even when given a live Browser adapter', async () => {
  const fixture = setup('auto');
  const tool = createBrowserTool({
    store: fixture.store,
    blobs: memoryBlobs(),
    runtime: fixture.runtime,
    publicResearchOnly: true,
    now: () => new Date('2026-11-30T00:00:00.000Z'),
    webResearch: {
      provider: fixture.provider,
      limiter: { acquire: async () => true },
      resolvePreference: async () => 'browser',
    },
  });
  const navigation = { operation: 'navigate', url: 'https://example.com' };
  expect(tool.parameters.safeParse(navigation).success).toBe(false);
  expect(await tool.execute(navigation, fixture.ctx)).toMatchObject({
    isError: true,
    value: { code: 'NOT_AUTHORIZED' },
  });
  const args = { operation: 'web_fetch', url: 'https://93.184.216.34/page' };
  const preparation = await tool.prepare!(args, fixture.ctx);
  expect(preparation.webResearch?.route).toMatchObject({ kind: 'deepseek-api', preference: 'api' });
});
