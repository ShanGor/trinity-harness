import { randomUUID } from 'node:crypto';
import type { lookup } from 'node:dns/promises';
import {
  browserErrorSchema,
  WebResearchProviderError,
  type BlobStore,
  type BrowserArguments,
  type BrowserError,
  type ToolContext,
  type ToolEffect,
  type ToolPreparation,
  type ToolResult,
  type WebResearchApiRoute,
  type WebResearchObservation,
  type WebResearchProviderPort,
  type WebResearchProviderPreference,
  type WebResearchRateLimiterPort,
  type WebResearchRoute,
  type WebResearchUsage,
} from '@trinity-harness/contracts';
import { TaskBudgetError } from '../loop/task-budget.js';
import { assertPublicWebResearchUrl } from './web-research-url.js';
import {
  normalizeFetchObservation,
  normalizeSearchObservation,
  persistWebResearchObservation,
} from './web-research-normalize.js';
import { BrowserDriverError as BrowserFailure } from './browser-driver-error.js';

export interface WebResearchToolOptions {
  provider?: WebResearchProviderPort;
  limiter?: WebResearchRateLimiterPort;
  resolvePreference?: (ctx: ToolContext) => Promise<WebResearchProviderPreference>;
  resolveAddress?: typeof lookup;
  now: () => Date;
  newId?: () => string;
  hasBrowser: boolean;
}

type GenericArguments = Extract<BrowserArguments, { operation: 'web_search' | 'web_fetch' }>;
type ApiPreparation = NonNullable<ToolPreparation['webResearch']> & {
  route: WebResearchApiRoute;
  reservation: WebResearchUsage;
};

function failure(args: GenericArguments, code: BrowserError['code'], message: string): ToolResult {
  return {
    isError: true,
    value: browserErrorSchema.parse({
      kind: 'browser-error-v1',
      operation: args.operation,
      code,
      effect: 'none',
      message,
    }),
  };
}

function routeEffect(route: WebResearchRoute): ToolEffect {
  return route.kind === 'browser'
    ? { kind: 'navigation', scope: 'browser', evidence: 'immutable-observation' }
    : { kind: 'read', scope: 'reference', evidence: 'immutable-observation' };
}

