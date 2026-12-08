import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  capabilityDecisionSchema,
  manualSendSchema,
  messageSourceSchema,
  type CapabilityChangePort,
  type ManualMessagePort,
  type MessagingOwner,
} from '@trinity-harness/contracts';

export function registerMessagingApi(
  app: FastifyInstance,
  deps: {
    manual?: ManualMessagePort | undefined;
    capabilities?: CapabilityChangePort | undefined;
    authorize: (request: FastifyRequest, reply: FastifyReply) => Promise<MessagingOwner | null>;
  },
): void {
  const root = '/api/sessions/:sessionId';
  app.get(`${root}/im/preview`, async (req, reply) => {
    const owner = await deps.authorize(req, reply);
    if (!owner) return;
    if (!deps.manual)
      return reply.code(503).send({ error: 'IM delivery is unavailable on this deployment.' });
    const source = messageSourceSchema.safeParse(req.query);
    if (!source.success) return reply.code(400).send({ error: 'Invalid message reference.' });
    const preview = await deps.manual.preview(owner, source.data);
    return (
      preview ??
      reply.code(409).send({
        error:
          'This message is unavailable, unfinished, removed, or contains unsupported attachments.',
      })
    );
  });
  app.post(`${root}/im`, { bodyLimit: 2048 }, async (req, reply) => {
    const owner = await deps.authorize(req, reply);
    if (!owner) return;
    if (!deps.manual)
      return reply.code(503).send({ error: 'IM delivery is unavailable on this deployment.' });
    const input = manualSendSchema.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: 'Invalid send operation.' });
    const result = await deps.manual.send(owner, input.data);
    return result
      ? reply.code(202).send(result)
      : reply.code(409).send({
          error: 'Message or destination changed. Review the message and connection again.',
        });
  });
  app.get(`${root}/im/deliveries`, async (req, reply) => {
    const owner = await deps.authorize(req, reply);
    if (!owner) return;
    const input = z.object({ promptId: z.uuid() }).strict().safeParse(req.query);
    if (!input.success) return reply.code(400).send({ error: 'Invalid prompt.' });
    if (!deps.manual)
      return reply.code(503).send({ error: 'IM delivery is unavailable on this deployment.' });
    return deps.manual.deliveries(owner, input.data.promptId);
  });
  app.post(`${root}/im/retry`, { bodyLimit: 1024 }, async (req, reply) => {
    const owner = await deps.authorize(req, reply);
    if (!owner) return;
    const input = z
      .object({ deliveryId: z.uuid(), operationId: z.uuid() })
      .strict()
      .safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: 'Invalid delivery.' });
    return (await deps.manual?.retry(owner, input.data.deliveryId, input.data.operationId))
      ? reply.code(202).send({ accepted: true })
      : reply.code(409).send({
          error:
            'Only a confirmed failed, still authorized delivery can be retried. Review its source and destination.',
        });
  });
  app.get(`${root}/capabilities`, async (req, reply) => {
    const owner = await deps.authorize(req, reply);
    if (!owner) return;
    const input = z.object({ promptId: z.uuid() }).strict().safeParse(req.query);
    if (!input.success) return reply.code(400).send({ error: 'Invalid prompt.' });
    if (!deps.capabilities)
      return reply
        .code(503)
        .send({ error: 'Permission continuation is unavailable on this deployment.' });
    return deps.capabilities.requests(owner, input.data.promptId);
  });
  app.post(`${root}/capabilities`, { bodyLimit: 16384 }, async (req, reply) => {
    const owner = await deps.authorize(req, reply);
    if (!owner) return;
    const input = capabilityDecisionSchema.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: 'Invalid permission decision.' });
    if (!deps.capabilities)
      return reply
        .code(503)
        .send({ error: 'Permission continuation is unavailable on this deployment.' });
    return (await deps.capabilities.decide(owner, input.data))
      ? reply.code(202).send({ accepted: true })
      : reply.code(409).send({
          error:
            'Permissions, task or connection changed. Refresh and review the current settings.',
        });
  });
}
