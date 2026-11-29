import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { SessionMeta } from '@trinity-harness/contracts';
import { PersonalBrowserSessionScope } from '../src/index.js';

function setup() {
  const main: SessionMeta = {
    id: randomUUID(),
    tenantId: randomUUID(),
    userId: randomUUID(),
    title: 'Main',
    workspaceUri: '/workspace/main',
    scope: 'personal',
    kind: 'chat',
    sessionRole: 'main',
    createdAt: '2026-10-26T00:00:00Z',
  };
  const side: SessionMeta = { ...main, id: randomUUID(), sessionRole: 'side' };
  const get = vi.fn(async (id: string): Promise<SessionMeta | null> =>
    id === main.id ? main : id === side.id ? side : null,
  );
  const getMain = vi.fn(async (): Promise<SessionMeta | null> => main);
  const scope = new PersonalBrowserSessionScope({ get, getMain });
  return { main, side, get, getMain, scope };
}

it('anchors Main, side chats and personal Work to the same owner Main session', async () => {
  const f = setup();
  expect(await f.scope.resolve(f.main.id)).toBe(f.main.id);
  expect(await f.scope.resolve(f.side.id)).toBe(f.main.id);
  f.side.kind = 'work';
  f.side.sessionRole = 'task';
  expect(await f.scope.resolve(f.side.id)).toBe(f.main.id);
  expect(f.getMain).toHaveBeenCalledWith(f.main.tenantId, f.main.userId);
});

it.each(['closed', 'team', 'legacy', 'missing'] as const)(
  'denies a %s source without acquiring another browser',
  async (reason) => {
    const f = setup();
    if (reason === 'closed') f.side.closedAt = '2026-10-26T00:01:00Z';
    if (reason === 'team') f.side.scope = 'team';
    if (reason === 'legacy') delete f.side.kind;
    expect(await f.scope.resolve(reason === 'missing' ? randomUUID() : f.side.id)).toBeNull();
    expect(f.getMain).not.toHaveBeenCalled();
  },
);

it.each(['other user', 'other tenant', 'closed', 'team', 'side', 'work', 'missing'] as const)(
  'fails closed on a %s Main mapping',
  async (reason) => {
    const f = setup();
    const changed = { ...f.main };
    if (reason === 'other user') changed.userId = randomUUID();
    if (reason === 'other tenant') changed.tenantId = randomUUID();
    if (reason === 'closed') changed.closedAt = '2026-10-26T00:01:00Z';
    if (reason === 'team') changed.scope = 'team';
    if (reason === 'side') changed.sessionRole = 'side';
    if (reason === 'work') changed.kind = 'work';
    f.getMain.mockResolvedValueOnce(reason === 'missing' ? null : changed);
    expect(await f.scope.resolve(f.side.id)).toBeNull();
  },
);

it('does not cache ownership and propagates cancellation and lookup failure', async () => {
  const f = setup();
  expect(await f.scope.resolve(f.side.id)).toBe(f.main.id);
  f.side.closedAt = '2026-10-26T00:01:00Z';
  expect(await f.scope.resolve(f.side.id)).toBeNull();
  f.get.mockRejectedValueOnce(new Error('metadata unavailable'));
  await expect(f.scope.resolve(f.main.id)).rejects.toThrow('metadata unavailable');
  await expect(f.scope.resolve(f.main.id, AbortSignal.abort())).rejects.toThrow();
});

it('authorizes guest browsers by each personal session owner rather than the local admin', async () => {
  const { authorizeGuestBrowserSession } = await import('../src/index.js');
  const f = setup();
  const owner = {
    id: f.side.userId,
    tenantId: f.side.tenantId,
    email: 'member@example.com',
    role: 'member' as const,
    createdAt: f.side.createdAt,
  };
  const findById = vi.fn(async () => owner);
  for (const session of [f.main, f.side, { ...f.side, kind: 'work' as const }]) {
    f.get.mockResolvedValueOnce(session);
    expect(await authorizeGuestBrowserSession(session.id, { get: f.get }, { findById })).toBe(true);
  }
  expect(findById).toHaveBeenCalledWith(owner.id);
});

it.each([
  'missing session',
  'closed',
  'team',
  'legacy',
  'no workspace',
  'missing user',
  'other tenant',
  'other user',
  'disabled',
  'viewer',
] as const)('denies guest browser access for %s', async (reason) => {
  const { authorizeGuestBrowserSession } = await import('../src/index.js');
  const f = setup();
  const owner = {
    id: f.side.userId,
    tenantId: f.side.tenantId,
    email: 'member@example.com',
    role: reason === 'viewer' ? ('viewer' as const) : ('member' as const),
    disabled: reason === 'disabled',
    createdAt: f.side.createdAt,
  };
  if (reason === 'missing session') f.get.mockResolvedValueOnce(null);
  if (reason === 'closed') f.side.closedAt = f.side.createdAt;
  if (reason === 'team') f.side.scope = 'team';
  if (reason === 'legacy') delete f.side.kind;
  if (reason === 'no workspace') f.side.workspaceUri = null;
  if (reason === 'other tenant') owner.tenantId = randomUUID();
  if (reason === 'other user') owner.id = randomUUID();
  const findById = vi.fn(async () => (reason === 'missing user' ? null : owner));
  expect(await authorizeGuestBrowserSession(f.side.id, { get: f.get }, { findById })).toBe(false);
});

it('propagates guest browser authorization failures and cancellation', async () => {
  const { authorizeGuestBrowserSession } = await import('../src/index.js');
  const f = setup();
  const users = { findById: vi.fn(async () => null) };
  await expect(
    authorizeGuestBrowserSession(f.side.id, { get: f.get }, users, AbortSignal.abort()),
  ).rejects.toThrow();
  expect(f.get).not.toHaveBeenCalled();
  f.get.mockRejectedValueOnce(new Error('metadata unavailable'));
  await expect(authorizeGuestBrowserSession(f.side.id, { get: f.get }, users)).rejects.toThrow(
    'metadata unavailable',
  );
  users.findById.mockRejectedValueOnce(new Error('identity unavailable'));
  await expect(authorizeGuestBrowserSession(f.side.id, { get: f.get }, users)).rejects.toThrow(
    'identity unavailable',
  );
});
