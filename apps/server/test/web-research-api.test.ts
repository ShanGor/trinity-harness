import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemorySessionStore } from '@trinity-harness/core';
import {
  webResearchBindingWriteSchema,
  type Identity,
  type Role,
  type SessionMetaStore,
  type UserStore,
  type WebResearchBinding,
  type WebResearchBindingStore,
} from '@trinity-harness/contracts';
import { buildServer } from '../src/server.js';

const servers: Awaited<ReturnType<typeof buildServer>>[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function fixture(options: { availability?: boolean } = {}) {
  const tenantId = crypto.randomUUID(),
    userId = crypto.randomUUID(),
    sessionId = crypto.randomUUID();
  let identity: Identity = { tenantId, userId, role: 'member' };
  const preferences = new Map<string, 'auto' | 'api' | 'browser'>();
  const users: UserStore = {
    findById: async () => ({
      id: userId,
      tenantId,
      email: 'owner@test.invalid',
      role: identity.role,
      createdAt: new Date().toISOString(),
    }),
    findByEmail: vi.fn(),
    verifyCredentials: vi.fn(),
    createUser: vi.fn(),
    listByTenant: vi.fn(),
    getWebResearchPreference: vi.fn(async (tenant, user) => {
      if (tenant !== tenantId || user !== userId) throw new Error('unknown account');
      return preferences.get(user) ?? 'browser';
    }),
    setWebResearchPreference: vi.fn(async (tenant, user, preference) => {
      if (tenant !== tenantId || user !== userId) return false;
      preferences.set(user, preference);
      return true;
    }),
  };
  const meta = {
    id: sessionId,
    tenantId,
    userId,
    title: 'Research',
    workspaceUri: '/workspace',
    createdAt: new Date().toISOString(),
  };
  const metas: SessionMetaStore = {
    get: async (id) => (id === sessionId ? meta : null),
    create: vi.fn(),
    close: vi.fn(),
    listForIdentity: async () => [meta],
    setPolicy: vi.fn(),
    setTitleIfEmpty: vi.fn(),
  };
  const store = new MemorySessionStore();
  await store.append(sessionId, [
    {
      type: 'session/created',
      eventId: crypto.randomUUID(),
      at: new Date().toISOString(),
      workspaceUri: '/workspace',
    },
  ]);
  let binding: WebResearchBinding | null = null;
  const bindings: WebResearchBindingStore = {
    get: vi.fn(async () => binding),
    configure: vi.fn(async (_actor, input) => {
      binding = {
        tenantId,
        provider: 'deepseek',
        connectionId: input.connectionId,
        rateLimitGroup: input.rateLimitGroup,
        enabled: input.enabled,
        revision: input.expectedRevision + 1,
      };
      return binding;
    }),
  };
  const app = await buildServer({
    store,
    workspaceRoot: '/tmp',
    webResearchBinding: bindings,
    ...(options.availability === undefined
      ? {}
      : {
          webResearchAvailability: async () => ({
            apiAvailable: options.availability!,
            unavailableReason: options.availability ? null : 'Provider disabled for test',
          }),
        }),
    auth: {
      tokens: { issue: vi.fn(), verify: async (token) => (token === 'valid' ? identity : null) },
      users,
      metas,
      hasher: { hash: vi.fn(), verify: vi.fn() },
    },
  });
  servers.push(app);
  const request = async (method: 'GET' | 'PUT', url: string, payload?: Record<string, unknown>) =>
    await app.inject({
      method,
      url,
      headers: { authorization: 'Bearer valid' },
      ...(payload === undefined ? {} : { payload }),
    });
  return {
    app,
    request,
    users,
    bindings,
    store,
    sessionId,
    tenantId,
    setRole(role: Role) {
      identity = { ...identity, role };
    },
  };
}

describe('web research account and session preferences', () => {
  it('defaults historical accounts to Browser and saves independently of tool opt-outs', async () => {
    const f = await fixture();
    expect((await f.request('GET', '/api/me/web-research-preference')).json()).toEqual({
      preference: 'browser',
      apiAvailable: false,
      unavailableReason: 'Ask an administrator to configure DeepSeek web research.',
    });
    const saved = await f.request('PUT', '/api/me/web-research-preference', {
      preference: 'auto',
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ preference: 'auto', apiAvailable: false });
    expect(f.users.setWebResearchPreference).toHaveBeenCalledWith(
      f.tenantId,
      expect.any(String),
      'auto',
    );
  });

  it('resolves inherit, enforces expected sequences, and replays the same operation', async () => {
    const f = await fixture({ availability: true });
    await f.request('PUT', '/api/me/web-research-preference', { preference: 'auto' });
    const route = `/api/sessions/${f.sessionId}/web-research-preference`;
    expect((await f.request('GET', route)).json()).toMatchObject({
      expectedLastSeq: 1,
      preference: 'inherit',
      accountDefault: 'auto',
      effective: 'auto',
    });
    const operationId = crypto.randomUUID();
    const saved = await f.request('PUT', route, {
      preference: 'api',
      operationId,
      expectedLastSeq: 1,
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      expectedLastSeq: 2,
      preference: 'api',
      effective: 'api',
    });
    expect(
      (
        await f.request('PUT', route, {
          preference: 'api',
          operationId,
          expectedLastSeq: 1,
        })
      ).statusCode,
    ).toBe(200);
    expect(await f.store.load(f.sessionId)).toHaveLength(2);
    expect(
      (
        await f.request('PUT', route, {
          preference: 'browser',
          operationId,
          expectedLastSeq: 1,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await f.request('PUT', route, {
          preference: 'browser',
          operationId: crypto.randomUUID(),
          expectedLastSeq: 1,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await f.request('PUT', route, {
          preference: 'inherit',
          operationId: crypto.randomUUID(),
          expectedLastSeq: 2,
        })
      ).json(),
    ).toMatchObject({ preference: 'inherit', effective: 'auto', expectedLastSeq: 3 });
  });

  it('denies Viewer writes and rejects an unavailable forced API preference', async () => {
    const f = await fixture({ availability: false });
    expect(
      (
        await f.request('PUT', '/api/me/web-research-preference', {
          preference: 'api',
        })
      ).statusCode,
    ).toBe(400);
    f.setRole('viewer');
    expect(
      (
        await f.request('PUT', '/api/me/web-research-preference', {
          preference: 'browser',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await f.request('PUT', `/api/sessions/${f.sessionId}/web-research-preference`, {
          preference: 'browser',
          operationId: crypto.randomUUID(),
          expectedLastSeq: 1,
        })
      ).statusCode,
    ).toBe(403);
    expect((await f.request('GET', '/api/admin/web-research/binding')).statusCode).toBe(403);
  });
});

describe('Admin DeepSeek binding endpoint', () => {
  it('requires Admin and delegates validated CAS/idempotency input to the binding store', async () => {
    const f = await fixture({ availability: true });
    f.setRole('admin');
    expect((await f.request('GET', '/api/admin/web-research/binding')).json()).toEqual({
      binding: null,
    });
    const input = {
      connectionId: crypto.randomUUID(),
      rateLimitGroup: 'deepseek-production-account',
      enabled: true,
      expectedRevision: 0,
      operationId: crypto.randomUUID(),
    };
    const saved = await f.request('PUT', '/api/admin/web-research/binding', input);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      tenantId: f.tenantId,
      provider: 'deepseek',
      revision: 1,
      rateLimitGroup: 'deepseek-production-account',
    });
    expect(f.bindings.configure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ role: 'admin', tenantId: f.tenantId }),
      webResearchBindingWriteSchema.parse(input),
    );
    expect((await f.request('GET', '/api/admin/web-research/binding')).json()).toEqual({
      binding: saved.json(),
    });
  });
});
