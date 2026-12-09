import { Companion } from '@trinity-harness/companion';
import { PgCompanionStore } from '@trinity-harness/db';
import { noWorkspaceSandbox, createCompanionRecallTool } from '@trinity-harness/core';
import { PgMessageForwarding, PgCapabilityChanges } from '@trinity-harness/db';
import { createTelegramFetch } from '@trinity-harness/core';
import { PgDeferredToolApprovalStore } from '@trinity-harness/db';
import { createSendMessageTool } from '@trinity-harness/core';
import { PgPrivateMessageOutbox } from '@trinity-harness/db';
import { createReadinessCheck } from './readiness.js';
import {
  EvolutionPersonalContext,
  SemanticRecall,
  createMemoryProposalTool,
  createMemoryMergeTool,
} from '@trinity-harness/memory';
import { AiSdkEmbeddingGateway } from '@trinity-harness/core';
import { PgMemoryEvolutionStore, PgEpisodeVectorStore } from '@trinity-harness/db';
import type { PersonalContextPort, SemanticRecallPort } from '@trinity-harness/contracts';
import { createCalendarPush } from '@trinity-harness/core';
import { createCalendarTool } from '@trinity-harness/core';
import { PgCalendarStore } from '@trinity-harness/db';
import { createPersonaTool } from '@trinity-harness/core';
import { PgAttachmentCatalog } from '@trinity-harness/db';
import {
  AttachmentService,
  MemoryAttachmentCatalog,
  readAttachmentBlob,
} from '@trinity-harness/core';
import type { AttachmentCatalog, AttachmentReader } from '@trinity-harness/contracts';
import { createRecallTool } from '@trinity-harness/core';
import {
  PgSessionRuns,
  PgPromptDispatcher,
  PgScheduleStore,
  PgEnvironmentStore,
} from '@trinity-harness/db';
import {
  EnvironmentController,
  FirecrackerGuestRouter,
  RemoteSandbox,
  RemoteSkillCatalog,
  HttpNodeRuntime,
  captureCommittedCdpPreview,
  agentBrowserDriver,
} from '@trinity-harness/core';
import { PersonalContext } from '@trinity-harness/core';
import { PgMemoryStore, PgConversationIndex } from '@trinity-harness/db';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AiSdkGateway,
  ProviderEndpointPolicy,
  infrastructureCredentials,
  TenantLlmRouting,
  bashTool,
  ContextManager,
  EventTaskExecution,
  DeepSeekWebResearchProvider,
  createTaskTool,
  createSubagentTool,
  CoreAgentLoop,
  CoreToolRegistry,
  createLspTools,
  createReadBlobTool,
  createResearchTool,
  createBrowserTool,
  HttpBrowserRuntime,
  TrustedCdpBrowserAccess,
  isCdpSessionOwner,
  createSkillTool,
  FileSkillCatalog,
  SkillRuntime,
  resolveWebResearchSessionPreference,
  editFileTool,
  globTool,
  LocalBlobStore,
  LocalSandbox,
  LspService,
  makeDiagnosticsAugment,
  MemorySessionStore,
  readFileTool,
  ScryptPasswordHasher,
  HmacTokenService,
  writeFileTool,
} from '@trinity-harness/core';
import {
  countUsers,
  PgTelegramIntegrationStore,
  createDb,
  createPool,
  createTenant,
  PgApprovalStore,
  PgAuditStore,
  PgSessionMetaStore,
  PgSessionStore,
  PgTeamStore,
  PgUsageStore,
  PgWebResearchBindingStore,
  PgWebResearchRateLimiter,
  PgUserStore,
  PgLlmConfigurationStore,
  PgLlmProviderOperations,
} from '@trinity-harness/db';
import {
  BusAuditEmitter,
  createRedis,
  PublishingSessionStore,
  RedisApprovalHub,
  RedisEventBus,
  RedisLiveEventSubscriber,
  RedisSessionEventPublisher,
  RedisSessionEventReader,
  RedisTurnCancelPublisher,
  RedisTurnQueue,
} from '@trinity-harness/redis';
import {
  parsePermissionPolicy,
  type WebResearchProviderPreference,
} from '@trinity-harness/contracts';
import type {
  MediaGatewayPort,
  MediaTokenPort,
  SessionStore,
  SandboxPort,
} from '@trinity-harness/contracts';
import { RedisMediaTokens } from './media-token.js';
import { WeriftMediaGateway } from '@trinity-harness/media-gateway';
import { startTelemetry } from '@trinity-harness/otel';

import { loadServerEnv } from './env.js';
import { buildServer } from './server.js';

