import { memo, useMemo, type ReactElement } from 'react';
import { Popover } from 'antd';
import {
  moneyAmount,
  moneyUnits,
  summarizeUsage,
  type ModelUsage,
  type TokenUsage,
  type UsageCost,
  type WebResearchUsage,
} from '@trinity-harness/shared';

const countFormat = new Intl.NumberFormat('en-US');
const compactFormat = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
});
function count(value: number | undefined): string {
  return value === undefined ? 'Unavailable' : countFormat.format(value);
}
function seconds(value: number | undefined): string {
  return value === undefined ? 'Unavailable' : (value / 1000).toFixed(2) + ' s';
}
function costs(values: UsageCost[]): string {
  if (!values.length) return 'Cost unavailable';
  return values
    .map(({ currency, amount }) => {
      const value = Number(amount);
      return `${currency} ${value > 0 && value < 0.000001 ? '<0.000001' : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
    })
    .join(' + ');
}
function totalCosts(groups: readonly (readonly UsageCost[])[]): UsageCost[] {
  const totals = new Map<string, bigint>();
  for (const group of groups)
    for (const cost of group)
      totals.set(cost.currency, (totals.get(cost.currency) ?? 0n) + moneyUnits(cost.amount));
  return [...totals].map(([currency, amount]) => ({ currency, amount: moneyAmount(amount) }));
}
function retrievalState(record: WebResearchUsage): string {
  if (record.stage === 'unknown' || record.outcome === 'unknown')
    return 'Unknown; reservation retained';
  if (record.stage === 'reserved' || record.stage === 'dispatching') return 'Reserved';
  if (record.stage === 'released-predispatch') return 'Released before dispatch';
  return record.outcome === 'billable' ? 'Settled' : 'No charge';
}
function retrievalCost(record: WebResearchUsage): UsageCost | undefined {
  if (record.outcome === 'billable') return record.cost ?? record.reservedCost;
  if (record.stage === 'reserved' || record.stage === 'dispatching' || record.stage === 'unknown')
    return record.reservedCost;
  return undefined;
}
function TokenDetails({ tokens }: { tokens: TokenUsage }): ReactElement {
  const cacheHit =
    tokens.inputTokens && tokens.cacheReadTokens !== undefined
      ? `${((100 * tokens.cacheReadTokens) / tokens.inputTokens).toFixed(1)}%`
      : undefined;
  return (
    <dl className="usage-token-details">
      <dt>Uncached input</dt>
      <dd>{count(tokens.uncachedInputTokens)}</dd>
      <dt>Cache read</dt>
      <dd>{count(tokens.cacheReadTokens)}</dd>
      <dt>Cache write</dt>
      <dd>{count(tokens.cacheWriteTokens)}</dd>
      <dt>Output</dt>
      <dd>{count(tokens.outputTokens)}</dd>
      {tokens.reasoningTokens !== undefined && (
        <>
          <dt>Of which reasoning</dt>
          <dd>{count(tokens.reasoningTokens)}</dd>
        </>
      )}
      {cacheHit && (
        <>
          <dt>Input cache hit</dt>
          <dd>{cacheHit}</dd>
        </>
      )}
    </dl>
  );
}

/** The same exact accounting view serves one turn and the entire session. */
export const UsagePanel = memo(function UsagePanel({
  records,
  retrievalRecords = [],
  scope,
  active = false,
  unrecordedTurns = 0,
}: {
  records: readonly ModelUsage[];
  retrievalRecords?: readonly WebResearchUsage[];
  scope: 'Turn' | 'Session';
  active?: boolean;
  unrecordedTurns?: number;
}): ReactElement {
  const summary = useMemo(() => summarizeUsage(records), [records]);
  const retrieval = useMemo(() => {
    const attempts = [
      ...new Map(retrievalRecords.map((record) => [record.attemptId, record])).values(),
    ];
    return {
      attempts,
      costs: totalCosts([
        attempts.flatMap((record) => {
          const cost = retrievalCost(record);
          return cost ? [cost] : [];
        }),
      ]),
      unresolved: attempts.filter(
        (record) =>
          record.stage === 'reserved' ||
          record.stage === 'dispatching' ||
          record.stage === 'unknown' ||
          record.outcome === 'unknown' ||
          (record.outcome === 'billable' && !record.cost),
      ).length,
    };
  }, [retrievalRecords]);
  const totalCostValues = useMemo(
    () => totalCosts([summary.costs, retrieval.costs]),
    [summary.costs, retrieval.costs],
  );
  const { inputTokens, outputTokens } = summary.tokens;
  const total =
    inputTokens !== undefined && outputTokens !== undefined
      ? inputTokens + outputTokens
      : undefined;
  const safeTotal = total !== undefined && Number.isSafeInteger(total) ? total : undefined;
  const partial = unrecordedTurns > 0 || summary.unpricedRequests > 0 || retrieval.unresolved > 0;
  const totalLabel =
    safeTotal === undefined ? 'Usage unavailable' : `${compactFormat.format(safeTotal)} tokens`;
  const content = (
    <div className="usage-details">
      <p>
        {summary.requests} model {summary.requests === 1 ? 'request' : 'requests'}
        {retrieval.attempts.length > 0
          ? ` · ${retrieval.attempts.length} retrieval ${retrieval.attempts.length === 1 ? 'attempt' : 'attempts'}`
          : ''}
        {active ? ' · In progress' : ''}
      </p>
      <TokenDetails tokens={summary.tokens} />
      <p>
        <strong>Estimated total cost: {costs(totalCostValues)}</strong>
      </p>
      {summary.unpricedRequests > 0 && (
        <p className="usage-note">
          Partial cost: {summary.unpricedRequests}{' '}
          {summary.unpricedRequests === 1 ? 'request has' : 'requests have'} unavailable pricing or
          token details.
        </p>
      )}
      {unrecordedTurns > 0 && (
        <p className="usage-note">
          Partial session totals: {unrecordedTurns}{' '}
          {unrecordedTurns === 1 ? 'turn has' : 'turns have'} no recorded usage.
        </p>
      )}
      {retrieval.unresolved > 0 && (
        <p className="usage-note">
          {retrieval.unresolved} retrieval{' '}
          {retrieval.unresolved === 1 ? 'attempt has' : 'attempts have'} an active reservation,
          uncertain charge, or unavailable settlement amount. The displayed total includes its
          reserved estimate.
        </p>
      )}
      {records.length === 0 && (
        <p className="usage-note">
          No model token usage was recorded.
          {retrieval.attempts.length > 0
            ? ' Web retrieval accounting is shown separately.'
            : ' Historical token details cannot be recovered.'}
        </p>
      )}
      <p className="usage-note">
        Includes reported compaction and subagent usage. Cache writes store input for future reuse.
        Reasoning is included in output.
      </p>
      {summary.models.map((model) => (
        <details key={model.model} className="usage-model">
          <summary>
            {model.model} · {costs(model.costs)}
            {model.unpricedRequests ? ' (partial)' : ''}
          </summary>
          <TokenDetails tokens={model.tokens} />
        </details>
      ))}
      {records.length > 0 && (
        <details className="usage-model">
          <summary>Request costs and saved rates</summary>
          <ul className="usage-requests">
            {records.map((record) => (
              <li key={record.requestId}>
                <span>
                  {record.route?.modelId ?? record.model}
                  {record.route
                    ? ` · ${record.route.deploymentName ?? 'Configured deployment'} · ${record.route.profileName ?? (record.route.selection === 'default' ? 'Default model' : 'Selected model')} · ${record.route.reason === 'pin' ? 'pinned' : record.route.reason}`
                    : ''}{' '}
                  · {record.profile ?? 'professional'} · {record.purpose} ·{' '}
                  {costs(record.cost ? [record.cost] : [])}
                </span>
                {record.timings && (
                  <small>
                    Preparation {seconds(record.timings.preparationMs)} · First output{' '}
                    {seconds(record.timings.firstOutputMs)}
                    {' · '}First text {seconds(record.timings.firstTextMs)} · Stream{' '}
                    {seconds(record.timings.streamMs)}
                  </small>
                )}
                <small>
                  Input {count(record.tokens.inputTokens)} · Cache read{' '}
                  {count(record.tokens.cacheReadTokens)}
                </small>
                {record.pricing && (
                  <small>
                    {record.pricing.currency} per 1M tokens · Input {record.pricing.input} · Output{' '}
                    {record.pricing.output} · Cache read {record.pricing.cacheRead ?? 'unavailable'}{' '}
                    · Cache write {record.pricing.cacheWrite ?? 'unavailable'}
                    {record.pricing.cacheWrite1h
                      ? ` · 1h write ${record.pricing.cacheWrite1h}`
                      : ''}{' '}
                    · Rate version {record.pricing.version}
                  </small>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {retrieval.attempts.length > 0 && (
        <details className="usage-model" open>
          <summary>Web retrieval · {costs(retrieval.costs)}</summary>
          <ul className="usage-requests">
            {retrieval.attempts.map((record) => {
              const amount = retrievalCost(record);
              return (
                <li key={record.attemptId}>
                  <span>
                    DeepSeek {record.operation === 'search' ? 'Search' : 'Fetch'} · attempt{' '}
                    {record.attempt} · {retrievalState(record)} · {costs(amount ? [amount] : [])}
                  </span>
                  <small>
                    Rate {record.rate.currency} {record.rate.perSuccessfulRequest} ·{' '}
                    {record.rate.version}
                    {record.reason ? ` · ${record.reason}` : ''}
                  </small>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
  return (
    <Popover trigger="click" title={`${scope} usage`} content={content}>
      <button type="button" className="usage-trigger" aria-label={`${scope} usage`}>
        {scope === 'Session' ? 'Session · ' : ''}
        {totalLabel} · {totalCostValues.length ? '≈' : ''}
        {costs(totalCostValues)}
        {partial ? ' (partial)' : ''}
        {active ? ' · In progress' : ''}
      </button>
    </Popover>
  );
});
