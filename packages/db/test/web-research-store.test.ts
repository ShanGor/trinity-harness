import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Identity, LlmConfiguration } from '@trinity-harness/contracts';
import {
  createDb,
  createTenant,
  identityOf,
  isDeepSeekWebResearchConnection,
  PgLlmConfigurationStore,
  PgUserStore,
  PgWebResearchBindingStore,
  PgWebResearchRateLimiter,
} from '../src/index.js';

const url = process.env['DATABASE_URL'];
const adminPool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
let reachable = false;
if (url) {
  try {
    await adminPool.query('select 1');
    reachable = true;
  } catch {
    reachable = false;
  }
}
const schema = `web_research_${randomUUID().replaceAll('-', '')}`;
const pool = new pg.Pool({
  connectionString: url,
  options: `-c search_path=${schema},public`,
  connectionTimeoutMillis: 2000,
  max: 40,
});
const db = createDb(pool);
let initialized = false;
let actor: Identity;
let connectionId: string;
const users = new PgUserStore(db, { hash: async (value) => value, verify: async () => false });
const bindings = new PgWebResearchBindingStore(db);

beforeAll(async () => {
  if (!reachable) return;
  await adminPool.query(`create schema ${schema}`);
  await adminPool.query(`create table ${schema}.users (like public.users including all)`);
  await adminPool.query(
    `alter table ${schema}.users add column if not exists web_research_provider text`,
  );
  await adminPool.query(`create table ${schema}.web_research_bindings (
    tenant_id uuid primary key,
    provider text not null default 'deepseek',
    connection_id uuid not null,
    rate_limit_group text not null,
    enabled boolean not null default false,
    revision bigint not null,
    updated_at timestamp with time zone not null default now()
  )`);
  await adminPool.query(`create table ${schema}.web_research_binding_operations (
    tenant_id uuid not null,
    operation_id uuid not null,
    fingerprint text not null,
    primary key (tenant_id, operation_id)
  )`);
  await adminPool.query(`create table ${schema}.web_research_rate_windows (
    rate_limit_group text not null,
    operation text not null,
    window_start bigint not null,
    request_count integer not null,
    primary key (rate_limit_group, operation, window_start)
  )`);
  initialized = true;
  const tenant = await createTenant(db, `web-research-${randomUUID()}`);
  actor = identityOf(
    await users.createUser({
      tenantId: tenant.id,
      email: `${randomUUID()}@test.invalid`,
      role: 'admin',
      passwordHash: 'unused',
    }),
  );
  connectionId = randomUUID();
  const deploymentId = randomUUID();
  const configuration: LlmConfiguration = {
    connections: [
      {
        id: connectionId,
        name: 'DeepSeek',
        adapter: 'openai',
        endpoint: 'https://api.deepseek.com/v1',
        enabled: true,
      },
    ],
    deployments: [
      {
        id: deploymentId,
        connectionId,
        name: 'DeepSeek Chat',
        modelId: 'deepseek-chat',
        pricingKey: 'test/deepseek',
        enabled: true,
        contextTokens: 65536,
        outputTokens: 8192,
        capabilities: { tools: true, images: false, files: false, reasoning: false },
        settings: {},
      },
    ],
    profiles: [],
    defaultProfileId: '',
    routing: {
      defaultModel: { providerId: connectionId, modelId: 'deepseek-chat' },
      automaticFallback: false,
      fallbackModels: [],
    },
  };
  await new PgLlmConfigurationStore(db).configure(actor, {
    expectedVersion: 0,
    operationId: randomUUID(),
    configuration,
    sealedKeys: [
      {
        connectionId,
        sealed: JSON.stringify({
          version: 1,
          wrappedKey: '',
          wrapIv: '',
          wrapTag: '',
          keyId: 'test',
          iv: '',
          tag: '',
          digest: 'a'.repeat(64),
          body: 'encrypted-secret',
        }),
      },
    ],
  });
});

afterAll(async () => {
  await pool.end();
  if (initialized) await adminPool.query(`drop schema ${schema} cascade`);
  await adminPool.end();
});

