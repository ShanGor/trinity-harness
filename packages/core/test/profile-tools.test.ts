import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  CoreToolRegistry,
  MemorySessionStore,
  noWorkspaceSandbox,
  ProfileToolRegistry,
  sessionWorkspaceRoot,
} from '../src/index.js';
import type { ToolCall, ToolContextInput } from '@trinity-harness/contracts';

it('removes forbidden schemas and rejects direct calls before preparation or dispatch', async () => {
  const registry = new CoreToolRegistry(noWorkspaceSandbox);
  const execute = vi.fn(async () => ({ isError: false, value: {} }));
  registry.register({ name: 'bash', description: '', parameters: z.object({}), execute });
  const store = new MemorySessionStore();
  const projected = new ProfileToolRegistry(registry, store, {
    tools: ['recall'],
    browserOperations: [],
    search: 1,
    fetch: 1,
  });
  expect(projected.schemas()).toEqual([]);
  const call = { id: 'bad', name: 'bash', args: {} };
  const ctx = { sessionId: randomUUID(), workspaceRoot: '' };
  expect(await projected.assess(call, ctx)).toMatchObject({ decision: 'unavailable' });
  expect(await projected.execute(call, ctx)).toMatchObject({ isError: true });
  expect(execute).not.toHaveBeenCalled();
});

it('enforces durable per-turn search/fetch limits before provider reservation, including restart', async () => {
  const store = new MemorySessionStore();
  const sessionId = randomUUID();
  const promptId = randomUUID();
  const at = new Date().toISOString();
  await store.append(sessionId, [
    {
      type: 'message/user',
      surfaceOp: 'append',
      eventId: promptId,
      at,
      content: [{ kind: 'text', text: 'What is new?' }],
    },
  ]);
  const registry = new CoreToolRegistry(noWorkspaceSandbox);
  const prepare = vi.fn(async () => ({
    effect: { kind: 'read' as const, scope: 'reference' as const, evidence: 'none' as const },
  }));
  const execute = vi.fn(async () => ({ isError: false, value: {} }));
  registry.register({
    name: 'browser',
    description: '',
    parameters: z.discriminatedUnion('operation', [
      z.object({ operation: z.literal('web_search'), query: z.string() }),
      z.object({ operation: z.literal('web_fetch'), url: z.string() }),
      z.object({ operation: z.literal('navigate'), url: z.string() }),
    ]),
    prepare,
    execute,
  });
  const capabilities = {
    tools: ['browser'],
    browserOperations: ['web_search', 'web_fetch'],
    search: 1,
    fetch: 1,
  };
  let projected = new ProfileToolRegistry(registry, store, capabilities);
  expect(JSON.stringify(projected.schemas())).not.toContain('navigate');
  const ctx: ToolContextInput = { sessionId, userPromptId: promptId, workspaceRoot: '' };
  const search: ToolCall = {
    id: 'search1',
    name: 'browser',
    args: { operation: 'web_search', query: 'news' },
  };
  await projected.prepare(search, ctx);
  await store.append(sessionId, [
    {
      type: 'tool/call',
      eventId: randomUUID(),
      at,
      callId: search.id,
      name: search.name,
      args: search.args,
    },
  ]);
  expect(await projected.execute(search, ctx)).toMatchObject({ isError: false });
  projected = new ProfileToolRegistry(registry, store, capabilities);
  expect(await projected.prepare({ ...search, id: 'search2' }, ctx)).toMatchObject({
    webResearch: { result: { isError: true } },
  });
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(await projected.execute({ ...search, id: 'search2' }, ctx)).toMatchObject({
    isError: true,
  });
  const fetch = {
    id: 'fetch1',
    name: 'browser',
    args: { operation: 'web_fetch', url: 'https://example.com' },
  };
  await projected.prepare(fetch, ctx);
  await store.append(sessionId, [
    {
      type: 'tool/call',
      eventId: randomUUID(),
      at,
      callId: fetch.id,
      name: fetch.name,
      args: fetch.args,
    },
  ]);
  expect(await projected.prepare({ ...fetch, id: 'fetch2' }, ctx)).toMatchObject({
    webResearch: { result: { isError: true } },
  });
  expect(
    await projected.execute(
      { ...fetch, id: 'nav', args: { operation: 'navigate', url: 'https://example.com' } },
      ctx,
    ),
  ).toMatchObject({ isError: true });
  const next = randomUUID();
  await store.append(sessionId, [
    {
      type: 'message/user',
      surfaceOp: 'append',
      eventId: next,
      at,
      content: [{ kind: 'text', text: 'Next question' }],
    },
  ]);
  await projected.prepare({ ...search, id: 'search3' }, { ...ctx, userPromptId: next });
  expect(prepare).toHaveBeenCalledTimes(3);
  expect(execute).toHaveBeenCalledTimes(1);
});

it('never creates a workspace for companion and supports selected professional directories', async () => {
  const meta = {
    id: randomUUID(),
    tenantId: randomUUID(),
    userId: randomUUID(),
    title: '',
    createdAt: new Date().toISOString(),
    profile: 'companion' as const,
    workspaceMode: 'none' as const,
    workspaceUri: null,
  };
  expect(await sessionWorkspaceRoot(meta, '/nonexistent-profile-test')).toBe('');
  expect(
    await sessionWorkspaceRoot(
      { ...meta, profile: 'professional', workspaceMode: 'selected', workspaceUri: '/project' },
      '/other',
    ),
  ).toBe('/project');
  await expect(noWorkspaceSandbox.exec('true')).rejects.toThrow('no workspace');
});
