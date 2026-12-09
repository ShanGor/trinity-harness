import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  companionMemoryChangeSchema,
  type CompanionMemoryStore,
  type CompanionPersonaStore,
} from '@trinity-harness/contracts';

export function registerCompanionApi(
  app: FastifyInstance,
  memory?: CompanionMemoryStore & CompanionPersonaStore,
): void {
  const querySchema = z.object({
    space: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,64}$/)
      .default('default'),
  });
  app.get('/api/companion/memory', async (req, reply) => {
    if (!req.identity || !memory)
      return reply.code(503).send({ error: 'Companion memory unavailable' });
    const query = querySchema.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'invalid companion space' });
    return memory.snapshot({
      tenantId: req.identity.tenantId,
      userId: req.identity.userId,
      space: query.data.space,
    });
  });
  app.post('/api/companion/memory', async (req, reply) => {
    if (!req.identity || !memory)
      return reply.code(503).send({ error: 'Companion memory unavailable' });
    if (req.identity.role === 'viewer') return reply.code(403).send({ error: 'read-only' });
    const query = querySchema.safeParse(req.query);
    const body = companionMemoryChangeSchema.safeParse(req.body);
    if (!query.success || !body.success)
      return reply.code(400).send({ error: 'invalid companion memory command' });
    try {
      return await memory.change(
        { tenantId: req.identity.tenantId, userId: req.identity.userId, space: query.data.space },
        body.data,
      );
    } catch {
      return reply
        .code(409)
        .send({ error: 'Companion memory changed or unavailable; reload before trying again' });
    }
  });
  app.put('/api/companion/persona', async (req, reply) => {
    if (!req.identity || !memory)
      return reply.code(503).send({ error: 'Companion persona unavailable' });
    if (req.identity.role === 'viewer') return reply.code(403).send({ error: 'read-only' });
    const query = querySchema.safeParse(req.query);
    const body = z
      .object({ content: z.string().max(16000), expectedRevision: z.number().int().nonnegative() })
      .strict()
      .safeParse(req.body);
    if (!query.success || !body.success)
      return reply.code(400).send({ error: 'invalid companion persona' });
    try {
      return await memory.savePersona(
        { tenantId: req.identity.tenantId, userId: req.identity.userId, space: query.data.space },
        body.data.content,
        body.data.expectedRevision,
      );
    } catch {
      return reply
        .code(409)
        .send({ error: 'Companion persona changed or unavailable; reload before trying again' });
    }
  });
}
