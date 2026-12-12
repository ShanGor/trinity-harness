import { Companion } from '@trinity-harness/companion';
import { PgCompanionStore } from '@trinity-harness/db';
import { noWorkspaceSandbox, createCompanionRecallTool } from '@trinity-harness/core';
import { PgCapabilityChanges } from '@trinity-harness/db';
import {
  type PermissionPolicy,
  type TurnOutcome,
  intersectPermissionPolicies,
  parsePermissionPolicy,
  TELEGRAM_LIVE_BROWSER,
  telegramToolPolicy,
} from '@trinity-harness/contracts';
import { PgTelegramChatStore } from '@trinity-harness/db';
import { PgDeferredToolApprovalStore } from '@trinity-harness/db';
import { createSendMessageTool } from '@trinity-harness/core';
import { PgPrivateMessageOutbox } from '@trinity-harness/db';
import {
  EvolutionPersonalContext,
  SemanticRecall,
  createMemoryProposalTool,
  createMemoryMergeTool,
} from '@trinity-harness/memory';
import { AiSdkEmbeddingGateway } from '@trinity-harness/core';
import { PgMemoryEvolutionStore, PgEpisodeVectorStore } from '@trinity-harness/db';
import type { PersonalContextPort, SemanticRecallPort } from '@trinity-harness/contracts';
import { createCalendarTool, createCalendarPush } from '@trinity-harness/core';
import { PgCalendarStore } from '@trinity-harness/db';
import { createPersonaTool } from '@trinity-harness/core';
import { PgAttachmentCatalog } from '@trinity-harness/db';
import { AttachmentService, readAttachmentBlob } from '@trinity-harness/core';
import type { AttachmentCatalog, AttachmentReader } from '@trinity-harness/contracts';
import { randomUUID } from 'node:crypto';
import type { SandboxPort, WebResearchProviderPreference } from '@trinity-harness/contracts';
import {
  RemoteSandbox,
  RemoteSkillCatalog,
  FirecrackerGuestRouter,
  EnvironmentController,
  HttpNodeRuntime,
} from '@trinity-harness/core';
import { PgEnvironmentStore } from '@trinity-harness/db';
import { createRecallTool } from '@trinity-harness/core';
import { PgSessionRuns } from '@trinity-harness/db';
import { PersonalContext } from '@trinity-harness/core';
import { PgMemoryStore, PgConversationIndex, PgTeamStore } from '@trinity-harness/db';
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
  CoreAgentLoop,
  CoreToolRegistry,
  createLspTools,
  createReadBlobTool,
  createResearchTool,
  createBrowserTool,
  HttpBrowserRuntime,
  TrustedCdpBrowserAccess,
  isCdpSessionOwner,
  ScryptPasswordHasher,
  createSkillTool,
  FileSkillCatalog,
  SkillRuntime,
  resolveWebResearchSessionPreference,
  createSubagentTool,
  editFileTool,
  deleteFileTool,
  WorkspaceRevisionService,
  workspaceOperationId,
  sessionWorkspaceRoot,
  ArtifactRevisionService,
  createRevisionTool,
  globTool,
  LocalBlobStore,
  S3BlobStore,
  LocalSandbox,
  LspService,
  makeDiagnosticsAugment,
  MemorySessionStore,
  readFileTool,
  writeFileTool,
} from '@trinity-harness/core';
import {
  createDb,
  createPool,
  PgApprovalStore,
  PgSessionMetaStore,
  PgUserStore,
  PgLlmConfigurationStore,
  PgLlmProviderOperations,
  PgSessionStore,
  PgUsageStore,
  PgScheduleStore,
  PgWebResearchBindingStore,
  PgWebResearchRateLimiter,
  PgWorkspaceRevisionStore,
  PgArtifactRevisionStore,
} from '@trinity-harness/db';
import {
  BusAuditEmitter,
  createRedis,
  createTurnWorker,
  PublishingSessionStore,
  RedisApprovalRequester,
  RedisEventBus,
  RedisLiveEventPublisher,
  RedisSessionEventPublisher,
  RedisTurnCancelSubscriber,
  RedisTurnQueue,
  TURN_QUEUE_NAME,
} from '@trinity-harness/redis';
import { startTelemetry } from '@trinity-harness/otel';
import { metrics } from '@opentelemetry/api';

import { loadWorkerEnv } from './env.js';
import { createTurnHandler, createTurnFailureHandler } from './worker.js';

/**
 * Composition root for the agent worker (AGENTS.md §3.2): PG event log +
 * Redis stream publishing + BullMQ turn consumption. Stateless besides the
 * connections it owns; the event log is the source of truth (design.md §16).
 * M4 adds the Context Manager (compaction), tool-result spill, LSP tools and
 * the subagent tool (docs/design.md §7/§8/§9).
 */