describe('DeepSeek connection recognition', () => {
  it.each([
    ['https://api.deepseek.com', true],
    ['https://api.deepseek.com/v1', true],
    ['https://api.deepseek.com/v1/', true],
    ['https://api.deepseek.com/other', false],
    ['https://api.deepseek.com.evil.test/v1', false],
    ['http://api.deepseek.com/v1', false],
    ['https://user@api.deepseek.com/v1', false],
  ])('recognizes only the fixed DeepSeek endpoint: %s', (endpoint, expected) => {
    expect(isDeepSeekWebResearchConnection({ adapter: 'openai', endpoint })).toBe(expected);
  });
});

describe.skipIf(!reachable)('PostgreSQL web research preferences and binding', () => {
  it('defaults missing preferences to Browser and scopes writes to the authenticated owner', async () => {
    expect(await users.getWebResearchPreference(actor.tenantId, actor.userId)).toBe('browser');
    expect(await users.setWebResearchPreference(actor.tenantId, actor.userId, 'auto')).toBe(true);
    expect(await users.getWebResearchPreference(actor.tenantId, actor.userId)).toBe('auto');
    expect(await users.setWebResearchPreference(randomUUID(), actor.userId, 'api')).toBe(false);
    await expect(users.getWebResearchPreference(randomUUID(), actor.userId)).rejects.toThrow();
  });

  it('requires an existing DeepSeek connection and serializes CAS and operation replay', async () => {
    await expect(
      bindings.configure(actor, {
        connectionId: randomUUID(),
        rateLimitGroup: 'upstream-account',
        enabled: true,
        expectedRevision: 0,
        operationId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'INVALID' });
    await expect(
      bindings.configure(
        { ...actor, role: 'member' },
        {
          connectionId,
          rateLimitGroup: 'upstream-account',
          enabled: true,
          expectedRevision: 0,
          operationId: randomUUID(),
        },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const input = {
      connectionId,
      rateLimitGroup: 'upstream-account',
      enabled: true,
      expectedRevision: 0,
      operationId: randomUUID(),
    };
    const saved = await bindings.configure(actor, input);
    expect(saved).toMatchObject({ revision: 1, enabled: true, rateLimitGroup: 'upstream-account' });
    expect(await new PgWebResearchBindingStore(db).configure(actor, input)).toEqual(saved);
    await expect(
      bindings.configure(actor, { ...input, rateLimitGroup: 'different-operation-input' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      bindings.configure(actor, { ...input, operationId: randomUUID(), enabled: false }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const otherTenant = await createTenant(db, `web-research-other-${randomUUID()}`);
    expect(await bindings.get(otherTenant.id)).toBeNull();
  });
});

describe.skipIf(!reachable)('PostgreSQL distributed fixed-window limiter', () => {
  async function nextWindow(): Promise<void> {
    await pool.query(
      'select pg_sleep(greatest(0.01, 1.05 - (extract(epoch from clock_timestamp()) % 1)))',
    );
  }

  it('shares independent Search=100 and Fetch=25 limits across adapter instances', async () => {
    const first = new PgWebResearchRateLimiter(db),
      second = new PgWebResearchRateLimiter(createDb(pool));
    let search: boolean[] = [];
    let fetch: boolean[] = [];
    // A second-boundary race retries the complete fixture with fresh groups.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await nextWindow();
      const group = randomUUID();
      search = await Promise.all(
        Array.from({ length: 101 }, (_, index) =>
          (index % 2 ? first : second).acquire(group, 'search'),
        ),
      );
      fetch = await Promise.all(
        Array.from({ length: 26 }, (_, index) =>
          (index % 2 ? second : first).acquire(group, 'fetch'),
        ),
      );
      if (search.filter(Boolean).length === 100 && fetch.filter(Boolean).length === 25) break;
    }
    expect(search.filter(Boolean)).toHaveLength(100);
    expect(fetch.filter(Boolean)).toHaveLength(25);
    const aborted = new AbortController();
    aborted.abort(new Error('cancelled'));
    await expect(first.acquire(randomUUID(), 'search', aborted.signal)).rejects.toThrow(
      'cancelled',
    );
  }, 20_000);
});