export async function prepareWebResearch(
  args: GenericArguments,
  ctx: ToolContext,
  options: WebResearchToolOptions,
): Promise<ToolPreparation> {
  const preference = await (options.resolvePreference?.(ctx) ??
    Promise.resolve('browser' as const));
  const unavailable = (message: string): ToolPreparation => ({
    effect: {
      kind: preference === 'browser' ? 'navigation' : 'read',
      scope: preference === 'browser' ? 'browser' : 'reference',
      evidence: 'immutable-observation',
    },
    webResearch: { result: failure(args, 'PROVIDER_UNAVAILABLE', message) },
  });
  try {
    await ctx.contextGuard?.();
    if (args.operation === 'web_fetch')
      await assertPublicWebResearchUrl(args.url, ctx.signal, options.resolveAddress);
  } catch (cause) {
    const code = cause instanceof WebResearchProviderError ? cause.code : 'PROVIDER_UNAVAILABLE';
    return unavailable(
      code === 'INVALID_ARGUMENTS' && cause instanceof Error
        ? cause.message
        : 'Current web research settings or target validation are unavailable. No provider request was sent.',
    );
  }
  let capabilities = null;
  if (preference !== 'browser' && options.provider && ctx.tenantId && ctx.authenticatedActor) {
    try {
      capabilities = await options.provider.capabilities(
        { tenantId: ctx.tenantId, userId: ctx.authenticatedActor },
        ctx.signal,
      );
    } catch (cause) {
      if (ctx.signal?.aborted || (cause instanceof Error && cause.name === 'AbortError'))
        throw cause;
      if (preference === 'auto' && options.hasBrowser) {
        const operation = args.operation === 'web_search' ? 'search' : 'fetch';
        const route: WebResearchRoute = {
          kind: 'browser',
          operation,
          preference,
          reason: 'auto-provider-error-fallback',
        };
        await ctx.reportProgress?.(
          `DeepSeek ${operation} was unavailable before dispatch (PROVIDER_UNAVAILABLE); continuing with Browser in automatic mode.`,
        );
        ctx.signal?.throwIfAborted();
        return { effect: routeEffect(route), webResearch: { route } };
      }
      return unavailable(
        'The explicit web retrieval provider configuration could not be revalidated. No request was sent and no Browser fallback occurred.',
      );
    }
  }
  const operation = args.operation === 'web_search' ? 'search' : 'fetch';
  const queryUnsupported = args.operation === 'web_search' && Array.from(args.query).length > 128;
  let route: WebResearchRoute;
  if (preference === 'api') {
    if (queryUnsupported)
      return {
        effect: { kind: 'read', scope: 'reference', evidence: 'immutable-observation' },
        webResearch: {
          result: failure(
            args,
            'INVALID_ARGUMENTS',
            'DeepSeek Search accepts at most 128 Unicode code points. The forced API preference does not fall back to Browser.',
          ),
        },
      };
    if (!capabilities || !options.provider)
      return unavailable(
        'DeepSeek web retrieval is not explicitly configured and available. The forced API preference does not fall back to Browser.',
      );
    route = {
      kind: 'deepseek-api',
      operation,
      preference,
      reason: 'preference-api',
      ...capabilities,
    };
  } else if (preference === 'auto' && capabilities && options.provider && !queryUnsupported) {
    route = { kind: 'deepseek-api', operation, preference, reason: 'auto-api', ...capabilities };
  } else {
    if (!options.hasBrowser)
      return unavailable(
        queryUnsupported && preference === 'auto'
          ? 'The query exceeds Search API capability and no verified Browser is configured.'
          : 'No configured web research provider is available. Saved observations remain readable.',
      );
    route = {
      kind: 'browser',
      operation,
      preference,
      reason:
        preference === 'browser'
          ? 'preference-browser'
          : queryUnsupported
            ? 'auto-query-capability'
            : 'auto-api-unavailable',
    };
  }
  if (route.kind === 'browser') return { effect: routeEffect(route), webResearch: { route } };
  const apiEffect: ToolEffect =
    route.preference === 'auto' && options.hasBrowser
      ? { kind: 'navigation', scope: 'browser', evidence: 'immutable-observation' }
      : routeEffect(route);
  if (ctx.paidWebRetrievalAllowed === false)
    return {
      effect: routeEffect(route),
      webResearch: {
        route,
        result: failure(
          args,
          'CHILD_PAID_RETRIEVAL_DISABLED',
          'Paid Search/Fetch API retrieval is disabled for delegated children. No reservation or provider request was created, and no Browser fallback occurred.',
        ),
      },
    };
  if (!ctx.taskBudget?.prepareWebRetrieval || !ctx.taskBudget.recordWebRetrieval)
    return {
      effect: routeEffect(route),
      webResearch: {
        route,
        result: failure(
          args,
          'TASK_BUDGET_EXHAUSTED',
          'Durable paid-retrieval budgeting is unavailable. No request was sent.',
        ),
      },
    };
  try {
    const reservation = await ctx.taskBudget.prepareWebRetrieval({
      route,
      attemptId: (options.newId ?? randomUUID)(),
      callId: ctx.callId!,
      attempt: 1,
    });
    return { effect: apiEffect, webResearch: { route, reservation } };
  } catch (cause) {
    return {
      effect: apiEffect,
      webResearch: {
        route,
        result: failure(
          args,
          cause instanceof TaskBudgetError ? 'TASK_BUDGET_EXHAUSTED' : 'PROVIDER_UNAVAILABLE',
          cause instanceof Error
            ? cause.message
            : 'Paid retrieval admission failed before any request.',
        ),
      },
    };
  }
}

