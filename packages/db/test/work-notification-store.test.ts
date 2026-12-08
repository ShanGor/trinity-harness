import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { defaultCalendarPreferences } from '@trinity-harness/contracts';
import type { WorkNotificationDeliveryPort } from '@trinity-harness/contracts';
import {
  createDb,
  createPool,
  personalCalendarPreferences,
  personalWorkUpdates,
  privateMessageOutbox,
  PgSessionStore,
  PgWorkNotificationStore,
  PgWorkClarificationStore,
  PgSessionRuns,
  sessions,
  users,
  workNotificationDeliveries,
} from '../src/index.js';

const url = process.env['DATABASE_URL'];
const pool = createPool(url ?? 'postgresql://invalid');
const db = createDb(pool);
const now = new Date('2026-12-05T10:00:00.000Z');
const signal = new AbortController().signal;

async function fixture() {
  const destination = randomUUID();
  const tenantId = randomUUID();
  const userId = randomUUID();
  const sessionId = randomUUID();
  const noticeId = randomUUID();
  const target = { destination, tenantId, userId, enrolledAt: '2026-12-05T00:00:00.000Z' };
  await db
    .insert(users)
    .values({ id: userId, tenantId, email: `${userId}@test.invalid`, passwordHash: 'x' });
  await db.insert(sessions).values({
    id: sessionId,
    tenantId,
    userId,
    scope: 'personal',
    kind: 'work',
    workspaceUri: '/workspace',
    sessionRole: 'task',
  });
  await new PgSessionStore(db).append(sessionId, [
    { type: 'turn/end', eventId: noticeId, at: now.toISOString(), reason: 'completed' },
  ]);
  const deliver = vi.fn<WorkNotificationDeliveryPort['send']>().mockResolvedValue({
    status: 'accepted',
    receipt: '27',
  });
  const worker = new PgWorkNotificationStore(db);
  const tick = (at = now) => worker.tick(target, { send: deliver }, at, signal);
  const state = async () =>
    (
      await db
        .select()
        .from(workNotificationDeliveries)
        .where(eq(workNotificationDeliveries.noticeId, noticeId))
    )[0];
  return { noticeId, userId, tenantId, sessionId, deliver, target, tick, state };
}

afterAll(async () => pool.end());

