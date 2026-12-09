import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { Companion } from '@trinity-harness/companion';
import {
  createDb,
  createPool,
  PgCompanionStore,
  PgConversationIndex,
  PgMemoryStore,
  PgSessionMetaStore,
  PgSessionRuns,
  PgUserStore,
  PgSessionStore,
} from '@trinity-harness/db';
import {
  CoreAgentLoop,
  CoreToolRegistry,
  LocalBlobStore,
  noWorkspaceSandbox,
} from '@trinity-harness/core';
import { FakeLLM, textChunks } from '../../../packages/core/src/testing/fake-llm.js';
import type { Identity, SessionMeta } from '@trinity-harness/contracts';
import { buildServer } from '../src/server.js';
import { usersForIdentity } from './auth-fixture.js';

const url = process.env['DATABASE_URL'];
const pool = createPool(url ?? 'postgresql://invalid', { connectionTimeoutMillis: 2000 });
let reachable = false;
if (url) {
  try {
    await pool.query('select 1');
    reachable = true;
  } catch {
    reachable = false;
  }
}
afterAll(async () => {
  await pool.end();
});

describe.skipIf(!reachable)('companion isolation and unified creation', () => {
  it('keeps owner/space memory separate, recalls across sessions, and fences forgetting and replay', async () => {
    const db = createDb(pool);
    const metas = new PgSessionMetaStore(db);
    const sessions = new PgSessionStore(db);
    const memory = new PgCompanionStore(db);
    const companion = new Companion(memory, memory, sessions);
    const identity: Identity = { tenantId: randomUUID(), userId: randomUUID(), role: 'member' };
    const scope = { ...identity, space: 'default' };
    const professional = new PgMemoryStore(db);
    await professional.savePersona!(identity, {
      content: 'PROFESSIONAL_PRIVATE_FACT',
      expectedRevision: 0,
      operationId: randomUUID(),
    });
    const create = async (): Promise<SessionMeta> => {
      const meta: SessionMeta = {
        ...identity,
        id: randomUUID(),
        title: '',
        createdAt: new Date().toISOString(),
        profile: 'companion',
        kind: 'chat',
        sessionRole: 'side',
        scope: 'personal',
        workspaceMode: 'none',
        companionSpace: 'default',
        workspaceUri: null,
        profileSnapshot: await companion.profileSnapshot(scope),
      };
      await metas.create(meta);
      await sessions.append(meta.id, [
        { type: 'session/created', eventId: randomUUID(), at: meta.createdAt, ...meta },
      ]);
      return meta;
    };
    const first = await create();
    const promptId = randomUUID();
    const at = new Date().toISOString();
    await sessions.append(first.id, [
      {
        type: 'message/user',
        surfaceOp: 'append',
        eventId: promptId,
        at,
        content: [{ kind: 'text', text: '记住：我最喜欢三角龙' }],
      },
    ]);
    const receipt = await companion.select(first, promptId, '记住：我最喜欢三角龙');
    await companion.select(first, promptId, '记住：我最喜欢三角龙');
    expect(receipt.memories.map((item) => item.value)).toEqual(['我最喜欢三角龙']);
    expect((await memory.snapshot(scope)).revision).toBe(1);
    await sessions.append(first.id, [
      { type: 'memory/selection', eventId: randomUUID(), at, receipt },
      {
        type: 'message/assistant',
        surfaceOp: 'append',
        eventId: randomUUID(),
        at,
        phase: 'final',
        content: [{ kind: 'text', text: '我们可以继续昨天的恐龙故事。' }],
      },
      { type: 'turn/end', eventId: randomUUID(), at, promptId, reason: 'completed' },
    ]);
    expect((await memory.episodes(scope, '三角龙'))[0]?.promptId).toBe(promptId);
    expect(
      (await new PgConversationIndex(db).history(identity, { limit: 20, timezone: 'UTC' }))
        .episodes,
    ).toEqual([]);
    expect((await memory.snapshot({ ...scope, space: 'other-child' })).items).toEqual([]);
    expect(await memory.episodes({ ...scope, userId: randomUUID() })).toEqual([]);
    const second = await create();
    const next = randomUUID();
    await sessions.append(second.id, [
      {
        type: 'message/user',
        surfaceOp: 'append',
        eventId: next,
        at,
        content: [{ kind: 'text', text: '我喜欢什么恐龙？' }],
      },
    ]);
    const later = await companion.select(second, next, '我喜欢什么恐龙？');
    expect(JSON.stringify(later)).toContain('三角龙');
    expect(JSON.stringify(later)).not.toContain('PROFESSIONAL_PRIVATE_FACT');
    await companion.validate(second, later);
    const forget = {
      operationId: randomUUID(),
      expectedRevision: 1,
      operation: 'forget' as const,
      text: '我最喜欢三角龙',
    };
    await memory.change(scope, forget);
    await memory.change(scope, { ...forget, expectedRevision: 2 });
    expect((await memory.snapshot(scope)).items).toEqual([]);
    expect(await memory.episodes(scope, '三角龙')).toEqual([]);
    await expect(companion.validate(second, later)).rejects.toThrow('memory changed');
    expect((await professional.snapshot(identity)).persona?.content).toBe(
      'PROFESSIONAL_PRIVATE_FACT',
    );
    const afterForget = await companion.select(first, promptId, '记住：我最喜欢三角龙');
    expect(afterForget.memories).toEqual([]);
    expect(afterForget.dialogue).toEqual([]);
    expect(
      await pool
        .query('select count(*) from companion_memory_events where tenant_id=$1 and user_id=$2', [
          identity.tenantId,
          identity.userId,
        ])
        .then((result) => Number(result.rows[0].count)),
    ).toBe(2);
    // The forgetting request itself must not reintroduce its text through indexing or dialogue.
    const forgetPrompt = randomUUID();
    await sessions.append(second.id, [
      {
        type: 'message/user',
        surfaceOp: 'append',
        eventId: forgetPrompt,
        at,
        content: [{ kind: 'text', text: '忘记：故事秘密' }],
      },
    ]);
    const forgetReceipt = await companion.select(second, forgetPrompt, '忘记：故事秘密');
    await sessions.append(second.id, [
      { type: 'memory/selection', eventId: randomUUID(), at, receipt: forgetReceipt },
      {
        type: 'message/assistant',
        surfaceOp: 'append',
        eventId: randomUUID(),
        at,
        phase: 'final',
        content: [{ kind: 'text', text: '已忘记故事秘密。' }],
      },
      { type: 'turn/end', eventId: randomUUID(), at, promptId: forgetPrompt, reason: 'completed' },
    ]);
    expect(await memory.episodes(scope, '故事秘密')).toEqual([]);
    const after = randomUUID();
    await sessions.append(second.id, [
      {
        type: 'message/user',
        surfaceOp: 'append',
        eventId: after,
        at,
        content: [{ kind: 'text', text: '我们聊点别的吧' }],
      },
    ]);
    const fresh = await companion.select(second, after, '我们聊点别的吧');
    expect(JSON.stringify(fresh)).not.toContain('故事秘密');
    await memory.savePersona(scope, 'A remembered preference', 0);
    const beforePersonaRemoval = await companion.select(second, after, '我们聊点别的吧');
    await memory.savePersona(scope, '', 1);
    await expect(companion.validate(second, beforePersonaRemoval)).rejects.toThrow(
      'memory changed',
    );
    await memory.savePersona(scope, 'Clear this companion preference', 2);
    const beforeClear = await memory.snapshot(scope);
    const cleared = await memory.change(scope, {
      operationId: randomUUID(),
      expectedRevision: beforeClear.revision,
      operation: 'clear',
    });
    expect(cleared.persona?.content).toBe('');
    expect(cleared.items).toEqual([]);
    expect((await professional.snapshot(identity)).persona?.content).toBe(
      'PROFESSIONAL_PRIVATE_FACT',
    );
  });

  it('creates companion without a workspace, uploads blobs only, and dispatches its prompt snapshot', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'trinity-companion-'));
    const db = createDb(pool);
    const store = new PgSessionStore(db);
    const metas = new PgSessionMetaStore(db);
    const memory = new PgCompanionStore(db);
    const companion = new Companion(memory, memory, store);
    const identity: Identity = { tenantId: randomUUID(), userId: randomUUID(), role: 'member' };
    const workspaceSandbox = vi.fn(() => noWorkspaceSandbox);
    const llm = new FakeLLM(() => textChunks('你好，我们继续聊恐龙吧。'));
    const professionalSelect = vi.fn(async () => {
      throw new Error('Professional memory must not run');
    });
    const sessionRuns = new PgSessionRuns(pool);
    const app = await buildServer({
      store,
      workspaceRoot: root,
      companion,
      companionMemory: memory,
      sessionRuns: { run: sessionRuns.run.bind(sessionRuns) },
      workspaceSandbox,
      blobs: new LocalBlobStore(path.join(root, 'blobs')),
      createLoop: (sessionId, workspaceRoot) =>
        new CoreAgentLoop({
          store,
          tools: new CoreToolRegistry(noWorkspaceSandbox),
          llm,
          model: 'fake/model',
          workspaceRoot,
          companion,
          sessionMetas: metas,
          personalContext: { select: professionalSelect },
        }),
      auth: {
        metas,
        users: usersForIdentity(() => identity),
        tokens: { verify: async () => identity, issue: async () => 'token' },
        hasher: { hash: async () => '', verify: async () => false },
      },
    });
    const headers = { authorization: 'Bearer token' };
    try {
      const result = await app.inject({
        method: 'POST',
        url: '/api/sessions',
        headers,
        payload: { profile: 'companion', sessionRole: 'main', creationOperationId: randomUUID() },
      });
      expect(result.statusCode).toBe(201);
      const id = result.json<{ sessionId: string }>().sessionId;
      expect(await metas.get(id)).toMatchObject({
        profile: 'companion',
        workspaceMode: 'none',
        workspaceUri: null,
        sessionRole: 'main',
        kind: 'chat',
      });
      expect(await readdir(root)).not.toContain('sessions');
      const upload = await app.inject({
        method: 'POST',
        url: `/api/sessions/${id}/attachments?mime=text/plain&filename=notes.txt`,
        headers: { ...headers, 'content-type': 'application/octet-stream' },
        payload: Buffer.from('a story'),
      });
      expect(upload.statusCode).toBe(201);
      expect(workspaceSandbox).not.toHaveBeenCalled();
      expect(await readdir(root)).not.toContain('sessions');
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/sessions/${id}/workspace/directory`,
            headers,
          })
        ).statusCode,
      ).toBe(409);
      const response = await app.inject({
        method: 'POST',
        url: `/api/sessions/${id}/messages`,
        headers,
        payload: { text: '你好' },
      });
      expect(response.statusCode).toBe(202);
      await vi.waitFor(async () => expect((await store.load(id)).at(-1)?.type).toBe('turn/end'));
      expect(professionalSelect).not.toHaveBeenCalled();
      expect(llm.requests[0]?.system).toContain('AI companion');
      expect(llm.requests[0]?.system).toContain('stop roleplay');
      expect(
        (await store.load(id)).filter((event) => event.type === 'memory/selection')[0],
      ).toMatchObject({ receipt: { namespace: 'companion' } });
      for (const payload of [
        { profile: 'companion', workspace: { scope: 'personal' } },
        { profile: 'professional', workspaceMode: 'none' },
      ])
        expect(
          (await app.inject({ method: 'POST', url: '/api/sessions', headers, payload })).statusCode,
        ).toBe(400);
      const ordinary = await app.inject({
        method: 'POST',
        url: '/api/sessions',
        headers,
        payload: { kind: 'work' },
      });
      expect(ordinary.statusCode).toBe(201);
      expect(await metas.get(ordinary.json<{ sessionId: string }>().sessionId)).toMatchObject({
        kind: 'chat',
        profile: 'professional',
        sessionRole: 'side',
        workspaceMode: 'auto',
      });
    } finally {
      await app.close();
      await rm(root, { recursive: true, force: true });
    }
  });
  it('persists account mode across server instances and keeps one isolated Main per profile', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'trinity-account-mode-'));
    const db = createDb(pool);
    const users = new PgUserStore(db, { hash: async (text) => text, verify: async () => true });
    const tenantId = randomUUID();
    const owner = await users.createUser({
      tenantId,
      email: `${randomUUID()}@example.invalid`,
      passwordHash: 'test',
      role: 'member',
    });
    const peer = await users.createUser({
      tenantId,
      email: `${randomUUID()}@example.invalid`,
      passwordHash: 'test',
      role: 'member',
    });
    const store = new PgSessionStore(db);
    const metas = new PgSessionMetaStore(db);
    const memory = new PgCompanionStore(db);
    const companion = new Companion(memory, memory, store);
    const identity: Identity = { tenantId, userId: owner.id, role: 'member' };
    const build = () =>
      buildServer({
        workspaceRoot: root,
        store,
        companion,
        companionMemory: memory,
        blobs: new LocalBlobStore(path.join(root, 'blobs')),
        auth: {
          metas,
          users,
          tokens: { verify: async () => identity, issue: async () => 'token' },
          hasher: { hash: async (text) => text, verify: async () => true },
        },
      });
    let app = await build();
    const headers = { authorization: 'Bearer token' };
    const preference = '/api/me/conversation-preferences';
    try {
      expect((await app.inject({ url: preference, headers })).json()).toEqual({
        profile: 'professional',
      });
      expect(
        (
          await app.inject({
            method: 'PUT',
            url: preference,
            headers,
            payload: { profile: 'invalid' },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (await app.inject({ method: 'PUT', url: preference, payload: { profile: 'companion' } }))
          .statusCode,
      ).toBe(401);
      expect(
        (
          await app.inject({
            method: 'PUT',
            url: preference,
            headers,
            payload: { profile: 'companion' },
          })
        ).json(),
      ).toEqual({ profile: 'companion' });
      await app.close();
      app = await build();
      expect((await app.inject({ url: preference, headers })).json()).toEqual({
        profile: 'companion',
      });
      expect(await users.getConversationPreferences(tenantId, peer.id)).toEqual({
        profile: 'professional',
      });
      expect(
        await users.setConversationPreferences(randomUUID(), owner.id, { profile: 'professional' }),
      ).toBe(false);
      await expect(users.getConversationPreferences(randomUUID(), owner.id)).rejects.toThrow();
      const create = (profile?: 'professional' | 'companion') =>
        app.inject({
          method: 'POST',
          url: '/api/sessions',
          headers,
          payload: { sessionRole: 'main', profile, creationOperationId: randomUUID() },
        });
      const results = await Promise.all([create(), create()]);
      expect(results.map((result) => result.statusCode)).toEqual([201, 201]);
      const companionId = results[0]!.json<{ sessionId: string }>().sessionId;
      expect(results[1]!.json().sessionId).toBe(companionId);
      expect(await metas.getMain(tenantId, owner.id, 'companion')).toMatchObject({
        id: companionId,
        profile: 'companion',
        workspaceUri: null,
      });
      expect(
        (await store.load(companionId)).filter((event) => event.type === 'session/created'),
      ).toHaveLength(1);
      expect((await app.inject({ url: '/api/main-chat', headers })).json()).toEqual({
        sessionId: companionId,
      });
      const professionalId = (await create('professional')).json<{ sessionId: string }>().sessionId;
      expect(professionalId).not.toBe(companionId);
      // Shared-browser callers still anchor at the professional Main.
      expect((await metas.getMain(tenantId, owner.id))?.id).toBe(professionalId);
      expect(
        (await app.inject({ url: '/api/main-chat?profile=professional', headers })).json(),
      ).toEqual({ sessionId: professionalId });
      expect(
        (
          await app.inject({
            method: 'PUT',
            url: preference,
            headers,
            payload: { profile: 'professional' },
          })
        ).statusCode,
      ).toBe(200);
      expect((await create()).json().sessionId).toBe(professionalId);
      expect(await metas.get(companionId)).toMatchObject({
        profile: 'companion',
        workspaceUri: null,
      });
      expect(
        (await app.inject({ method: 'DELETE', url: `/api/sessions/${companionId}`, headers }))
          .statusCode,
      ).toBe(409);
    } finally {
      await app.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
