import { z } from 'zod';
import { browserBlockSchema, browserRangeSchema, browserUrlSchema } from './browser.js';
import { usageCostSchema } from './usage.js';
import type { Identity } from './identity.js';

export const webResearchProviderPreferenceSchema = z.enum(['auto', 'api', 'browser']);
export type WebResearchProviderPreference = z.infer<typeof webResearchProviderPreferenceSchema>;
export const webResearchSessionPreferenceSchema = z.enum(['inherit', 'auto', 'api', 'browser']);
export type WebResearchSessionPreference = z.infer<typeof webResearchSessionPreferenceSchema>;
export const webResearchAccountPreferenceResponseSchema = z
  .object({
    preference: webResearchProviderPreferenceSchema,
    apiAvailable: z.boolean(),
    unavailableReason: z.string().max(500).nullable(),
  })
  .strict();
export const webResearchAccountPreferenceWriteSchema = z
  .object({ preference: webResearchProviderPreferenceSchema })
  .strict();
export const webResearchSessionPreferenceResponseSchema = z
  .object({
    expectedLastSeq: z.number().int().nonnegative(),
    preference: webResearchSessionPreferenceSchema,
    accountDefault: webResearchProviderPreferenceSchema,
    effective: webResearchProviderPreferenceSchema,
    apiAvailable: z.boolean(),
    unavailableReason: z.string().max(500).nullable(),
  })
  .strict();
export const webResearchSessionPreferenceWriteSchema = z
  .object({
    preference: webResearchSessionPreferenceSchema,
    operationId: z.uuid(),
    expectedLastSeq: z.number().int().nonnegative(),
  })
  .strict();
export const webResearchSessionPreferenceEventSchema = z.object({
  type: z.literal('web/research_preference'),
  operationId: z.uuid(),
  preference: webResearchSessionPreferenceSchema,
});

export const webResearchOperationSchema = z.enum(['search', 'fetch']);
export type WebResearchOperation = z.infer<typeof webResearchOperationSchema>;
export const webResearchRateSchema = z
  .object({
    version: z.string().min(1).max(100),
    currency: z.string().regex(/^[A-Z]{3}$/),
    perSuccessfulRequest: z.string().regex(/^\d+(\.\d{1,14})?$/),
  })
  .strict();
export type WebResearchRate = z.infer<typeof webResearchRateSchema>;

const routeReason = z.enum([
  'preference-api',
  'preference-browser',
  'auto-api',
  'auto-api-unavailable',
  'auto-query-capability',
  'auto-provider-error-fallback',
]);
const apiRoute = z
  .object({
    kind: z.literal('deepseek-api'),
    operation: webResearchOperationSchema,
    preference: webResearchProviderPreferenceSchema,
    reason: routeReason,
    providerConfigRevision: z.string().min(1).max(200),
    connectionId: z.uuid(),
    credentialVersionId: z.uuid(),
    rateLimitGroup: z.string().min(1).max(200),
    rate: webResearchRateSchema,
  })
  .strict();
const browserRoute = z
  .object({
    kind: z.literal('browser'),
    operation: webResearchOperationSchema,
    preference: webResearchProviderPreferenceSchema,
    reason: routeReason,
  })
  .strict();
export const webResearchRouteSchema = z.discriminatedUnion('kind', [apiRoute, browserRoute]);
export type WebResearchRoute = z.infer<typeof webResearchRouteSchema>;
export type WebResearchApiRoute = z.infer<typeof apiRoute>;

export interface WebResearchProviderContext {
  tenantId: string;
  userId: string;
}
export interface WebResearchProviderCapabilities {
  providerConfigRevision: string;
  connectionId: string;
  credentialVersionId: string;
  rateLimitGroup: string;
  rate: WebResearchRate;
}
export interface WebResearchProviderRequest {
  context: WebResearchProviderContext;
  route: WebResearchApiRoute;
  attemptId: string;
}
export const webResearchSearchResultSchema = z.object({
  title: z.string().max(1000),
  url: browserUrlSchema,
  snippet: z.string().max(16_000).default(''),
  summary: z.string().max(32_000).default(''),
  siteName: z.string().max(200).nullable().default(null),
  date: z.string().max(200).nullable().default(null),
  rerankScore: z.number().finite().nullable().default(null),
  authority: z.number().int().min(-1).max(4).nullable().default(null),
});
export type WebResearchSearchResult = z.infer<typeof webResearchSearchResultSchema>;
export interface WebResearchProviderSearchResult {
  results: WebResearchSearchResult[];
  providerSourceHash: string;
}
export interface WebResearchProviderFetchResult {
  title: string;
  content: string;
  providerSourceHash: string;
}
export interface WebResearchProviderPort {
  /** Secret-free current configuration snapshot; null means the explicit binding is unavailable. */
  capabilities(
    context: WebResearchProviderContext,
    signal?: AbortSignal,
  ): Promise<WebResearchProviderCapabilities | null>;
  search(
    request: WebResearchProviderRequest & { query: string },
    signal: AbortSignal,
  ): Promise<WebResearchProviderSearchResult>;
  fetch(
    request: WebResearchProviderRequest & { url: string },
    signal: AbortSignal,
  ): Promise<WebResearchProviderFetchResult>;
}

