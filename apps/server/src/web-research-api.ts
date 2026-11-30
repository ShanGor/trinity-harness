import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  hasCapability,
  LlmConfigurationError,
  webResearchAccountPreferenceResponseSchema,
  webResearchAccountPreferenceWriteSchema,
  webResearchBindingWriteSchema,
  webResearchSessionPreferenceResponseSchema,
  webResearchSessionPreferenceWriteSchema,
  type Identity,
  type LlmConfigurationPort,
  type SessionMeta,
  type SessionStore,
  type UserStore,
  type WebResearchBindingStore,
} from '@trinity-harness/contracts';
import { resolveWebResearchSessionPreference } from '@trinity-harness/core';
import { newId, webResearchBindingResponseSchema } from '@trinity-harness/shared';

export interface WebResearchAvailability {
  apiAvailable: boolean;
  unavailableReason: string | null;
}

export interface WebResearchApiDependencies {
  users?: UserStore | undefined;
  store: SessionStore;
  binding?: WebResearchBindingStore | undefined;
  configuration?: LlmConfigurationPort | undefined;
  /** Composition roots may replace metadata checks with live provider capabilities. */
  availability?: ((identity: Identity) => Promise<WebResearchAvailability>) | undefined;
  authorizeSession: (
    sessionId: string,
    identity: Identity,
    reply: FastifyReply,
  ) => Promise<{ sessionId: string; meta: SessionMeta | null } | null>;
}

const unavailable = (reason: string): WebResearchAvailability => ({
  apiAvailable: false,
  unavailableReason: reason,
});
const params = z.object({ id: z.uuid() });

function isDeepSeekConnection(connection: {
  adapter: 'openai' | 'anthropic';
  endpoint: string;
  enabled: boolean;
}): boolean {
  if (!connection.enabled || connection.adapter !== 'openai' || !URL.canParse(connection.endpoint))
    return false;
  const endpoint = new URL(connection.endpoint);
  return (
    endpoint.origin === 'https://api.deepseek.com' &&
    !endpoint.username &&
    !endpoint.password &&
    !endpoint.search &&
    !endpoint.hash &&
    ['', '/', '/v1', '/v1/'].includes(endpoint.pathname)
  );
}

