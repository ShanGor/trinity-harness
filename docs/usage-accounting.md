# Token usage and estimated cost

Every model request records a `model/usage` event in the session log. Paid Web Research attempts record append-only `web/usage` stages in the same session log. The turn footer and session header open the same accounting panel: uncached input, cache reads, cache writes, output, reasoning within output, input cache-hit percentage, estimated model cost, Web Research cost by attempt, and a combined per-currency estimate. Active and uncertain retrieval reservations are included as estimates and labeled; they are not presented as settled charges.

Session totals sum model request consumption across turns, including reported compaction and subagent calls, and retrieval usage across DeepSeek Search/Fetch attempts. They measure cumulative consumption, not the size of the current context. A model change keeps previous requests attributed to their original model. Rate changes never reprice previous requests. Request/attempt IDs prevent duplicate counts during replay/reconnection, while prompt IDs attach usage to the originating turn.

## Configure prices

Configure all prices in the single `config/models.yaml` file. It is loaded from that fixed path by both the server and agent worker and included in their Docker images. The `models` map is keyed by the exact routed `provider/model-id`; each value is an array of price tiers. All rates are **quoted decimal strings in currency units per million tokens**. For example:

```yaml
models:
  provider/model-id:
    - currency: USD
      version: operator-rate-v1
      input: '2'
      output: '10'
      cacheRead: '0.2'
      cacheWrite: '2.5'
      minInputTokens: 0
```

The checked-in catalog contains direct-provider reference rates for Kimi K3, MiniMax M3, MiniMax M3.1 Flash (China), and DeepSeek V4.1 Flash. Rates are snapshots dated in the YAML; update them when provider prices change, and replace them when a proxy, discount, priority tier, or account-specific contract changes the actual rate. A model without an entry has unavailable cost. Managed direct MiniMax routes with the old `unpriced` placeholder now resolve known exact endpoint/model pairs to the catalog before planning and dispatch, including synthetic probes; China and global prices remain separate. Explicit catalog mappings remain authoritative, and custom gateways/subscription endpoints are never inferred. This repairs new requests in existing conversations without changing historical events. Update the file and redeploy the server and worker images when rates change. New requests save the selected rate snapshot alongside their cost, so existing sessions are never repriced.

The catalog keeps prices in each provider's published currency; totals in different currencies remain separate. DeepSeek's configured rates use its peak schedule because the catalog cannot represent time-based rates. Kimi K2.8 Preview is available through the Kimi Code subscription/quota product as `kimi-for-coding`, not with a published per-token API rate, so it is intentionally not assigned a money rate. The public pricing tables for MiniMax M3 and M3.1 Flash do not list a cache-write price; requests reporting cache writes therefore have unavailable cost rather than an assumed rate.

Each tier supports:

| Field              | Meaning                                                                      |
| ------------------ | ---------------------------------------------------------------------------- |
| `currency`         | Three-letter uppercase currency code                                         |
| `version`          | Operator-assigned rate version                                               |
| `input` / `output` | Uncached input / total output rate                                           |
| `cacheRead`        | Cached input read rate; optional when no reads occur                         |
| `cacheWrite`       | Cache write rate, or short-duration rate when a duration split is configured |
| `cacheWrite1h`     | Optional one-hour cache write rate                                           |
| `minInputTokens`   | Minimum **total** input for this tier; defaults to zero                      |

The tier with the greatest eligible `minInputTokens` is selected. A threshold uses the entire input, including cache reads/writes. Rates accept up to eight fractional digits. Money is calculated server-side with integer arithmetic at fourteen decimal places, then rounded for display. Different currencies remain separate totals.

Input total includes uncached input, cache reads and cache writes. Output includes reasoning. For known disjoint buckets:

```text
cost = (uncached input × input rate
      + cache reads × read rate
      + short cache writes × write rate
      + one-hour cache writes × one-hour rate
      + output × output rate) / 1,000,000
```

### MiniMax M3.1 Flash (China)

Use the existing Anthropic-compatible gateway with these settings on both server and worker:

```dotenv
MODEL=anthropic/MiniMax-M3.1-Flash
ANTHROPIC_BASE_URL=https://api.minimax.cn/anthropic/v1
ANTHROPIC_API_KEY=<your-minimax-api-key>
MODEL_CONTEXT_TOKENS=1000000
```

The AI SDK Anthropic provider requires `/anthropic/v1` as its base URL. Keep the key server-side. Thinking is mandatory and enabled by default; leave `REASONING_BUDGET_TOKENS` unset to avoid Claude-style budgeted thinking. The provider defaults to maximum thinking effort. The existing output and compaction budgets remain independently configurable.