export const webResearchProviderErrorCodes = [
  'INVALID_ARGUMENTS',
  'UNAUTHORIZED',
  'INSUFFICIENT_BALANCE',
  'PROVIDER_DENIED',
  'PAGE_UNAVAILABLE',
  'RATE_LIMITED',
  'STALE_ROUTE',
  'PROVIDER_UNAVAILABLE',
  'INVALID_OUTPUT',
  'TRANSPORT_OVERFLOW',
  'CANCELLED',
] as const;
export type WebResearchProviderErrorCode = (typeof webResearchProviderErrorCodes)[number];
export class WebResearchProviderError extends Error {
  constructor(
    readonly code: WebResearchProviderErrorCode,
    message: string,
    readonly options: {
      statusCode?: number;
      retryable?: boolean;
      retryAfterMs?: number;
      outcome?: 'not-billable' | 'unknown';
    } = {},
  ) {
    super(message);
    this.name = 'WebResearchProviderError';
  }
  get statusCode(): number | undefined {
    return this.options.statusCode;
  }
  get retryable(): boolean {
    return this.options.retryable === true;
  }
  get retryAfterMs(): number | undefined {
    return this.options.retryAfterMs;
  }
  get outcome(): 'not-billable' | 'unknown' {
    return this.options.outcome ?? 'not-billable';
  }
}

export const webResearchUsageSchema = z
  .object({
    attemptId: z.uuid(),
    promptId: z.uuid(),
    callId: z.string().min(1).max(200),
    attempt: z.number().int().positive().max(2),
    retryOf: z.uuid().optional(),
    provider: z.literal('deepseek-api'),
    operation: webResearchOperationSchema,
    providerConfigRevision: z.string().min(1).max(200),
    stage: z.enum(['reserved', 'dispatching', 'settled', 'released-predispatch', 'unknown']),
    outcome: z.enum(['billable', 'not-billable', 'unknown']),
    reservedCost: usageCostSchema,
    cost: usageCostSchema.optional(),
    rate: webResearchRateSchema,
    reason: z.string().max(100).optional(),
  })
  .strict();
export type WebResearchUsage = z.infer<typeof webResearchUsageSchema>;
export const webResearchUsageEventSchema = z.object({
  type: z.literal('web/usage'),
  usage: webResearchUsageSchema,
});

const id = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);
const provenance = z
  .object({
    kind: z.literal('deepseek-api'),
    operation: webResearchOperationSchema,
    providerConfigRevision: z.string().min(1).max(200),
    rate: webResearchRateSchema,
    requestedUrl: browserUrlSchema.optional(),
    finalUrl: z.null(),
    targetStatus: z.null(),
  })
  .strict();
export const webResearchDiscoveryResultSchema = z
  .object({
    resultId: id,
    title: z.string().max(1000),
    url: browserUrlSchema,
    snippet: z.string().max(16_000),
    summary: z.string().max(32_000),
    siteName: z.string().max(200).nullable(),
    date: z.string().max(200).nullable(),
    rerankScore: z.number().finite().nullable(),
    authority: z.number().int().min(-1).max(4).nullable(),
  })
  .strict();
