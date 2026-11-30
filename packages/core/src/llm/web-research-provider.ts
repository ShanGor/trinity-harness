import { createHash } from 'node:crypto';
import {
  DownloadError,
  createStatusCodeErrorResponseHandler,
  postJsonToApi,
  readResponseWithSizeLimit,
} from '@ai-sdk/provider-utils';
import {
  LlmConfigurationError,
  browserUrlSchema,
  webResearchSearchResultSchema,
  type LlmConfigurationPort,
  type LlmConfigurationState,
  type LlmCredentialPort,
  type LlmEndpointPolicyPort,
  type WebResearchApiRoute,
  type WebResearchBinding,
  type WebResearchBindingStore,
  type WebResearchOperation,
  type WebResearchProviderCapabilities,
  type WebResearchProviderContext,
  type WebResearchProviderErrorCode,
  type WebResearchProviderFetchResult,
  type WebResearchProviderPort,
  type WebResearchProviderRequest,
  type WebResearchProviderSearchResult,
  WebResearchProviderError,
} from '@trinity-harness/contracts';
import { z } from 'zod';

const DEEPSEEK_ORIGIN = 'https://api.deepseek.com';
const DEEPSEEK_ENDPOINTS = {
  search: `${DEEPSEEK_ORIGIN}/v1/tools/search`,
  fetch: `${DEEPSEEK_ORIGIN}/v1/tools/fetch`,
} as const;
export const DEEPSEEK_WEB_RESEARCH_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
export const DEEPSEEK_WEB_RESEARCH_MAX_ERROR_BYTES = 64 * 1024;
export const DEEPSEEK_WEB_RESEARCH_RATE = {
  version: '2026-11-30',
  currency: 'CNY',
  perSuccessfulRequest: '0.005',
} as const;

const rawSearchResultSchema = z.object({
  title: z.string().max(1000),
  url: browserUrlSchema,
  snippet: z.string().max(16_000).optional(),
  summary: z.string().max(32_000).optional(),
  site_name: z.string().max(200).nullable().optional(),
  date: z.string().max(200).nullable().optional(),
  rerank_score: z.number().finite().nullable().optional(),
  authority: z.number().int().min(-1).max(4).nullable().optional(),
});
const rawSearchResponseSchema = z.object({
  results: z.array(rawSearchResultSchema).max(50),
});
const rawFetchResponseSchema = z.object({
  title: z.string().max(1000),
  content: z.string(),
});

interface ProviderResponse<T> {
  data: T;
  providerSourceHash: string;
}
interface CurrentProvider {
  binding: WebResearchBinding;
  state: LlmConfigurationState;
  connectionId: string;
  credentialVersionId: string;
  capabilities: WebResearchProviderCapabilities;
}

class InvalidProviderOutput extends Error {}

function cancellation(error: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted ||
    (error instanceof Error && error.name === 'AbortError') ||
    (error instanceof DOMException && error.name === 'AbortError')
  );
}

function causeChain(error: unknown): unknown[] {
  const values: unknown[] = [];
  const visited = new Set<unknown>();
  let current = error;
  while (current && !visited.has(current)) {
    values.push(current);
    visited.add(current);
    current =
      typeof current === 'object' && 'cause' in current
        ? (current as { cause?: unknown }).cause
        : undefined;
  }
  return values;
}

function errorProperty(error: unknown, property: 'statusCode' | 'responseHeaders'): unknown {
  for (const item of causeChain(error)) {
    if (typeof item === 'object' && item !== null && property in item)
      return (item as Record<string, unknown>)[property];
  }
  return undefined;
}

function retryAfterMs(error: unknown): number | undefined {
  const headers = errorProperty(error, 'responseHeaders');
  if (typeof headers !== 'object' || headers === null) return undefined;
  const value = (headers as Record<string, unknown>)['retry-after'];
  if (typeof value !== 'string' || !/^\d{1,6}$/.test(value)) return undefined;
  return Math.min(Number(value) * 1000, 24 * 60 * 60 * 1000);
}

