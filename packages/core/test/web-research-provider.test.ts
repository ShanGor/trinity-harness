import { createHash, randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import {
  WebResearchProviderError,
  type LlmConfigurationPort,
  type LlmConfigurationState,
  type LlmCredentialPort,
  type LlmEndpointPolicyPort,
  type WebResearchApiRoute,
  type WebResearchBinding,
  type WebResearchBindingStore,
  type WebResearchOperation,
  type WebResearchProviderRequest,
} from '@trinity-harness/contracts';
import {
  DEEPSEEK_WEB_RESEARCH_MAX_ERROR_BYTES,
  DEEPSEEK_WEB_RESEARCH_MAX_RESPONSE_BYTES,
  DeepSeekWebResearchProvider,
} from '../src/llm/web-research-provider.js';

const secret = 'test-deepseek-secret-key';
const searchBody = JSON.stringify({
  results: [
    {
      title: 'Result',
      url: 'https://example.com/article',
      snippet: 'Snippet',
      summary: 'Summary',
      site_name: 'Example',
      date: '2026-11-30T00:00:00Z',
      rerank_score: 2.5,
      authority: 3,
      site_icon: 'https://example.com/icon.png',
      content: 'not requested',
    },
  ],
});
const fetchBody = JSON.stringify({ title: 'Page', content: '# Page\n\nContent' });

function fixture(
  transportImplementation?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
) {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const connectionId = randomUUID();
  const credentialVersionId = randomUUID();
  const binding: WebResearchBinding = {
    tenantId,
    provider: 'deepseek',
    connectionId,
    rateLimitGroup: 'deepseek-account',
    enabled: true,
    revision: 4,
  };
  const state: LlmConfigurationState = {
    version: 12,
    activeRevision: 7,
    source: 'database',
    draft: null,
    published: {
      connections: [
        {
          id: connectionId,
          name: 'DeepSeek',
          adapter: 'openai',
          endpoint: 'https://api.deepseek.com/v1',
          enabled: true,
        },
      ],
      deployments: [],
      profiles: [],
      defaultProfileId: '',
      routing: { defaultModel: null, automaticFallback: false, fallbackModels: [] },
    },
    credentials: [{ connectionId, versionId: credentialVersionId, revoked: false }],
  };
  const bindings = {
    get: vi.fn(async () => structuredClone(binding)),
  } as WebResearchBindingStore;
  const configuration = {
    read: vi.fn(async () => structuredClone(state)),
    credential: vi.fn(async () => 'sealed-credential'),
  } as unknown as LlmConfigurationPort;
  const credentials = {
    open: vi.fn(async () => secret),
    seal: vi.fn(),
  } as LlmCredentialPort;
  const transport = vi.fn(
    transportImplementation ??
      (async (input: RequestInfo | URL) =>
        new Response(String(input).endsWith('/search') ? searchBody : fetchBody, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })),
  );
  const policy: LlmEndpointPolicyPort = {
    validateConfiguration: vi.fn(),
    validate: vi.fn(async () => undefined),
    fetch: transport as typeof fetch,
  };
  const provider = new DeepSeekWebResearchProvider({
    bindings,
    configuration,
    credentials,
    policy,
  });
  return {
    provider,
    bindings,
    configuration,
    credentials,
    transport,
    policy,
    binding,
    state,
    context: { tenantId, userId },
    connectionId,
    credentialVersionId,
  };
}

type Fixture = ReturnType<typeof fixture>;

async function request(
  f: Fixture,
  operation: WebResearchOperation,
): Promise<WebResearchProviderRequest> {
  const capabilities = await f.provider.capabilities(f.context);
  if (!capabilities) throw new Error('Expected provider capabilities');
  const route: WebResearchApiRoute = {
    kind: 'deepseek-api',
    operation,
    preference: 'api',
    reason: 'preference-api',
    ...capabilities,
  };
  return { context: f.context, route, attemptId: randomUUID() };
}

