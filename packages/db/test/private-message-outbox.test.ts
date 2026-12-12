import { randomUUID, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { defaultCalendarPreferences, type PrivateMessageSender } from '@trinity-harness/contracts';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  createDb,
  createPool,
  PgPrivateMessageOutbox,
  PgSessionStore,
  privateMessageOutbox,
  personalWorkUpdates,
  personalCalendarPreferences,
  sessions,
  users,
} from '../src/index.js';

const url = process.env['DATABASE_URL'];
const pool = createPool(url ?? 'postgresql://invalid');
const db = createDb(pool);
const outbox = new PgPrivateMessageOutbox(db);
afterAll(async () => pool.end());

describe.skipIf(!url)('Private message outbox', () => {
  it.each(['text', 'document', 'missing'])('sends approved %s messages once', async (mode) => {
    const attach = mode !== 'text';
    const now = new Date();
    const at = now.toISOString();
    const eventId = () => randomUUID();
    const scope = {
      sessionId: eventId(),
      userId: eventId(),
      tenantId: eventId(),
      promptId: eventId(),
      callId: 'send-1',
    };
    const target = { ...scope, destination: randomUUID(), enrolledAt: at };
    const sendAt = new Date(now.getTime() + 60_000).toISOString();
    const message = {
      text: 'The report is ready.',
      sendAt,
      ...(attach ? { artifacts: ['report.md'] } : {}),
    };
    let contents = 'original version';
    const read = vi.fn(async () => {
      if (mode === 'missing') throw new Error('Document missing');
      return [{ filename: 'report.md', document: new Blob([contents]) }];
    });
    const outbox = new PgPrivateMessageOutbox(db, attach ? read : undefined);
    await db.insert(users).values({
      id: scope.userId,
      tenantId: scope.tenantId,
      email: `${scope.userId}@test.invalid`,
      passwordHash: 'x',
    });
    await db.insert(sessions).values({
      id: scope.sessionId,
      tenantId: scope.tenantId,
      userId: scope.userId,
      scope: 'personal',
      kind: 'work',
      sessionRole: 'task',
      workspaceUri: '/workspace',
      policy: 'workspace-write',
    });
    await outbox.advertise(target, 'telegram', now);
    const store = new PgSessionStore(db);
    const approvalId = eventId();
    await store.append(
      scope.sessionId,
      [
        {
          type: 'message/user',
          eventId: scope.promptId,
          at,
          surfaceOp: 'append',
          content: [{ kind: 'text', text: 'Send a message' }],
        },
        {
          type: 'tool/call',
          eventId: eventId(),
          at,
          callId: scope.callId,
          name: 'send_message',
          privateMessageDestination: target.destination,
          args: message,
        },
        {
          type: 'approval/requested',
          eventId: eventId(),
          at,
          approvalId,
          toolCallId: scope.callId,
          toolName: 'send_message',
          argsPreview: message.text,
        },
      ],
      { actor: scope.userId },
    );
    expect(await outbox.enqueue(scope, message)).toBeNull();
    await store.append(
      scope.sessionId,
      [
        {
          type: 'approval/resolved',
          eventId: eventId(),
          at,
          approvalId,
          decidedBy: scope.userId,
          outcome: 'allowed',
        },
      ],
      { actor: scope.userId },
    );
    expect(await outbox.enqueue(scope, { ...message, text: 'Different text' })).toBeNull();
    expect(await outbox.enqueue(scope, { ...message, artifacts: ['other.md'] })).toBeNull();
    await db
      .update(users)
      .set({ toolPreferences: { disabledTools: ['send_message'] } })
      .where(eq(users.id, scope.userId));
    expect(await outbox.enqueue(scope, message)).toBeNull();
    await db
      .update(users)
      .set({ toolPreferences: { disabledTools: [] } })
      .where(eq(users.id, scope.userId));
    const other = { ...target, destination: randomBytes(32).toString('hex') };
    expect(await outbox.destination(scope)).toEqual({
      destination: target.destination,
      channel: 'telegram',
      ...(attach ? { acceptsArtifacts: true } : {}),
    });
    await outbox.advertise(other, 'wechat', now);
    expect(await outbox.destination(scope)).toBeUndefined();
    await db.insert(personalCalendarPreferences).values({
      tenantId: scope.tenantId,
      userId: scope.userId,
      revision: 1,
      preferences: { ...defaultCalendarPreferences, privateMessageChannel: 'wechat' },
    });
    expect(await outbox.enqueue(scope, message)).toBeNull();
    await db
      .update(personalCalendarPreferences)
      .set({ preferences: { ...defaultCalendarPreferences, privateMessageChannel: 'telegram' } })
      .where(eq(personalCalendarPreferences.userId, scope.userId));
    const queued = await outbox.enqueue(scope, message);
    expect(queued).toMatchObject({ state: 'queued' });
    expect(await outbox.enqueue(scope, message)).toEqual(queued);
    const sender = vi.fn<PrivateMessageSender>(async () => ({
      status: 'unknown',
    }));
    const tickAt = new Date(sendAt);
    const signal = new AbortController().signal;
    await outbox.tick(target, sender, now, signal);
    expect(sender).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    contents = 'latest version';
    await Promise.all([
      outbox.tick(target, sender, tickAt, signal),
      outbox.tick(target, sender, tickAt, signal),
    ]);
    if (attach) {
      expect(read).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining(scope),
        ['report.md'],
        signal,
      );
      if (mode === 'missing') {
        expect(sender).not.toHaveBeenCalled();
      } else {
        expect(sender).toHaveBeenCalledExactlyOnceWith(message.text, signal, expect.any(Array));
        expect(await sender.mock.calls[0]?.[2]?.[0]?.document.text()).toBe('latest version');
      }
    } else {
      expect(sender).toHaveBeenCalledExactlyOnceWith(message.text, signal);
    }
    expect(
      await db
        .select()
        .from(privateMessageOutbox)
        .where(eq(privateMessageOutbox.id, queued!.deliveryId)),
    ).toMatchObject([
      {
        state: mode === 'missing' ? 'failed' : 'unknown',
        attempts: 1,
        text: mode === 'missing' ? message.text : null,
        artifacts: mode === 'missing' ? ['report.md'] : null,
      },
    ]);
  });

  it('keeps a deferred approval after the turn ends and atomically authorizes one delivery', async () => {
    const now = new Date();
    const at = now.toISOString();
    const scope = {
      sessionId: randomUUID(),
      userId: randomUUID(),
      tenantId: randomUUID(),
      promptId: randomUUID(),
      callId: 'defer-1',
    };
    const target = { ...scope, destination: randomBytes(32).toString('hex'), enrolledAt: at };
    const message = {
      text: 'The report is ready.',
      deferApproval: true as const,
    };
    await db.insert(users).values({
      id: scope.userId,
      tenantId: scope.tenantId,
      email: `${scope.userId}@test.invalid`,
      passwordHash: 'x',
    });
    await db.insert(sessions).values({
      id: scope.sessionId,
      tenantId: scope.tenantId,
      userId: scope.userId,
      title: 'Work',
      scope: 'personal',
      kind: 'work',
      sessionRole: 'task',
      workspaceUri: '/workspace',
      policy: 'workspace-write',
    });
    await outbox.advertise(target, 'wechat', now);
    const store = new PgSessionStore(db);
    await store.append(
      scope.sessionId,
      [
        {
          type: 'message/user',
          eventId: scope.promptId,
          at,
          surfaceOp: 'append',
          content: [{ kind: 'text', text: 'Request approval for later' }],
        },
        {
          type: 'tool/call',
          eventId: randomUUID(),
          at,
          callId: scope.callId,
          name: 'send_message',
          privateMessageDestination: target.destination,
          args: message,
        },
      ],
      { actor: scope.userId },
    );
    const pending = await outbox.enqueue(scope, message);
    expect(pending).toMatchObject({ state: 'awaiting_approval' });
    await store.append(
      scope.sessionId,
      [
        {
          type: 'turn/end',
          eventId: randomUUID(),
          at,
          promptId: scope.promptId,
          reason: 'completed',
        },
      ],
      { actor: scope.userId },
    );
    const [notice] = await db
      .select()
      .from(personalWorkUpdates)
      .where(eq(personalWorkUpdates.sessionId, scope.sessionId));
    expect(notice?.status).toBe('needs_approval');
    const sender = vi.fn(async () => ({ status: 'accepted' as const }));
    const signal = new AbortController().signal;
    const approvalAt = new Date(now.getTime() + 1000);
    await outbox.tick(target, sender, approvalAt, signal);
    expect(sender).not.toHaveBeenCalled();
    const restarted = new PgPrivateMessageOutbox(db);
    expect(
      await restarted.decideDeferred(
        { ...scope, userId: randomUUID() },
        pending!.deliveryId,
        'allowed',
        approvalAt,
      ),
    ).toBeNull();
    const results = await Promise.all([
      restarted.decideDeferred(scope, pending!.deliveryId, 'allowed', approvalAt),
      outbox.decideDeferred(scope, pending!.deliveryId, 'rejected', approvalAt),
    ]);
    expect(results.sort()).toEqual([false, true]);
    const [decision] = (await store.load(scope.sessionId)).filter(
      (event) => event.type === 'approval/resolved',
    );
    expect(decision).toMatchObject({ decidedBy: scope.userId, approvalId: pending!.deliveryId });
    await outbox.tick(target, sender, approvalAt, signal);
    expect(sender).toHaveBeenCalledTimes(decision?.outcome === 'allowed' ? 1 : 0);
  });
});
