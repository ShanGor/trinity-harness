import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { parsePermissionPolicy } from '@trinity-harness/contracts';
import {
  createDb,
  createPool,
  PgDeferredToolApprovalStore,
  PgSessionStore,
  sessions,
  users,
} from '../src/index.js';

const url = process.env['DATABASE_URL'];
const pool = createPool(url ?? 'postgresql://invalid');
const db = createDb(pool);
afterAll(async () => pool.end());

describe.skipIf(!url)('durable tool approvals', () => {
  it('replays a single owner decision after restart and permits at most one dispatch claim', async () => {
    const sessionId = randomUUID();
    const userId = randomUUID();
    const tenantId = randomUUID();
    const promptId = randomUUID();
    const id = randomUUID();
    const now = new Date();
    const at = now.toISOString();
    await db
      .insert(users)
      .values({ id: userId, tenantId, email: `${userId}@test.invalid`, passwordHash: 'x' });
    await db.insert(sessions).values({
      id: sessionId,
      userId,
      tenantId,
      kind: 'work',
      sessionRole: 'task',
      workspaceUri: '/workspace',
    });
    const events = new PgSessionStore(db);
    await events.append(
      sessionId,
      [
        {
          type: 'message/user',
          eventId: promptId,
          at,
          surfaceOp: 'append',
          content: [{ kind: 'text', text: 'Write report' }],
        },
        {
          type: 'tool/call',
          eventId: randomUUID(),
          at,
          name: 'write_file',
          callId: 'file',
          args: {},
        },
      ],
      { actor: userId },
    );
    const scope = { sessionId, tenantId, userId };
    const policy = parsePermissionPolicy('workspace-write');
    const service = new PgDeferredToolApprovalStore(db);
    expect(
      await service.suspend({
        ...scope,
        id,
        actor: userId,
        promptId,
        promptSeq: 1,
        cancellationSeq: 1,
        callSeq: 2,
        callId: 'file',
        toolName: 'write_file',
        policy,
        effectivePolicy: policy,
        evidence: '0'.repeat(64),
        at,
        expiresAt: new Date(now.getTime() + 60_000).toISOString(),
        argsPreview: 'Write report',
      }),
    ).toBe(true);
    expect((await service.ready()).some((task) => task.sessionId === sessionId)).toBe(false);
    expect(await service.decide({ ...scope, userId: randomUUID() }, id, 'allowed', now)).toBe(
      false,
    );
    const restarted = new PgDeferredToolApprovalStore(db);
    expect(await restarted.decide(scope, id, 'allowed', now)).toBe(true);
    expect(await service.decide(scope, id, 'rejected', now)).toBe(false);
    expect((await restarted.ready()).find((task) => task.sessionId === sessionId)).toMatchObject({
      approvalResumeId: id,
      promptSeq: 1,
    });
    expect((await Promise.all([service.claim(id, now), restarted.claim(id, now)])).sort()).toEqual([
      false,
      true,
    ]);
    expect(await restarted.current(sessionId, promptId)).toMatchObject({ state: 'dispatching' });
    await events.append(sessionId, [
      { type: 'turn/end', eventId: randomUUID(), at, reason: 'error', promptId },
    ]);
    expect((await service.ready()).some((task) => task.sessionId === sessionId)).toBe(false);
  });
});
