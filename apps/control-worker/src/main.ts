import path from 'node:path';
import { AttachmentService, LocalBlobStore } from '@trinity-harness/core';
import { PgAttachmentCatalog } from '@trinity-harness/db';
import { telegramReportArtifact } from './telegram-format.js';
import { createTelegramFetch } from '@trinity-harness/core';
import { reconcileTelegramIntegrations } from './telegram-integrations.js';
import { PgDeferredToolApprovalStore } from '@trinity-harness/db';
import { memoryEvolutionEnvShape } from '@trinity-harness/contracts';
import { reconcileEmbeddings } from '@trinity-harness/memory';
import {
  AiSdkEmbeddingGateway,
  ProviderEndpointPolicy,
  infrastructureCredentials,
  loadModelPricingConfig,
  EnvironmentController,
  FirecrackerGuestRouter,
  guestDeploymentEnvShape,
  HttpNodeRuntime,
} from '@trinity-harness/core';
import {
  PgEpisodeVectorStore,
  PgLlmConfigurationStore,
  PgSessionStore,
  PgSessionMetaStore,
  PgUsageStore,
  PgUserStore,
  PgWorkNotificationStore,
  PgPrivateMessageOutbox,
  PgWorkClarificationStore,
  PgTelegramIntegrationStore,
  PgTelegramChatStore,
  PgEnvironmentStore,
} from '@trinity-harness/db';
import {
  llmInfrastructureEnvShape,
  ScryptPasswordHasher,
  createCalendarPush,
} from '@trinity-harness/core';
import { PgCalendarStore } from '@trinity-harness/db';
import 'dotenv/config';
import Fastify from 'fastify';
import { z } from 'zod';
import { createDb, createPool, PgScheduleStore } from '@trinity-harness/db';
import { runControlWorker } from './runner.js';
import { workUpdatesLink } from './work-notification-destination.js';
import { telegramWorkChannel } from './telegram-work-notifications.js';
import { wechatWorkNotifications } from './wechat-work-notifications.js';
import { pollWorkClarifications, type WorkReplyPoller } from './work-clarification-runner.js';
import { privateMessageArtifacts } from './private-message-artifacts.js';

