import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { CoreAgentLoop, CoreToolRegistry, HmacTokenService } from '@trinity-harness/core';
import {
  FakeLLM,
  FakeSandbox,
  textChunks,
  toolCallThenFinish,
} from '@trinity-harness/core/testing';
import type {
  AuditRecord,
  AuthenticatedUser,
  UserUpdateOutcome,
  HistoryPreferences,
  Identity,
  PasswordHasher,
  Role,
  SessionMeta,
  User,
  UserStore,
  ToolPreferences,
} from '@trinity-harness/contracts';
import { MemorySessionStore } from '@trinity-harness/core';
import type { SessionMetaStore } from '@trinity-harness/contracts';

import { DEFAULT_SPEECH_PREFERENCES, type SpeechPreferences } from '@trinity-harness/shared';

import { buildServer } from '../src/index.js';

const WS_DIR = mkdtempSync(path.join(tmpdir(), 'trinity-auth-'));

/** In-memory test doubles (apps may import implementations — AGENTS.md §3.3). */

class FakeHasher implements PasswordHasher {
  async hash(p: string): Promise<string> {
    return `h:${p}`;
  }
  async verify(p: string, e: string): Promise<boolean> {
    return e === `h:${p}`;
  }
}

class FakeUserStore implements UserStore {
  private readonly byId = new Map<string, AuthenticatedUser>();
  private readonly speech = new Map<string, SpeechPreferences>();
  private readonly passwords = new Map<string, string>();
  constructor(private readonly hasher: FakeHasher) {}

  async findByEmail(email: string): Promise<User | null> {
    return [...this.byId.values()].find((u) => u.email === email) ?? null;
  }
  async findById(userId: string): Promise<AuthenticatedUser | null> {
    const user = this.byId.get(userId);
    return user && !user.disabled ? user : null;
  }
  async verifyCredentials(email: string, password: string): Promise<AuthenticatedUser | null> {
    const user = [...this.byId.values()].find((entry) => entry.email === email && !entry.disabled);
    if (!user) {
      await this.hasher.verify(password, 'h:unknown');
      return null;
    }
    return this.passwords.get(user.id) === password ? user : null;
  }
  async createUser(input: {
    tenantId: string;
    email: string;
    passwordHash: string;
    role: Role;
  }): Promise<User> {
    const user: User = {
      id: crypto.randomUUID(),
      tenantId: input.tenantId,
      email: input.email,
      role: input.role,
      createdAt: new Date().toISOString(),
    };
    this.byId.set(user.id, user);
    this.passwords.set(user.id, input.passwordHash.replace(/^h:/, ''));
    return user;
  }
  async updateUser(
    tenantId: string,
    userId: string,
    changes: { passwordHash?: string; disabled?: boolean },
  ): Promise<UserUpdateOutcome> {
    const user = this.byId.get(userId);
    if (!user || user.tenantId !== tenantId) return 'not_found';
    this.byId.set(userId, {
      ...user,
      disabled: changes.disabled ?? user.disabled,
      credentialVersion: crypto.randomUUID(),
    });
    if (changes.passwordHash) this.passwords.set(userId, changes.passwordHash.replace(/^h:/, ''));
    return 'updated';
  }
  private toolPreferences = new Map<string, ToolPreferences>();
  async getToolPreferences(tenantId: string, userId: string): Promise<ToolPreferences> {
    if (this.byId.get(userId)?.tenantId !== tenantId) throw new Error('unknown owner');
    return this.toolPreferences.get(userId) ?? { disabledTools: [] };
  }
  async setToolPreferences(
    tenantId: string,
    userId: string,
    preferences: ToolPreferences,
  ): Promise<boolean> {
    if (this.byId.get(userId)?.tenantId !== tenantId) return false;
    this.toolPreferences.set(userId, preferences);
    return true;
  }
  private history = new Map<string, HistoryPreferences>();
  async getHistoryPreferences(
    tenantId: string,
    userId: string,
  ): Promise<HistoryPreferences | null> {
    return this.byId.get(userId)?.tenantId === tenantId ? (this.history.get(userId) ?? null) : null;
  }
  async setHistoryPreferences(
    tenantId: string,
    userId: string,
    preferences: HistoryPreferences,
  ): Promise<boolean> {
    if (this.byId.get(userId)?.tenantId !== tenantId) return false;
    this.history.set(userId, preferences);
    return true;
  }
  async getSpeechPreferences(tenantId: string, userId: string): Promise<SpeechPreferences | null> {
    return this.byId.get(userId)?.tenantId === tenantId ? (this.speech.get(userId) ?? null) : null;
  }
  async setSpeechPreferences(
    tenantId: string,
    userId: string,
    preferences: SpeechPreferences,
  ): Promise<boolean> {
    if (this.byId.get(userId)?.tenantId !== tenantId) return false;
    this.speech.set(userId, preferences);
    return true;
  }
  async listByTenant(tenantId: string): Promise<User[]> {
    return [...this.byId.values()].filter((u) => u.tenantId === tenantId);
  }
}

