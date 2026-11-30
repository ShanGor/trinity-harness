import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import {
  hasCapability,
  LlmConfigurationError,
  llmConfigurationSchema,
  webResearchBindingWriteSchema,
  webResearchOperationSchema,
  type Identity,
  type LlmConnection,
  type WebResearchBinding,
  type WebResearchBindingStore,
  type WebResearchOperation,
  type WebResearchRateLimiterPort,
} from '@trinity-harness/contracts';
import { newId, webResearchBindingSchema } from '@trinity-harness/shared';

import type { Db } from './client.js';
import {
  auditLog,
  llmConfigurations,
  llmConfigurationRevisions,
  llmCredentials,
  users,
  webResearchBindingOperations,
  webResearchBindings,
  webResearchRateWindows,
} from './schema.js';

type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];
type BindingRow = typeof webResearchBindings.$inferSelect;

function bindingOf(row: BindingRow): WebResearchBinding {
  return webResearchBindingSchema.parse({
    tenantId: row.tenantId,
    provider: row.provider,
    connectionId: row.connectionId,
    rateLimitGroup: row.rateLimitGroup,
    enabled: row.enabled,
    revision: row.revision,
  });
}

/** Only the documented DeepSeek deployment can be explicitly authorized for retrieval. */
export function isDeepSeekWebResearchConnection(
  connection: Pick<LlmConnection, 'adapter' | 'endpoint'>,
): boolean {
  if (connection.adapter !== 'openai' || !URL.canParse(connection.endpoint)) return false;
  const endpoint = new URL(connection.endpoint);
  return (
    endpoint.origin === 'https://api.deepseek.com' &&
    !endpoint.username &&
    !endpoint.password &&
    !endpoint.search &&
    !endpoint.hash &&
    ['', '/', '/v1', '/v1/'].includes(endpoint.pathname)
  );
}

export class PgWebResearchBindingStore implements WebResearchBindingStore {
  constructor(private readonly db: Db) {}

  private async read(db: Db | Transaction, tenantId: string): Promise<WebResearchBinding | null> {
    const [row] = await db
      .select()
      .from(webResearchBindings)
      .where(eq(webResearchBindings.tenantId, tenantId))
      .limit(1);
    return row ? bindingOf(row) : null;
  }

  async get(tenantId: string): Promise<WebResearchBinding | null> {
    return this.read(this.db, tenantId);
  }