async function main(): Promise<void> {
  // M5 OTel (docs/design.md §17): no-op unless OTEL_EXPORTER_OTLP_ENDPOINT /
  // OTEL_PROMETHEUS_PORT is set.
  const telemetry = startTelemetry({});
  if (telemetry) {
    console.log('[agent-worker] OTel SDK started');
  }
  const env = loadWorkerEnv();
  const browserRuntime =
    env.BROWSER_DRIVER === 'zendriver'
      ? new HttpBrowserRuntime(env.BROWSER_RUNTIME_ENDPOINT!, env.BROWSER_RUNTIME_TOKEN!)
      : undefined;
  const skillCatalog = new FileSkillCatalog({
    bundledDirectories: [fileURLToPath(new URL('../../../skills/', import.meta.url))],
    configuredDirectories: env.SKILL_DIRS.map((directory) => path.resolve(directory)),
  });
  const pool = createPool(env.DATABASE_URL);
  const workspaceLockPool = createPool(env.DATABASE_URL);
  const runPool = createPool(env.DATABASE_URL);
  const db = createDb(pool);
  let messageOutbox = new PgPrivateMessageOutbox(db);

  const redis = createRedis(env.REDIS_URL);
  const publisher = new RedisSessionEventPublisher(redis);
  const deferredTools = env.SCHEDULING_ENABLED
    ? new PgDeferredToolApprovalStore(db, publisher)
    : undefined;
  const bus = new RedisEventBus(redis);
  const store = new PublishingSessionStore(new PgSessionStore(db), publisher);
  const skills = new SkillRuntime(skillCatalog, store, {
    browserCdpEndpoint: env.BROWSER_CDP_ENDPOINT,
    managedBrowser: env.BROWSER_DRIVER === 'zendriver',
  });
  const metas = new PgSessionMetaStore(db);
  const memory = new PgMemoryStore(db);
  const companionMemory = new PgCompanionStore(db);
  const companion = new Companion(companionMemory, companionMemory, store);
  const calendar = env.SCHEDULING_ENABLED
    ? new PgCalendarStore(db, createCalendarPush(process.env))
    : undefined;
  const conversationIndex = new PgConversationIndex(db);
  let personalContext: PersonalContextPort = new PersonalContext(memory, conversationIndex, store);
  const memoryEvolution = env.MEMORY_EVOLUTION_ENABLED ? new PgMemoryEvolutionStore(db) : undefined;
  let semanticRecall: SemanticRecallPort | undefined;
  if (memoryEvolution)
    personalContext = new EvolutionPersonalContext(
      new PersonalContext(memory, conversationIndex, store, memoryEvolution),
      memoryEvolution,
      store,
    );
  const browserUsers = new PgUserStore(db, new ScryptPasswordHasher());
  // M5: token metering — the loop records usage and gates model calls on the
  // tenant quota before every request (docs/design.md §17).
  const usage = new PgUsageStore(db);
  const environmentStore = new PgEnvironmentStore(db, runPool);
  const guestRouter =
    env.EXECUTION_DRIVER === 'firecracker'
      ? new FirecrackerGuestRouter(
          new EnvironmentController(
            environmentStore,
            env.FIRECRACKER_NODES,
            new Map(
              env.FIRECRACKER_NODES.map((node) => [
                node.id,
                new HttpNodeRuntime(node.endpoint, env.NODE_RUNTIME_TOKEN!),
              ]),
            ),
          ),
          environmentStore,
          metas,
          browserUsers,
          env.FIRECRACKER_NODES,
          env.NODE_RUNTIME_TOKEN!,
          env.WORKSPACE_ROOT,
          fetch,
          {
            currentWorkspaceFence: async (identity) =>
              (await workspaceCatalog.ensure(identity)).executionFence,
            materialize: async ({ sessionId, tenantId, workspaceUri, rpc, signal }) => {
              return workspaceRevisions.materialize({
                workspace: { tenantId, workspaceUri },
                sandbox: new RemoteSandbox(rpc, sessionId),
                sessionId,
                signal,
              });
            },
            onLocalOnlyLoss: async (sessionId): Promise<void> => {
              await store.append(sessionId, [
                {
                  type: 'message/assistant',
                  eventId: randomUUID(),
                  at: new Date().toISOString(),
                  phase: 'progress',
                  surfaceOp: 'append',
                  content: [
                    {
                      kind: 'text',
                      text: 'The replacement VM recovered the latest durable workspace revision. Newer local-only changes were not recoverable from the lost source disk.',
                    },
                  ],
                },
              ]);
            },
            onWaiting: async (sessionId): Promise<void> => {
              await store.append(sessionId, [
                {
                  type: 'message/assistant',
                  eventId: randomUUID(),
                  at: new Date().toISOString(),
                  phase: 'progress',
                  surfaceOp: 'append',
                  content: [
                    { kind: 'text', text: 'I’m getting your PC ready. This may take a moment…' },
                  ],
                },
              ]);
            },
          },
        )
      : undefined;
  // M5: sandbox env scrubbing — worker secrets never reach tool children.
  //
  // Per-session workspaces (docs/design.md §15): every session is sandboxed
  // to its own directory ($WORKSPACE_ROOT/<user_id> or <team_id>), so the
  // sandbox + tool registries are built PER ROOT and cached — the sandbox's
  // path-escape check is the isolation boundary between users/teams.
  if (env.S3_BUCKET && (!env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY))
    throw new Error('S3 credentials are required when S3_BUCKET is configured');
  const blobStore = env.S3_BUCKET
    ? new S3BlobStore({
        bucket: env.S3_BUCKET,
        region: env.S3_REGION ?? 'us-east-1',
        endpoint: env.S3_ENDPOINT,
        prefix: env.S3_PREFIX,
        maxBytes: Math.max(env.WORKSPACE_MAX_FILE_BYTES, 128 * 1024 * 1024),
        credentials: {
          accessKeyId: env.S3_ACCESS_KEY_ID!,
          secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
          sessionToken: env.S3_SESSION_TOKEN,
        },
      })
    : new LocalBlobStore(path.join(env.WORKSPACE_ROOT, '.trinity', 'blobs'));
  const workspaceCatalog = new PgWorkspaceRevisionStore(db, createDb(workspaceLockPool));
  const artifactCatalog = new PgArtifactRevisionStore(db);
  const workspaceRevisions = new WorkspaceRevisionService(
    workspaceCatalog,
    artifactCatalog,
    blobStore,
    {
      revisionLimit: env.WORKSPACE_REVISION_LIMIT,
      quotaBytes: env.WORKSPACE_QUOTA_BYTES,
      maxFileBytes: env.WORKSPACE_MAX_FILE_BYTES,
      maxEntries: env.WORKSPACE_MAX_ENTRIES,
      maxDepth: env.WORKSPACE_MAX_DEPTH,
      topology: blobStore.topology ?? 'single-node',
      scratchConfigured: true,
    },
    store,
  );
  const artifactRevisions = new ArtifactRevisionService(
    artifactCatalog,
    workspaceCatalog,
    workspaceRevisions,
    blobStore,
    env.ARTIFACT_DELETED_RETENTION,
    Math.min(env.WORKSPACE_MAX_FILE_BYTES, 5 * 1024 * 1024),
    store,
  );
  messageOutbox = new PgPrivateMessageOutbox(
    db,
    undefined,
    undefined,
    undefined,
    async (source, paths, expectedVersions) => {
      const meta = await metas.get(source.sessionId);
      if (!meta?.workspaceUri) throw new Error('Workspace unavailable');
      const published = await artifactRevisions.publish({
        workspace: { tenantId: source.tenantId, workspaceUri: meta.workspaceUri },
        sandbox: assemblyFor(meta.workspaceUri, source.sessionId, false).sandbox,
        operationId: workspaceOperationId(
          `send:${source.sessionId}:${source.promptId}:${source.callId}`,
        ),
        source: {
          kind: 'publish',
          checkpoint: 'send_message',
          sessionId: source.sessionId,
          promptId: source.promptId,
        },
        files: paths.map((path) => ({
          path,
          version: expectedVersions?.find((item) => item.path === path)?.version,
        })),
      });
      return published.map((item) => ({
        path: item.sourcePath,
        version: item.hash,
        artifactId: item.id,
        lineageId: item.lineageId,
        artifactVersion: item.version,
      }));
    },
  );
  const attachmentCatalog: AttachmentCatalog = new PgAttachmentCatalog(db, runPool);
  const attachmentReader: AttachmentReader = {
    get: (sessionId, uri) =>
      new AttachmentService(blobStore, attachmentCatalog, store).get(sessionId, uri),
    meta: (sessionId, uri) =>
      new AttachmentService(blobStore, attachmentCatalog, store).meta(sessionId, uri),
  };

  // M4: LSP service + tools (lazy per-workspace language servers, §9). Rooted
  // at the deployment root so it can index every session subdirectory.
  const globalSandbox = new LocalSandbox(env.WORKSPACE_ROOT, {
    envMode: env.SANDBOX_ENV_MODE,
  });
  const lsp =
    env.LSP_ENABLED && !guestRouter
      ? new LspService({
          sandbox: globalSandbox,
          readText: async (abs) =>
            (await globalSandbox.readFile(path.relative(env.WORKSPACE_ROOT, abs))).content,
          maxServers: env.LSP_MAX_SERVERS,
        })
      : null;

  const resolveBlob = async (uri: string, sessionId: string): Promise<Uint8Array> => {
    const bytes = await readAttachmentBlob(blobStore, attachmentReader, sessionId, uri, store);
    if (bytes === null) throw new Error(`blob not found: ${uri}`);
    return bytes;
  };

  const providerPolicy = new ProviderEndpointPolicy(env.LLM_PROVIDER_DESTINATIONS);
  const providerCredentials = infrastructureCredentials(
    env.LLM_CREDENTIAL_KEY_ID,
    env.LLM_CREDENTIAL_KEYS,
  );
  const llmConfiguration = new PgLlmConfigurationStore(db);
  const webResearchBinding = new PgWebResearchBindingStore(db);
  const webResearchLimiter = new PgWebResearchRateLimiter(db);
  const webResearchProvider = new DeepSeekWebResearchProvider({
    bindings: webResearchBinding,
    configuration: llmConfiguration,
    credentials: providerCredentials,
    policy: providerPolicy,
  });

  interface RootAssembly {
    sandbox: SandboxPort;
    skills: SkillRuntime;
    lsp: LspService | null;
    registry: CoreToolRegistry;
  }
  const telegramChat = new PgTelegramChatStore(db);
  const assemblies = new Map<string, RootAssembly>();
  const resolveClockTimezone = async (sessionId: string): Promise<string | undefined> => {
    const owner = await metas.get(sessionId);
    if (!owner || owner.closedAt || owner.scope !== 'personal') return undefined;
    return (await browserUsers.getHistoryPreferences(owner.tenantId, owner.userId))?.timezone;
  };
  const currentTelegramPolicy = async (
    sessionId: string,
    policy: string | undefined,
    liveBrowser: boolean,
  ): Promise<{ effective: string; channel: PermissionPolicy }> => {
    const channel = telegramToolPolicy(
      (await telegramChat.toolSettingsForSession(sessionId)) ?? {},
    );
    if (liveBrowser && channel.tools[TELEGRAM_LIVE_BROWSER] !== 'allowed')
      throw new Error('Telegram browser access changed. Send a new message to continue.');
    return {
      channel,
      effective: JSON.stringify(
        intersectPermissionPolicies(
          channel,
          parsePermissionPolicy(policy ?? 'workspace-write'),
          [],
        ),
      ),
    };
  };
  const assemblyFor = (
    root: string,
    sessionId: string,
    publicResearchOnly: boolean,
  ): RootAssembly => {
    const key = publicResearchOnly ? `telegram:${sessionId}` : sessionId;
    let assembly = assemblies.get(key);
    if (assembly) return assembly;
    const sandbox: SandboxPort = guestRouter
      ? new RemoteSandbox(guestRouter, sessionId)
      : new LocalSandbox(root, {
          envMode: env.SANDBOX_ENV_MODE,
          scratchRoot: path.join(env.SCRATCH_ROOT, sessionId),
          scratchQuotaBytes: env.SCRATCH_QUOTA_BYTES,
        });
    const catalog = guestRouter ? new RemoteSkillCatalog(guestRouter, sessionId) : skillCatalog;
    const sessionSkills = guestRouter
      ? new SkillRuntime(catalog, store, { managedBrowser: true })
      : skills;
    const sessionLsp =
      guestRouter && env.LSP_ENABLED
        ? new LspService({
            sandbox,
            readText: async (file) => (await sandbox.readFile(file)).content,
            maxServers: env.LSP_MAX_SERVERS,
          })
        : lsp;
    const registry = new CoreToolRegistry(sandbox);
    registry.register(
      createRevisionTool({
        revisions: workspaceRevisions,
        sessionId,
        resolve: async () => {
          const meta = await metas.get(sessionId);
          if (!meta) throw new Error('Workspace owner unavailable');
          const catalog = await workspaceCatalog.ensure({
            tenantId: meta.tenantId,
            workspaceUri: root,
          });
          return {
            workspace: { tenantId: meta.tenantId, workspaceUri: root },
            workspaceId: catalog.id,
          };
        },
      }),
    );
    const authorizeBrowserSession = (sessionId: string, signal?: AbortSignal): Promise<boolean> =>
      isCdpSessionOwner(
        sessionId,
        metas,
        browserUsers,
        { id: env.BROWSER_CDP_OWNER_ID, email: env.ADMIN_EMAIL },
        signal,
      );
    registry.register(createSkillTool(sessionSkills));
    registry.register(createTaskTool(store));
    registry.register(createResearchTool(store, blobStore));
    registry.register(
      createBrowserTool({
        publicResearchOnly,
        runtime: publicResearchOnly ? undefined : browserRuntime,
        store,
        blobs: blobStore,
        now: () => new Date(),
        webResearch: {
          provider: webResearchProvider,
          limiter: webResearchLimiter,
          resolvePreference: async () => webResearchPreferenceForSession(sessionId),
        },
        access:
          !publicResearchOnly && env.BROWSER_CDP_ENDPOINT
            ? new TrustedCdpBrowserAccess({
                endpoint: env.BROWSER_CDP_ENDPOINT,
                sandbox,
                store,
                authorizeSession: authorizeBrowserSession,
              })
            : undefined,
      }),
    );
    for (const tool of [
      readFileTool,
      writeFileTool,
      editFileTool,
      deleteFileTool,
      globTool,
      bashTool,
    ]) {
      registry.register(tool);
    }
    registry.register(createReadBlobTool(blobStore, attachmentReader, store));
    registry.register(createSendMessageTool(messageOutbox));
    if (calendar)
      registry.register(createCalendarTool({ calendar, metas, store, users: browserUsers }));
    registry.register(
      createRecallTool({
        memory,
        index: conversationIndex,
        metas,
        store,
        evolution: memoryEvolution,
        semantic: semanticRecall,
      }),
    );
    if (memoryEvolution)
      registry.register(
        createMemoryProposalTool({
          evolution: memoryEvolution,
          memory,
          metas,
          users: browserUsers,
        }),
      );
    if (memoryEvolution?.merge)
      registry.register(
        createMemoryMergeTool({ evolution: memoryEvolution, memory, metas, users: browserUsers }),
      );
    registry.register(
      createPersonaTool({ memory, metas, store, users: browserUsers, index: conversationIndex }),
    );
    if (sessionLsp) {
      for (const tool of createLspTools(sessionLsp)) {
        registry.register(tool);
      }
    }
    // M4: subagent — child loop with a fresh in-memory context (§8). The child
    // registry reuses the base tools + read_blob, minus subagent (no recursion),
    // sandboxed to the SAME root as the parent turn.
    registry.register(
      createSubagentTool({
        browserAccess: !publicResearchOnly && env.BROWSER_CDP_ENDPOINT ? 'live' : 'saved-only',
        createLoop: ({ parentSessionId, childSessionId, parentPromptId }) => {
          const childStore = new MemorySessionStore();
          const childSkills = new SkillRuntime(catalog, childStore, {
            browserCdpEndpoint: publicResearchOnly ? undefined : env.BROWSER_CDP_ENDPOINT,
          });
          const childRegistry = new CoreToolRegistry(sandbox);
          for (const tool of [
            readFileTool,
            writeFileTool,
            editFileTool,
            deleteFileTool,
            globTool,
            bashTool,
          ]) {
            childRegistry.register(tool);
          }
          childRegistry.register(createReadBlobTool(blobStore, attachmentReader, store));
          childRegistry.register(createSkillTool(childSkills));
          childRegistry.register(createTaskTool(childStore));
          childRegistry.register(createResearchTool(childStore, blobStore));
          childRegistry.register(
            createBrowserTool({
              publicResearchOnly,
              store: childStore,
              blobs: blobStore,
              now: () => new Date(),
              webResearch: {
                provider: webResearchProvider,
                limiter: webResearchLimiter,
                resolvePreference: async () => webResearchPreferenceForSession(parentSessionId),
              },
              access:
                !publicResearchOnly && env.BROWSER_CDP_ENDPOINT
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
          );
          if (sessionLsp) {
            for (const tool of createLspTools(sessionLsp)) childRegistry.register(tool);
          }
          return new CoreAgentLoop({
            resolveClockTimezone: () => resolveClockTimezone(parentSessionId),
            resolveToolPreferences: async () => {
              const owner = await metas.get(parentSessionId);

              if (!owner || owner.closedAt) throw new Error('Tool preferences owner unavailable');

              return {
                ...((await browserUsers.getToolPreferences?.(owner.tenantId, owner.userId)) ?? {
                  disabledTools: [],
                }),
                webResearchPreference: publicResearchOnly
                  ? 'api'
                  : await webResearchPreferenceForSession(parentSessionId),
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
            tools: childRegistry,
            store: childStore,
            skills: childSkills,
            workspaceRoot: root,
            maxSteps: env.MAX_TURN_STEPS,
            verification: true,
            maxContextTokens: env.MODEL_CONTEXT_TOKENS,
            maxOutputTokens: env.MODEL_OUTPUT_TOKENS,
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
            spill: { store: blobStore, thresholdBytes: env.SPILL_THRESHOLD_BYTES },
            usage,
            resolveBlob: (uri) => resolveBlob(uri, childSessionId),
          });
        },
      }),
    );
    assembly = { sandbox, registry, skills: sessionSkills, lsp: sessionLsp };
    assemblies.set(key, assembly);
    return assembly;
  };

  const webResearchPreferenceForSession = async (
    sessionId: string,
  ): Promise<WebResearchProviderPreference> => {
    const owner = await metas.get(sessionId);
    if (!owner || owner.closedAt) throw new Error('Web research preference owner unavailable');
    const [accountDefault, events] = await Promise.all([
      browserUsers.getWebResearchPreference(owner.tenantId, owner.userId),
      store.load(sessionId),
    ]);
    return resolveWebResearchSessionPreference(accountDefault, events).effective;
  };
  const llmOperations = new PgLlmProviderOperations(db);
  const llmRouting = new TenantLlmRouting(
    llmConfiguration,
    providerCredentials,
    providerPolicy,
    browserUsers,
    store,
    metas,
    new PgTeamStore(db),
    llmOperations,
  );
  if (memoryEvolution) {
    const embedding = env.MEMORY_EMBEDDING_MODEL
      ? new AiSdkEmbeddingGateway(env.MEMORY_EMBEDDING_MODEL, {
          configuration: llmConfiguration,
          credentials: providerCredentials,
          policy: providerPolicy,
          store,
          metas,
          usage,
          users: browserUsers,
          pricing: env.modelPricing,
        })
      : undefined;
    semanticRecall = new SemanticRecall(
      conversationIndex,
      embedding ? new PgEpisodeVectorStore(db) : undefined,
      embedding,
    );
  }
  const llm = new AiSdkGateway(undefined, {
    providerFetch: providerPolicy.fetch,
    reasoningBudgetTokens: env.REASONING_BUDGET_TOKENS,
    reasoningEffort: env.REASONING_EFFORT,
  });

  // M4: context manager — compact between steps when over budget (§7).
  const context = new ContextManager({
    llm,
    model: env.COMPACTION_MODEL ?? env.MODEL,
    store,
    maxTokens: env.CONTEXT_MAX_TOKENS,
    keepTokens: env.CONTEXT_KEEP_TOKENS,
    windowTokens: env.MODEL_CONTEXT_TOKENS,
    outputTokens: env.MODEL_OUTPUT_TOKENS,
    summaryWindowTokens: env.COMPACTION_CONTEXT_TOKENS ?? env.MODEL_CONTEXT_TOKENS,
  });

  // M4: LSP diagnostics context injection (design.md §9) — shared helper,
  // failures degrade to no augmentation (never break a turn).

  const finalizeWorkspace = async (
    sessionId: string,
    workspaceRoot: string,
    sandbox: SandboxPort,
    input: {
      promptId: string;
      outcome: 'completed' | 'aborted' | 'error';
      operationId: string;
      signal: AbortSignal;
    },
  ): Promise<void> => {
    const owner = await metas.get(sessionId);
    if (!owner || owner.profile === 'companion') return;
    await workspaceCatalog.ensure({ tenantId: owner.tenantId, workspaceUri: workspaceRoot });
    const revision = await workspaceRevisions.commit({
      workspace: { tenantId: owner.tenantId, workspaceUri: workspaceRoot },
      sandbox,
      source: { kind: 'turn', sessionId, promptId: input.promptId, reason: input.outcome },
      operationId: input.operationId,
      signal: input.signal,
    });
    if (revision.state === 'failed')
      throw Object.assign(new Error('Workspace revision commit failed'), {
        code: revision.failureCode ?? 'WORKSPACE_REVISION_FAILED',
      });
  };
  const executeInWorkspace = async (
    sessionId: string,
    workspaceRoot: string,
    sandbox: SandboxPort,
    promptId: string,
    attemptId: string,
    run: () => Promise<TurnOutcome>,
  ): Promise<TurnOutcome> => {
    const owner = await metas.get(sessionId);
    if (!owner || owner.profile === 'companion') return run();
    const identity = { tenantId: owner.tenantId, workspaceUri: workspaceRoot };
    const catalog = await workspaceCatalog.ensure(identity);
    return workspaceRevisions.exclusive(catalog.id, async () => {
      await workspaceRevisions.beginExecution({
        workspace: identity,
        sandbox,
        attemptId,
        sessionId,
        promptId,
      });
      try {
        const outcome = await run();
        const revision = await workspaceCatalog.findByOperation(catalog.id, attemptId);
        await workspaceRevisions.finishExecution(
          catalog.id,
          attemptId,
          outcome.waitingForApproval === true && !revision ? 'released' : 'completed',
        );
        return outcome;
      } catch (error) {
        // Keep the active attempt as durable recovery ownership when finalization was not valid.
        await workspaceRevisions.finishExecution(catalog.id, attemptId, 'completed');
        throw error;
      }
    });
  };

  const handleTurn = createTurnHandler({
    store,
    metas,
    teams: new PgTeamStore(db),
    users: browserUsers,
    schedules: env.SCHEDULING_ENABLED ? new PgScheduleStore(db) : undefined,
    sessionRuns: new PgSessionRuns(runPool),
    defaultWorkspaceRoot: env.WORKSPACE_ROOT,
    createLoop: async (sessionId, workspaceRoot, admittedPolicy, promptSeq) => {
      const admitted = promptSeq
        ? (await store.loadRange(sessionId, { afterSeq: promptSeq - 1, toSeq: promptSeq }))[0]
            ?.event
        : undefined;
      const promptId =
        admitted?.type === 'message/user'
          ? admitted.eventId
          : admitted?.type === 'prompt/queued'
            ? admitted.promptId
            : undefined;
      const capabilities = new PgCapabilityChanges(db);
      const telegram =
        admittedPolicy?.tools['telegram.channel-origin'] === 'allowed'
          ? await telegramChat.toolSettingsForSession(sessionId)
          : null;
      const liveBrowser = Boolean(
        telegram?.enabledTools?.includes('browser') &&
        admittedPolicy?.tools[TELEGRAM_LIVE_BROWSER] === 'allowed',
      );
      const publicResearchOnly = telegram !== null && !liveBrowser;
      const owner = await metas.get(sessionId);
      const isCompanion = owner?.profile === 'companion';
      let assembly: {
        registry: CoreToolRegistry;
        sandbox?: SandboxPort;
        skills?: SkillRuntime;
        lsp?: LspService | null;
      };
      if (isCompanion) {
        const registry = new CoreToolRegistry(noWorkspaceSandbox);
        registry.register(createReadBlobTool(blobStore, attachmentReader, store));
        registry.register(createCompanionRecallTool({ companion, memory: companionMemory, metas }));
        registry.register(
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
        assembly = { registry };
      } else assembly = assemblyFor(workspaceRoot, sessionId, publicResearchOnly);
      return new CoreAgentLoop({
        resolveClockTimezone: () => resolveClockTimezone(sessionId),
        resolveToolPreferences: async () => {
          const owner = await metas.get(sessionId);
          if (!owner || owner.closedAt) throw new Error('Tool preferences owner unavailable');
          const telegramPolicy = telegram
            ? await currentTelegramPolicy(sessionId, owner.policy, liveBrowser)
            : undefined;
          const basePolicy = telegramPolicy?.effective ?? owner.policy;
          const taskPolicy = promptId
            ? await capabilities.taskPolicy(
                sessionId,
                promptId,
                parsePermissionPolicy(basePolicy ?? 'workspace-write'),
              )
            : undefined;
          if (taskPolicy === null)
            throw new Error(
              'Permission continuation expired or current permissions changed. Review permissions again.',
            );
          const sessionPolicy = taskPolicy ? JSON.stringify(taskPolicy) : basePolicy;
          return {
            capabilityPolicies: {
              conversation: parsePermissionPolicy(owner.policy ?? 'workspace-write'),
              ...(telegramPolicy ? { channel: telegramPolicy.channel } : {}),
            },
            ...((await browserUsers.getToolPreferences?.(owner.tenantId, owner.userId)) ?? {
              disabledTools: [],
            }),
            webResearchPreference:
              isCompanion || publicResearchOnly
                ? 'api'
                : await webResearchPreferenceForSession(sessionId),
            ...(sessionPolicy !== undefined ? { sessionPolicy } : {}),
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
        tools: assembly.registry,
        companion,
        personalContext: isCompanion ? companion : personalContext,
        stableContextSegments: env.CONTEXT_SEGMENTS_ENABLED,
        sessionMetas: metas,
        skills: assembly.skills,
        store,
        workspaceRoot,
        workspaceExecution: isCompanion
          ? undefined
          : (run, execution) => {
              if (!promptId) throw new Error('Committed prompt identity unavailable');
              return executeInWorkspace(
                sessionId,
                workspaceRoot,
                assembly.sandbox!,
                promptId,
                execution.attemptId,
                run,
              );
            },
        publishArtifacts: isCompanion
          ? undefined
          : async (input) => {
              await artifactRevisions.publish({
                workspace: {
                  tenantId: (await metas.get(sessionId))!.tenantId,
                  workspaceUri: workspaceRoot,
                },
                sandbox: assembly.sandbox!,
                operationId: input.operationId,
                source: {
                  kind: 'publish',
                  checkpoint: 'final_response',
                  sessionId,
                  promptId: input.promptId,
                },
                files: input.paths.map((path) => ({
                  path,
                  version: input.versions.find((item) => item.path === path)?.version,
                })),
                signal: input.signal,
              });
            },
        workspaceFinalization: isCompanion
          ? undefined
          : (input) => finalizeWorkspace(sessionId, workspaceRoot, assembly.sandbox!, input),
        // M3: fail-closed human approval channel + durable approval trail.
        approvals: new RedisApprovalRequester(redis),
        approvalStore: new PgApprovalStore(db),
        deferredTools,
        // M4: compaction + spill + multimodal + diagnostics injection.
        context,
        spill: { store: blobStore, thresholdBytes: env.SPILL_THRESHOLD_BYTES },
        resolveBlob: (uri) => resolveBlob(uri, sessionId),
        augmentSystem: assembly.lsp
          ? makeDiagnosticsAugment(assembly.lsp!, () => store)
          : undefined,
        // M5: usage recording + tenant quota gate (docs/design.md §17).
        usage,
      });
    },
    live: new RedisLiveEventPublisher(redis),
    audit: new BusAuditEmitter(bus),
  });

  let cancelActiveTurn: ((sessionId: string) => void) | undefined = undefined;
  const cancels = new RedisTurnCancelSubscriber(redis);
  const cancelSub = cancels.subscribe((sessionId) => cancelActiveTurn?.(sessionId));
  await cancelSub.started;

  const failureAbort = new AbortController();
  const onTerminalFailure = createTurnFailureHandler({
    store,
    sessionRuns: new PgSessionRuns(runPool),
    finalizeWorkspace: async (sessionId, promptId) => {
      const root = await sessionWorkspaceRoot(
        await metas.get(sessionId),
        env.WORKSPACE_ROOT,
        metas,
      );
      const owner = await metas.get(sessionId);
      if (!owner) throw new Error('Workspace owner unavailable');
      const catalog = await workspaceCatalog.ensure({
        tenantId: owner.tenantId,
        workspaceUri: root,
      });
      await workspaceRevisions.exclusive(catalog.id, async () => {
        const active = await workspaceCatalog.get(catalog.id);
        if (
          !active?.activeAttemptId ||
          active.activeSessionId !== sessionId ||
          active.activePromptId !== promptId
        )
          return;
        const sandbox = assemblyFor(root, sessionId, false).sandbox;
        sandbox.setWorkspaceFence?.(active.executionFence);
        await finalizeWorkspace(sessionId, root, sandbox, {
          promptId,
          outcome: 'error',
          operationId: active.activeAttemptId,
          signal: AbortSignal.timeout(120_000),
        });
        await workspaceRevisions.finishExecution(catalog.id, active.activeAttemptId, 'error');
      });
    },
    signal: failureAbort.signal,
  });
  const queueProbe = new RedisTurnQueue({ url: env.REDIS_URL });
  const worker = createTurnWorker(
    { url: env.REDIS_URL },
    (task, _job, signal) => handleTurn(task, signal),
    TURN_QUEUE_NAME,
    { concurrency: 4, onTerminalFailure },
  );
  cancelActiveTurn = (sessionId) => worker.cancel(sessionId);
  const reconciliation = queueProbe.reconcileFailed(onTerminalFailure).catch(() => {
    if (!failureAbort.signal.aborted)
      console.error('[agent-worker] failed-turn reconciliation unavailable');
  });

  const storageAbort = new AbortController();
  let storageRun: Promise<void> | undefined;
  const reconcileStorage = (): Promise<void> => {
    storageRun ??= (async () => {
      const due = await workspaceCatalog.dueStorageWork(new Date(), 32);
      for (const revision of due) {
        storageAbort.signal.throwIfAborted();
        const catalog = await workspaceCatalog.get(revision.workspaceId);
        const sessionId = revision.source.sessionId;
        if (!catalog) continue;
        if (!sessionId) {
          await workspaceCatalog.scheduleOffload(
            revision.id,
            new Date('9999-12-31T23:59:59.999Z'),
            'WORKSPACE_OFFLOAD_ROUTE_UNAVAILABLE',
          );
          continue;
        }
        const sandbox = assemblyFor(catalog.workspaceUri, sessionId, false).sandbox;
        await workspaceRevisions.offload(
          revision.workspaceId,
          revision.id,
          sandbox,
          storageAbort.signal,
        );
      }
      await artifactRevisions.collectDeleted(new Date(), 100);
    })()
      .catch(() => {
        if (!storageAbort.signal.aborted)
          console.error('[agent-worker] workspace storage reconciliation unavailable');
      })
      .finally(() => {
        storageRun = undefined;
      });
    return storageRun;
  };
  await reconcileStorage();
  const storageTimer = setInterval(() => void reconcileStorage(), 5000);
  storageTimer.unref();

  // M5: queue-depth metric (docs/design.md §17). The ObservableGauge callback
  // fires per metric collection — event-driven, no polling loop (AGENTS §4.2).
  metrics
    .getMeter('trinity-harness/worker')
    .createObservableGauge('trinity.queue.jobs', {
      description: 'BullMQ turn-queue job counts by state',
    })
    .addCallback(async (observable) => {
      try {
        const counts = await queueProbe.counts();
        for (const [state, n] of Object.entries(counts)) {
          observable.observe(n, {
            'trinity.queue': TURN_QUEUE_NAME,
            'trinity.queue_state': state,
          });
        }
      } catch {
        // Metrics must never break the worker; a failed read yields no data.
      }
    });
  // M3 session/cancel: abort the turn when it is running on THIS replica.
  console.log('[agent-worker] consuming turns from BullMQ');

  const shutdown = async (): Promise<void> => {
    // M5 drain: BullMQ close() stops claiming NEW jobs and waits for the
    // in-flight turn to finish (docs/design.md §16 缩容前 drain).
    cancelSub.dispose();
    clearInterval(storageTimer);
    storageAbort.abort();
    await storageRun;
    failureAbort.abort();
    await worker.close({ abortActive: env.NODE_ENV === 'development' });
    await reconciliation;
    await queueProbe.close();
    await Promise.all(
      [...new Set([lsp, ...[...assemblies.values()].map((assembly) => assembly.lsp)])].map(
        (service) => service?.dispose(),
      ),
    );
    await telemetry?.shutdown();
    redis.disconnect();
    await workspaceLockPool.end();
    await runPool.end();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