class FakeMetaStore implements SessionMetaStore {
  constructor(private readonly audit: FakeAudit) {}
  private readonly metas = new Map<string, SessionMeta>();
  async create(meta: Omit<SessionMeta, 'createdAt'>): Promise<void> {
    this.metas.set(meta.id, { ...meta, createdAt: new Date().toISOString() });
  }
  async get(sessionId: string): Promise<SessionMeta | null> {
    return this.metas.get(sessionId) ?? null;
  }
  async listForIdentity(identity: Identity): Promise<SessionMeta[]> {
    return [...this.metas.values()].filter(
      (m) => !m.closedAt && m.tenantId === identity.tenantId && m.userId === identity.userId,
    );
  }
  async setPolicy(
    sessionId: string,
    policy: string,
    actor?: Pick<Identity, 'userId' | 'tenantId'>,
  ): Promise<void> {
    const meta = this.metas.get(sessionId);
    if (meta) this.metas.set(sessionId, { ...meta, policy });
    if (actor) {
      this.audit.emit({
        ...actor,
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        sessionId,
        action: 'session/policy',
        result: 'ok',
      });
    }
  }
  async setTitleIfEmpty(sessionId: string, title: string): Promise<void> {
    const meta = this.metas.get(sessionId);
    if (meta && !meta.title) this.metas.set(sessionId, { ...meta, title });
  }
  async close(sessionId: string): Promise<void> {
    const meta = this.metas.get(sessionId);
    if (meta) this.metas.set(sessionId, { ...meta, closedAt: new Date().toISOString() });
  }
}

class FakeAudit {
  readonly records: AuditRecord[] = [];
  emit(record: AuditRecord): void {
    this.records.push(record);
  }
}

/** One tenant, fresh fake-LLM scripts per loop; runs fully in-memory. */
async function makeApp() {
  const store = new MemorySessionStore();
  const hasher = new FakeHasher();
  const users = new FakeUserStore(hasher);
  const audit = new FakeAudit();
  const metas = new FakeMetaStore(audit);
  const sandbox = new FakeSandbox();
  const app = await buildServer(
    {
      store,
      workspaceRoot: WS_DIR,
      createLoop: (_sessionId, workspaceRoot) =>
        new CoreAgentLoop({
          // Fresh scripts per loop: concurrent turns never share a script queue.
          llm: new FakeLLM(
            () => toolCallThenFinish('c1', 'write_file', { path: 'hi.txt', content: 'hello' }),
            () => textChunks('File written.'),
          ),
          model: 'fake/model',
          tools: new CoreToolRegistry(sandbox),
          store,
          workspaceRoot,
        }),
      auth: { tokens: new HmacTokenService('test-secret-0123456789abcdef'), users, metas, hasher },
      audit,
      // Query side is exercised for RBAC here; persistence belongs to PG tests.
      auditQuery: {
        async query() {
          return { records: [], total: 0 };
        },
        async insert() {},
      },
    },
    { logger: false },
  );
  return { app, store, users, metas, audit };
}

type AppBundle = Awaited<ReturnType<typeof makeApp>>;

async function login(
  baseUrl: string,
  email: string,
  password: string,
): Promise<{ status: number; token?: string; body: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, token: (body['token'] as string | undefined) ?? undefined, body };
}

async function authed(
  baseUrl: string,
  token: string | undefined,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
}