export const webResearchObservationSchema = z
  .object({
    kind: z.literal('web-research-observation-v1'),
    observationId: id,
    sessionId: z.string().min(1).max(200),
    operation: webResearchOperationSchema,
    evidenceClass: z.enum(['discovery', 'provider-page']),
    provenance,
    routeReason: routeReason,
    retrievedAt: z.iso.datetime(),
    schemaVersion: z.literal(1),
    adapterVersion: z.literal(1),
    representation: z.enum(['search-discovery', 'provider-markdown']),
    coverage: z.enum(['provider-results', 'provider-extracted']),
    query: z.string().min(1).max(200).optional(),
    title: z.string().max(1000),
    blocks: z.array(browserBlockSchema).max(1000),
    discoveryResults: z.array(webResearchDiscoveryResultSchema).max(20).optional(),
    mediaReferences: z
      .array(
        z.object({
          url: browserUrlSchema,
          alt: z.string().max(1000),
          status: z.literal('reference-only'),
        }),
      )
      .max(100)
      .optional(),
    exclusions: z.array(z.string().max(200)).max(30),
    captureTruncated: z.boolean(),
    providerOverReturned: z.boolean(),
    providerSourceHash: z.string().regex(/^[a-f0-9]{64}$/),
    hash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.operation === 'search' && value.evidenceClass !== 'discovery')
      ctx.addIssue({ code: 'custom', message: 'Search must remain discovery evidence' });
    if (value.operation === 'fetch' && value.evidenceClass !== 'provider-page')
      ctx.addIssue({ code: 'custom', message: 'Fetch must remain provider-page evidence' });
    if (value.operation === 'search' && value.provenance.requestedUrl !== undefined)
      ctx.addIssue({ code: 'custom', message: 'Search has no single target URL' });
    if (value.operation === 'fetch' && !value.provenance.requestedUrl)
      ctx.addIssue({ code: 'custom', message: 'Fetch requires its requested URL' });
  });
export type WebResearchObservation = z.infer<typeof webResearchObservationSchema>;

export const webResearchResultSchema = z
  .object({
    kind: z.literal('web-research-result-v1'),
    operation: z.enum(['web_search', 'web_fetch', 'read_observation', 'search_observation']),
    callId: id,
    sessionId: z.string().min(1).max(200),
    observationId: id,
    artifactUri: z.string().min(1).max(500),
    evidenceClass: z.enum(['discovery', 'provider-page']),
    provenance,
    retrievalCost: usageCostSchema.nullable().optional(),
    routeReason: routeReason,
    retrievedAt: z.iso.datetime(),
    title: z.string().max(1000),
    url: browserUrlSchema.nullable(),
    saved: z.boolean(),
    representation: z.enum(['search-discovery', 'provider-markdown']),
    coverage: z.enum(['provider-results', 'provider-extracted']),
    captureTruncated: z.boolean(),
    providerOverReturned: z.boolean(),
    providerSourceHash: z.string().regex(/^[a-f0-9]{64}$/),
    exclusions: z.array(z.string().max(200)).max(30),
    outline: z.array(z.object({ blockId: id, title: z.string().max(160) })).max(16),
    links: z
      .array(z.object({ blockId: id, title: z.string().max(200), url: browserUrlSchema }))
      .max(20)
      .optional(),
    linksTruncated: z.boolean().optional(),
    discoveryResults: z.array(webResearchDiscoveryResultSchema).max(20).optional(),
    mediaReferences: webResearchObservationSchema.shape.mediaReferences,
    discovery: z
      .object({
        kind: z.literal('search'),
        destinationKeys: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(20),
        complete: z.boolean(),
      })
      .optional(),
    contentStatus: z.enum(['text-delivered', 'no-content-delivered']),
    duplicateSuppressed: z.boolean(),
    outputTruncated: z.boolean(),
    blocks: z
      .array(
        z.object({
          id,
          kind: browserBlockSchema.shape.kind,
          text: z.string().max(64_000),
          start: z.number().int().nonnegative(),
          end: z.number().int().nonnegative(),
        }),
      )
      .max(1000),
    receipt: z.array(browserRangeSchema).max(1000),
    continuation: z.object({ blockId: id, offset: z.number().int().nonnegative() }).nullable(),
    effect: z.literal('none'),
  })
  .strict();
export type WebResearchResult = z.infer<typeof webResearchResultSchema>;

export interface WebResearchBinding {
  tenantId: string;
  provider: 'deepseek';
  connectionId: string;
  rateLimitGroup: string;
  enabled: boolean;
  revision: number;
}
export const webResearchBindingWriteSchema = z
  .object({
    connectionId: z.uuid(),
    rateLimitGroup: z.string().trim().min(1).max(200),
    enabled: z.boolean(),
    expectedRevision: z.number().int().nonnegative(),
    operationId: z.uuid(),
  })
  .strict();
export interface WebResearchBindingStore {
  get(tenantId: string): Promise<WebResearchBinding | null>;
  configure?(
    identity: Identity,
    input: z.infer<typeof webResearchBindingWriteSchema>,
  ): Promise<WebResearchBinding>;
}
export interface WebResearchRateLimiterPort {
  acquire(
    rateLimitGroup: string,
    operation: WebResearchOperation,
    signal?: AbortSignal,
  ): Promise<boolean>;
}