The [China pricing table](https://platform.minimax.cn/docs/pricing/overview#models/text), checked on 2026-10-20, lists flat rates per million tokens: CNY 1 input, CNY 4 output (including reasoning), and CNY 0.1 cache reads. No cache-write rate is published. This catalog entry describes China pay-as-you-go billing; change the rates if using a different region or billing arrangement. Restart server and worker after changing the environment or catalog; deployed images need rebuilding for catalog updates. Existing sessions may retain their selected model, so select the new model in Session settings or start a new session.

## Missing data and scope

An absent cache count is unknown, not automatically zero. A missing bucket can only be derived when the provider's exact total and other buckets force its value. Missing rates or required counts produce unavailable cost. Mixed priced/unpriced requests show the known money subtotal with a partial label. Old sessions retain unavailable usage; discarded historical cache details cannot be reconstructed.

When `cacheWrite1h` is configured, a request with cache writes needs a reported duration split. The gateway reads Anthropic's one-hour count from raw SDK usage when available; compatible endpoints may omit it. Without the split the request's cost is unavailable. Omit `cacheWrite1h` only when a single configured write rate applies to all writes for that route.

Failed/cancelled streams retain usage received before termination; requests that report no usage remain unavailable. Provider-internal attempts that expose no usage cannot be accounted for exactly. These are estimates of configured token charges, not provider invoices: taxes, credits, external tool charges and unsupported billing adjustments are excluded. Configure a separate model route for distinct billing arrangements that cannot be represented by input thresholds.

The existing `model_usage` table remains the tenant token-quota projection; Web Research costs do not become model token usage or tenant token quota. Session accounting is durable in `session_events` and survives compaction because the accounting projection reads the complete event log. Auxiliary model calls are included in tenant token quotas; subagent records are forwarded to the parent log without recording the same tokens twice in the quota table. DeepSeek reservations, settlements, releases and unknown outcomes remain separate retrieval accounting records.

## Tenant configuration and fallback attribution (2026-11-17)

[Design §5.4](design.md#54-tenant-llm-configuration-and-routing-2026-11-17-target-design) and the [implementation plan](improvement-plan-2026-11-17.md) describe the implemented web-managed connections, deployments and routing profiles. Managed `model/usage` records carry optional route receipts with actual deployment/model, profile/revision, selection reason and pricing key; historical records remain readable. Keep the fixed `config/models.yaml` as the sole price source initially; the administration UI does not edit rates. A deployment must reference its explicit catalog key/version, independently of its protocol/upstream model ID, so distinct endpoints or billing arrangements are not conflated.

Every actual attempt, including retries, fallback, compaction and child calls, must retain actual connection/deployment/model attribution and its selected rate snapshot. Historical events without new identifiers remain readable and must not be assigned invented deployment identities. A model change requires new admission estimates and cost reservations within the existing shared ceilings; unknown required rates block cost-bounded dispatch. Missing provider usage remains unknown even when the failed request returned no output. Configuration rollback never reprices history. Synthetic connection tests must enforce tenant quotas and record available consumption separately from conversation totals. Migration 0024 adds the configuration and synthetic-probe ledger. Probe results retain available token buckets and selected rate/cost snapshots; idempotent quota settlement uses synthetic IDs outside conversation totals, and incomplete usage retains a conservative test reservation. The no-migration statement above describes the original session-accounting implementation only.

## Cache-aware Main context

The optional stable Main context path (`CONTEXT_SEGMENTS_ENABLED`) changes input
selection and requests supported provider prefix caching; it does not change usage
normalization or prices. Compare total task cost including compaction, cache writes,
cache reads, retrieval calls and output. Reusable source-character/prefix estimates
are diagnostic only and must never be counted as actual cache hits or billed tokens.
Absent provider cache detail or price stays unavailable. The default remains off
pending [provider evaluation](main-chat-context-plan.md#cost-and-latency-criteria).

## Memory Evolution usage

When the opt-in memory module is enabled, query and background embeddings emit
`model/usage` with purpose `memory-embedding`; scheduled extraction through the
ordinary Agent loop uses `memory-consolidation`. Embedding input is reported from
the SDK, output is zero, and absent catalog prices remain unavailable. The selected
price snapshot is immutable. Foreground query embeddings reserve the current task
request/token/cost budget; background work uses tenant quota checks, bounded claims,
attempts and cancellation rather than reopening a completed source task's budget.
Credential/configuration failures never enable environment fallback after database
activation. This is an additional explicitly configured provider data flow, not a
free local computation. Real-provider/accounting acceptance remains a rollout gate.