function providerError(
  code: WebResearchProviderErrorCode,
  message: string,
  options: ConstructorParameters<typeof WebResearchProviderError>[2] = {},
): WebResearchProviderError {
  return new WebResearchProviderError(code, message, options);
}

function staleRoute(): WebResearchProviderError {
  return providerError(
    'STALE_ROUTE',
    'Web retrieval configuration changed after preparation. No API request was sent.',
  );
}

function mapProviderError(
  error: unknown,
  operation: WebResearchOperation,
  signal: AbortSignal,
  dispatched: boolean,
): WebResearchProviderError {
  if (error instanceof WebResearchProviderError) return error;
  if (cancellation(error, signal))
    return providerError('CANCELLED', 'Web research request was cancelled', {
      outcome: dispatched ? 'unknown' : 'not-billable',
    });
  const chain = causeChain(error);
  const configurationError = chain.find(
    (item): item is LlmConfigurationError => item instanceof LlmConfigurationError,
  );
  if (configurationError?.code === 'UNAVAILABLE')
    return providerError('PROVIDER_UNAVAILABLE', 'Web research provider endpoint is unavailable', {
      retryable: true,
      outcome: 'not-billable',
    });
  if (configurationError)
    return providerError('PROVIDER_DENIED', 'Web research provider endpoint was denied', {
      outcome: 'not-billable',
    });

  const statusCode = errorProperty(error, 'statusCode');
  if (typeof statusCode === 'number' && statusCode >= 400) {
    const options = { statusCode, outcome: 'not-billable' as const };
    if (statusCode === 400 || statusCode === 413)
      return providerError(
        'INVALID_ARGUMENTS',
        'Web research provider rejected the request',
        options,
      );
    if (statusCode === 401)
      return providerError(
        'UNAUTHORIZED',
        'Web research provider rejected the credential',
        options,
      );
    if (statusCode === 402)
      return providerError(
        'INSUFFICIENT_BALANCE',
        'Web research provider balance is insufficient',
        options,
      );
    if (statusCode === 403)
      return providerError('PROVIDER_DENIED', 'Web research provider denied the request', options);
    if (statusCode === 404)
      return providerError(
        operation === 'fetch' ? 'PAGE_UNAVAILABLE' : 'PROVIDER_UNAVAILABLE',
        operation === 'fetch'
          ? 'Web research page is unavailable'
          : 'Web research provider is unavailable',
        options,
      );
    if (statusCode === 429)
      return providerError('RATE_LIMITED', 'Web research provider rate limit was exceeded', {
        ...options,
        retryable: true,
        retryAfterMs: retryAfterMs(error),
      });
    if (statusCode === 408 || statusCode === 500 || statusCode === 504)
      return providerError(
        'PROVIDER_UNAVAILABLE',
        'Web research provider is temporarily unavailable',
        {
          ...options,
          retryable: true,
          retryAfterMs: retryAfterMs(error),
        },
      );
    return providerError(
      statusCode >= 500 ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_DENIED',
      'Web research provider request failed',
      options,
    );
  }
  // The SDK preserves the HTTP status when the bounded error handler throws.
  if (chain.some((item) => item instanceof DownloadError))
    return providerError(
      'TRANSPORT_OVERFLOW',
      'Web research response exceeded the transport limit',
      {
        outcome: 'unknown',
      },
    );
  if (chain.some((item) => item instanceof InvalidProviderOutput))
    return providerError('INVALID_OUTPUT', 'Web research provider returned invalid output', {
      outcome: 'unknown',
    });
  return providerError('PROVIDER_UNAVAILABLE', 'Web research transport is unavailable', {
    ...(typeof statusCode === 'number' ? { statusCode } : {}),
    retryable: true,
    outcome: dispatched ? 'unknown' : 'not-billable',
  });
}