async function expectProviderError(
  promise: Promise<unknown>,
  code: string,
): Promise<WebResearchProviderError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(WebResearchProviderError);
    expect((error as WebResearchProviderError).code).toBe(code);
    return error as WebResearchProviderError;
  }
  throw new Error('Expected WebResearchProviderError');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('capabilities require an enabled explicit binding, database connection and current credential', async () => {
  const f = fixture();
  const capabilities = await f.provider.capabilities(f.context);
  expect(capabilities).toEqual({
    providerConfigRevision: 'deepseek:7:4',
    connectionId: f.connectionId,
    credentialVersionId: f.credentialVersionId,
    rateLimitGroup: 'deepseek-account',
    rate: { version: '2026-11-30', currency: 'CNY', perSuccessfulRequest: '0.005' },
  });
  expect(JSON.stringify(capabilities)).not.toContain(secret);
  expect(f.policy.validateConfiguration).toHaveBeenCalledWith('https://api.deepseek.com');

  f.binding.enabled = false;
  expect(await f.provider.capabilities(f.context)).toBeNull();
  f.binding.enabled = true;
  f.state.source = 'environment';
  expect(await f.provider.capabilities(f.context)).toBeNull();
  f.state.source = 'database';
  f.state.published!.connections[0]!.endpoint = 'https://example.com/v1';
  expect(await f.provider.capabilities(f.context)).toBeNull();
  f.state.published!.connections[0]!.endpoint = 'https://api.deepseek.com/v1';
  f.state.credentials[0]!.revoked = true;
  expect(await f.provider.capabilities(f.context)).toBeNull();
  expect(f.credentials.open).not.toHaveBeenCalled();
  expect(f.transport).not.toHaveBeenCalled();
});

it('uses the fixed Search endpoint, exact body, custom fetch and raw-byte source hash', async () => {
  const f = fixture();
  const globalFetch = vi.fn();
  vi.stubGlobal('fetch', globalFetch);
  const result = await f.provider.search(
    { ...(await request(f, 'search')), query: 'DeepSeek search' },
    new AbortController().signal,
  );
  expect(result).toEqual({
    results: [
      {
        title: 'Result',
        url: 'https://example.com/article',
        snippet: 'Snippet',
        summary: 'Summary',
        siteName: 'Example',
        date: '2026-11-30T00:00:00Z',
        rerankScore: 2.5,
        authority: 3,
      },
    ],
    providerSourceHash: createHash('sha256').update(searchBody).digest('hex'),
  });
  expect(f.transport).toHaveBeenCalledTimes(1);
  const [url, init] = f.transport.mock.calls[0]!;
  expect(url).toBe('https://api.deepseek.com/v1/tools/search');
  expect(init?.method).toBe('POST');
  expect(JSON.parse(String(init?.body))).toEqual({
    query: 'DeepSeek search',
    count: 10,
    need_content: false,
  });
  const headers = new Headers(init?.headers);
  expect(headers.get('authorization')).toBe(`Bearer ${secret}`);
  expect(headers.get('content-type')).toBe('application/json');
  expect(globalFetch).not.toHaveBeenCalled();
});

it('uses the fixed Fetch endpoint and sends only the URL', async () => {
  const f = fixture();
  const result = await f.provider.fetch(
    { ...(await request(f, 'fetch')), url: 'https://example.com/page?q=1' },
    new AbortController().signal,
  );
  expect(result).toEqual({
    title: 'Page',
    content: '# Page\n\nContent',
    providerSourceHash: createHash('sha256').update(fetchBody).digest('hex'),
  });
  const [url, init] = f.transport.mock.calls[0]!;
  expect(url).toBe('https://api.deepseek.com/v1/tools/fetch');
  expect(JSON.parse(String(init?.body))).toEqual({ url: 'https://example.com/page?q=1' });
});