describe('M2 auth / tenants / RBAC', () => {
  let bundle: AppBundle;
  let baseUrl: string;

  const passwordOf = () => 'password123';

  beforeAll(async () => {
    bundle = await makeApp();
    const address = await bundle.app.listen({ port: 0, host: '127.0.0.1' });
    baseUrl = address;
  });

  afterAll(async () => {
    rmSync(WS_DIR, { recursive: true, force: true });
    await bundle.app.close();
  });

  it('rejects unauthenticated access everywhere except health/login', async () => {
    for (const path of ['/api/sessions', '/api/me', '/api/admin/users', '/api/audit']) {
      const res = await fetch(`${baseUrl}${path}`);
      expect(res.status, path).toBe(401);
    }
    expect((await fetch(`${baseUrl}/api/health`)).status).toBe(200);
  });

  it('delivers derived automation navigation metadata only with accessible session summaries', async () => {
    const email = `automation-${crypto.randomUUID()}@example.com`;
    const owner = await bundle.users.createUser({
      tenantId: 't1',
      email,
      passwordHash: `h:${passwordOf()}`,
      role: 'member',
    });
    const id = crypto.randomUUID();
    await bundle.metas.create({
      id,
      tenantId: 't1',
      userId: owner.id,
      title: 'Nightly memory workspace',
      workspaceUri: '/workspace',
      kind: 'work',
      sessionRole: 'task',
      automationWorkspace: true,
      scheduledRun: false,
    });
    const token = (await login(baseUrl, email, passwordOf())).token!;
    const response = await authed(baseUrl, token, '/api/sessions');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      sessions: [
        {
          sessionId: id,
          automationWorkspace: true,
          scheduledRun: false,
        },
      ],
    });
  });

  it('saves voice preferences for the authenticated account and fails visibly on storage errors', async () => {
    const bundle = await makeApp();
    const baseUrl = await bundle.app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const tokens: string[] = [];
      for (const [tenantId, email] of [
        ['speech-tenant-a', 'speech-a@example.com'],
        ['speech-tenant-b', 'speech-b@example.com'],
      ]) {
        await bundle.users.createUser({
          tenantId: tenantId!,
          email: email!,
          passwordHash: 'h:password123',
          role: 'member',
        });
        tokens.push((await login(baseUrl, email!, 'password123')).token!);
      }
      const route = '/api/me/speech-preferences';
      expect((await authed(baseUrl, undefined, route)).status).toBe(401);
      expect(await (await authed(baseUrl, tokens[0], route)).json()).toEqual(
        DEFAULT_SPEECH_PREFERENCES,
      );
      const custom = {
        voiceName: 'chuanchuan',
        voiceStyle: '标准普通话，温柔沉稳的成年男声，语速舒缓。',
      };
      expect(
        (await authed(baseUrl, tokens[0], route, { method: 'PUT', body: JSON.stringify(custom) }))
          .status,
      ).toBe(200);
      expect(await (await authed(baseUrl, tokens[0], route)).json()).toEqual(custom);
      expect(await (await authed(baseUrl, tokens[1], route)).json()).toEqual(
        DEFAULT_SPEECH_PREFERENCES,
      );
      for (const body of [
        { voiceStyle: 'valid', voiceName: 'unknown' },
        { voiceStyle: '' },
        { voiceStyle: 'a'.repeat(1001) },
        { ...custom, userId: 'another-user' },
      ]) {
        expect(
          (await authed(baseUrl, tokens[0], route, { method: 'PUT', body: JSON.stringify(body) }))
            .status,
        ).toBe(400);
      }
      const read = vi
        .spyOn(bundle.users, 'getSpeechPreferences')
        .mockRejectedValueOnce(new Error('storage'));
      expect((await authed(baseUrl, tokens[0], route)).status).toBe(503);
      read.mockRestore();
      const write = vi
        .spyOn(bundle.users, 'setSpeechPreferences')
        .mockRejectedValueOnce(new Error('storage'));
      expect(
        (await authed(baseUrl, tokens[0], route, { method: 'PUT', body: JSON.stringify(custom) }))
          .status,
      ).toBe(503);
      write.mockRestore();
      expect(
        (
          await authed(baseUrl, tokens[0], route, {
            method: 'PUT',
            body: JSON.stringify(DEFAULT_SPEECH_PREFERENCES),
          })
        ).status,
      ).toBe(200);
    } finally {
      await bundle.app.close();
    }
  });

  it('saves history timezone preferences for the authenticated account and fails visibly on storage errors', async () => {
    const bundle = await makeApp();
    const baseUrl = await bundle.app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const tokens: string[] = [];
      for (const [tenantId, email] of [
        ['history-tenant-a', 'history-a@example.com'],
        ['history-tenant-b', 'history-b@example.com'],
      ]) {
        await bundle.users.createUser({
          tenantId: tenantId!,
          email: email!,
          passwordHash: 'h:password123',
          role: 'member',
        });
        tokens.push((await login(baseUrl, email!, 'password123')).token!);
      }
      const route = '/api/me/history-preferences';
      expect((await authed(baseUrl, undefined, route)).status).toBe(401);
      expect(await (await authed(baseUrl, tokens[0], route)).json()).toEqual({ preferences: null });
      const custom = { timezone: 'Asia/Hong_Kong' };
      expect(
        (await authed(baseUrl, tokens[0], route, { method: 'PUT', body: JSON.stringify(custom) }))
          .status,
      ).toBe(200);
      expect(await (await authed(baseUrl, tokens[0], route)).json()).toEqual({
        preferences: custom,
      });
      expect(await (await authed(baseUrl, tokens[1], route)).json()).toEqual({ preferences: null });
      for (const body of [
        { timezone: '' },
        { timezone: 'Unknown/Zone' },
        { ...custom, userId: 'another-user' },
      ]) {
        expect(
          (await authed(baseUrl, tokens[0], route, { method: 'PUT', body: JSON.stringify(body) }))
            .status,
        ).toBe(400);
      }
      const read = vi
        .spyOn(bundle.users, 'getHistoryPreferences')
        .mockRejectedValueOnce(new Error('storage'));
      expect((await authed(baseUrl, tokens[0], route)).status).toBe(503);
      read.mockRestore();
      const write = vi
        .spyOn(bundle.users, 'setHistoryPreferences')
        .mockRejectedValueOnce(new Error('storage'));
      expect(
        (await authed(baseUrl, tokens[0], route, { method: 'PUT', body: JSON.stringify(custom) }))
          .status,
      ).toBe(503);
      write.mockRestore();
      expect(
        (
          await authed(baseUrl, tokens[0], route, {
            method: 'PUT',
            body: JSON.stringify({ timezone: 'UTC' }),
          })
        ).status,
      ).toBe(200);
    } finally {
      await bundle.app.close();
    }
  });

  it('admin bootstraps users; roles are enforced (viewer read-only, audit admin-only)', async () => {
    const hasher = new FakeHasher();
    const admin = await bundle.users.createUser({
      tenantId: 't1',
      email: 'admin@example.com',
      passwordHash: await hasher.hash(passwordOf()),
      role: 'admin',
    });
    const loginRes = await login(baseUrl, 'admin@example.com', passwordOf());
    expect(loginRes.status).toBe(200);
    const token = loginRes.token!;
    expect((loginRes.body['user'] as User).role).toBe('admin');

    // Provision developer + viewer.
    for (const [email, role] of [
      ['dev@example.com', 'member'],
      ['view@example.com', 'viewer'],
    ] as const) {
      const res = await authed(baseUrl, token, '/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({ email, password: passwordOf(), role }),
      });
      expect(res.status, email).toBe(201);
    }
    // Wrong password → 401, indistinguishable from unknown user.
    expect((await login(baseUrl, 'admin@example.com', 'wrong-password')).status).toBe(401);
    expect((await login(baseUrl, 'ghost@example.com', passwordOf())).status).toBe(401);
    void admin;

    const devLogin = await login(baseUrl, 'dev@example.com', passwordOf());
    const devToken = devLogin.token!;
    // (Viewer login is exercised in the session-isolation test below.)

    // Non-admin cannot provision users nor read audit.
    expect((await authed(baseUrl, devToken, '/api/admin/users', { method: 'GET' })).status).toBe(
      403,
    );
    expect((await authed(baseUrl, devToken, '/api/audit')).status).toBe(403);
    // Admin can.
    expect((await authed(baseUrl, token, '/api/admin/users')).status).toBe(200);
    expect((await authed(baseUrl, token, '/api/audit')).status).toBe(200);
  });

  it('rejects non-Admin account edits and invalidates credentials after reset or disable', async () => {
    const testApp = await makeApp();
    const accountUrl = await testApp.app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const tenantId = crypto.randomUUID();
      const nonce = crypto.randomUUID();
      const adminEmail = `admin-${nonce}@example.com`;
      const userEmail = `member-${nonce}@example.com`;
      await testApp.users.createUser({
        tenantId,
        email: adminEmail,
        passwordHash: `h:${passwordOf()}`,
        role: 'admin',
      });
      const member = await testApp.users.createUser({
        tenantId,
        email: userEmail,
        passwordHash: `h:${passwordOf()}`,
        role: 'member',
      });
      const admin = (await login(accountUrl, adminEmail, passwordOf())).token!;
      const memberToken = (await login(accountUrl, userEmail, passwordOf())).token!;
      const newPassword = passwordOf() + '-reset';
      const patch = (token: string, body: object) =>
        authed(accountUrl, token, `/api/admin/users/${member.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      expect((await patch(memberToken, { password: newPassword })).status).toBe(403);
      expect((await patch(admin, { password: newPassword })).status).toBe(200);
      expect((await authed(accountUrl, memberToken, '/api/me')).status).toBe(401);
      expect((await login(accountUrl, userEmail, passwordOf())).status).toBe(401);
      const fresh = await login(accountUrl, userEmail, newPassword);
      expect(fresh.status).toBe(200);
      expect(fresh.body['user']).not.toHaveProperty('credentialVersion');
      expect((await patch(admin, { disabled: true })).status).toBe(200);
      expect((await login(accountUrl, userEmail, newPassword)).status).toBe(401);
      expect((await patch(admin, { disabled: false })).status).toBe(200);
      expect((await authed(accountUrl, fresh.token!, '/api/me')).status).toBe(401);
      expect((await login(accountUrl, userEmail, newPassword)).status).toBe(200);
    } finally {
      await testApp.app.close();
    }
  });

  it('isolates personal sessions between Admin accounts across REST and ACP', async () => {
    const tokens: string[] = [];
    for (const email of ['local-admin@example.com', 'new-admin@example.com']) {
      await bundle.users.createUser({
        tenantId: 't1',
        email,
        passwordHash: `h:${passwordOf()}`,
        role: 'admin',
      });
      tokens.push((await login(baseUrl, email, passwordOf())).token!);
    }
    const sessionIds: string[] = [];
    for (const token of tokens) {
      const response = await authed(baseUrl, token, '/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ title: 'Private admin conversation' }),
      });
      expect(response.status).toBe(201);
      sessionIds.push(((await response.json()) as { sessionId: string }).sessionId);
    }
    for (const [index, token] of tokens.entries()) {
      const own = sessionIds[index]!;
      const other = sessionIds[1 - index]!;
      const listing = (await (await authed(baseUrl, token, '/api/sessions')).json()) as {
        sessions: { sessionId: string }[];
      };
      expect(listing.sessions.map((session) => session.sessionId)).toEqual([own]);
      expect((await authed(baseUrl, token, `/api/sessions/${own}/messages`)).status).toBe(200);
      expect((await authed(baseUrl, token, `/acp/stream?sessionId=${other}`)).status).toBe(404);
      const before = await bundle.store.load(other);
      for (const suffix of ['messages', 'timeline', 'export', 'settings', 'events', 'approvals']) {
        expect((await authed(baseUrl, token, `/api/sessions/${other}/${suffix}`)).status).toBe(404);
      }
      for (const [suffix, body] of [
        ['messages', { text: 'Unauthorized prompt' }],
        ['policy', { policy: 'read-only' }],
        ['cancel', {}],
      ] as const) {
        expect(
          (
            await authed(baseUrl, token, `/api/sessions/${other}/${suffix}`, {
              method: 'POST',
              body: JSON.stringify(body),
            })
          ).status,
        ).toBe(404);
      }
      expect(
        (
          await authed(baseUrl, token, `/api/sessions/${other}`, {
            method: 'DELETE',
            body: '{}',
          })
        ).status,
      ).toBe(404);
      for (const method of ['session/load', 'session/prompt', 'session/cancel']) {
        const response = await authed(baseUrl, token, '/acp', {
          method: 'POST',
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method,
            params: { sessionId: other, prompt: [{ type: 'text', text: 'Unauthorized prompt' }] },
          }),
        });
        expect(response.status).toBe(404);
      }
      expect(await bundle.store.load(other)).toEqual(before);
      expect((await authed(baseUrl, token, '/api/admin/users')).status).toBe(200);
    }
  });

  it('isolates sessions per user and enforces viewer read-only', async () => {
    const hasher = new FakeHasher();
    await bundle.users.createUser({
      tenantId: 't1',
      email: 'dev@example.com',
      passwordHash: await hasher.hash(passwordOf()),
      role: 'member',
    });
    await bundle.users.createUser({
      tenantId: 't1',
      email: 'dev2@example.com',
      passwordHash: await hasher.hash(passwordOf()),
      role: 'member',
    });
    await bundle.users.createUser({
      tenantId: 't1',
      email: 'view@example.com',
      passwordHash: await hasher.hash(passwordOf()),
      role: 'viewer',
    });
    const devToken = (await login(baseUrl, 'dev@example.com', passwordOf())).token!;
    const dev2Token = (await login(baseUrl, 'dev2@example.com', passwordOf())).token!;
    const viewerToken = (await login(baseUrl, 'view@example.com', passwordOf())).token!;

    // dev creates a session.
    const created = await authed(baseUrl, devToken, '/api/sessions', {
      method: 'POST',
      body: JSON.stringify({ title: 'mine' }),
    });
    expect(created.status).toBe(201);
    const { sessionId } = (await created.json()) as { sessionId: string };

    // dev2 cannot see dev's session (404 hides existence, fail-closed).
    expect((await authed(baseUrl, dev2Token, `/api/sessions/${sessionId}/messages`)).status).toBe(
      404,
    );
    // The viewer CAN read, but posting to their own session is still denied.
    const viewerSession = await authed(baseUrl, viewerToken, '/api/sessions', {
      method: 'POST',
      body: JSON.stringify({ title: 'view-only' }),
    });
    expect(viewerSession.status).toBe(403);
    const viewerSessionId = crypto.randomUUID();
    const viewerAccount = await bundle.users.findByEmail('view@example.com');
    await bundle.metas.create({
      id: viewerSessionId,
      tenantId: 't1',
      userId: viewerAccount!.id,
      title: 'Existing read-only conversation',
      workspaceUri: null,
    });
    expect(
      (await authed(baseUrl, viewerToken, `/api/sessions/${viewerSessionId}/messages`)).status,
    ).toBe(200);
    expect(
      (
        await authed(baseUrl, viewerToken, `/api/sessions/${viewerSessionId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ text: 'hi' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await authed(baseUrl, viewerToken, `/api/sessions/${viewerSessionId}`, {
          method: 'DELETE',
          body: '{}',
        })
      ).status,
    ).toBe(403);
    // dev's own listing contains it; dev2's does not.
    const list1 = (await (await authed(baseUrl, devToken, '/api/sessions')).json()) as {
      sessions: { sessionId: string }[];
    };
    expect(list1.sessions.map((s) => s.sessionId)).toContain(sessionId);
    const list2 = (await (await authed(baseUrl, dev2Token, '/api/sessions')).json()) as {
      sessions: { sessionId: string }[];
    };
    expect(list2.sessions.map((s) => s.sessionId)).not.toContain(sessionId);
  });

  it('titles upload-first sessions, exports their transcript, and closes them without deleting the log', async () => {
    const email = `history-${crypto.randomUUID()}@example.com`;
    const owner = await bundle.users.createUser({
      tenantId: 't1',
      email,
      passwordHash: `h:${passwordOf()}`,
      role: 'member',
    });
    const token = (await login(baseUrl, email, passwordOf())).token!;
    const created = await authed(baseUrl, token, '/api/sessions', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    const { sessionId } = (await created.json()) as { sessionId: string };
    expect((await bundle.metas.get(sessionId))?.title).toBe('');

    const posted = await authed(baseUrl, token, `/api/sessions/${sessionId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text: 'First task title' }),
    });
    expect(posted.status).toBe(202);
    expect((await bundle.metas.get(sessionId))?.title).toBe('First task title');
    const exported = await authed(baseUrl, token, `/api/sessions/${sessionId}/export`);
    expect(exported.status).toBe(200);
    expect(exported.headers.get('content-disposition')).toContain(`session-${sessionId}.json`);
    const transcript = (await exported.json()) as {
      title: string;
      messages: { role: string; content: { text?: string }[] }[];
    };
    expect(transcript.title).toBe('First task title');
    expect(transcript.messages[0]).toMatchObject({
      role: 'user',
      content: [{ kind: 'text', text: 'First task title' }],
    });

    const outsiderEmail = `history-outsider-${crypto.randomUUID()}@example.com`;
    await bundle.users.createUser({
      tenantId: 't1',
      email: outsiderEmail,
      passwordHash: `h:${passwordOf()}`,
      role: 'member',
    });
    const outsiderToken = (await login(baseUrl, outsiderEmail, passwordOf())).token!;
    expect((await authed(baseUrl, outsiderToken, `/api/sessions/${sessionId}/export`)).status).toBe(
      404,
    );
    expect(
      (
        await authed(baseUrl, outsiderToken, `/api/sessions/${sessionId}`, {
          method: 'DELETE',
          body: '{}',
        })
      ).status,
    ).toBe(404);

    const deleted = await authed(baseUrl, token, `/api/sessions/${sessionId}`, {
      method: 'DELETE',
      body: '{}',
    });
    expect(deleted.status).toBe(204);
    expect((await bundle.metas.get(sessionId))?.closedAt).toBeDefined();
    const listed = (await (await authed(baseUrl, token, '/api/sessions')).json()) as {
      sessions: { sessionId: string }[];
    };
    expect(listed.sessions.map((s) => s.sessionId)).not.toContain(sessionId);
    expect((await authed(baseUrl, token, `/api/sessions/${sessionId}/export`)).status).toBe(404);
    expect((await bundle.store.load(sessionId)).length).toBeGreaterThan(1);
    expect((await bundle.store.load(sessionId)).at(-1)?.type).toBe('session/closed');
    expect(
      bundle.audit.records.some((r) => r.sessionId === sessionId && r.action === 'session/closed'),
    ).toBe(true);
    void owner;
  });

  it('multi-user concurrency: simultaneous turns stay isolated and audited', async () => {
    await bundle.users.createUser({
      tenantId: 't1',
      email: 'dev@example.com',
      passwordHash: `h:${passwordOf()}`,
      role: 'member',
    });
    await bundle.users.createUser({
      tenantId: 't1',
      email: 'dev2@example.com',
      passwordHash: `h:${passwordOf()}`,
      role: 'member',
    });
    const tokens: Record<string, string> = {};
    for (const email of ['dev@example.com', 'dev2@example.com']) {
      tokens[email] = (await login(baseUrl, email, passwordOf())).token!;
    }

    const runPrompt = async (email: string, title: string, text: string): Promise<string> => {
      const created = await authed(baseUrl, tokens[email], '/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ title }),
      });
      const { sessionId } = (await created.json()) as { sessionId: string };
      const res = await authed(baseUrl, tokens[email], `/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ text }),
      });
      expect(res.status).toBe(202);
      return sessionId;
    };

    // Fire both turns concurrently; the inline loops run detached.
    const [s1, s2] = await Promise.all([
      runPrompt('dev@example.com', 'a', 'first prompt'),
      runPrompt('dev2@example.com', 'b', 'second prompt'),
    ]);

    // Wait for both logs to settle (turn/end appended).
    await expect
      .poll(async () => (await bundle.store.load(s1)).length, { timeout: 5000 })
      .toBeGreaterThanOrEqual(6);
    await expect
      .poll(async () => (await bundle.store.load(s2)).length, { timeout: 5000 })
      .toBeGreaterThanOrEqual(6);

    const surface1 = await bundle.store.projectMessages(s1);
    const surface2 = await bundle.store.projectMessages(s2);
    expect(surface1.map((m) => m.content[0])).toEqual([
      { kind: 'text', text: 'first prompt' },
      { kind: 'text', text: 'File written.' },
    ]);
    expect(surface2.map((m) => m.content[0])).toEqual([
      { kind: 'text', text: 'second prompt' },
      { kind: 'text', text: 'File written.' },
    ]);

    // Audit trail recorded logins, session creation and prompts for the tenant.
    const actions = bundle.audit.records.map((r) => r.action);
    expect(actions.filter((a) => a === 'auth/login').length).toBeGreaterThanOrEqual(2);
    expect(actions).toContain('session/created');
    expect(actions).toContain('session/prompt');
    // Successful actions are always tenant-scoped; failed logins carry the nil
    // tenant (unknowable by design, docs/design.md §13).
    expect(
      bundle.audit.records.filter((r) => r.result === 'ok').every((r) => r.tenantId === 't1'),
    ).toBe(true);
  });
});