/**
 * Composition root (AGENTS.md §3.2): the object graph is assembled HERE and
 * only here. M2 modes:
 * - DATABASE_URL + REDIS_URL: PG event log + auth/RBAC + BullMQ/agent-worker
 *   distribution + Redis Stream SSE relay (full M2 topology).
 * - DATABASE_URL only:      PG event log + auth/RBAC, Loop runs in-server.
 * - neither:                M1 in-memory inline mode (tests/local fallback).
 */
async function main(): Promise<void> {
  // M5 OTel (docs/design.md §17): no-op unless OTEL_EXPORTER_OTLP_ENDPOINT /
  // OTEL_PROMETHEUS_PORT is set.
  const telemetry = startTelemetry({});
  if (telemetry) {
    console.log('[server] OTel SDK started');
  }
  const env = loadServerEnv();
  const browserRuntime =
    env.BROWSER_DRIVER === 'zendriver'
      ? new HttpBrowserRuntime(env.BROWSER_RUNTIME_ENDPOINT!, env.BROWSER_RUNTIME_TOKEN!)
      : undefined;
  const skillCatalog = new FileSkillCatalog({
    bundledDirectories: [fileURLToPath(new URL('../../../skills/', import.meta.url))],
    configuredDirectories: env.SKILL_DIRS.map((directory) => path.resolve(directory)),
  });
  // M5: sandbox env scrubbing (docs/design.md §12.3 hardening) — spawned
  // shells get a minimal env; server secrets never leak into tool children.
  //
  // Per-session workspaces (docs/design.md §15): every session is sandboxed
  // to its own directory ($WORKSPACE_ROOT/<user_id> or <team_id>), so the
  // sandbox + tool registry are built PER ROOT and cached — the sandbox's
  // path-escape check is the isolation boundary between users/teams.
  interface RootAssembly {
    sandbox: SandboxPort;
    lsp: LspService | null;
    registry: CoreToolRegistry;
    skills: SkillRuntime;
  }
  const assemblies = new Map<string, RootAssembly>();
  let guestRouter: FirecrackerGuestRouter | undefined;
  const resolveClockTimezone = async (sessionId: string): Promise<string | undefined> => {
    if (!auth) return undefined;
    const owner = await auth.metas.get(sessionId);
    if (!owner || owner.closedAt || owner.scope !== 'personal') return undefined;
    return (await auth?.users.getHistoryPreferences?.(owner.tenantId, owner.userId))?.timezone;
  };
  const assemblyFor = (root: string, sessionId: string): RootAssembly => {
    if (env.EXECUTION_DRIVER === 'firecracker' && !guestRouter)
      throw new Error('Guest execution routing unavailable');
    const key = guestRouter ? sessionId : root;
    let assembly = assemblies.get(key);
    if (!assembly) {
      const sandbox: SandboxPort = guestRouter
        ? new RemoteSandbox(guestRouter, sessionId)
        : new LocalSandbox(root, { envMode: env.SANDBOX_ENV_MODE });
      const catalog = guestRouter ? new RemoteSkillCatalog(guestRouter, sessionId) : skillCatalog;
      const sessionLsp =
        guestRouter && env.LSP_ENABLED
          ? new LspService({
              sandbox,
              readText: async (file) => (await sandbox.readFile(file)).content,
              maxServers: env.LSP_MAX_SERVERS,
            })
          : lsp;
      const registry = new CoreToolRegistry(sandbox);
      const skills = new SkillRuntime(catalog, store, {
        browserCdpEndpoint: env.BROWSER_CDP_ENDPOINT,
        managedBrowser: env.BROWSER_DRIVER === 'zendriver',
      });
      const authorizeBrowserSession = async (
        sessionId: string,
        signal?: AbortSignal,
      ): Promise<boolean> => {
        if (databaseUrl)
          return auth
            ? isCdpSessionOwner(
                sessionId,
                auth.metas,
                auth.users,
                { id: env.BROWSER_CDP_OWNER_ID, email: env.ADMIN_EMAIL },
                signal,
              )
            : false;
        const events = await store.load(sessionId);
        return (
          events.some((event) => event.type === 'message/user') &&
          !events.some((event) => event.type === 'session/closed')
        );
      };
      registry.register(createSkillTool(skills));
      registry.register(createTaskTool(store));
      registry.register(createResearchTool(store, blobStore));
      registry.register(
        createBrowserTool({
          runtime: browserRuntime,
          store,
          blobs: blobStore,
          now: () => new Date(),
          webResearch: {
            provider: webResearchProvider,
            limiter: webResearchLimiter,
            resolvePreference: async () => webResearchPreferenceForSession(sessionId),
          },
          access: env.BROWSER_CDP_ENDPOINT
            ? new TrustedCdpBrowserAccess({
                endpoint: env.BROWSER_CDP_ENDPOINT,
                sandbox,
                store,
                authorizeSession: authorizeBrowserSession,
              })
            : undefined,
        }),
      );
      for (const tool of [readFileTool, writeFileTool, editFileTool, globTool, bashTool]) {
        registry.register(tool);
      }
      registry.register(createReadBlobTool(blobStore, attachmentReader, store));
      if (messageOutbox) registry.register(createSendMessageTool(messageOutbox));
      if (calendar && auth)
        registry.register(
          createCalendarTool({ calendar, metas: auth.metas, store, users: auth.users }),
        );
      if (memory && auth)
        registry.register(
          createPersonaTool({
            memory,
            metas: auth.metas,
            store,
            users: auth.users,
            index: conversationIndex,
          }),
        );
      if (memoryEvolution && memory && auth)
        registry.register(
          createMemoryProposalTool({
            evolution: memoryEvolution,
            memory,
            metas: auth.metas,
            users: auth.users,
          }),
        );
      if (memoryEvolution?.merge && memory && auth)
        registry.register(
          createMemoryMergeTool({
            evolution: memoryEvolution,
            memory,
            metas: auth.metas,
            users: auth.users,
          }),
        );
      if (memory && conversationIndex && auth)
        registry.register(
          createRecallTool({
            memory,
            index: conversationIndex,
            metas: auth.metas,
            store,
            evolution: memoryEvolution,
            semantic: semanticRecall,
          }),
        );
      if (sessionLsp) {
        for (const tool of createLspTools(sessionLsp)) {
          registry.register(tool);
        }
      }
      registry.register(
        createSubagentTool({
          browserAccess: env.BROWSER_CDP_ENDPOINT ? 'live' : 'saved-only',
          createLoop: ({ parentSessionId, childSessionId, parentPromptId }) => {
            const childStore = new MemorySessionStore();
            const childSkills = new SkillRuntime(catalog, childStore, {
              browserCdpEndpoint: env.BROWSER_CDP_ENDPOINT,
            });
            const childTools = new CoreToolRegistry(sandbox);
            for (const tool of [
              readFileTool,
              writeFileTool,
              editFileTool,
              globTool,
              bashTool,
              createReadBlobTool(blobStore, attachmentReader, store),
              createSkillTool(childSkills),
              createTaskTool(childStore),
              createResearchTool(childStore, blobStore),
              createBrowserTool({
                store: childStore,
                blobs: blobStore,
                now: () => new Date(),
                webResearch: {
                  provider: webResearchProvider,
                  limiter: webResearchLimiter,
                  resolvePreference: async () => webResearchPreferenceForSession(parentSessionId),
                },
                access: env.BROWSER_CDP_ENDPOINT
                  ? new TrustedCdpBrowserAccess({
                      endpoint: env.BROWSER_CDP_ENDPOINT,
                      sandbox,
                      store: childStore,
                      authorizeSession: async (sessionId, signal) =>
                        sessionId === childSessionId &&
                        (await authorizeBrowserSession(parentSessionId, signal)),
                    })
                  : undefined,
              }),
            ])
              childTools.register(tool);
            if (sessionLsp)
              for (const tool of createLspTools(sessionLsp)) childTools.register(tool);
            return new CoreAgentLoop({
              resolveClockTimezone: () => resolveClockTimezone(parentSessionId),
              resolveToolPreferences: async () => {
                if (!auth) return { disabledTools: [] };
                const owner = await auth.metas.get(parentSessionId);

                if (!owner || owner.closedAt) throw new Error('Tool preferences owner unavailable');

                return {
                  ...((await auth?.users.getToolPreferences?.(owner.tenantId, owner.userId)) ?? {
                    disabledTools: [],
                  }),
                  webResearchPreference: await webResearchPreferenceForSession(parentSessionId),
                  ...(owner.policy !== undefined ? { sessionPolicy: owner.policy } : {}),
                };
              },
              llm,
              routing: llmRouting,
              routingSessionId: parentSessionId,
              routingJournal: parentPromptId
                ? { store, sessionId: parentSessionId, promptId: parentPromptId }
                : undefined,
              model: env.MODEL,
              pricing: env.modelPricing,
              systemPrompt: env.SYSTEM_PROMPT,
              tools: childTools,
              store: childStore,
              skills: childSkills,
              workspaceRoot: root,
              maxSteps: env.MAX_TURN_STEPS,
              verification: true,
              maxContextTokens: env.MODEL_CONTEXT_TOKENS,
              maxOutputTokens: env.MODEL_OUTPUT_TOKENS,
              usage,
              resolveBlob: (uri) => resolveBlob(uri, childSessionId),
              spill: { store: blobStore, thresholdBytes: env.SPILL_THRESHOLD_BYTES },
              context: new ContextManager({
                llm,
                model: env.COMPACTION_MODEL ?? env.MODEL,
                store: childStore,
                maxTokens: env.CONTEXT_MAX_TOKENS,
                keepTokens: env.CONTEXT_KEEP_TOKENS,
                windowTokens: env.MODEL_CONTEXT_TOKENS,
                outputTokens: env.MODEL_OUTPUT_TOKENS,
                summaryWindowTokens: env.COMPACTION_CONTEXT_TOKENS ?? env.MODEL_CONTEXT_TOKENS,
              }),
            });
          },
        }),
      );
      assembly = { sandbox, registry, skills, lsp: sessionLsp };
      assemblies.set(key, assembly);
    }
    return assembly;
  };
  // Global-root assembly serves LSP (language servers index the whole tree;
  // session dirs are subdirectories of it).
  const globalSandbox = new LocalSandbox(env.WORKSPACE_ROOT, {
    envMode: env.SANDBOX_ENV_MODE,
  });

  // M4: blob store backs attachments (upload endpoint) and spilled results.
  // Shares the workspace disk with the agent-worker (single-node topology).
  const blobStore = new LocalBlobStore(path.join(env.WORKSPACE_ROOT, '.trinity', 'blobs'));
  let attachmentCatalog: AttachmentCatalog = new MemoryAttachmentCatalog();
  const attachmentReader: AttachmentReader = {
    get: (sessionId, uri) =>
      new AttachmentService(blobStore, attachmentCatalog, store).get(sessionId, uri),
    meta: (sessionId, uri) =>
      new AttachmentService(blobStore, attachmentCatalog, store).meta(sessionId, uri),
  };

  const databaseUrl = process.env['DATABASE_URL'];
  if (env.SCHEDULING_ENABLED && (!databaseUrl || !env.REDIS_URL))
    throw new Error('Scheduling requires PostgreSQL, Redis and matching enabled workers');
  if (env.FIRECRACKER_NODES.length && (!databaseUrl || !env.NODE_RUNTIME_TOKEN))
    throw new Error('Firecracker node management requires PostgreSQL and NODE_RUNTIME_TOKEN');
  let store: SessionStore = new MemorySessionStore();

  // M4 wiring for the inline-mode Loop (distributed turns run on the
  // agent-worker, which carries the same assembly — see apps/agent-worker).
  let lsp: LspService | null = null;
  let context: ContextManager | null = null;
  const providerPolicy = new ProviderEndpointPolicy(env.LLM_PROVIDER_DESTINATIONS);
  const providerCredentials = infrastructureCredentials(
    env.LLM_CREDENTIAL_KEY_ID,
    env.LLM_CREDENTIAL_KEYS,
  );
  let llmConfiguration: PgLlmConfigurationStore | undefined;
  let telegramIntegration: Parameters<typeof buildServer>[0]['telegramIntegration'];
  let webResearchBinding: PgWebResearchBindingStore | undefined;
  let webResearchLimiter: PgWebResearchRateLimiter | undefined;
  let webResearchProvider: DeepSeekWebResearchProvider | undefined;
  let llmOperations: PgLlmProviderOperations | undefined;
  let llmRouting: TenantLlmRouting | undefined;
  const llm = new AiSdkGateway(undefined, {
    providerFetch: providerPolicy.fetch,
    reasoningBudgetTokens: env.REASONING_BUDGET_TOKENS,
    reasoningEffort: env.REASONING_EFFORT,
  });
  const resolveBlob = async (uri: string, sessionId: string): Promise<Uint8Array> => {
    const bytes = await readAttachmentBlob(blobStore, attachmentReader, sessionId, uri, store);
    if (bytes === null) throw new Error(`blob not found: ${uri}`);
    return bytes;
  };
  const m4LoopExtras = (
    workspaceRoot: string,
    sessionId: string,
    companionRegistry?: CoreToolRegistry,
  ): ConstructorParameters<typeof CoreAgentLoop>[0] => ({
    resolveClockTimezone: () => resolveClockTimezone(sessionId),
    resolveToolPreferences: async () => {
      if (!auth) return { disabledTools: [] };
      const owner = await auth.metas.get(sessionId);

      if (!owner || owner.closedAt) throw new Error('Tool preferences owner unavailable');

      return {
        ...((await auth?.users.getToolPreferences?.(owner.tenantId, owner.userId)) ?? {
          disabledTools: [],
        }),
        webResearchPreference:
          owner.profile === 'companion' ? 'api' : await webResearchPreferenceForSession(sessionId),
        ...(owner.policy !== undefined ? { sessionPolicy: owner.policy } : {}),
      };
    },
    llm,
    routing: llmRouting,
    model: env.MODEL,
    pricing: env.modelPricing,
    maxSteps: env.MAX_TURN_STEPS,
    verification: true,
    maxContextTokens: env.MODEL_CONTEXT_TOKENS,
    maxOutputTokens: env.MODEL_OUTPUT_TOKENS,
    execution: new EventTaskExecution(
      store,
      {
        maxSteps: env.MAX_TURN_STEPS,
        maxRequests: env.TASK_MAX_REQUESTS,
        maxToolCalls: env.TASK_MAX_TOOL_CALLS,
        maxTokens: env.TASK_MAX_TOKENS,
        maxDurationMs: env.TASK_MAX_DURATION_MS,
        reserveRequests: 3,
        reserveTokens: 16_384,
        maxCost: env.TASK_MAX_COST
          ? [{ currency: env.TASK_MAX_COST.slice(0, 3), amount: env.TASK_MAX_COST.slice(4) }]
          : [],
      },
      env.modelPricing,
    ),
    systemPrompt: env.SYSTEM_PROMPT,
    tools: companionRegistry ?? assemblyFor(workspaceRoot, sessionId).registry,
    companion,
    personalContext,
    stableContextSegments: env.CONTEXT_SEGMENTS_ENABLED,
    sessionMetas: auth?.metas,
    skills: companionRegistry ? undefined : assemblyFor(workspaceRoot, sessionId).skills,
    store,
    workspaceRoot,
    spill: { store: blobStore, thresholdBytes: env.SPILL_THRESHOLD_BYTES },
    resolveBlob: (uri) => resolveBlob(uri, sessionId),
    // M5: quota gate + usage recording for inline-mode turns (distributed
    // turns carry the same assembly on the agent-worker).
    usage,
  });
  if (env.LSP_ENABLED && env.EXECUTION_DRIVER !== 'firecracker') {
    lsp = new LspService({
      sandbox: globalSandbox,
      readText: async (abs) =>
        (await globalSandbox.readFile(path.relative(env.WORKSPACE_ROOT, abs))).content,
      maxServers: env.LSP_MAX_SERVERS,
    });
  }

  let createLoop:
    ((sessionId: string, workspaceRoot: string) => Promise<CoreAgentLoop>) | undefined = async (
    sessionId,
    workspaceRoot,
  ) => {
    context ??= new ContextManager({
      llm,
      model: env.COMPACTION_MODEL ?? env.MODEL,
      store,
      maxTokens: env.CONTEXT_MAX_TOKENS,
      keepTokens: env.CONTEXT_KEEP_TOKENS,
      windowTokens: env.MODEL_CONTEXT_TOKENS,
      outputTokens: env.MODEL_OUTPUT_TOKENS,
      summaryWindowTokens: env.COMPACTION_CONTEXT_TOKENS ?? env.MODEL_CONTEXT_TOKENS,
    });
    const owner = await auth?.metas.get(sessionId);
    const isCompanion = owner?.profile === 'companion';
    let companionRegistry: CoreToolRegistry | undefined;
    if (isCompanion) {
      if (!companion || !companionMemory || !auth) throw new Error('Companion unavailable');
      companionRegistry = new CoreToolRegistry(noWorkspaceSandbox);
      companionRegistry.register(createReadBlobTool(blobStore, attachmentReader, store));
      companionRegistry.register(
        createCompanionRecallTool({ companion, memory: companionMemory, metas: auth.metas }),
      );
      companionRegistry.register(
        createBrowserTool({
          publicResearchOnly: true,
          now: () => new Date(),
          store,
          blobs: blobStore,
          webResearch: {
            provider: webResearchProvider,
            limiter: webResearchLimiter,
            resolvePreference: async () => 'api',
          },
        }),
      );
    }
    return new CoreAgentLoop({
      ...m4LoopExtras(workspaceRoot, sessionId, companionRegistry),
      context,
      // Inline mode keeps turns in-process; diagnostics injection mirrors the
      // worker assembly (docs/design.md §9).
      augmentSystem:
        !isCompanion && assemblyFor(workspaceRoot, sessionId).lsp
          ? makeDiagnosticsAugment(assemblyFor(workspaceRoot, sessionId).lsp!, () => store)
          : undefined,
    });
  };

  const readinessProbes: Array<() => Promise<unknown>> = [];
  let messageOutbox: PgPrivateMessageOutbox | undefined;
  let manualMessages: PgMessageForwarding | undefined;
  let capabilityChanges: PgCapabilityChanges | undefined;
  let queue: RedisTurnQueue | undefined;
  let eventReader: RedisSessionEventReader | undefined;
  let liveEvents: RedisLiveEventSubscriber | undefined;
  let auth: Parameters<typeof buildServer>[0]['auth'];
  const webResearchPreferenceForSession = async (
    sessionId: string,
  ): Promise<WebResearchProviderPreference> => {
    if (!auth?.users.getWebResearchPreference) return 'browser';
    const owner = await auth.metas.get(sessionId);
    if (!owner || owner.closedAt) throw new Error('Web research preference owner unavailable');
    const [accountDefault, events] = await Promise.all([
      auth.users.getWebResearchPreference(owner.tenantId, owner.userId),
      store.load(sessionId),
    ]);
    return resolveWebResearchSessionPreference(accountDefault, events).effective;
  };
  let audit: BusAuditEmitter | undefined;
  let auditQuery: PgAuditStore | undefined;
  let approvals: RedisApprovalHub | undefined;
  let approvalStore: PgApprovalStore | undefined;
  let turnCancel: RedisTurnCancelPublisher | undefined;
  let defaultPolicy: ReturnType<typeof parsePermissionPolicy> | undefined;
  let usage: PgUsageStore | undefined;
  // WebRTC media plane (docs/webrtc-media-design.md): composed only with the
  // auth stack (Redis-backed media tokens) AND a configured ASR upstream.
  let mediaTokens: MediaTokenPort | undefined;
  let mediaGateway: MediaGatewayPort | undefined;
  let teams: PgTeamStore | undefined;
  let runPool: ReturnType<typeof createPool> | undefined;
  let sessionRuns: PgSessionRuns | undefined;
  let schedules: PgScheduleStore | undefined;
  let calendar: PgCalendarStore | undefined;
  let environments: EnvironmentController | undefined;
  let promptDispatcher: PgPromptDispatcher | undefined;
  let deferredTools: PgDeferredToolApprovalStore | undefined;
  let companionMemory: PgCompanionStore | undefined;
  let companion: Companion | undefined;
  let memory: PgMemoryStore | undefined;
  let conversationIndex: PgConversationIndex | undefined;
  let personalContext: PersonalContextPort | undefined;
  let memoryEvolution: PgMemoryEvolutionStore | undefined;
  let semanticRecall: SemanticRecallPort | undefined;

  if (databaseUrl) {
    const pool = createPool(databaseUrl);
    const db = createDb(pool);
    if (env.SCHEDULING_ENABLED && env.LLM_CREDENTIAL_KEY_ID && env.LLM_CREDENTIAL_KEYS) {
      telegramIntegration = {
        store: new PgTelegramIntegrationStore(db),
        credentials: providerCredentials,
        request: createTelegramFetch(process.env.TELEGRAM_HTTPS_PROXY),
        publicResearchAvailable: async (owner) =>
          Boolean(await webResearchProvider?.capabilities(owner)),
      };
    }
    messageOutbox = new PgPrivateMessageOutbox(db);
    readinessProbes.push(() => pool.query('select 1'));
    runPool = createPool(databaseUrl);
    attachmentCatalog = new PgAttachmentCatalog(db, runPool);
    manualMessages = new PgMessageForwarding(
      db,
      new AttachmentService(blobStore, attachmentCatalog, store),
    );
    sessionRuns = new PgSessionRuns(runPool);
    if (env.SCHEDULING_ENABLED && env.REDIS_URL) {
      schedules = new PgScheduleStore(db);
      calendar = new PgCalendarStore(db, createCalendarPush(process.env));
    }
    if (env.FIRECRACKER_NODES.length) {
      if (!env.NODE_RUNTIME_TOKEN)
        throw new Error('NODE_RUNTIME_TOKEN required for Firecracker hosts');
      const runtimes = new Map(
        env.FIRECRACKER_NODES.map((node) => [
          node.id,
          new HttpNodeRuntime(node.endpoint, env.NODE_RUNTIME_TOKEN!),
        ]),
      );
      environments = new EnvironmentController(
        new PgEnvironmentStore(db, runPool),
        env.FIRECRACKER_NODES,
        runtimes,
      );
    }
    store = new PgSessionStore(db);
    // M5: token metering read side (docs/design.md §17).
    usage = new PgUsageStore(db);

    if (env.REDIS_URL) {
      const redis = createRedis(env.REDIS_URL);
      readinessProbes.push(async () => {
        if (redis.status !== 'ready') throw new Error('Redis unavailable');
        await redis.ping();
      });
      const bus = new RedisEventBus(redis);
      const publisher = new RedisSessionEventPublisher(redis);
      store = new PublishingSessionStore(store, publisher);
      if (env.SCHEDULING_ENABLED) deferredTools = new PgDeferredToolApprovalStore(db, publisher);
      queue = new RedisTurnQueue({ url: env.REDIS_URL });
      eventReader = new RedisSessionEventReader(redis, { store });
      liveEvents = new RedisLiveEventSubscriber(redis);
      audit = new BusAuditEmitter(bus);
      auditQuery = new PgAuditStore(db);
      // M3: approvals + cross-process session/cancel (docs/design.md §12.2, §6.3).
      approvals = new RedisApprovalHub(redis);
      approvalStore = new PgApprovalStore(db);
      turnCancel = new RedisTurnCancelPublisher(redis);
      mediaTokens = new RedisMediaTokens(redis);
      // Turns run on the agent-worker; this process only enqueues.
      createLoop = undefined;
    }
    if (env.SPEECH_ASR_URL && mediaTokens) {
      mediaGateway = new WeriftMediaGateway({ asrUrl: env.SPEECH_ASR_URL });
    }
    if (env.DEFAULT_PERMISSION_POLICY) {
      defaultPolicy = parsePermissionPolicy(env.DEFAULT_PERMISSION_POLICY);
    }

    // Auth/RBAC (M2): fail-closed — no TOKEN_SECRET, no auth materialization.
    if (!env.TOKEN_SECRET) {
      throw new Error('TOKEN_SECRET is required when DATABASE_URL is set (auth is mandatory, M2)');
    }
    const hasher = new ScryptPasswordHasher();
    const users = new PgUserStore(db, hasher);
    const metas = new PgSessionMetaStore(db);
    if (env.EXECUTION_DRIVER === 'firecracker') {
      if (!environments) throw new Error('Environment controller unavailable');
      guestRouter = new FirecrackerGuestRouter(
        environments,
        new PgEnvironmentStore(db, runPool),
        metas,
        users,
        env.FIRECRACKER_NODES,
        env.NODE_RUNTIME_TOKEN!,
        env.WORKSPACE_ROOT,
      );
    }
    memory = new PgMemoryStore(db);
    companionMemory = new PgCompanionStore(db);
    companion = new Companion(companionMemory, companionMemory, store);
    conversationIndex = new PgConversationIndex(db);
    personalContext = new PersonalContext(memory, conversationIndex, store);
    teams = new PgTeamStore(db);

    // First-boot bootstrap: provision the default tenant + admin exactly once.
    if ((await countUsers(db)) === 0) {
      if (!env.ADMIN_PASSWORD) {
        throw new Error(
          'ADMIN_PASSWORD is required for first-boot admin provisioning (users table is empty)',
        );
      }
      const tenant = await createTenant(db, 'default');
      try {
        await users.createUser({
          tenantId: tenant.id,
          email: env.ADMIN_EMAIL,
          passwordHash: await hasher.hash(env.ADMIN_PASSWORD),
          role: 'admin',
        });
        console.log(`[server] bootstrapped tenant ${tenant.id} with admin ${env.ADMIN_EMAIL}`);
      } catch {
        // Concurrent first boots: unique email constraint — already provisioned.
      }
    }

    if (queue) {
      capabilityChanges = new PgCapabilityChanges(db);
      promptDispatcher = new PgPromptDispatcher(pool, db, queue, deferredTools);
      await promptDispatcher.start();
    }
    llmConfiguration = new PgLlmConfigurationStore(db);
    webResearchBinding = new PgWebResearchBindingStore(db);
    webResearchLimiter = new PgWebResearchRateLimiter(db);
    webResearchProvider = new DeepSeekWebResearchProvider({
      bindings: webResearchBinding,
      configuration: llmConfiguration,
      credentials: providerCredentials,
      policy: providerPolicy,
    });
    llmOperations = new PgLlmProviderOperations(db);
    llmRouting = new TenantLlmRouting(
      llmConfiguration,
      providerCredentials,
      providerPolicy,
      users,
      store,
      metas,
      teams,
      llmOperations,
    );
    if (env.MEMORY_EVOLUTION_ENABLED) {
      memoryEvolution = new PgMemoryEvolutionStore(db);
      personalContext = new EvolutionPersonalContext(
        new PersonalContext(memory, conversationIndex, store, memoryEvolution),
        memoryEvolution,
        store,
      );
      const embedding = env.MEMORY_EMBEDDING_MODEL
        ? new AiSdkEmbeddingGateway(env.MEMORY_EMBEDDING_MODEL, {
            configuration: llmConfiguration,
            credentials: providerCredentials,
            policy: providerPolicy,
            store,
            metas,
            usage: usage!,
            users,
            pricing: env.modelPricing,
          })
        : undefined;
      semanticRecall = new SemanticRecall(
        conversationIndex!,
        embedding ? new PgEpisodeVectorStore(db) : undefined,
        embedding,
      );
    }
    auth = { tokens: new HmacTokenService(env.TOKEN_SECRET), users, metas, hasher };
  } else if (env.REDIS_URL) {
    throw new Error('REDIS_URL requires DATABASE_URL (distributed mode needs the PG event log)');
  }

  const app = await buildServer(
    {
      store,
      llmConfiguration,
      llmOperations,
      llmProbeGateway: llm,
      llmPricing: env.modelPricing,
      llmCredentials: providerCredentials,
      llmEndpointPolicy: providerPolicy,
      telegramIntegration,
      webResearchBinding,
      webResearchAvailability: async (identity) =>
        (await webResearchProvider?.capabilities({
          tenantId: identity.tenantId,
          userId: identity.userId,
        }))
          ? { apiAvailable: true, unavailableReason: null }
          : {
              apiAvailable: false,
              unavailableReason: 'DeepSeek web research is not configured or currently available.',
            },
      companion,
      companionMemory,
      memory,
      memoryEvolution,
      sessionRuns,
      conversationIndex,
      workspaceRoot: env.WORKSPACE_ROOT,
      createLoop,
      queue,
      eventReader,
      isReady: createReadinessCheck(readinessProbes),
      liveEvents,
      auth,
      teams,
      audit,
      auditQuery,
      approvals,
      approvalStore,
      deferredMessageApprovals: messageOutbox,
      manualMessages,
      capabilityChanges,
      deferredToolDecisions: deferredTools,
      turns: turnCancel ? { cancel: (sid) => turnCancel!.cancel(sid) } : undefined,
      defaultPolicy,
      blobs: blobStore,
      attachmentCatalog,
      workspaceSandbox: (sessionId, root) => assemblyFor(root, sessionId).sandbox,
      browserInteraction: browserRuntime ?? undefined,
      browserPreview:
        browserRuntime ??
        (env.BROWSER_CDP_ENDPOINT && auth
          ? {
              preview: async (sessionId, signal) => {
                const meta = await auth.metas.get(sessionId);
                if (!meta || meta.closedAt || !meta.workspaceUri) return { state: 'unavailable' };
                const sandbox = new LocalSandbox(meta.workspaceUri, {
                  envMode: env.SANDBOX_ENV_MODE,
                });
                const access = new TrustedCdpBrowserAccess({
                  endpoint: env.BROWSER_CDP_ENDPOINT!,
                  sandbox,
                  store,
                  authorizeSession: (id, active) =>
                    isCdpSessionOwner(
                      id,
                      auth!.metas,
                      auth!.users,
                      { id: env.BROWSER_CDP_OWNER_ID, email: env.ADMIN_EMAIL },
                      active,
                    ),
                });
                return captureCommittedCdpPreview(
                  store,
                  access,
                  agentBrowserDriver,
                  {
                    sessionId,
                    callId: 'user-preview',
                    sandbox,
                    workspaceRoot: meta.workspaceUri,
                    signal,
                  },
                  () => new Date(),
                );
              },
            }
          : undefined),
      schedules,
      calendar,
      environments,
      environmentMaintenance: environments,
      firecrackerMaintenanceToken: env.FIRECRACKER_MAINTENANCE_TOKEN,
      usage,
      quotaAdmin: usage,
      speech: { asrUrl: env.SPEECH_ASR_URL, ttsUrl: env.SPEECH_TTS_URL },
      mediaTokens,
      mediaGateway,
    },
    { logger: true },
  );

  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info(
    `trinity-harness server listening on http://${env.HOST}:${env.PORT} ` +
      `(mode: ${queue ? 'distributed' : databaseUrl ? 'pg-inline' : 'memory-inline'})`,
  );

  // M5 graceful drain (docs/design.md §16): stop accepting, drain in-flight.
  const shutdown = async (): Promise<void> => {
    await app.close();
    await promptDispatcher?.dispose();
    await Promise.all(
      [...new Set([lsp, ...[...assemblies.values()].map((assembly) => assembly.lsp)])].map(
        (service) => service?.dispose(),
      ),
    );
    await runPool?.end();
    await telemetry?.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