it('checks Search Unicode code points without truncation and rejects invalid Fetch URLs', async () => {
  const f = fixture();
  const query = '😀'.repeat(128);
  await f.provider.search({ ...(await request(f, 'search')), query }, new AbortController().signal);
  expect(JSON.parse(String(f.transport.mock.calls[0]?.[1]?.body)).query).toBe(query);
  await expectProviderError(
    f.provider.search(
      { ...(await request(f, 'search')), query: '😀'.repeat(129) },
      new AbortController().signal,
    ),
    'INVALID_ARGUMENTS',
  );
  await expectProviderError(
    f.provider.search(
      { ...(await request(f, 'search')), query: '   ' },
      new AbortController().signal,
    ),
    'INVALID_ARGUMENTS',
  );
  await expectProviderError(
    f.provider.fetch(
      { ...(await request(f, 'fetch')), url: 'https://user:pass@example.com/' },
      new AbortController().signal,
    ),
    'INVALID_ARGUMENTS',
  );
  expect(f.transport).toHaveBeenCalledTimes(1);
});

it('caps provider over-return at twenty Search results', async () => {
  const body = JSON.stringify({
    results: Array.from({ length: 21 }, (_, index) => ({
      title: `Result ${index}`,
      url: `https://example.com/${index}`,
    })),
  });
  const f = fixture(async () => new Response(body));
  const result = await f.provider.search(
    { ...(await request(f, 'search')), query: 'over-return' },
    new AbortController().signal,
  );
  expect(result.results).toHaveLength(20);
  expect(result.results[0]).toMatchObject({ snippet: '', summary: '', siteName: null });
  expect(result.results[19]?.title).toBe('Result 19');
  expect(result.providerSourceHash).toBe(createHash('sha256').update(body).digest('hex'));
});

it('bounds the successful response stream and cancels overflow', async () => {
  let cancelled = false;
  const f = fixture(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(DEEPSEEK_WEB_RESEARCH_MAX_RESPONSE_BYTES));
            controller.enqueue(new Uint8Array(1));
          },
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200 },
      ),
  );
  const error = await expectProviderError(
    f.provider.search(
      { ...(await request(f, 'search')), query: 'bounded response' },
      new AbortController().signal,
    ),
    'TRANSPORT_OVERFLOW',
  );
  expect(error.outcome).toBe('unknown');
  expect(cancelled).toBe(true);
  expect(f.transport).toHaveBeenCalledTimes(1);
});

it.each([
  [403, 'PROVIDER_DENIED'],
  [404, 'PAGE_UNAVAILABLE'],
  [429, 'RATE_LIMITED'],
  [500, 'PROVIDER_UNAVAILABLE'],
] as const)('preserves HTTP %i when an error body exceeds the limit', async (status, code) => {
  const f = fixture(
    async () =>
      new Response('small body', {
        status,
        headers: {
          'content-length': String(DEEPSEEK_WEB_RESEARCH_MAX_ERROR_BYTES + 1),
          'retry-after': '5',
        },
      }),
  );
  const error = await expectProviderError(
    f.provider.fetch(
      { ...(await request(f, 'fetch')), url: 'https://example.com/page' },
      new AbortController().signal,
    ),
    code,
  );
  expect(error.statusCode).toBe(status);
  expect(error.outcome).toBe('not-billable');
  if (status === 429) expect(error.retryAfterMs).toBe(5000);
  expect(JSON.stringify(error)).not.toContain('small body');
  expect(f.transport).toHaveBeenCalledTimes(1);
});

it('maps malformed successful output to a redacted INVALID_OUTPUT error', async () => {
  const raw = '{"results":[{"title":"private title","url":42}],"secret":"raw-secret"}';
  const f = fixture(async () => new Response(raw));
  const error = await expectProviderError(
    f.provider.search(
      { ...(await request(f, 'search')), query: 'private-query' },
      new AbortController().signal,
    ),
    'INVALID_OUTPUT',
  );
  expect(error.outcome).toBe('unknown');
  expect(JSON.stringify(error)).not.toContain('raw-secret');
  expect(error.message).not.toContain('private');
  expect(error.message).not.toContain(secret);
});

it('propagates cancellation with an uncertain post-dispatch outcome', async () => {
  const f = fixture(
    async (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) reject(signal.reason);
        else signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  );
  const controller = new AbortController();
  const pending = f.provider.search(
    { ...(await request(f, 'search')), query: 'cancel me' },
    controller.signal,
  );
  const assertion = expectProviderError(pending, 'CANCELLED');
  await vi.waitFor(() => expect(f.transport).toHaveBeenCalledTimes(1));
  controller.abort();
  const error = await assertion;
  expect(error.outcome).toBe('unknown');
  expect(f.transport).toHaveBeenCalledTimes(1);
});

