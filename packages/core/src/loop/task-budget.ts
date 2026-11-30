import type {
  LLMRequest,
  ModelPricing,
  ModelUsage,
  SessionEvent,
  SessionStore,
  TaskBudget,
  TaskBudgetScope,
  TaskExecutionPort,
  WebResearchUsage,
} from '@trinity-harness/contracts';
import { taskBudgetSchema } from '@trinity-harness/contracts';
import { moneyAmount, moneyUnits, newId } from '@trinity-harness/shared';
import { estimateRequestTokens } from '../context/estimate-tokens.js';

export class TaskBudgetError extends Error {
  readonly code = 'TASK_BUDGET_EXHAUSTED';
}

/** Admission is decided by the ordered log prefix, including concurrent child reservations. */
export class EventTaskExecution implements TaskExecutionPort {
  constructor(
    private readonly store: SessionStore,
    private readonly limits: TaskBudget = taskBudgetSchema.parse({}),
    private readonly prices: ModelPricing = {},
    private readonly now: () => number = Date.now,
  ) {}

  async open(
    sessionId: string,
    promptId: string,
    signal?: AbortSignal,
    actor?: string,
  ): Promise<TaskBudgetScope> {
    const appendOpts = actor ? { actor } : undefined;
    let events = await this.store.load(sessionId);
    if (!events.some((event) => event.type === 'task/budget' && event.promptId === promptId)) {
      await this.store.append(
        sessionId,
        [
          {
            eventId: newId(),
            at: new Date(this.now()).toISOString(),
            type: 'task/budget',
            promptId,
            limits: taskBudgetSchema.parse(this.limits),
          },
        ],
        appendOpts,
      );
      events = await this.store.load(sessionId);
    }
    const start = events.find(
      (event) => event.type === 'task/budget' && event.promptId === promptId,
    )!;
    if (start.type !== 'task/budget') throw new Error('Missing task budget');
    const limits = start.limits;
    const maxRequests = limits.maxRequests ?? Infinity;
    const maxTokens = limits.maxTokens ?? Infinity;
    const deadlineAt =
      limits.maxDurationMs === undefined ? undefined : Date.parse(start.at) + limits.maxDurationMs;
    const lifetime = new AbortController();
    const combined = AbortSignal.any([
      lifetime.signal,
      ...(deadlineAt === undefined
        ? []
        : [AbortSignal.timeout(Math.max(0, deadlineAt - this.now()))]),
      ...(signal ? [signal] : []),
    ]);
    const read = async (): Promise<SessionEvent[]> => this.store.load(sessionId);
    const size = (request: LLMRequest): number =>
      Math.ceil(estimateRequestTokens(request) * 1.15) + (request.maxOutputTokens ?? 8192);
    const costs = (request: LLMRequest): { currency: string; amount: string }[] =>
      limits.maxCost.map((ceiling) => {
        const prices = (
          Object.hasOwn(this.prices, request.model) ? this.prices[request.model] : undefined
        )?.filter((price) => price.currency === ceiling.currency);
        if (!prices?.length)
          throw new TaskBudgetError(
            `Task cost cannot be bounded: missing ${ceiling.currency} price for ${request.model}`,
          );
        const maximum = (rates: (string | undefined)[]): bigint =>
          rates.reduce<bigint>(
            (max, rate) => (rate !== undefined && moneyUnits(rate) > max ? moneyUnits(rate) : max),
            0n,
          );
        const input = maximum(
          prices.flatMap((price) => [
            price.input,
            price.cacheRead,
            price.cacheWrite,
            price.cacheWrite1h,
          ]),
        );
        const output = maximum(prices.map((price) => price.output));
        return {
          currency: ceiling.currency,
          amount: moneyAmount(
            (BigInt(Math.ceil(estimateRequestTokens(request) * 1.15)) * input +
              BigInt(request.maxOutputTokens ?? 8192) * output) /
              1_000_000n,
          ),
        };
      });
    const usage = (
      history: readonly SessionEvent[],
      through?: string,
    ): { requests: number; tokens: number; costs: Map<string, bigint> } => {
      const settled = new Map(
        history.flatMap((event) =>
          event.type === 'model/usage' && event.usage.promptId === promptId
            ? [[event.usage.requestId, event.usage] as const]
            : [],
        ),
      );
      let requests = 0;
      let tokens = 0;
      const denied = new Set(
        history.flatMap((event) => (event.type === 'task/request_denied' ? [event.requestId] : [])),
      );
      const totals = new Map<string, bigint>();
      for (const event of history) {
        if (
          event.type !== 'task/request' ||
          event.promptId !== promptId ||
          denied.has(event.requestId)
        )
          continue;
        requests++;
        const actual = settled.get(event.requestId);
        const known =
          actual?.tokens.inputTokens !== undefined && actual.tokens.outputTokens !== undefined;
        tokens += known
          ? actual.tokens.inputTokens! + actual.tokens.outputTokens!
          : event.reservedTokens;
        const bill = actual?.cost ? [actual.cost] : event.reservedCost;
        for (const cost of bill)
          totals.set(cost.currency, (totals.get(cost.currency) ?? 0n) + moneyUnits(cost.amount));
        if (event.requestId === through) break;
      }
      const attempts = new Map<string, WebResearchUsage>();
      for (const event of history) {
        if (event.type === 'web/usage' && event.usage.promptId === promptId)
          attempts.set(event.usage.attemptId, event.usage);
      }
      for (const attempt of attempts.values()) {
        const cost =
          attempt.stage === 'settled' && attempt.outcome === 'billable'
            ? (attempt.cost ?? attempt.reservedCost)
            : attempt.stage === 'reserved' ||
                attempt.stage === 'dispatching' ||
                attempt.stage === 'unknown' ||
                attempt.outcome === 'unknown'
              ? attempt.reservedCost
              : undefined;
        if (cost)
          totals.set(cost.currency, (totals.get(cost.currency) ?? 0n) + moneyUnits(cost.amount));
      }
      return { requests, tokens, costs: totals };
    };
    const toolCount = (history: readonly SessionEvent[], through?: string): number => {
      let count = 0;
      for (const event of history) {
        if (event.type !== 'task/tool_reservation' || event.promptId !== promptId) continue;
        count += event.count;
        if (event.reservationId === through) break;
      }
      return count;
    };
    const appendWeb = async (entry: WebResearchUsage): Promise<void> => {
      const history = await read();
      const previous = history.findLast(
        (event) => event.type === 'web/usage' && event.usage.attemptId === entry.attemptId,
      );
      const prior = previous?.type === 'web/usage' ? previous.usage : undefined;
      if (prior && JSON.stringify(prior) === JSON.stringify(entry)) return;
      if (prior?.stage === 'settled' || prior?.stage === 'released-predispatch') {
        if (JSON.stringify(prior) !== JSON.stringify(entry))
          throw new Error('Web retrieval attempt already has a terminal outcome');
        return;
      }
      await this.store.append(
        sessionId,
        [
          {
            eventId: newId(),
            at: new Date(this.now()).toISOString(),
            type: 'web/usage',
            usage: entry,
          },
        ],
        appendOpts,
      );
    };
    // Recovery runs under the session execution lock. A reservation that never
    // reached dispatching is safely releasable; a dispatch marker is conservative unknown.
    const interrupted = new Map<string, WebResearchUsage>();
    for (const event of await read())
      if (event.type === 'web/usage' && event.usage.promptId === promptId)
        interrupted.set(event.usage.attemptId, event.usage);
    for (const entry of interrupted.values()) {
      if (entry.stage === 'reserved')
        await appendWeb({
          ...entry,
          stage: 'released-predispatch',
          outcome: 'not-billable',
          reason: 'interrupted-predispatch',
        });
      else if (entry.stage === 'dispatching')
        await appendWeb({
          ...entry,
          stage: 'unknown',
          outcome: 'unknown',
          reason: 'interrupted-dispatch',
        });
    }
    return {
      signal: combined,
      maxSteps: limits.maxSteps,
      reserveTools: async (count) => {
        if (combined.aborted || (deadlineAt !== undefined && this.now() >= deadlineAt))
          throw new TaskBudgetError('Task deadline reached');
        if (!Number.isSafeInteger(count) || count < 1 || count > 100_000)
          throw new Error('Invalid tool reservation size');
        if (limits.maxToolCalls === undefined) return true;
        const reservationId = newId();
        await this.store.append(
          sessionId,
          [
            {
              eventId: newId(),
              at: new Date(this.now()).toISOString(),
              type: 'task/tool_reservation',
              promptId,
              reservationId,
              count,
            },
          ],
          appendOpts,
        );
        return toolCount(await read(), reservationId) <= limits.maxToolCalls;
      },
      shouldFinalize: async (request) => {
        const history = await read();
        const used = usage(history);
        return (
          toolCount(history) >= (limits.maxToolCalls ?? Infinity) ||
          used.requests + 1 >= maxRequests ||
          used.tokens + size(request) * 2 > maxTokens ||
          costs(request).some(
            (cost) =>
              (used.costs.get(cost.currency) ?? 0n) + moneyUnits(cost.amount) * 2n >
              moneyUnits(limits.maxCost.find((limit) => limit.currency === cost.currency)!.amount),
          )
        );
      },
      shouldConclude: async (request) => {
        const used = usage(await read());
        return (
          used.requests + 1 > Math.max(0, maxRequests - limits.reserveRequests) ||
          used.tokens + size(request) >
            Math.max(0, maxTokens - Math.max(limits.reserveTokens, size(request))) ||
          costs(request).some(
            (cost) =>
              (used.costs.get(cost.currency) ?? 0n) + moneyUnits(cost.amount) >
              moneyUnits(limits.maxCost.find((limit) => limit.currency === cost.currency)!.amount),
          )
        );
      },
      admit: async (request, purpose, lane) => {
        if (combined.aborted || (deadlineAt !== undefined && this.now() >= deadlineAt))
          throw new TaskBudgetError('Task deadline reached');
        const requestId = newId();
        const reservedCost = costs(request);
        await this.store.append(
          sessionId,
          [
            {
              eventId: newId(),
              at: new Date(this.now()).toISOString(),
              type: 'task/request',
              promptId,
              requestId,
              model: request.model,
              purpose,
              estimatedInputTokens: estimateRequestTokens({
                ...request,
                estimatedInputTokens: undefined,
              }),
              reservedTokens: size(request),
              reservedCost,
              lane,
            },
          ],
          appendOpts,
        );
        const used = usage(await read(), requestId);
        const reserved = lane === 'work' || purpose === 'subagent';
        const requestReserve = reserved
          ? Math.min(limits.reserveRequests, maxRequests)
          : lane === 'verification'
            ? 1
            : 0;
        const tokenReserve = reserved
          ? Math.min(limits.reserveTokens, maxTokens)
          : lane === 'verification'
            ? size(request)
            : 0;
        if (
          used.requests > maxRequests - requestReserve ||
          used.tokens > maxTokens - tokenReserve ||
          limits.maxCost.some(
            (cost) => (used.costs.get(cost.currency) ?? 0n) > moneyUnits(cost.amount),
          )
        ) {
          await this.store.append(
            sessionId,
            [
              {
                eventId: newId(),
                at: new Date(this.now()).toISOString(),
                type: 'task/request_denied',
                promptId,
                requestId,
              },
            ],
            appendOpts,
          );
          throw new TaskBudgetError(
            'Task request/token/cost budget exhausted; unfinished work remains',
          );
        }
        return requestId;
      },
      record: async (entry: ModelUsage) => {
        // Child usage is persisted to the owning task before returning to the parent.
        if (
          (await read()).some(
            (event) => event.type === 'model/usage' && event.usage.requestId === entry.requestId,
          )
        )
          return;
        await this.store.append(
          sessionId,
          [
            {
              eventId: newId(),
              at: new Date(this.now()).toISOString(),
              type: 'model/usage',
              usage: { ...entry, promptId },
            },
          ],
          appendOpts,
        );
      },
      prepareWebRetrieval: async ({ route, attemptId, callId, attempt, retryOf }) => {
        if (combined.aborted || (deadlineAt !== undefined && this.now() >= deadlineAt))
          throw new TaskBudgetError('Task deadline reached');
        const reservedCost = {
          currency: route.rate.currency,
          amount: moneyAmount(moneyUnits(route.rate.perSuccessfulRequest)),
        };
        const history = await read();
        const used = usage(history);
        if (limits.maxCost.length) {
          const ceiling = limits.maxCost.find((item) => item.currency === reservedCost.currency);
          if (!ceiling)
            throw new TaskBudgetError(
              `Task cost cannot be bounded: missing ${reservedCost.currency} retrieval ceiling`,
            );
          // Preserve a conservative final-model allowance based on the largest
          // already admitted model request in this task and currency.
          const finalReserve = history
            .filter((event) => event.type === 'task/request' && event.promptId === promptId)
            .flatMap((event) =>
              event.type === 'task/request'
                ? event.reservedCost.filter((cost) => cost.currency === reservedCost.currency)
                : [],
            )
            .reduce<bigint>((max, cost) => {
              const units = moneyUnits(cost.amount);
              return units > max ? units : max;
            }, 0n);
          if (
            (used.costs.get(reservedCost.currency) ?? 0n) +
              moneyUnits(reservedCost.amount) +
              finalReserve >
            moneyUnits(ceiling.amount)
          )
            throw new TaskBudgetError('Task retrieval cost would consume the final-answer reserve');
        }
        return {
          attemptId,
          promptId,
          callId,
          attempt,
          ...(retryOf ? { retryOf } : {}),
          provider: 'deepseek-api' as const,
          operation: route.operation,
          providerConfigRevision: route.providerConfigRevision,
          stage: 'reserved' as const,
          outcome: 'unknown' as const,
          reservedCost,
          rate: route.rate,
        };
      },
      recordWebRetrieval: appendWeb,
      dispose: () => lifetime.abort(),
    };
  }
}
