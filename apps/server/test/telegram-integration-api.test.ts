import { createHash, randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import type { TelegramIntegrationStore } from '@trinity-harness/contracts';
import { describe, expect, it, vi } from 'vitest';
import { registerTelegramIntegration } from '../src/telegram-integration-api.js';

describe('Telegram integration API', () => {
  it('authenticates and stores a sealed token with a one-use pairing hash', async () => {
    const app = Fastify();
    const owner = { tenantId: randomUUID(), userId: randomUUID(), role: 'member' } as const;
    app.addHook('onRequest', async (req) => {
      if (req.headers.authorization === 'Bearer owner') req.identity = owner;
    });
    const store: TelegramIntegrationStore = {
      get: vi.fn().mockResolvedValue({ status: 'disconnected' }),
      begin: vi.fn().mockResolvedValue(true),
      configure: vi.fn().mockResolvedValue(true),
      disconnect: vi.fn(),
      connectionIds: vi.fn(),
      withConnection: vi.fn(),
    };
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ ok: true, result: { id: 12345, is_bot: true, username: 'fixture_bot' } }),
      )
      .mockResolvedValueOnce(Response.json({ ok: true, result: { url: '' } }));
    const seal = vi.fn().mockResolvedValue('sealed');
    registerTelegramIntegration(app, { store, credentials: { seal, open: vi.fn() }, request });
    const url = '/api/me/integrations/telegram';
    const token = `12345:${'x'.repeat(40)}`;
    try {
      const unauthorized = await app.inject({ method: 'POST', url, payload: { token } });
      expect(unauthorized.statusCode).toBe(401);
      expect(request).not.toHaveBeenCalled();
      const response = await app.inject({
        method: 'POST',
        url,
        payload: { token },
        headers: { authorization: 'Bearer owner' },
      });
      expect(response.statusCode).toBe(201);
      expect(response.body).not.toContain(token);
      expect(response.headers['cache-control']).toBe('no-store');
      const result = response.json<{ code: string }>();
      expect(seal).toHaveBeenCalledWith(
        owner.tenantId,
        `telegram:${owner.userId}`,
        expect.any(String),
        token,
      );
      expect(store.begin).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: owner.tenantId,
          userId: owner.userId,
          botId: '12345',
          sealedToken: 'sealed',
          pairingHash: createHash('sha256').update(result.code).digest('hex'),
        }),
      );
      const invalidPrefs = await app.inject({
        method: 'PUT',
        url,
        payload: {
          notifications: false,
          receiveReplies: true,
          allowAgentMessages: false,
        },
        headers: { authorization: 'Bearer owner' },
      });
      expect(invalidPrefs.statusCode).toBe(400);
      expect(store.configure).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