describe('authenticated session settings', () => {
  let bundle: AppBundle;
  let baseUrl: string;
  const passwordOf = (): string => 'password123';
  beforeAll(async () => {
    bundle = await makeApp();
    baseUrl = await bundle.app.listen({ port: 0, host: '127.0.0.1' });
  });
  afterAll(async () => {
    await bundle.app.close();
    rmSync(WS_DIR, { recursive: true, force: true });
  });
  it('reads and persists authenticated settings without changing identity, workspace, or history', async () => {
    const tenantId = crypto.randomUUID();
    const owner = await bundle.users.createUser({
      tenantId,
      email: 'settings-owner@example.com',
      passwordHash: 'h:password123',
      role: 'member',
    });
    const token = (await login(baseUrl, owner.email, passwordOf())).token!;
    const created = await authed(baseUrl, token, '/api/sessions', {
      method: 'POST',
      body: JSON.stringify({ title: 'Settings test', policy: 'workspace-write' }),
    });
    const { sessionId } = (await created.json()) as { sessionId: string };
    const before = await bundle.metas.get(sessionId);
    const events = await bundle.store.load(sessionId);
    const response = await authed(baseUrl, token, `/api/sessions/${sessionId}/settings`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({
      sessionId,
      title: 'Settings test',
      policy: 'workspace-write',
      canChangePolicy: true,
      scope: 'personal',
      workspaceUri: before!.workspaceUri,
    });
    const save = await authed(baseUrl, token, `/api/sessions/${sessionId}/policy`, {
      method: 'POST',
      body: JSON.stringify({ policy: 'read-only' }),
    });
    expect(save.status).toBe(200);
    expect(await bundle.metas.get(sessionId)).toEqual({ ...before, policy: 'read-only' });
    expect(await bundle.store.load(sessionId)).toEqual(events);
    expect(
      await (await authed(baseUrl, token, `/api/sessions/${sessionId}/settings`)).json(),
    ).toMatchObject({ policy: 'read-only' });
    expect(bundle.audit.records).toContainEqual(
      expect.objectContaining({
        action: 'session/policy',
        sessionId,
        userId: owner.id,
        result: 'ok',
      }),
    );
    for (const policy of ['', 'unknown-policy', 'x'.repeat(4001)]) {
      expect(
        (
          await authed(baseUrl, token, `/api/sessions/${sessionId}/policy`, {
            method: 'POST',
            body: JSON.stringify({ policy }),
          })
        ).status,
      ).toBe(400);
    }
    const failWrite = vi
      .spyOn(bundle.metas, 'setPolicy')
      .mockRejectedValueOnce(new Error('storage unavailable'));
    try {
      expect(
        (
          await authed(baseUrl, token, `/api/sessions/${sessionId}/policy`, {
            method: 'POST',
            body: JSON.stringify({ policy: 'workspace-write' }),
          })
        ).status,
      ).toBe(500);
      expect((await bundle.metas.get(sessionId))!.policy).toBe('read-only');
    } finally {
      failWrite.mockRestore();
    }
  });

  it('fences settings by owner, tenant, team membership, viewer role, and closed state', async () => {
    const tenantId = crypto.randomUUID();
    const principals = await Promise.all(
      [
        ['viewer', tenantId, 'viewer'],
        ['other', tenantId, 'member'],
        ['foreign', crypto.randomUUID(), 'admin'],
      ].map(async ([name, tenant, role]) => {
        const user = await bundle.users.createUser({
          tenantId: tenant!,
          email: `settings-${name}@example.com`,
          passwordHash: 'h:password123',
          role: role as Role,
        });
        return { user, token: (await login(baseUrl, user.email, passwordOf())).token! };
      }),
    );
    const viewer = principals[0]!;
    const sessionId = crypto.randomUUID();
    await bundle.metas.create({
      id: sessionId,
      tenantId,
      userId: viewer.user.id,
      title: 'Viewer settings',
      workspaceUri: null,
      kind: 'chat',
    });
    const path = `/api/sessions/${sessionId}`;
    const read = await authed(baseUrl, viewer.token, `${path}/settings`);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      canChangePolicy: false,
      workspaceUri: null,
      policy: expect.any(String),
    });
    expect(
      (
        await authed(baseUrl, viewer.token, `${path}/policy`, {
          method: 'POST',
          body: JSON.stringify({ policy: 'workspace-write' }),
        })
      ).status,
    ).toBe(403);
    expect((await fetch(`${baseUrl}${path}/settings`)).status).toBe(401);
    for (const principal of principals.slice(1)) {
      expect((await authed(baseUrl, principal.token, `${path}/settings`)).status).toBe(404);
      expect(
        (
          await authed(baseUrl, principal.token, `${path}/policy`, {
            method: 'POST',
            body: JSON.stringify({ policy: 'workspace-write' }),
          })
        ).status,
      ).toBe(404);
    }
    const teamSession = crypto.randomUUID();
    await bundle.metas.create({
      id: teamSession,
      tenantId,
      userId: viewer.user.id,
      title: 'Team',
      workspaceUri: '/workspace/team',
      scope: 'team',
      scopeId: crypto.randomUUID(),
    });
    expect(
      (await authed(baseUrl, viewer.token, `/api/sessions/${teamSession}/settings`)).status,
    ).toBe(404);
    await bundle.metas.close(sessionId);
    expect((await authed(baseUrl, viewer.token, `${path}/settings`)).status).toBe(404);
  });

  it('refuses settings writes without durable authenticated metadata', async () => {
    const app = await buildServer(
      { store: new MemorySessionStore(), workspaceRoot: WS_DIR },
      { logger: false },
    );
    try {
      const sessionId = crypto.randomUUID();
      expect(
        (await app.inject({ method: 'GET', url: `/api/sessions/${sessionId}/settings` }))
          .statusCode,
      ).toBe(503);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/sessions/${sessionId}/policy`,
            payload: { policy: 'read-only' },
          })
        ).statusCode,
      ).toBe(503);
    } finally {
      await app.close();
    }
  });
});

it('scopes tool preferences to each authenticated account and fails closed on storage errors', async () => {
  const bundle = await makeApp();
  const baseUrl = await bundle.app.listen({ port: 0, host: '127.0.0.1' });
  try {
    const tokens: string[] = [];
    for (const suffix of ['one', 'two']) {
      await bundle.users.createUser({
        tenantId: 'tools-' + suffix,
        email: suffix + '@tools.test',
        passwordHash: 'h:password123',
        role: 'member',
      });
      tokens.push((await login(baseUrl, suffix + '@tools.test', 'password123')).token!);
    }
    const route = '/api/me/tool-preferences';
    expect((await authed(baseUrl, undefined, route)).status).toBe(401);
    expect(await (await authed(baseUrl, tokens[0], route)).json()).toEqual({ disabledTools: [] });
    const preferences = { disabledTools: ['browser', 'calendar', 'research'] };
    expect(
      (
        await authed(baseUrl, tokens[0], route, {
          method: 'PUT',
          body: JSON.stringify(preferences),
        })
      ).status,
    ).toBe(200);
    expect(await (await authed(baseUrl, tokens[0], route)).json()).toEqual(preferences);
    expect(await (await authed(baseUrl, tokens[1], route)).json()).toEqual({ disabledTools: [] });
    for (const body of [{ disabledTools: ['unknown'] }, { ...preferences, userId: 'other' }]) {
      expect(
        (await authed(baseUrl, tokens[0], route, { method: 'PUT', body: JSON.stringify(body) }))
          .status,
      ).toBe(400);
    }
    vi.spyOn(bundle.users, 'getToolPreferences').mockRejectedValueOnce(new Error('storage'));
    expect((await authed(baseUrl, tokens[0], route)).status).toBe(503);
  } finally {
    await bundle.app.close();
  }
});