export function registerWebResearchApi(
  app: FastifyInstance,
  deps: WebResearchApiDependencies,
): void {
  const handle = async (reply: FastifyReply, action: () => Promise<unknown>): Promise<unknown> => {
    reply.header('cache-control', 'private, no-store');
    try {
      return await action();
    } catch (error) {
      if (error instanceof LlmConfigurationError) {
        const status = {
          FORBIDDEN: 403,
          CONFLICT: 409,
          UNAVAILABLE: 503,
          INVALID: 400,
          MIGRATION_REQUIRED: 409,
          STALE_OVERRIDE: 409,
        }[error.code];
        return reply.code(status).send({ error: error.message, code: error.code });
      }
      if (error instanceof z.ZodError)
        return reply.code(400).send({ error: 'Invalid web research settings' });
      if ((error as { code?: string }).code === 'SESSION_CONFLICT')
        return reply.code(409).send({
          error: 'Conversation changed; reload web research settings and retry',
          code: 'CONFLICT',
        });
      return reply.code(503).send({ error: 'Web research settings unavailable' });
    }
  };
  const identityOf = (identity: Identity | undefined): Identity => {
    if (!identity) throw new LlmConfigurationError('FORBIDDEN', 'Authentication required');
    return identity;
  };
  const availabilityOf = async (identity: Identity): Promise<WebResearchAvailability> => {
    if (deps.availability) {
      const result = await deps.availability(identity);
      return z
        .object({
          apiAvailable: z.boolean(),
          unavailableReason: z.string().max(500).nullable(),
        })
        .strict()
        .parse(result);
    }
    if (!deps.binding) return unavailable('DeepSeek web research is not configured.');
    const binding = await deps.binding.get(identity.tenantId);
    if (!binding) return unavailable('Ask an administrator to configure DeepSeek web research.');
    if (!binding.enabled)
      return unavailable('DeepSeek web research is disabled by an administrator.');
    if (!deps.configuration)
      return unavailable('DeepSeek provider availability checks are not configured.');
    const state = await deps.configuration.read(identity.tenantId);
    const connection = state.published?.connections.find(
      (candidate) => candidate.id === binding.connectionId,
    );
    if (state.source !== 'database' || !connection || !isDeepSeekConnection(connection))
      return unavailable('The bound DeepSeek connection is no longer available.');
    if (
      !state.credentials.some(
        (credential) => credential.connectionId === binding.connectionId && !credential.revoked,
      )
    )
      return unavailable('The bound DeepSeek connection has no current credential.');
    return { apiAvailable: true, unavailableReason: null };
  };
  const accountPreference = async (
    identity: Identity,
    tenantId = identity.tenantId,
    userId = identity.userId,
  ) => {
    if (!deps.users?.getWebResearchPreference)
      throw new LlmConfigurationError('UNAVAILABLE', 'Account preferences are not configured');
    return deps.users.getWebResearchPreference(tenantId, userId);
  };
  const accountResponse = async (identity: Identity) =>
    webResearchAccountPreferenceResponseSchema.parse({
      preference: await accountPreference(identity),
      ...(await availabilityOf(identity)),
    });
  const sessionResponse = async (
    identity: Identity,
    meta: SessionMeta,
    events: Parameters<typeof resolveWebResearchSessionPreference>[1],
  ) =>
    webResearchSessionPreferenceResponseSchema.parse({
      expectedLastSeq: events.length,
      ...resolveWebResearchSessionPreference(
        await accountPreference(identity, meta.tenantId, meta.userId),
        events,
      ),
      ...(await availabilityOf(identity)),
    });

  app.get('/api/me/web-research-preference', (req, reply) =>
    handle(reply, async () => accountResponse(identityOf(req.identity))),
  );
  app.put('/api/me/web-research-preference', (req, reply) =>
    handle(reply, async () => {
      const identity = identityOf(req.identity);
      if (identity.role === 'viewer')
        throw new LlmConfigurationError('FORBIDDEN', 'Viewer role is read-only');
      if (!deps.users?.setWebResearchPreference)
        throw new LlmConfigurationError('UNAVAILABLE', 'Account preferences are not configured');
      const input = webResearchAccountPreferenceWriteSchema.parse(req.body);
      if (input.preference === 'api') {
        const availability = await availabilityOf(identity);
        if (!availability.apiAvailable)
          throw new LlmConfigurationError(
            'INVALID',
            availability.unavailableReason ?? 'DeepSeek web research is unavailable',
          );
      }
      const saved = await deps.users.setWebResearchPreference(
        identity.tenantId,
        identity.userId,
        input.preference,
      );
      if (!saved) throw new LlmConfigurationError('INVALID', 'Account not found');
      return accountResponse(identity);
    }),
  );

  app.get('/api/sessions/:id/web-research-preference', (req, reply) =>
    handle(reply, async () => {
      const identity = identityOf(req.identity);
      const { id } = params.parse(req.params);
      const granted = await deps.authorizeSession(id, identity, reply);
      if (!granted?.meta) return;
      return sessionResponse(identity, granted.meta, await deps.store.load(id));
    }),
  );
  app.put('/api/sessions/:id/web-research-preference', (req, reply) =>
    handle(reply, async () => {
      const identity = identityOf(req.identity);
      if (identity.role === 'viewer')
        throw new LlmConfigurationError('FORBIDDEN', 'Viewer role is read-only');
      const { id } = params.parse(req.params);
      const granted = await deps.authorizeSession(id, identity, reply);
      if (!granted?.meta) return;
      const input = webResearchSessionPreferenceWriteSchema.parse(req.body);
      if (input.preference === 'api') {
        const availability = await availabilityOf(identity);
        if (!availability.apiAvailable)
          throw new LlmConfigurationError(
            'INVALID',
            availability.unavailableReason ?? 'DeepSeek web research is unavailable',
          );
      }
      const events = await deps.store.load(id);
      const previous = events.find(
        (event) =>
          event.type === 'web/research_preference' && event.operationId === input.operationId,
      );
      if (previous?.type === 'web/research_preference') {
        if (previous.preference !== input.preference)
          throw new LlmConfigurationError('CONFLICT', 'Operation identifier reused');
        return sessionResponse(identity, granted.meta, events);
      }
      await deps.store.append(
        id,
        [
          {
            eventId: newId(),
            at: new Date().toISOString(),
            type: 'web/research_preference',
            operationId: input.operationId,
            preference: input.preference,
          },
        ],
        { actor: identity.userId, expectedLastSeq: input.expectedLastSeq },
      );
      return sessionResponse(identity, granted.meta, await deps.store.load(id));
    }),
  );

  const admin = (identity: Identity | undefined): Identity => {
    const current = identityOf(identity);
    if (!hasCapability(current.role, 'llm.configuration.manage'))
      throw new LlmConfigurationError('FORBIDDEN', 'Admin required');
    if (!deps.binding)
      throw new LlmConfigurationError('UNAVAILABLE', 'Web research binding is not configured');
    return current;
  };
  app.get('/api/admin/web-research/binding', (req, reply) =>
    handle(reply, async () => {
      const identity = admin(req.identity);
      const binding = deps.binding;
      if (!binding)
        throw new LlmConfigurationError('UNAVAILABLE', 'Web research binding is not configured');
      return webResearchBindingResponseSchema.parse({
        binding: await binding.get(identity.tenantId),
      });
    }),
  );
  app.put('/api/admin/web-research/binding', (req, reply) =>
    handle(reply, async () => {
      const identity = admin(req.identity);
      const binding = deps.binding;
      if (!binding?.configure)
        throw new LlmConfigurationError(
          'UNAVAILABLE',
          'Web research binding writes are unavailable',
        );
      const input = webResearchBindingWriteSchema.parse(req.body);
      return binding.configure(identity, input);
    }),
  );
}