async function boundedErrorHandler(options: {
  response: Response;
  url: string;
  requestBodyValues: unknown;
}): Promise<Awaited<ReturnType<ReturnType<typeof createStatusCodeErrorResponseHandler>>>> {
  // Enforce the stream bound, but give the SDK an empty body so raw errors are never retained.
  await readResponseWithSizeLimit({
    response: options.response,
    url: options.url,
    maxBytes: DEEPSEEK_WEB_RESEARCH_MAX_ERROR_BYTES,
  });
  return createStatusCodeErrorResponseHandler()({
    ...options,
    response: new Response(null, {
      status: options.response.status,
      headers: options.response.headers,
      statusText: 'Provider request failed',
    }),
  });
}

async function successfulResponse<T>(
  response: Response,
  url: string,
  schema: z.ZodType<T>,
): Promise<{ value: ProviderResponse<T> }> {
  const bytes = await readResponseWithSizeLimit({
    response,
    url,
    maxBytes: DEEPSEEK_WEB_RESEARCH_MAX_RESPONSE_BYTES,
  });
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new InvalidProviderOutput();
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new InvalidProviderOutput();
  return {
    value: {
      data: parsed.data,
      providerSourceHash: createHash('sha256').update(bytes).digest('hex'),
    },
  };
}

function sameRoute(
  route: WebResearchApiRoute,
  operation: WebResearchOperation,
  current: CurrentProvider,
): boolean {
  return (
    route.kind === 'deepseek-api' &&
    route.operation === operation &&
    route.providerConfigRevision === current.capabilities.providerConfigRevision &&
    route.connectionId === current.connectionId &&
    route.credentialVersionId === current.credentialVersionId &&
    route.rateLimitGroup === current.capabilities.rateLimitGroup &&
    route.rate.version === DEEPSEEK_WEB_RESEARCH_RATE.version &&
    route.rate.currency === DEEPSEEK_WEB_RESEARCH_RATE.currency &&
    route.rate.perSuccessfulRequest === DEEPSEEK_WEB_RESEARCH_RATE.perSuccessfulRequest
  );
}

function sameCurrent(left: CurrentProvider, right: CurrentProvider): boolean {
  return (
    left.state.activeRevision === right.state.activeRevision &&
    left.state.version === right.state.version &&
    left.binding.revision === right.binding.revision &&
    left.binding.enabled === right.binding.enabled &&
    left.connectionId === right.connectionId &&
    left.credentialVersionId === right.credentialVersionId
  );
}

/** DeepSeek Search/Fetch is a constrained paid retrieval API, not a model provider or browser driver. */
export class DeepSeekWebResearchProvider implements WebResearchProviderPort {
  constructor(
    private readonly deps: {
      bindings: WebResearchBindingStore;
      configuration: LlmConfigurationPort;
      credentials: LlmCredentialPort;
      policy: LlmEndpointPolicyPort;
    },
  ) {}

  async capabilities(
    context: WebResearchProviderContext,
    signal?: AbortSignal,
  ): Promise<WebResearchProviderCapabilities | null> {
    try {
      return (await this.current(context, signal))?.capabilities ?? null;
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
      return null;
    }
  }

  async search(
    request: WebResearchProviderRequest & { query: string },
    signal: AbortSignal,
  ): Promise<WebResearchProviderSearchResult> {
    if (
      typeof request.query !== 'string' ||
      !request.query.trim() ||
      Array.from(request.query).length > 128
    )
      throw providerError(
        'INVALID_ARGUMENTS',
        'Search query must contain 1 to 128 Unicode code points',
      );
    const response = await this.dispatch(request, 'search', signal, rawSearchResponseSchema, {
      query: request.query,
      count: 10,
      need_content: false,
    });
    return {
      results: response.data.results.slice(0, 20).map((result) =>
        webResearchSearchResultSchema.parse({
          title: result.title,
          url: result.url,
          snippet: result.snippet,
          summary: result.summary,
          siteName: result.site_name,
          date: result.date,
          rerankScore: result.rerank_score,
          authority: result.authority,
        }),
      ),
      providerSourceHash: response.providerSourceHash,
    };
  }