  async configure(
    identity: Identity,
    input: Parameters<NonNullable<WebResearchBindingStore['configure']>>[1],
  ): Promise<WebResearchBinding> {
    if (!hasCapability(identity.role, 'llm.configuration.manage'))
      throw new LlmConfigurationError('FORBIDDEN', 'Admin required');
    const parsed = webResearchBindingWriteSchema.parse(input);
    const fingerprint = createHash('sha256').update(JSON.stringify(parsed)).digest('hex');
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${identity.tenantId}, 17))`,
      );
      const [actor] = await tx
        .select({ role: users.role })
        .from(users)
        .where(
          and(
            eq(users.id, identity.userId),
            eq(users.tenantId, identity.tenantId),
            eq(users.disabled, false),
          ),
        );
      if (actor?.role !== 'admin')
        throw new LlmConfigurationError('FORBIDDEN', 'Admin access revoked');
      const [previous] = await tx
        .select()
        .from(webResearchBindingOperations)
        .where(
          and(
            eq(webResearchBindingOperations.tenantId, identity.tenantId),
            eq(webResearchBindingOperations.operationId, parsed.operationId),
          ),
        );
      if (previous) {
        if (previous.fingerprint !== fingerprint)
          throw new LlmConfigurationError('CONFLICT', 'Operation identifier reused');
        const current = await this.read(tx, identity.tenantId);
        if (!current)
          throw new LlmConfigurationError('UNAVAILABLE', 'Binding operation unavailable');
        return current;
      }
      const [row] = await tx
        .select()
        .from(webResearchBindings)
        .where(eq(webResearchBindings.tenantId, identity.tenantId))
        .for('update');
      const current = row ? bindingOf(row) : null;
      if ((current?.revision ?? 0) !== parsed.expectedRevision)
        throw new LlmConfigurationError('CONFLICT', 'Web research binding changed; reload first');

      const [active] = await tx
        .select({
          source: llmConfigurations.source,
          configuration: llmConfigurationRevisions.configuration,
        })
        .from(llmConfigurations)
        .innerJoin(
          llmConfigurationRevisions,
          and(
            eq(llmConfigurationRevisions.tenantId, llmConfigurations.tenantId),
            eq(llmConfigurationRevisions.revision, llmConfigurations.activeRevision),
          ),
        )
        .where(eq(llmConfigurations.tenantId, identity.tenantId))
        .limit(1);
      if (active?.source !== 'database')
        throw new LlmConfigurationError(
          'UNAVAILABLE',
          'Publish the AI provider configuration before binding web research',
        );
      const configuration = llmConfigurationSchema.parse(active.configuration);
      const connection = configuration.connections.find(
        (candidate) => candidate.id === parsed.connectionId,
      );
      if (!connection?.enabled || !isDeepSeekWebResearchConnection(connection))
        throw new LlmConfigurationError(
          'INVALID',
          'Select an enabled https://api.deepseek.com connection',
        );
      const [credential] = await tx
        .select({ versionId: llmCredentials.versionId })
        .from(llmCredentials)
        .where(
          and(
            eq(llmCredentials.tenantId, identity.tenantId),
            eq(llmCredentials.connectionId, parsed.connectionId),
            eq(llmCredentials.current, true),
            eq(llmCredentials.revoked, false),
          ),
        )
        .limit(1);
      if (!credential)
        throw new LlmConfigurationError(
          'INVALID',
          'The DeepSeek connection requires a current credential',
        );

      const revision = (current?.revision ?? 0) + 1;
      await tx
        .insert(webResearchBindings)
        .values({
          tenantId: identity.tenantId,
          provider: 'deepseek',
          connectionId: parsed.connectionId,
          rateLimitGroup: parsed.rateLimitGroup,
          enabled: parsed.enabled,
          revision,
        })
        .onConflictDoUpdate({
          target: webResearchBindings.tenantId,
          set: {
            connectionId: parsed.connectionId,
            rateLimitGroup: parsed.rateLimitGroup,
            enabled: parsed.enabled,
            revision,
            updatedAt: new Date().toISOString(),
          },
        });
      await tx.insert(webResearchBindingOperations).values({
        tenantId: identity.tenantId,
        operationId: parsed.operationId,
        fingerprint,
      });
      await tx.insert(auditLog).values({
        id: newId(),
        tenantId: identity.tenantId,
        userId: identity.userId,
        action: 'web-research/binding',
        target: parsed.connectionId,
        result: 'ok',
        detail: {
          revision,
          enabled: parsed.enabled,
          rateLimitGroup: parsed.rateLimitGroup,
        },
      });
      return {
        tenantId: identity.tenantId,
        provider: 'deepseek',
        connectionId: parsed.connectionId,
        rateLimitGroup: parsed.rateLimitGroup,
        enabled: parsed.enabled,
        revision,
      };
    });
  }
}

const limits: Record<WebResearchOperation, number> = { search: 100, fetch: 25 };

/** Cross-process, operation-specific fixed one-second windows; no process-local fallback. */
export class PgWebResearchRateLimiter implements WebResearchRateLimiterPort {
  constructor(private readonly db: Db) {}

  async acquire(
    rateLimitGroup: string,
    operation: WebResearchOperation,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const group = webResearchBindingWriteSchema.shape.rateLimitGroup.parse(rateLimitGroup);
    const kind = webResearchOperationSchema.parse(operation);
    signal?.throwIfAborted();
    const result = await this.db.execute<{ request_count: number }>(sql`
      with current_window as (
        select floor(extract(epoch from clock_timestamp()))::bigint as window_start
      ),
      cleanup as (
        delete from ${webResearchRateWindows}
        where window_start < (select window_start - 120 from current_window)
        returning 1
      ),
      cleanup_barrier as (
        select count(*) from cleanup
      )
      insert into ${webResearchRateWindows} (rate_limit_group, operation, window_start, request_count)
      select ${group}, ${kind}, current_window.window_start, 1
      from current_window cross join cleanup_barrier
      on conflict (rate_limit_group, operation, window_start) do update
        set request_count = web_research_rate_windows.request_count + 1
        where web_research_rate_windows.request_count < ${limits[kind]}
      returning request_count
    `);
    signal?.throwIfAborted();
    return result.rows.length === 1;
  }
}