it('fences a stale configuration revision before opening a credential', async () => {
  const f = fixture();
  const req = await request(f, 'search');
  f.state.activeRevision = 8;
  f.state.version = 13;
  await expectProviderError(
    f.provider.search({ ...req, query: 'stale route' }, new AbortController().signal),
    'STALE_ROUTE',
  );
  expect(f.credentials.open).not.toHaveBeenCalled();
  expect(f.transport).not.toHaveBeenCalled();
});

it('revalidates configuration after credential opening and before dispatch', async () => {
  const f = fixture();
  const req = await request(f, 'search');
  const original = await f.configuration.read(f.context.tenantId);
  vi.mocked(f.configuration.read)
    .mockImplementationOnce(async () => original)
    .mockImplementationOnce(async () => ({ ...original, activeRevision: 8, version: 13 }));
  await expectProviderError(
    f.provider.search({ ...req, query: 'changed during open' }, new AbortController().signal),
    'STALE_ROUTE',
  );
  expect(f.credentials.open).toHaveBeenCalledTimes(1);
  expect(f.transport).not.toHaveBeenCalled();
});

it('fences credential revocation after opening and before dispatch', async () => {
  const f = fixture();
  const req = await request(f, 'search');
  const original = await f.configuration.read(f.context.tenantId);
  vi.mocked(f.configuration.read)
    .mockImplementationOnce(async () => original)
    .mockImplementationOnce(async () => ({
      ...original,
      version: original.version + 1,
      credentials: original.credentials.map((item) => ({ ...item, revoked: true })),
    }));
  await expectProviderError(
    f.provider.search({ ...req, query: 'revoked during open' }, new AbortController().signal),
    'STALE_ROUTE',
  );
  expect(f.credentials.open).toHaveBeenCalledTimes(1);
  expect(f.transport).not.toHaveBeenCalled();
});

it.each([
  [400, 'INVALID_ARGUMENTS'],
  [401, 'UNAUTHORIZED'],
  [402, 'INSUFFICIENT_BALANCE'],
  [403, 'PROVIDER_DENIED'],
  [404, 'PAGE_UNAVAILABLE'],
  [429, 'RATE_LIMITED'],
  [500, 'PROVIDER_UNAVAILABLE'],
  [504, 'PROVIDER_UNAVAILABLE'],
] as const)(
  'maps HTTP %i once to %s without hidden retries or raw bodies',
  async (status, code) => {
    const raw = `upstream private body ${secret}`;
    const f = fixture(async () => new Response(raw, { status, headers: { 'retry-after': '2' } }));
    const operation = status === 404 ? 'fetch' : 'search';
    const req = await request(f, operation);
    const promise =
      operation === 'fetch'
        ? f.provider.fetch(
            { ...req, url: 'https://example.com/private' },
            new AbortController().signal,
          )
        : f.provider.search({ ...req, query: 'private-query' }, new AbortController().signal);
    const error = await expectProviderError(promise, code);
    expect(error.statusCode).toBe(status);
    expect(error.outcome).toBe('not-billable');
    expect(error.message).not.toContain('private');
    expect(JSON.stringify(error)).not.toContain(secret);
    if (status === 429) expect(error.retryAfterMs).toBe(2000);
    expect(f.transport).toHaveBeenCalledTimes(1);
  },
);

it('marks uncertain network failures unknown without retrying or leaking transport details', async () => {
  const f = fixture(async () => {
    throw new TypeError(`fetch failed private-query ${secret}`);
  });
  const error = await expectProviderError(
    f.provider.search(
      { ...(await request(f, 'search')), query: 'private-query' },
      new AbortController().signal,
    ),
    'PROVIDER_UNAVAILABLE',
  );
  expect(error.outcome).toBe('unknown');
  expect(error.retryable).toBe(true);
  expect(error.message).not.toContain('private');
  expect(error.message).not.toContain(secret);
  expect(f.transport).toHaveBeenCalledTimes(1);
});
