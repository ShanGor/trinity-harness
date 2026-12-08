import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { registerMessagingApi } from '../src/messaging-api.js';

it('requires authenticated ownership before admission and rejects arbitrary content, recipients and stale decisions', async () => {
  const app = Fastify();
  const owner = { sessionId: randomUUID(), userId: randomUUID(), tenantId: randomUUID() };
  const send = vi.fn().mockResolvedValue(null);
  const decide = vi.fn().mockResolvedValue(false);
  const preview = vi.fn().mockResolvedValue(null);
  registerMessagingApi(app, {
    manual: {
      preview,
      send,
      deliveries: vi.fn().mockResolvedValue([]),
      retry: vi.fn().mockResolvedValue(false),
    },
    capabilities: { requests: vi.fn().mockResolvedValue([]), decide, taskPolicy: vi.fn() },
    authorize: async (req, reply) => {
      if (req.headers.authorization !== 'owner') {
        await reply.code(403).send({ error: 'No access' });
        return null;
      }
      return owner;
    },
  });
  const url = `/api/sessions/${owner.sessionId}`;
  const source = { promptId: randomUUID(), role: 'assistant' };
  try {
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${url}/im`,
          payload: { operationId: randomUUID(), source, destination: randomUUID() },
        })
      ).statusCode,
    ).toBe(403);
    expect(send).not.toHaveBeenCalled();
    for (const extra of [
      { text: 'arbitrary content' },
      { artifacts: ['/etc/shadow'] },
      { recipient: 'other-user' },
    ]) {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `${url}/im`,
            headers: { authorization: 'owner' },
            payload: { operationId: randomUUID(), source, destination: randomUUID(), ...extra },
          })
        ).statusCode,
      ).toBe(400);
    }
    expect(send).not.toHaveBeenCalled();
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `${url}/im/preview?promptId=${source.promptId}&role=assistant`,
          headers: { authorization: 'owner' },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${url}/capabilities`,
          headers: { authorization: 'owner' },
          payload: {
            requestId: randomUUID(),
            revision: 'stale',
            decision: 'enable',
            scope: 'task',
          },
        })
      ).statusCode,
    ).toBe(409);
    expect(decide).toHaveBeenCalledWith(owner, expect.objectContaining({ revision: 'stale' }));
  } finally {
    await app.close();
  }
});