async function main(): Promise<void> {
  const env = z
    .object({
      ...memoryEvolutionEnvShape,
      ...llmInfrastructureEnvShape,
      ...guestDeploymentEnvShape,
      WORKSPACE_ROOT: z.string().min(1).optional(),
      DATABASE_URL: z.string().min(1),
      SCHEDULING_ENABLED: z.literal('true'),
      HOST: z.string().default('127.0.0.1'),
      PORT: z.coerce.number().int().positive().default(3020),
    })
    .parse(process.env);
  const telegramOrigin =
    process.env.TELEGRAM_INTEGRATIONS_PUBLIC_ORIGIN || process.env.TELEGRAM_WORK_PUBLIC_ORIGIN;
  if (telegramOrigin) workUpdatesLink(telegramOrigin);
  const telegramFetch = createTelegramFetch(process.env.TELEGRAM_HTTPS_PROXY);
  const telegram = telegramWorkChannel(process.env, telegramFetch);
  const wechat = wechatWorkNotifications(process.env);
  const destinations = [...telegram.destinations, ...wechat];
  const pollers: WorkReplyPoller[] = telegram.poller ? [telegram.poller] : [];
  for (const { target, receiver } of wechat) {
    if (!receiver) continue;
    pollers.push({
      cursorKey: target.destination,
      async poll(cursor, signal) {
        const batch = await receiver.poll(cursor, signal);
        return {
          cursor: batch.cursor,
          replies: batch.replies.map((reply) => ({ binding: target, reply })),
        };
      },
    });
  }
  const pool = createPool(env.DATABASE_URL, {
    connectionTimeoutMillis: 5000,
    query_timeout: 15_000,
  });
  const controller = new AbortController();
  const app = Fastify({ logger: false });
  let lastSuccess = 0;
  const db = createDb(pool);
  const metaStore = new PgSessionMetaStore(db);
  const runtimeLocks =
    env.EXECUTION_DRIVER === 'firecracker' ? createPool(env.DATABASE_URL) : undefined;
  const environments = runtimeLocks ? new PgEnvironmentStore(db, runtimeLocks) : undefined;
  const guest =
    environments && env.NODE_RUNTIME_TOKEN && env.FIRECRACKER_NODES.length && env.WORKSPACE_ROOT
      ? new FirecrackerGuestRouter(
          new EnvironmentController(
            environments,
            env.FIRECRACKER_NODES,
            new Map(
              env.FIRECRACKER_NODES.map((node) => [
                node.id,
                new HttpNodeRuntime(node.endpoint, env.NODE_RUNTIME_TOKEN!),
              ]),
            ),
          ),
          environments,
          metaStore,
          new PgUserStore(db, new ScryptPasswordHasher()),
          env.FIRECRACKER_NODES,
          env.NODE_RUNTIME_TOKEN,
          env.WORKSPACE_ROOT,
        )
      : undefined;
  const store = new PgScheduleStore(db);
  const deferredTools = new PgDeferredToolApprovalStore(db);
  const vectors =
    env.MEMORY_EVOLUTION_ENABLED && env.MEMORY_EMBEDDING_MODEL
      ? new PgEpisodeVectorStore(db)
      : undefined;
  const embedding = vectors
    ? new AiSdkEmbeddingGateway(env.MEMORY_EMBEDDING_MODEL!, {
        configuration: new PgLlmConfigurationStore(db),
        credentials: infrastructureCredentials(env.LLM_CREDENTIAL_KEY_ID, env.LLM_CREDENTIAL_KEYS),
        policy: new ProviderEndpointPolicy(env.LLM_PROVIDER_DESTINATIONS),
        store: new PgSessionStore(db),
        metas: new PgSessionMetaStore(db),
        usage: new PgUsageStore(db),
        users: new PgUserStore(db, new ScryptPasswordHasher()),
        pricing: loadModelPricingConfig(new URL('../../../config/models.yaml', import.meta.url)),
      })
    : undefined;
  const calendar = new PgCalendarStore(db, createCalendarPush(process.env));
  app.get('/health', async (_req, reply) =>
    lastSuccess && Date.now() - lastSuccess < 60_000
      ? { ok: true }
      : reply.code(503).send({ ok: false }),
  );
  const running = runControlWorker(
    {
      tick: async (at, signal) => {
        await store.tick(at, signal);
        await calendar.tick(at, signal);
        await deferredTools.expire(at);
        lastSuccess = Date.now();
      },
    },
    controller.signal,
    () => new Date(),
    () => console.error('[control-worker] reconciliation unavailable'),
  );
  // Provider latency must not delay schedule/calendar ticks or their readiness signal.
  const embeddingRunning =
    vectors && embedding
      ? runControlWorker(
          {
            tick: async (_at, signal) => {
              const result = await reconcileEmbeddings(
                vectors,
                embedding,
                signal ?? controller.signal,
              );
              if (result.failed) console.error('[control-worker] memory embedding unavailable');
            },
          },
          controller.signal,
          () => new Date(),
          () => console.error('[control-worker] memory embedding unavailable'),
        )
      : Promise.resolve();
  const notifications = new PgWorkNotificationStore(db);
  const notificationRunning = destinations.length
    ? runControlWorker(
        {
          tick: async (at, signal) => {
            const active = signal ?? controller.signal;
            // Dispatch holds PostgreSQL locks during bounded network I/O.
            // Reserve capacity in the shared pool for calendar and schedule ticks.
            let failed = false;
            for (let start = 0; start < destinations.length; start += 3) {
              active.throwIfAborted();
              const results = await Promise.allSettled(
                destinations
                  .slice(start, start + 3)
                  .map(({ target, sender }) => notifications.tick(target, sender, at, active)),
              );
              failed ||= results.some(({ status }) => status === 'rejected');
            }
            if (failed) throw new Error('Work notification reconciliation unavailable');
          },
        },
        controller.signal,
        () => new Date(),
        () => console.error('[control-worker] Work notification reconciliation unavailable'),
      )
    : Promise.resolve();
  const readArtifacts =
    env.WORKSPACE_ROOT && (env.EXECUTION_DRIVER === 'local' || guest)
      ? privateMessageArtifacts(metaStore, env.WORKSPACE_ROOT, guest)
      : undefined;
  const outbox = new PgPrivateMessageOutbox(
    db,
    readArtifacts,
    telegramReportArtifact,
    env.WORKSPACE_ROOT
      ? new AttachmentService(
          new LocalBlobStore(path.join(env.WORKSPACE_ROOT, '.trinity', 'blobs')),
          new PgAttachmentCatalog(db, pool),
          new PgSessionStore(db),
        )
      : undefined,
  );
  const outbound = destinations.flatMap(({ target, agentMessages }) =>
    agentMessages ? [{ target, agentMessages }] : [],
  );
  const messageDelivery = runControlWorker(
    {
      tick: async (at, signal) => {
        await outbox.expire(at);
        for (const { target, agentMessages } of outbound)
          await outbox.advertise(target, agentMessages.channel, at);
        const active = signal ?? controller.signal;
        let failed = false;
        for (let start = 0; start < outbound.length; start += 3) {
          active.throwIfAborted();
          const results = await Promise.allSettled(
            outbound
              .slice(start, start + 3)
              .map(({ target, agentMessages }) =>
                outbox.tick(target, agentMessages.send, new Date(), active),
              ),
          );
          failed ||= results.some(({ status }) => status === 'rejected');
        }
        if (failed) throw new Error('Private message delivery unavailable');
      },
    },
    controller.signal,
    () => new Date(),
    () => console.error('[control-worker] private message outbox unavailable'),
  );
  const inbox = new PgWorkClarificationStore(db);
  const replyPollers = pollers.map((receiver) =>
    runControlWorker(
      {
        tick: async (_at, signal) =>
          pollWorkClarifications(inbox, receiver, () => new Date(), signal ?? controller.signal),
      },
      controller.signal,
      () => new Date(),
      () => console.error('[control-worker] Work reply inbox unavailable'),
    ),
  );
  const managedTelegramStore = new PgTelegramIntegrationStore(db);
  const telegramChat = new PgTelegramChatStore(db);
  const telegramCredentials = infrastructureCredentials(
    env.LLM_CREDENTIAL_KEY_ID,
    env.LLM_CREDENTIAL_KEYS,
  );
  const reservedTelegramOwners = new Set(
    telegram.destinations.map(({ target }) => `${target.tenantId}/${target.userId}`),
  );
  const telegramIntegrations =
    env.LLM_CREDENTIAL_KEY_ID && env.LLM_CREDENTIAL_KEYS
      ? runControlWorker(
          {
            tick: (at, signal) =>
              reconcileTelegramIntegrations(
                {
                  store: managedTelegramStore,
                  chat: telegramChat,
                  readArtifacts,
                  credentials: telegramCredentials,
                  notifications,
                  outbox,
                  inbox,
                  origin: telegramOrigin,
                  request: telegramFetch,
                  reservedBot: process.env.TELEGRAM_WORK_BOT_TOKEN?.split(':')[0],
                  reservedOwners: reservedTelegramOwners,
                },
                at,
                signal ?? controller.signal,
              ),
          },
          controller.signal,
          () => new Date(),
          () => console.error('[control-worker] Telegram integration reconciliation unavailable'),
        )
      : Promise.resolve();
  const background = [
    telegramIntegrations,
    running,
    embeddingRunning,
    notificationRunning,
    messageDelivery,
    ...replyPollers,
  ];
  const shutdown = (): void => controller.abort();
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  try {
    await app.listen({ host: env.HOST, port: env.PORT });
    await Promise.all(background);
  } finally {
    controller.abort();
    try {
      await Promise.allSettled(background);
      await app.close();
    } finally {
      await Promise.all([pool.end(), runtimeLocks?.end()]);
      process.removeListener('SIGTERM', shutdown);
      process.removeListener('SIGINT', shutdown);
    }
  }
}
void main().catch(() => {
  console.error('Control worker startup failed');
  process.exitCode = 1;
});