export async function executeApiWebResearch(
  args: GenericArguments,
  ctx: ToolContext,
  prepared: ApiPreparation,
  options: WebResearchToolOptions,
  blobs: BlobStore,
): Promise<WebResearchObservation> {
  const provider = options.provider;
  const route = prepared.route;
  if (!provider || !ctx.tenantId || !ctx.authenticatedActor || !ctx.taskBudget?.recordWebRetrieval)
    throw new BrowserFailure('STALE_ROUTE', 'Prepared web retrieval dependencies are unavailable.');
  let reservation = prepared.reservation;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let dispatched = false;
    let settled = false;
    const release = async (reason: string): Promise<void> => {
      await ctx.taskBudget!.recordWebRetrieval!({
        ...reservation,
        stage: 'released-predispatch',
        outcome: 'not-billable',
        reason,
      });
    };
    try {
      let current: Awaited<ReturnType<WebResearchProviderPort['capabilities']>>;
      try {
        current = await provider.capabilities(
          { tenantId: ctx.tenantId, userId: ctx.authenticatedActor },
          ctx.signal,
        );
      } catch {
        if (ctx.signal?.aborted) {
          await release('cancelled-before-dispatch');
          settled = true;
          throw new BrowserFailure('CANCELLED', 'Web retrieval configuration check was cancelled.');
        }
        await release('provider-capability-unavailable');
        settled = true;
        throw new BrowserFailure(
          'PROVIDER_UNAVAILABLE',
          'Web retrieval configuration could not be revalidated. No API request was sent.',
        );
      }
      if (
        !current ||
        current.providerConfigRevision !== route.providerConfigRevision ||
        current.connectionId !== route.connectionId ||
        current.credentialVersionId !== route.credentialVersionId ||
        current.rateLimitGroup !== route.rateLimitGroup
      ) {
        await release('stale-route');
        throw new BrowserFailure(
          'STALE_ROUTE',
          'Web retrieval configuration changed after preparation. The reservation was released without dispatch; send a new call for a fresh route.',
        );
      }
      if (!options.limiter) {
        await release('limiter-unavailable');
        throw new BrowserFailure(
          'PROVIDER_UNAVAILABLE',
          'The distributed web retrieval limiter is unavailable. No request was sent.',
        );
      }
      if (!(await options.limiter.acquire(route.rateLimitGroup, route.operation, ctx.signal))) {
        await release('local-rate-limit');
        throw new BrowserFailure(
          'RATE_LIMITED',
          'The shared DeepSeek account QPS allowance is exhausted for this second. The reservation was released; no provider request or Browser fallback occurred.',
        );
      }
      await ctx.taskBudget.recordWebRetrieval({
        ...reservation,
        stage: 'dispatching',
        outcome: 'unknown',
        reason: 'dispatching',
      });
      dispatched = true;
      let observation: WebResearchObservation;
      if (args.operation === 'web_search') {
        const result = await provider.search(
          {
            context: { tenantId: ctx.tenantId, userId: ctx.authenticatedActor },
            route,
            attemptId: reservation.attemptId,
            query: args.query,
          },
          ctx.signal ?? new AbortController().signal,
        );
        const billable = result.results.length > 0;
        await ctx.taskBudget.recordWebRetrieval({
          ...reservation,
          stage: 'settled',
          outcome: billable ? 'billable' : 'not-billable',
          ...(billable ? { cost: reservation.reservedCost } : {}),
          reason: billable ? 'results' : 'empty-results',
        });
        settled = true;
        observation = normalizeSearchObservation(result, {
          sessionId: ctx.sessionId,
          observationId: (options.newId ?? randomUUID)(),
          retrievedAt: options.now().toISOString(),
          route,
        });
      } else {
        const result = await provider.fetch(
          {
            context: { tenantId: ctx.tenantId, userId: ctx.authenticatedActor },
            route,
            attemptId: reservation.attemptId,
            url: args.url,
          },
          ctx.signal ?? new AbortController().signal,
        );
        if (!result.content.trim())
          throw new WebResearchProviderError(
            'PAGE_UNAVAILABLE',
            'DeepSeek Fetch returned no Markdown body. No page artifact was created.',
            { outcome: 'not-billable' },
          );
        await ctx.taskBudget.recordWebRetrieval({
          ...reservation,
          stage: 'settled',
          outcome: 'billable',
          cost: reservation.reservedCost,
          reason: 'provider-markdown',
        });
        settled = true;
        observation = normalizeFetchObservation(result, args.url, {
          sessionId: ctx.sessionId,
          observationId: (options.newId ?? randomUUID)(),
          retrievedAt: options.now().toISOString(),
          route,
        });
      }
      await persistWebResearchObservation(observation, blobs, ctx);
      return observation;
    } catch (cause) {
      if (cause instanceof BrowserFailure) throw cause;
      if (cause instanceof WebResearchProviderError) {
        // Known HTTP failures and successful transport with a provider error are
        // non-billable. Network/cancellation uncertainty remains conservatively unknown.
        await ctx.taskBudget.recordWebRetrieval({
          ...reservation,
          stage: cause.outcome === 'unknown' ? 'unknown' : 'settled',
          outcome: cause.outcome,
          reason: cause.code.toLowerCase(),
        });
        settled = true;
        if (cause.retryable && cause.outcome === 'not-billable' && attempt === 1) {
          const delay = cause.retryAfterMs ?? 250;
          if (delay <= 30_000 && ctx.taskBudget.prepareWebRetrieval) {
            await waitForRetry(delay, ctx.signal);
            const next = await ctx.taskBudget.prepareWebRetrieval({
              route,
              attemptId: (options.newId ?? randomUUID)(),
              callId: ctx.callId!,
              attempt: 2,
              retryOf: reservation.attemptId,
            });
            await ctx.taskBudget.recordWebRetrieval(next);
            reservation = next;
            continue;
          }
        }
        throw new BrowserFailure(
          cause.code === 'CANCELLED' ? 'CANCELLED' : cause.code,
          cause.message,
          cause.retryable ? 'reobserve' : 'conclude',
        );
      }
      if (!settled) {
        if (dispatched)
          await ctx.taskBudget.recordWebRetrieval({
            ...reservation,
            stage: 'unknown',
            outcome: 'unknown',
            reason: 'uncertain-execution',
          });
        else await release('predispatch-error');
      }
      ctx.signal?.throwIfAborted();
      throw cause;
    }
  }
  throw new BrowserFailure('PROVIDER_UNAVAILABLE');
}

async function waitForRetry(delayMs: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(Math.max(1, delayMs));
  const combined = AbortSignal.any([timeout, ...(signal ? [signal] : [])]);
  await new Promise<void>((resolve, reject) => {
    if (combined.aborted) {
      reject(combined.reason);
      return;
    }
    const done = (): void => {
      if (timeout.aborted && !signal?.aborted) resolve();
      else reject(combined.reason);
    };
    combined.addEventListener('abort', done, { once: true });
  });
}