  async fetch(
    request: WebResearchProviderRequest & { url: string },
    signal: AbortSignal,
  ): Promise<WebResearchProviderFetchResult> {
    if (!browserUrlSchema.safeParse(request.url).success)
      throw providerError('INVALID_ARGUMENTS', 'Fetch requires a credential-free HTTP(S) URL');
    const response = await this.dispatch(request, 'fetch', signal, rawFetchResponseSchema, {
      url: request.url,
    });
    return {
      title: response.data.title,
      content: response.data.content,
      providerSourceHash: response.providerSourceHash,
    };
  }

  private async current(
    context: WebResearchProviderContext,
    signal?: AbortSignal,
  ): Promise<CurrentProvider | null> {
    signal?.throwIfAborted();
    const binding = await this.deps.bindings.get(context.tenantId);
    signal?.throwIfAborted();
    if (
      !binding ||
      binding.tenantId !== context.tenantId ||
      binding.provider !== 'deepseek' ||
      !binding.enabled
    )
      return null;
    const state = await this.deps.configuration.read(context.tenantId);
    signal?.throwIfAborted();
    if (state.source !== 'database' || !state.activeRevision || !state.published) return null;
    const connection = state.published.connections.find((item) => item.id === binding.connectionId);
    if (!connection?.enabled) return null;
    let endpoint: URL;
    try {
      endpoint = new URL(connection.endpoint);
    } catch {
      return null;
    }
    if (endpoint.origin !== DEEPSEEK_ORIGIN || endpoint.username || endpoint.password) return null;
    const credentials = state.credentials.filter(
      (item) => item.connectionId === connection.id && !item.revoked,
    );
    if (credentials.length !== 1) return null;
    const credentialVersionId = credentials[0]!.versionId;
    this.deps.policy.validateConfiguration(DEEPSEEK_ORIGIN);
    return {
      binding,
      state,
      connectionId: connection.id,
      credentialVersionId,
      capabilities: {
        providerConfigRevision: `deepseek:${state.activeRevision}:${binding.revision}`,
        connectionId: connection.id,
        credentialVersionId,
        rateLimitGroup: binding.rateLimitGroup,
        rate: { ...DEEPSEEK_WEB_RESEARCH_RATE },
      },
    };
  }

  private async authorized(
    request: WebResearchProviderRequest,
    operation: WebResearchOperation,
    signal: AbortSignal,
  ): Promise<CurrentProvider> {
    if (request.route.operation !== operation)
      throw providerError('INVALID_ARGUMENTS', 'Web research route does not match the operation');
    const current = await this.current(request.context, signal);
    if (!current || !sameRoute(request.route, operation, current)) throw staleRoute();
    return current;
  }

  private async dispatch<T>(
    request: WebResearchProviderRequest,
    operation: WebResearchOperation,
    signal: AbortSignal,
    schema: z.ZodType<T>,
    body: Record<string, unknown>,
  ): Promise<ProviderResponse<T>> {
    let dispatched = false;
    try {
      signal.throwIfAborted();
      const initial = await this.authorized(request, operation, signal);
      const sealed = await this.deps.configuration.credential(
        request.context.tenantId,
        initial.connectionId,
        initial.credentialVersionId,
      );
      if (!sealed) throw staleRoute();
      const credential = await this.deps.credentials.open(
        request.context.tenantId,
        initial.connectionId,
        initial.credentialVersionId,
        sealed,
      );
      // Re-read authoritative binding, publication and revocation after opening the secret.
      const current = await this.authorized(request, operation, signal);
      if (!sameCurrent(initial, current)) throw staleRoute();
      signal.throwIfAborted();
      dispatched = true;
      const result = await postJsonToApi<ProviderResponse<T>>({
        url: DEEPSEEK_ENDPOINTS[operation],
        headers: { Authorization: `Bearer ${credential}` },
        body,
        abortSignal: signal,
        fetch: this.deps.policy.fetch,
        failedResponseHandler: boundedErrorHandler,
        successfulResponseHandler: async ({ response, url }) =>
          successfulResponse(response, url, schema),
      });
      return result.value;
    } catch (error) {
      throw mapProviderError(error, operation, signal, dispatched);
    }
  }
}