describe.skipIf(!url)('PostgreSQL Work notification delivery', () => {
  it('ships one committed unread personal Work update across concurrent ticks', async () => {
    const f = await fixture();
    await Promise.all([f.tick(), f.tick()]);
    await f.tick();
    expect(f.deliver).toHaveBeenCalledExactlyOnceWith('completed', signal);
    expect(await f.state()).toMatchObject({ state: 'accepted', receipt: '27', attempts: 1 });
  });

  it.each([
    ['accepted', false, false],
    ['unknown', false, false],
    ['failed', true, false],
    ['accepted', false, true],
    ['unknown', false, true],
    ['failed', true, true],
  ] as const)(
    'waits for an immediate send and handles its %s result',
    async (result, notify, deliveryOnly) => {
      const f = await fixture();
      const destination = randomUUID();
      const id = randomUUID();
      // Build a second Work completion with a tool call preceding its terminal event.
      const promptId = randomUUID();
      const noticeId = randomUUID();
      const outcomeId = randomUUID();
      await new PgSessionStore(db).append(f.sessionId, [
        {
          type: 'message/user',
          eventId: promptId,
          at: now.toISOString(),
          surfaceOp: 'append',
          content: [{ kind: 'text', text: 'Send the report.' }],
        },
        {
          type: 'tool/call',
          eventId: randomUUID(),
          at: now.toISOString(),
          callId: 'send',
          name: 'send_message',
          privateMessageDestination: destination,
          args: { text: 'Report ready' },
        },
        ...(deliveryOnly
          ? [
              {
                type: 'task/outcome' as const,
                eventId: outcomeId,
                at: now.toISOString(),
                promptId,
                outcome: 'partial' as const,
                unresolved: ['Delivery pending'],
                deliveryOnly: true as const,
                deliveryIds: [id],
              },
              {
                type: 'task/completion' as const,
                eventId: randomUUID(),
                at: now.toISOString(),
                promptId,
                outcomeId,
                checksStatus: 'verified' as const,
                executionReason: 'completed' as const,
              },
            ]
          : []),
        {
          type: 'turn/end',
          eventId: noticeId,
          at: now.toISOString(),
          reason: 'completed',
          promptId,
        },
      ]);
      await db.insert(privateMessageOutbox).values({
        id,
        sessionId: f.sessionId,
        promptId,
        callId: 'send',
        tenantId: f.tenantId,
        userId: f.userId,
        destination,
        policy: 'workspace-write',
        state: 'queued',
        text: 'Report ready',
        createdAt: now.toISOString(),
        nextAt: now.toISOString(),
      });
      const worker = new PgWorkNotificationStore(db);
      const tick = (at: Date) =>
        worker.tick(
          { ...f.target, agentMessageDestination: destination },
          { send: f.deliver },
          at,
          signal,
        );
      await Promise.all([tick(now), tick(now)]);
      expect(f.deliver).not.toHaveBeenCalled();
      await db
        .update(privateMessageOutbox)
        .set({ state: result })
        .where(eq(privateMessageOutbox.id, id));
      await new PgSessionStore(db).append(f.sessionId, [
        {
          type: 'message/delivery',
          eventId: randomUUID(),
          at: now.toISOString(),
          delivery: { deliveryId: id, promptId, channel: 'telegram', kind: 'agent', state: result },
        },
      ]);
      if (deliveryOnly)
        expect(
          (
            await db
              .select()
              .from(personalWorkUpdates)
              .where(eq(personalWorkUpdates.noticeId, noticeId))
          )[0]?.status,
        ).toBe(result === 'accepted' ? 'completed' : 'partial');
      const later = new Date(+now + 31_000);
      await Promise.all([tick(later), tick(later)]);
      expect(f.deliver).toHaveBeenCalledTimes(notify ? 1 : 0);
      const [delivery] = await db
        .select()
        .from(workNotificationDeliveries)
        .where(eq(workNotificationDeliveries.noticeId, noticeId));
      expect(delivery?.state).toBe(notify ? 'accepted' : 'cancelled');
    },
  );

  it('admits one reply for the current owner and resumes from the durable queue after restart', async () => {
    const f = await fixture();
    await db
      .update(personalWorkUpdates)
      .set({ status: 'needs_input' })
      .where(eq(personalWorkUpdates.noticeId, f.noticeId));
    await db.update(sessions).set({ policy: 'read-only' }).where(eq(sessions.id, f.sessionId));
    await f.tick();
    const inbox = new PgWorkClarificationStore(db);
    const input = {
      externalId: '17',
      noticeId: f.noticeId,
      receivedAt: now.toISOString(),
      text: 'Choose A',
    };
    expect(await inbox.admit({ ...f.target, destination: randomUUID() }, input, now, signal)).toBe(
      false,
    );
    expect(await inbox.admit({ ...f.target, tenantId: randomUUID() }, input, now, signal)).toBe(
      false,
    );
    expect(await inbox.admit(f.target, input, new Date(now.getTime() + 86_400_001), signal)).toBe(
      false,
    );
    await db.update(users).set({ disabled: true }).where(eq(users.id, f.userId));
    expect(await inbox.admit(f.target, input, now, signal)).toBe(false);
    await db.update(users).set({ disabled: false }).where(eq(users.id, f.userId));
    const results = await Promise.all([
      inbox.admit(f.target, input, now, signal),
      inbox.admit(f.target, { ...input, externalId: '18' }, now, signal),
    ]);
    expect(results.sort()).toEqual([false, true]);
    await inbox.advance(f.target.destination, '', 'current');
    await inbox.advance(f.target.destination, '', 'stale');
    const restarted = new PgWorkClarificationStore(db);
    expect(await restarted.cursor(f.target.destination)).toBe('current');
    expect(await restarted.admit(f.target, input, now, signal)).toBe(false);
    const task = (await new PgSessionRuns(pool).pending()).find(
      ({ sessionId }) => sessionId === f.sessionId,
    );
    expect(task).toMatchObject({ actor: f.userId, tenantId: f.tenantId, prompt: 'Choose A' });
    const events = await new PgSessionStore(db).load(f.sessionId);
    expect(events.filter((event) => event.type === 'prompt/queued')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      type: 'prompt/queued',
      actor: f.userId,
      content: [{ kind: 'text', text: 'Choose A' }],
    });
  });

  it('records a second channel independently even when the provider supplies no receipt', async () => {
    const f = await fixture();
    await f.tick();
    const deliver = vi.fn<WorkNotificationDeliveryPort['send']>().mockResolvedValue({
      status: 'accepted',
    });
    const target = { ...f.target, destination: randomUUID() };
    const store = new PgWorkNotificationStore(db);
    await store.tick(target, { send: deliver }, now, signal);
    await store.tick(target, { send: deliver }, now, signal);
    expect(deliver).toHaveBeenCalledTimes(1);
    const [entry] = await db
      .select()
      .from(workNotificationDeliveries)
      .where(eq(workNotificationDeliveries.destination, target.destination));
    expect(entry).toMatchObject({ state: 'accepted', receipt: null, attempts: 1 });
    expect(f.deliver).toHaveBeenCalledTimes(1);
  });

  it('honors quiet hours and suppresses acknowledged notices before dispatch', async () => {
    const f = await fixture();
    await db.insert(personalCalendarPreferences).values({
      tenantId: f.tenantId,
      userId: f.userId,
      revision: 1,
      preferences: {
        ...defaultCalendarPreferences,
        timezone: 'UTC',
        quietHours: { startHour: 9, endHour: 11 },
        pushEnabled: false,
      },
    });
    await f.tick();
    expect(await f.state()).toMatchObject({
      state: 'queued',
      attempts: 0,
    });
    expect(new Date((await f.state())!.dueAt).toISOString()).toBe('2026-12-05T11:00:00.000Z');
    await db
      .update(personalWorkUpdates)
      .set({ readAt: now.toISOString() })
      .where(eq(personalWorkUpdates.noticeId, f.noticeId));
    await f.tick(new Date('2026-12-05T11:00:00.000Z'));
    expect(f.deliver).not.toHaveBeenCalled();
    expect(await f.state()).toMatchObject({ state: 'cancelled' });
  });

  it('retries a rate-limit refusal but fences disabled accounts before another request', async () => {
    const f = await fixture();
    f.deliver.mockResolvedValueOnce({ status: 'rate_limited', retryAfterSeconds: 60 });
    await f.tick();
    await f.tick();
    expect(f.deliver).toHaveBeenCalledTimes(1);
    await db.update(users).set({ disabled: true }).where(eq(users.id, f.userId));
    await f.tick(new Date('2026-12-05T10:01:00.000Z'));
    expect(f.deliver).toHaveBeenCalledTimes(1);
    expect(await f.state()).toMatchObject({ state: 'cancelled', attempts: 1 });
  });

  it('records an abandoned committed claim as unknown without sending again', async () => {
    const f = await fixture();
    await db.insert(workNotificationDeliveries).values({
      noticeId: f.noticeId,
      destination: f.target.destination,
      dueAt: now.toISOString(),
      state: 'dispatching',
    });
    await f.tick();
    expect(f.deliver).not.toHaveBeenCalled();
    expect(await f.state()).toMatchObject({ state: 'unknown' });
  });
});
