import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  LlmCredentialPort,
  TelegramIntegrationStore,
  TelegramOwner,
} from '@trinity-harness/contracts';
import {
  telegramBotNameSchema,
  telegramPreferencesSchema,
  telegramTokenSchema,
} from '@trinity-harness/shared';

export interface TelegramIntegrationDependencies {
  store: TelegramIntegrationStore;
  credentials: LlmCredentialPort;
  request?: typeof fetch;
  publicResearchAvailable?: (owner: TelegramOwner) => Promise<boolean>;
}

const botSchema = z.object({
  ok: z.literal(true),
  result: z.object({
    id: z.number().int().positive(),
    is_bot: z.literal(true),
    username: telegramBotNameSchema,
  }),
});
const webhookSchema = z.object({ ok: z.literal(true), result: z.object({ url: z.string() }) });

async function inspectBot(
  token: string,
  method: 'getMe' | 'getWebhookInfo',
  request: typeof fetch,
): Promise<unknown> {
  const response = await request(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  try {
    if (!response.ok) {
      await reader.cancel();
      return undefined;
    }
    const decoder = new TextDecoder();
    let bytes = 0;
    let body = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 16_384) {
        await reader.cancel();
        return undefined;
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode()) as unknown;
  } finally {
    reader.releaseLock();
  }
}

export function registerTelegramIntegration(
  app: FastifyInstance,
  deps?: TelegramIntegrationDependencies,
): void {
  const path = '/api/me/integrations/telegram';
  app.get(path, async (req, reply) => {
    if (!req.identity) return reply.code(401).send({ error: 'Authentication required.' });
    if (!deps)
      return reply
        .code(503)
        .send({ error: 'Telegram integration is unavailable on this deployment.' });
    const settings = await deps.store.get(req.identity, new Date());
    if (settings.status !== 'connected')
      return reply.header('cache-control', 'no-store').send(settings);
    const publicResearchAvailable = await deps
      .publicResearchAvailable?.(req.identity)
      .catch(() => false);
    return reply.header('cache-control', 'no-store').send({ ...settings, publicResearchAvailable });
  });
  app.post(path, { bodyLimit: 1024 }, async (req, reply) => {
    if (!req.identity) return reply.code(401).send({ error: 'Authentication required.' });
    if (req.identity.role === 'viewer') return reply.code(403).send({ error: 'Read-only role.' });
    if (!deps)
      return reply
        .code(503)
        .send({ error: 'Telegram integration is unavailable on this deployment.' });
    const token = z.object({ token: telegramTokenSchema }).strict().safeParse(req.body);
    if (!token.success) return reply.code(400).send({ error: 'Enter a valid Telegram bot token.' });
    const owner = { tenantId: req.identity.tenantId, userId: req.identity.userId };
    if ((await deps.store.get(owner, new Date())).status !== 'disconnected') {
      return reply.code(409).send({ error: 'Disconnect your current Telegram connection first.' });
    }
    const id = randomUUID();
    let sealedToken: string;
    try {
      sealedToken = await deps.credentials.seal(
        owner.tenantId,
        `telegram:${owner.userId}`,
        id,
        token.data.token,
      );
    } catch {
      return reply.code(503).send({ error: 'Telegram credential storage is unavailable.' });
    }
    const request = deps.request ?? fetch;
    let phase: 'getMe' | 'getWebhookInfo' | 'savePairing' = 'getMe';
    try {
      const bot = botSchema.safeParse(await inspectBot(token.data.token, 'getMe', request));
      if (!bot.success || String(bot.data.result.id) !== token.data.token.split(':')[0]) {
        return reply.code(400).send({ error: 'Telegram could not verify this bot token.' });
      }
      phase = 'getWebhookInfo';
      const webhook = webhookSchema.safeParse(
        await inspectBot(token.data.token, 'getWebhookInfo', request),
      );
      if (!webhook.success)
        return reply.code(502).send({ error: 'Telegram bot status is unavailable.' });
      if (webhook.data.result.url)
        return reply.code(409).send({ error: 'Use a dedicated bot without a webhook.' });
      const code = randomBytes(24).toString('base64url');
      const expiresAt = new Date(Date.now() + 10 * 60_000);
      const botName = bot.data.result.username;
      phase = 'savePairing';
      const saved = await deps.store.begin({
        ...owner,
        id,
        sealedToken,
        expiresAt,
        botName,
        botId: String(bot.data.result.id),
        pairingHash: createHash('sha256').update(code).digest('hex'),
      });
      if (!saved)
        return reply
          .code(409)
          .send({ error: 'This account or bot already has a Telegram connection.' });
      return reply
        .header('cache-control', 'no-store')
        .code(201)
        .send({ code, expiresAt: expiresAt.toISOString(), botName });
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined;
      const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
      const reason =
        error instanceof Error && error.name === 'TimeoutError'
          ? 'timeout'
          : [
                'ETIMEDOUT',
                'ECONNREFUSED',
                'ECONNRESET',
                'ENOTFOUND',
                'EAI_AGAIN',
                'UND_ERR_CONNECT_TIMEOUT',
              ].includes(String(code))
            ? String(code)
            : 'unexpected';
      // Fetch errors can contain token-bearing URLs. Log only fixed labels.
      req.log.warn({ phase, reason }, 'Telegram setup failed');
      return phase === 'savePairing'
        ? reply.code(503).send({ error: 'Trinity could not save the Telegram pairing. Try again.' })
        : reply
            .code(502)
            .send({ error: 'Trinity could not reach Telegram to verify the bot. Try again.' });
    }
  });
  app.put(path, { bodyLimit: 1024 }, async (req, reply) => {
    if (!req.identity) return reply.code(401).send({ error: 'Authentication required.' });
    if (req.identity.role === 'viewer') return reply.code(403).send({ error: 'Read-only role.' });
    if (!deps)
      return reply
        .code(503)
        .send({ error: 'Telegram integration is unavailable on this deployment.' });
    const settings = telegramPreferencesSchema.safeParse(req.body);
    if (!settings.success) return reply.code(400).send({ error: 'Invalid Telegram preferences.' });
    if (!(await deps.store.configure(req.identity, settings.data))) {
      return reply.code(409).send({ error: 'Pair a Telegram chat first.' });
    }
    return reply.code(204).send();
  });
  app.delete(path, async (req, reply) => {
    if (!req.identity) return reply.code(401).send({ error: 'Authentication required.' });
    if (req.identity.role === 'viewer') return reply.code(403).send({ error: 'Read-only role.' });
    if (!deps)
      return reply
        .code(503)
        .send({ error: 'Telegram integration is unavailable on this deployment.' });
    await deps.store.disconnect(req.identity);
    return reply.code(204).send();
  });
}
