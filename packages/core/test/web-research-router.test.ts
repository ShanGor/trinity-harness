import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type {
  TaskBudgetScope,
  ToolContext,
  WebResearchProviderPort,
} from '@trinity-harness/contracts';
import { prepareWebResearch } from '../src/tools/web-research-router.js';

function fixture(
  preference: 'auto' | 'api' | 'browser',
  options: { hasBrowser?: boolean; paidWebRetrievalAllowed?: boolean } = {},
) {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const calls = { prepared: [] as unknown[], recorded: [] as unknown[] };
  const taskBudget = {
    prepareWebRetrieval: vi.fn(async (request: unknown) => {
      calls.prepared.push(request);
      const value = request as {
        route: {
          operation: 'search' | 'fetch';
          providerConfigRevision: string;
          rate: { currency: string; perSuccessfulRequest: string };
        };
        attemptId: string;
        callId: string;
        attempt: number;
      };
      return {
        attemptId: value.attemptId,
        promptId: randomUUID(),
        callId: value.callId,
        attempt: value.attempt,
        provider: 'deepseek-api' as const,
        operation: value.route.operation,
        providerConfigRevision: value.route.providerConfigRevision,
        stage: 'reserved' as const,
        outcome: 'unknown' as const,
        reservedCost: {
          currency: value.route.rate.currency,
          amount: '0.00500000000000',
        },
        rate: value.route.rate,
      };
    }),
    recordWebRetrieval: vi.fn(async (entry: unknown) => {
      calls.recorded.push(entry);
    }),
  } as unknown as TaskBudgetScope;
  const reportProgress = vi.fn(async () => {});
  const provider: WebResearchProviderPort = {
    capabilities: vi.fn(async () => ({
      providerConfigRevision: 'deepseek:1:1',
      connectionId: randomUUID(),
      credentialVersionId: randomUUID(),
      rateLimitGroup: 'configured-account',
      rate: {
        version: 'test-v1',
        currency: 'CNY',
        perSuccessfulRequest: '0.005',
      },
    })),
    search: vi.fn(),
    fetch: vi.fn(),
  };
  const ctx: ToolContext = {
    sessionId: randomUUID(),
    workspaceRoot: '/workspace',
    sandbox: {} as ToolContext['sandbox'],
    callId: 'research-call',
    userPromptId: randomUUID(),
    tenantId,
    authenticatedActor: userId,
    paidWebRetrievalAllowed: options.paidWebRetrievalAllowed ?? true,
    taskBudget,
    reportProgress,
  };
  const base = {
    provider,
    resolvePreference: async () => preference,
    now: () => new Date('2026-11-30T00:00:00.000Z'),
    newId: randomUUID,
    hasBrowser: options.hasBrowser ?? true,
  };
  return { provider, taskBudget, calls, ctx, base, reportProgress };
}

describe('web research route preparation', () => {
  it('keeps Browser preference on Browser without checking API capabilities or reserving cost', async () => {
    const f = fixture('browser');
    const prepared = await prepareWebResearch(
      { operation: 'web_search', query: 'public research' },
      f.ctx,
      f.base,
    );
    expect(prepared.webResearch?.route).toMatchObject({
      kind: 'browser',
      operation: 'search',
      preference: 'browser',
    });
    expect(f.provider.capabilities).not.toHaveBeenCalled();
    expect(f.taskBudget.prepareWebRetrieval).not.toHaveBeenCalled();
  });

  it('chooses API before dispatch and creates a durable cost reservation', async () => {
    const f = fixture('auto');
    const prepared = await prepareWebResearch(
      { operation: 'web_search', query: 'public research' },
      f.ctx,
      f.base,
    );
    expect(prepared.webResearch?.route).toMatchObject({
      kind: 'deepseek-api',
      operation: 'search',
      reason: 'auto-api',
    });
    expect(prepared.webResearch?.reservation).toMatchObject({
      stage: 'reserved',
      reservedCost: { currency: 'CNY', amount: '0.00500000000000' },
    });
    expect(f.provider.search).not.toHaveBeenCalled();
    expect(f.calls.prepared).toHaveLength(1);
  });

  it('propagates capability-check cancellation instead of selecting Browser fallback', async () => {
    const f = fixture('auto');
    const controller = new AbortController();
    f.ctx.signal = controller.signal;
    vi.mocked(f.provider.capabilities).mockImplementation(async (_context, signal) => {
      controller.abort();
      signal?.throwIfAborted();
      return null;
    });

    await expect(
      prepareWebResearch({ operation: 'web_search', query: 'public research' }, f.ctx, f.base),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.reportProgress).not.toHaveBeenCalled();
    expect(f.taskBudget.prepareWebRetrieval).not.toHaveBeenCalled();
  });

  it('does not fall back from forced API when unavailable, and denies paid child retrieval', async () => {
    const unavailable = fixture('api');
    vi.mocked(unavailable.provider.capabilities).mockResolvedValue(null);
    const unavailableResult = await prepareWebResearch(
      { operation: 'web_search', query: 'public research' },
      unavailable.ctx,
      unavailable.base,
    );
    expect(unavailableResult.webResearch?.route).toBeUndefined();
    expect(unavailableResult.webResearch?.result?.isError).toBe(true);
    expect(unavailableResult.effect.scope).toBe('reference');
    expect(unavailable.taskBudget.prepareWebRetrieval).not.toHaveBeenCalled();

    const child = fixture('api', { paidWebRetrievalAllowed: false });
    const childResult = await prepareWebResearch(
      { operation: 'web_search', query: 'public research' },
      child.ctx,
      child.base,
    );
    expect(childResult.webResearch?.result?.value).toMatchObject({
      code: 'CHILD_PAID_RETRIEVAL_DISABLED',
    });
    expect(child.taskBudget.prepareWebRetrieval).not.toHaveBeenCalled();
  });

  it('uses Browser for auto queries outside Search capability and rejects private Fetch targets', async () => {
    const f = fixture('auto');
    const longQuery = 'x'.repeat(129);
    const prepared = await prepareWebResearch(
      { operation: 'web_search', query: longQuery },
      f.ctx,
      f.base,
    );
    expect(prepared.webResearch?.route).toMatchObject({
      kind: 'browser',
      reason: 'auto-query-capability',
    });
    expect(f.taskBudget.prepareWebRetrieval).not.toHaveBeenCalled();

    const privateTarget = fixture('auto');
    const denied = await prepareWebResearch(
      { operation: 'web_fetch', url: 'http://127.0.0.1/private' },
      privateTarget.ctx,
      privateTarget.base,
    );
    expect(denied.webResearch?.result?.isError).toBe(true);
    expect(privateTarget.provider.capabilities).not.toHaveBeenCalled();
    expect(privateTarget.taskBudget.prepareWebRetrieval).not.toHaveBeenCalled();
  });
});
