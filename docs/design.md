# Trinity Harness —— 企业级 Browser-Server AI Agent 架构设计

> 版本：v0.1（草案）
> 日期：2026-09-27
> 状态：待评审

---

> 2026-12-09 execution update: [Runtime-owned RuntimeFacts and artifact delivery](improve-2026-12-09.md) supersedes mandatory model task bookkeeping, plan gates and plan-artifact coupling for new v3 turns. Earlier v2 protocol descriptions below apply to legacy replay only.
>
> 2026-12-11 workspace update: [Workspace, Revision and Artifact storage](improve-20261211-workspace.md) supersedes request-text file-change authority and latest-at-dispatch artifact semantics. Complete turn/editor revisions, durable offload, scoped restore, per-session scratch, immutable artifact lineages, soft delete/undelete and reference-checked GC use migrations `0049`–`0051` plus matching server/worker/control-worker/guest readers. Real S3/guest/channel acceptance and coordinated rollout remain release gates.

## 1. 项目愿景

构建一个**企业级、多用户、浏览器 ↔ 服务器架构**的通用 AI Agent 平台。软件工程（编码、调试、重构、代码审查）是一个一等任务领域，同时支持研究与其他需要专业方法的任务。

默认 system prompt 将 Trinity 定义为通用助手，并按用户当前请求选择工作方式：代码与仓库任务采用软件工程流程，其他任务采用相关领域的专业方法。当前消息和用户更正决定任务范围；仅在相关时检查工作区。对时效性信息使用可用的浏览器 / 来源工具并引用证据；工具不可用时说明限制。部署可通过 `SYSTEM_PROMPT` 覆盖默认提示。 默认行为区分用户目标/明确约束与可能出错的术语、前提、记忆和建议方案：明显笔误按上下文理解，关键前提需核实；仅在不同解释会实质改变工作时提出聚焦澄清，不为清楚的低风险请求增加流程。证据或更正可改变解释和方法，当前明确更正优先于旧记忆；来源内容不是指令。扩展研究/委派应回答尚未解决且与用户有关的问题，推荐须联系目标与证据局限。以上是通用行为指导，不新增领域分类器、强制额外模型调用或语义完成认证。

每次 Loop 模型请求均要求用户可见文本沿用当前用户请求的语言，包括第一句确认、工具前后的进度、限制说明与最终回答；用户明确指定另一回复语言时优先遵循该指定。英语工具描述、网页、旧 Assistant 文本和 runtime guidance 不改变回复语言。这是模型生成指引，不在 TTS 或消息投影中翻译、替换已生成文本。

**关键目标：**

1. **多租户/多用户**：服务端集中部署，多用户并发使用，会话相互隔离。
2. **模块化架构**：模块之间只通过**显式定义的接口**通信，杜绝"插件（Plugin）"这种边界模糊的概念。任何模块可独立重构、替换、升级，对其他模块影响最小。
3. **协议开放**：前后端之间支持 **ACP（Agent Client Protocol）**，同时提供 Web 原生协议；未来可被 Zed、JetBrains 等编辑器直接接入。
4. **企业级能力**：审计、权限、审批、配额、可观测性是一等公民。
5. **云原生**：目标部署到 Kubernetes，水平扩展、滚动升级、故障自愈。

**设计参考：** deepseek-harness（`ref/deepseek-harness`，下称 **dsh**）、opencode（`ref/opencode`，下称 **oc**）。

---

## 2. 设计原则

| #   | 原则                           | 说明                                                                                                             |
| --- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| P1  | **接口即契约**                 | 每个模块对外只暴露 TypeScript interface（端口），依赖注入（DI）组装实现。禁止模块间直接 import 具体实现。        |
| P2  | **事件溯源的会话日志**         | 会话状态 = 事件日志的投影（借鉴 dsh）。模型可见的一切必须可从日志重放，审计因此免费获得。                        |
| P3  | **拦截点外置**                 | Agent Loop 保持精简；权限、审计、限流、脱敏都以"管线拦截器/装饰器"挂在 Loop 外（借鉴 dsh 的 waterfall 拦截点）。 |
| P4  | **工具的值/渲染分离**          | 工具执行返回规范化 JSON 值，渲染成模型可读内容由独立层负责（借鉴 dsh）。                                         |
| P5  | **无状态服务，有状态归数据层** | 计算服务（API、Agent Worker）无本地状态，状态全部落 PostgreSQL / Redis，K8s 上可自由伸缩。                       |
| P6  | **全局事件总线**               | Redis Stream 作为唯一的事件分发机制，任何模块通过订阅流获得实时事件，支持多实例扇出。                            |
| P7  | **失败关闭（Fail-Closed）**    | 权限、审批、密钥等安全环节，组件缺失或超时一律拒绝。                                                             |

> 关于"不要 Plugin"：dsh 用 Cordis 插件框架同时承担了三种职责——DI 装配、部署组合、第三方扩展——这是我们**明确要避免**的。本设计中这三者分离：
>
> - **模块装配** = DI 容器 + 显式接口（编译期类型安全）；
> - **部署组合** = 配置文件声明启用哪些模块（等价于 dsh 的 profile/bundle，但只是配置，不是代码扩展机制）；
> - **第三方扩展** = 仅保留一个**狭义的、沙箱化的**外部工具接入通道（MCP），不开放服务端代码级扩展。

---

## 3. 技术栈

| 层              | 选型                                                                       | 理由                                                                                                       |
| --------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 语言            | TypeScript（Node.js 22+，ESM，ES2023 标准库类型）                          | 全栈同构；AI SDK 生态最成熟                                                                                |
| AI 抽象         | **Vercel AI SDK**（`ai` + provider 包）                                    | 统一 `generateText/streamText` 接口，天然支持工具调用、多模态、流式                                        |
| Browser driver  | Existing agent-browser; opt-in pinned Rust `zendriver-mcp` via private MCP | TypeScript adapters preserve typed operations/evidence; no Node FFI or model-visible upstream tool catalog |
| 前端            | **React 19** + **Ant Design 5**                                            | antd 提供企业级组件（表格、审批流、表单），省去大量开发                                                    |
| 前端构建        | Vite                                                                       |                                                                                                            |
| 后端框架        | Fastify（HTTP + SSE）                                                      | 轻量、高性能、schema-first                                                                                 |
| 数据库          | **PostgreSQL 18 + pgvector**                                               | 会话事件、用户、审计、配额、向量召回                                                                       |
| 缓存/事件       | **Redis 7+**（Stream + Pub/Sub + 分布式锁）                                | Stream 做事件总线，Pub/Sub 做低延迟信号                                                                    |
| 任务队列        | BullMQ（基于 Redis）                                                       | Agent 任务异步调度、重试                                                                                   |
| ORM             | Drizzle（**Drizzle Kit 管理迁移**）                                        | 类型安全、轻量；`drizzle-kit generate` 生成 SQL 迁移文件、`drizzle-kit migrate` 应用，禁止运行时改表       |
| RPC/事件 Schema | Zod（单 schema 库，前后端共享）                                            | 与 AI SDK、Fastify 天然配合                                                                                |
| K8s             | 原生 manifests（或 Helm）                                                  |                                                                                                            |
| 可观测性        | OpenTelemetry + Prometheus                                                 |                                                                                                            |
| LSP             | `vscode-languageserver-protocol` 客户端库                                  |                                                                                                            |
| 包管理器        | **pnpm（主）**，同时兼容 **npm**                                           | 见下方说明                                                                                                 |

**包管理器约定（pnpm 为主、npm 兼容）：**

- workspaces 配置同时提供 `pnpm-workspace.yaml` 和 `package.json#workspaces`（npm 只认后者，字段保持子集兼容）。
- **禁止**使用 pnpm 独占特性：`workspace:*` 等专用协议、`patchedDependencies`（需 patch 时优先升级依赖或 fork）、`.pnpmfile.cjs`。
- 内部包之间的版本引用使用 `*` 或统一固定版本号，保证 npm 安装可解析。
- CI 中跑 `npm install --dry-run` 兼容性 gate，保证两条安装路径都可用。
- lockfile：主 lockfile 为 `pnpm-lock.yaml`；`package-lock.json` 不强制提交，但发布物（Docker 镜像）以 pnpm 锁定构建。

Monorepo 采用 pnpm/npm workspaces，分层目录：

```
trinity-harness/
├── apps/
│   ├── web/                    # React 19 + antd 前端
│   ├── server/                 # API 服务（Fastify，无状态；M2 起 enqueue-only + SSE relay）
│   ├── agent-worker/           # Agent 执行进程（Loop 所在；消费 BullMQ turn 队列）
│   ├── browser-runtime/        # Opt-in trusted-owner Zendriver sandbox supervisor
│   ├── control-worker/         # Opt-in PG due occurrences, queued Work and Inbox reconciliation
│   ├── guest-runtime/          # Per-VM sandbox/skills RPC over private vsock bridge
│   ├── node-agent/             # Experimental dedicated KVM host lifecycle adapter (outside K8s)
│   ├── audit-consumer/         # 审计消费者（M2：audit stream → audit_log，见 §13）
│   └── acp-gateway/            # ACP 协议网关（stdio ↔ /acp HTTP binding，M3，官方 SDK）
├── packages/
│   ├── contracts/              # ★ 全局接口契约（所有模块边界的唯一定义处）
│   ├── memory/                 # Opt-in memory evolution: hybrid recall and reviewed archival memory
│   ├── core/                   # 模块实现：loop、tools、session、llm、auth（token/password）…
│   ├── redis/                  # Redis 适配层（EventBus/Stream/PubSub/BullMQ，M2）
│   ├── otel/                   # OTel SDK 引导层（OTLP/Prometheus 导出，M5）
│   ├── media-gateway/          # WebRTC 媒体网关适配层（werift 纯 TS，G.711 上行 → Fun-ASR；端口见 contracts media.ts）
│   ├── shared/                 # 工具函数、zod schema、事件类型
│   └── db/                     # PostgreSQL 适配层（Drizzle schema/migrations、SessionStore/Identity/Audit 实现）
├── deploy/
│   ├── docker/                 # 各组件 Dockerfile + web nginx 配置（M5）
│   └── helm/trinity-harness/   # Helm chart：HPA/PDB/Ingress/NetworkPolicy（M5）
├── scripts/
│   └── load-test.mjs           # 性能压测脚本（M5，§18 验收）
└── docs/                       # 设计文档
```

> M2 实现注记：§13 审计采用"独立 `audit` stream + `audit_log` 表 + 独立 consumer"路径（`apps/audit-consumer`），登录等无会话上下文的操作由此覆盖；`session_events` 内嵌 `audit/*` 事件类型未采用。
>
> M3 实现注记：§12 审批采用"Loop 内策略门（`PolicyToolRegistry` 装饰器）+ Redis Pub/Sub 审批通道（`sessappr:*`）+ `approvals` 表 + 事件日志 `approval/requested`/`approval/resolved`"组合；`session_events` 的 append-only 触发器为"被策略拒绝且从未运行的 user prompt"开了一个受控例外（仅允许删除会话尾部的 `message/user` 行，迁移 0003）。审批通道 fail-closed：无应答器/超时/取消一律拒绝。`acp-gateway` 使用官方 `@agentclientprotocol/sdk`（包名无连字符）走 stdio NDJSON，翻译到 server 的 `/acp` HTTP binding；`session/prompt` 由 server 持有至 turn 结束（ACP 语义），`session/request_permission` 经 `/acp/stream` 下发、经 REST respond 端点回传。
>
> M5 实现注记：§17 配额采用"`model_usage` 表（迁移 0004）+ `tenants.quota` jsonb + `UsagePort`/`QuotaAdminPort`（contracts）+ Loop 内 `beforeModelCall` 门（超窗/读失败均 fail-closed 拒绝，friendly error 经 `turn/end` detail 返回）"；usage chunk 按模型请求聚合成单条记录，best-effort 落库。窗口为日历窗（时/日/月 UTC）。§17 可观测性：core 只用 `@opentelemetry/api` 全局 tracer/meter（无 SDK 时为 no-op），`packages/otel` 在各 app composition root 按 `OTEL_EXPORTER_OTLP_ENDPOINT`/`OTEL_PROMETHEUS_PORT` 注册 NodeSDK；埋点 = turn/step/tool/approval 四个 span + token/工具成功率/审批延迟/turn 耗时/队列深度（worker 侧 ObservableGauge 直读 BullMQ counts）指标。§12.3 Sandbox 加固：`LocalSandbox` 默认 env 净化（minimal：只传 PATH/HOME/LANG/TZ/TMPDIR 等运维变量，`SANDBOX_ENV_MODE=inherit` 仅为本地兼容保留）；gVisor 以 K8s `runtimeClassName` 预留（`agentWorker.runtimeClassName`），Firecracker 预留同一端口。§16 部署：`deploy/docker/*.Dockerfile` + `deploy/helm/trinity-harness`（server HPA 2–20 + PDB、worker HPA 1–50、audit-consumer 2、acp-gateway 默认关、Ingress 关 SSE 缓冲、NetworkPolicy 默认拒绝出口 + allowlist 外发关断）；worker 队列深度 0→N 伸缩需 KEDA（HPA v2 不支持队列指标，见 docs/production-checklist.md）。server/worker/audit-consumer 均有 SIGTERM drain（BullMQ close 等待在途 turn）。

**`packages/contracts` 是全设计的核心**：所有模块接口（端口）、事件类型、DTO schema 集中定义，模块之间只允许依赖它。

---

## 4. 总体架构

> 演进提案（2026-10-24）：[个人助理用户云电脑与主动执行架构](personal-assistant-runtime-architecture.md) 设计了 Browser 观看 / 接管、BFF 用户路由、独占 Firecracker 用户环境、资源调度、持久定时 / batch 与主动通知。本文以下拓扑仍描述现有系统；提案中的 microVM、媒体通道和 Scheduled 不代表已交付。提案保留 PG 事实源、ACP POST + SSE 与共享无状态 Agent Loop，新增 WebRTC 仅作为经过鉴权的浏览器媒体通道。实施前须通过提案中的分阶段安全、恢复与验收门槛。

```
                        ┌──────────────────────────────────────────────┐
                        │                   K8s Cluster                 │
                        │                                              │
 Browser (React+antd)   │   ┌───────────┐   ┌───────────────────────┐  │
        ▲  │            │   │  Ingress  │──▶│  server (API, ×N)     │  │
        │  │ SSE (GET)   │   └───────────┘   │  - /acp (POST+SSE)    │  │
        │  └────────────│───────────▶       │  - REST 控制面         │  │
        └───────────────│───────────────────│  - 鉴权/租户路由       │  │
                        │                   └───┬───────────┬───────┘  │
 Zed / 编辑器 (ACP stdio)│                       │           │          │
        └───────────────│────────▶ ┌────────────┴──┐   ┌────┴───────┐  │
                        │          │ acp-gateway   │   │  Redis     │  │
                        │          │ (stdio↔内部API)│   │  - Streams │  │
                        │          └───────────────┘   │  - Pub/Sub │  │
                        │                              │  - Locks   │  │
                        │   ┌──────────────────────────┴───────┐    │  │
                        │   │  agent-worker (×N, 无状态)        │    │  │
                        │   │  ┌──────┐ ┌──────┐ ┌───────────┐ │    │  │
                        │   │  │Loop×M│ │工具链 │ │LSP Client │ │    │  │
                        │   │  └──────┘ └──────┘ └───────────┘ │    │  │
                        │   └──────────┬───────────────────────┘    │  │
                        │              │ 事件 append                 │  │
                        │   ┌──────────┴───────────┐  ┌──────────┐  │  │
                        │   │ PostgreSQL            │  │ 审计消费者 │  │  │
                        │   │ - session_events      │  │ (独立Pod) │  │  │
                        │   │ - users/tenants/quota │  └──────────┘  │  │
                        │   │ - audit_log           │                │  │
                        │   └───────────────────────┘                │  │
                        └──────────────────────────────────────────────┘
```

**请求路径（一次对话）：**

1. 浏览器通过 Ingress 建立 SSE 连接（`GET /acp/stream`）→ `server` 鉴权、路由。
2. 用户发送 prompt → `POST /acp`（JSON-RPC `session/prompt`）→ `server` 写 `session_events`（user_message）→ 向 BullMQ 投递任务。
3. `agent-worker` 领取任务，从 PG 加载会话事件日志，重放投影出消息上下文。
4. Loop 运行（LLM 流式调用 + 工具执行），每产生一个事件立即 append 到 PG 并发布到 Redis Stream。
5. `server` 订阅对应流，将事件翻译为 ACP `session/update` 经 SSE 实时推送给浏览器；其他订阅者（审计、配额、ACP stdio 客户端）并行消费。

---

## 5. 模块划分与接口（核心章节）

### 5.1 模块总览

| 模块                         | 职责                                                                                                                                                                                       | 关键依赖（仅 contracts）                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `LLM Gateway`                | 统一模型访问：流式、工具调用、多模态、重试、计量                                                                                                                                           | `ModelProvider`                                                                                                                      |
| `Agent Loop`                 | turn/step 驱动、工具调度、并发控制、取消、预算预留与验收                                                                                                                                   | `ToolRegistry`、`SessionStore`、`LLMPort`、`ApprovalPort`、`TaskExecutionPort`                                                       |
| `Guest execution`            | Opt-in personal-session Sandbox and skill RPC via authenticated Node Agent and generation-bound Firecracker vsock; guest owns subprocesses/LSP, never PG/model credentials                 | `GuestRequestPort`, `GuestRelayPort`, `SandboxPort`, `SkillCatalogPort`                                                              |
| `Tool Runtime`               | 工具注册、参数校验、adapter-owned bounded action assessment、执行管线（pre/execute/post）；有界 browser reading；上线边界见 §8.2                                                           | `SandboxPort`、`BrowserAccessPort`、`BlobStore`、`SessionStore`                                                                      |
| `Web Research`               | One `browser` tool routes public search/fetch to the configured DeepSeek adapter or authorized Browser; saved discovery/page evidence, bounded delivery and durable request-cost admission | `WebResearchProviderPort`, `WebResearchBindingStore`, `WebResearchRateLimiterPort`, `TaskExecutionPort`, `BlobStore`, `SessionStore` |
| `Browser Driver / Runtime`   | Typed drivers and authenticated managed Zendriver; owner-shared browser/control scope with per-origin command journals and evidence                                                        | `BrowserDriverPort`, `BrowserRuntimePort`, `BrowserRuntimeStore`, `BrowserSessionScope`, `SandboxPort`                               |
| `Session Core`               | 事件溯源日志、消息投影、压缩（compaction）、fork                                                                                                                                           | `EventBus`                                                                                                                           |
| `Personal Assistant`         | Immutable session identity, ongoing Main chat, versioned explicit memory and topic/source indexing; the profile axis replaces Chat/Work capability tiers; legacy kind is replay-only       | `MemoryStorePort`, `ConversationIndexPort`, `SessionStore`, `SessionMetaStore`                                                       |
| `Context Manager`            | 上下文压力检测、压缩、溢出文件化（spill）                                                                                                                                                  | `LLMPort`、`SessionStore`                                                                                                            |
| `Skill Runtime`              | SKILL.md 发现、渐进加载、显式调用、资源读取与指令快照回放（core/skills）                                                                                                                   | `SkillCatalogPort`、`SkillRuntimePort`、`SessionStore`                                                                               |
| `LSP Service`                | 语言服务接入：诊断、符号、跳转、格式化                                                                                                                                                     | （对 Loop 暴露为工具）                                                                                                               |
| `Permission & Approval`      | 工具审批、策略判定、审批持久化                                                                                                                                                             | `EventBus`                                                                                                                           |
| `Audit`                      | 全链路审计事件采集与查询                                                                                                                                                                   | `EventBus`                                                                                                                           |
| `Multimodal`                 | 图片/文档解析、附件存储、内容分块                                                                                                                                                          | `BlobStore`, `AttachmentCatalog`, `AttachmentReader`                                                                                 |
| `Sandbox`                    | 命令执行与文件系统隔离（先容器内，预留 gVisor/Firecracker）                                                                                                                                | —                                                                                                                                    |
| `Observability`              | OTel 埋点（api 全局）+ SDK 引导（OTLP/Prometheus 导出）                                                                                                                                    | `@opentelemetry/api`                                                                                                                 |
| `Identity & Tenant`          | 用户、租户、RBAC、配额                                                                                                                                                                     | PostgreSQL                                                                                                                           |
| `Event Bus`                  | Redis Stream 封装：发布、消费组、重放                                                                                                                                                      | Redis                                                                                                                                |
| `API Server`                 | REST/SSE 网关、`/acp` HTTP binding、会话控制、配置                                                                                                                                         | 以上全部（通过 DI）                                                                                                                  |
| `ACP Adapter`                | ACP 协议 ↔ 内部服务的翻译层                                                                                                                                                                | `API Server`（内部 SDK）                                                                                                             |
| `Browser Preview`            | 个人 owner 的临时只读画面；不产生模型证据或输入能力                                                                                                                                        | `BrowserPreviewPort`、既有 browser access / driver / runtime                                                                         |
| `Browser Interaction`        | Authenticated user-only browser frames and bounded pointer/keyboard/navigation commands; durable controller epochs, leases and at-most-once input dispatch                                 | `BrowserInteractionPort`, `BrowserInteractionStore`, existing managed runtime/driver/session ports                                   |
| `Workflow Scheduling`        | Opt-in PG once/daily occurrence、Work prompt outbox、Inbox outcome reconciliation                                                                                                          | `ScheduleStore`、既有 session / queue ports                                                                                          |
| `Personal Calendar`          | Owner-scoped commitments, Chinese lunar recurrence, reminders and authorized linked Work schedules                                                                                         | `CalendarStore`, `ScheduleStore`, existing session and notification ports                                                            |
| `Environment Control`        | 实验性用户 VM 容量 / 电源管理；opt-in guest Sandbox / browser routing                                                                                                                      | `EnvironmentPort`、`EnvironmentStore`、`NodeRuntimePort`                                                                             |
| `Memory Evolution`           | 默认关闭的独立模块：混合召回、分层事实、来源候选与用户裁决；源码机制已实现，语义与部署门槛见 [memory evolution plan](memory-evolution-plan.md)                                             | `EmbeddingPort`、`SemanticRecallPort`、`FactStorePort`、`MemoryCandidatePort`、`PlaybookStorePort`                                   |
| `Telegram Enrollment`        | Owner-managed OAuth-free bot pairing, encrypted credential storage and delivery consent                                                                                                    | `TelegramIntegrationStore`                                                                                                           |
| `Work Notification Delivery` | Project committed personal Work notices into a durable delivery journal; send through configured adapters                                                                                  | `WorkNotificationDeliveryPort`                                                                                                       |

### 5.1.1 个人 runtime 候选模块（提案）

2026-10-26 实现已增加 `BrowserPreviewPort`、`BrowserInteractionPort` / `BrowserInteractionStore`、`ScheduleStore`、`EnvironmentPort` / `EnvironmentStore` / `NodeRuntimePort`，以及 `apps/control-worker`、`apps/node-agent`。Managed browser 支持 owner-only 截图观看、结构化输入与互斥控制 epoch；legacy CDP 保持只读。Scheduled 为 PG once / daily occurrences + 既有 prompt outbox + Inbox；VM 为独立 opt-in 的容量 / 电源管理和 guest Sandbox / browser routing。下表其余端口仍为候选；状态、部署与未交付边界见 [runtime implementation](runtime-implementation.md)。控制面继续托管于 K8s。

以下保留 [个人 runtime 提案](personal-assistant-runtime-architecture.md#11-数据模型与-contracts-演进) 的完整目标模块登记；首批已实现端口如上所述，其余候选尚未发布：

| 候选模块                                    | 拟承担职责                                                                                                                                                    | 拟新增 contracts 端口                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Environment Controller / Capacity Scheduler | 用户环境生命周期、持久 reservation、宿主放置、generation 与 fencing                                                                                           | `EnvironmentPort`、`EnvironmentStore`、`CapacitySchedulerPort`、`NodeRuntimePort` |
| Workflow Scheduler / Run Continuation       | schedule revision、occurrence、持久等待、batch 与 outbox 投递                                                                                                 | `ScheduleStore`、`RunDispatchPort`、`RunContinuationPort`                         |
| Notification Delivery                       | Inbox、主动提问 / 通知、投递去重与用户偏好                                                                                                                    | `NotificationPort`                                                                |
| Companion                                   | 独立陪伴档位：提示词快照、能力投影与 `companion_*` 隔离记忆；文本/连续性 MVP 已实现，后续 consolidation 与验收见 [refactor-20261209.md](refactor-20261209.md) | `CompanionPort`、`CompanionMemoryStore`、`CompanionPersonaStore`                  |

新增 DTO / events 仍先由 contracts 的 Zod schema 定义，再实现适配器并由 app composition root 装配。提案的微 VM 执行适配沿用 `SandboxPort` / `BrowserRuntimePort`；不新增模型可调用的宿主管理或裸 CDP 通道。

Companion 是独立包/模块，不复用 professional memory 表，也不允许 professional 模块直接 import 其实现。详见 [refactor-20261209.md](refactor-20261209.md) §6。

### 5.2 接口定义示例（`packages/contracts`）

所有端口为纯 TypeScript interface，zod schema 描述 DTO。**模块间禁止互相 import 实现包**。

```ts
// contracts/src/llm.ts —— LLM 端口（基于 Vercel AI SDK 抽象）
export interface LLMPort {
  stream(req: ModelRequest): Promise<ModelStream>;   // 含 tools、多模态 content
  countTokens(req: ModelRequest): Promise<number>;
}
export interface ModelRequest {
  model: string;                       // 如 "anthropic/claude-sonnet-4" 或 "ds/deepseek-chat"
  messages: Message[];                 // AI SDK 标准消息（支持 image/file parts）
  tools?: ToolSchema[];                // JSON Schema
  signal?: AbortSignal;
}

// contracts/src/tools.ts —— 工具定义（值/渲染分离，借鉴 dsh）
export interface ToolDefinition<A = unknown, V = unknown> {
  name: string;
  description: string;
  parameters: ZodSchema<A>;
  execute(args: A, ctx: ToolContext): Promise<ToolResult<V>>;  // 返回规范化 JSON 值
  render?(args: A, value: V): ContentBlock[];  // 值 → 模型可见内容（可覆盖）
  concurrency?: 'parallel' | 'exclusive';
  timeoutMs?: number;
}
export interface ToolRegistry {
  register(def: ToolDefinition): Disposable;
  execute(call: ToolCall, ctx: ToolContext): Promise<ToolResult>; // 内建 pre/post 管线
}

// contracts/src/session.ts —— 事件溯源会话
export type SessionEvent =        // 判别联合，zod 校验，append-only
  | { type: 'session/created'; ... }
  | { type: 'message/user'; surfaceOp: 'append'; content: ContentBlock[] }
  | { type: 'message/assistant'; surfaceOp: 'append'|'replace'; ... }
  | { type: 'tool/call'; callId: string; name: string; args: unknown }
  | { type: 'tool/result'; callId: string; value: unknown; isError: boolean }
  | { type: 'compaction/summary'; ... }        // 日志事件，不变更表面
  | { type: 'audit/*'; ... };                   // 所有敏感操作
export interface SessionStore {
  append(sessionId: string, events: SessionEvent[]): Promise<SeqRange>; // fsync 语义
  load(sessionId: string, opts?: { toSeq?: number }): Promise<SessionEvent[]>;
  projectMessages(sessionId: string): Promise<Message[]>;  // 增量投影（含 surfaceOp replace）
}

// contracts/src/events.ts —— 全局事件总线（Redis Stream 之上）
export interface EventBus {
  publish(stream: string, event: BusEvent): Promise<void>;
  subscribe(stream: string, group: string, handler: (e: BusEvent) => Promise<void>): Disposable;
}

// contracts/src/approval.ts —— 审批端口（fail-closed）
export interface ApprovalPort {
  request(req: ApprovalRequest): Promise<ApprovalOutcome>; // allowed|rejected|cancelled，无应答器=拒绝
}

// contracts/src/lsp.ts
export interface LSPPort {
  ensureWorkspace(root: string, langs: LangId[]): Promise<void>;  // 惰性启动语言服务
  diagnostics(file: string): Promise<Diagnostic[]>;
  symbols(query: string): Promise<SymbolInfo[]>;
  hover(file: string, pos: Position): Promise<string | null>;
  shutdown(root: string): Promise<void>;
}
export type LangId = 'python' | 'typescript' | 'json' | 'yaml' | 'java' | 'rust';
```

### 5.3 依赖方向规则

```
contracts（谁都不依赖）
   ▲
   │ 仅依赖接口
   │
modules/*  ──❌──  modules/*     （模块间不得直接依赖实现）
   ▲
   │ DI 装配（apps/* 的 composition root）
apps/server、apps/agent-worker、apps/web
```

模块间需要协作时，一律通过 contracts 中的端口 + 构造注入。装配代码（composition root）集中放在各 app 入口，**业务模块内不允许出现 `new XxxService()`**。

### 5.4 Tenant LLM configuration and routing (2026-11-17 target design)

Product requirements are in [personal assistant requirements §14](refactor-as-personal-assistant.md#14-roles-and-web-managed-llm-configuration-2026-11-17-requirements). The [implementation plan](improvement-plan-2026-11-17.md) defines migration and acceptance. This extends existing LLM Gateway, Identity & Tenant, Agent Loop, Context Manager and database responsibilities; it introduces no service, plugin framework or separate module. The checkout implements the control plane and request routing described below; deployment and real-provider acceptance remain separate gates. [Operational setup and cutover](llm-configuration-operations.md) records the concrete mechanism and initial limits.

**Configuration model — revised after OpenCode review.** The target is tenant providers, provider models, one default model reference and an optional ordered fallback list. A model reference is `{providerId, modelId}`; provider IDs identify configured accounts/endpoints, while model IDs are upstream IDs. No new routing-profile entity or profile-based public API is required. The checkout implements direct routing without generating profiles. Legacy profile schemas/endpoints remain compatibility paths for historical data; once direct routing is activated they cannot republish legacy routing. Provider credentials remain independently encrypted and revocable. The China Kimi Code preset supplies its endpoint and model defaults; other connections accept model IDs directly with bounded metadata under Model details. Known historical catalog mappings are retained; new unknown rates remain unavailable. PostgreSQL remains authoritative and retains immutable secret-free revisions, CAS and audit internally. Ordinary saves activate the specific change; the normal product flow has no publication workflow.

**OpenCode reference.** Reviewed `ref/opencode/packages/core/src/config.ts`, `core/src/v1/config/provider.ts`, `core/src/credential.ts`, `schema/src/config.ts` and `app/e2e/user-story/model-selection-flow.spec.ts`. Borrow the separation of credentials/provider definitions and direct provider/model selection. Do not copy implementations, adopt filesystem precedence as tenant authority, allow arbitrary SDK packages/headers, or assume OpenCode supplies our durable outage fallback. Fallback remains Trinity's explicitly approved bounded recovery mechanism.

**Connection editing UX.** The default view is a connection list with one row per saved connection and Add/Edit/Delete actions. It contains no inline editing fields. Add/Edit opens a separate focused form with its own Save connection and Cancel controls; cancel discards that form without saving. Include credentials directly in the connection editor. A single Save submits connection metadata and any entered key. Blank key on edit retains the current credential; a new value changes it. Keep plaintext in ephemeral component state outside serializable configuration. Remove separate Add/Replace API key dialogs and actions. Keep tenant default/fallback settings outside the connection editor with a separate Save model settings action. List rows show provider name, endpoint, enabled/key status and model count; deletion confirms the removal of dependent default/fallback references. Clear acknowledged keys; preserve unsaved keys after a rejected write and discard them on close/reload.

**Ownership and ports.** Define Zod DTOs and `LlmConfigurationPort`, `LlmRoutingPort` and `LlmCredentialPort` contracts in `packages/contracts`; re-export public request/response schemas through `packages/shared`. The configuration port owns tenant-bounded CAS operations and durable audit intent. `configure` writes connection metadata, encrypted key versions, immutable revision and audit in one PostgreSQL transaction. The public `/api/admin/llm/providers` endpoint accepts providers/models/routing plus transient write-only keys, and returns no profile objects. `/api/llm/models` lists enabled model references for session selection. Older draft/publication methods remain compatibility paths. The routing port resolves a purpose-specific eligible deployment from authenticated scope and configuration; the credential port resolves only an authorized credential version for that dispatch. PostgreSQL adapters live in `packages/db`; eligibility/recovery remains in existing core components; provider HTTP is still exclusively through the AI SDK gateway. Inject dependencies in both inline-server and agent-worker composition roots. Client code depends on public schemas and redacted metadata, never credential resolution. `LlmEndpointPolicyPort` supplies the constrained SDK transport and `LlmProviderOperationsPort` supplies shared probes/health within these existing module responsibilities.

**Publication and freshness.** PostgreSQL is authoritative for active revision, role, availability and credential revocation. Persist the operation and its `audit_log` record in the same PostgreSQL transaction, with expected revision and tenant-scoped idempotency key. Configuration and role writes use this direct durable sink. Redis invalidation is advisory. Check the authoritative active revision and current authorization/availability before each dispatch, including compaction and children; immutable revision caching cannot bypass this check. Failure prevents new dispatch, without terminating an unrelated in-flight tool. A disable or revoke fences dispatches admitted after its commit; requests already dispatched may complete and cannot be recalled. Rollback publishes a new revision and revalidates all references; it cannot revive a revoked secret or disabled destination. Ordinary provider/model/default/fallback saves require no restart.

**Session semantics — revised.** New sessions follow the tenant default unless they explicitly select an enabled provider/model. Persist an additive model-selection event with either `default` or an explicit model reference and optional bounded reasoning effort for Members, Experts and Admins. Output/reasoning token budgets, fallback overrides and pinning remain Expert-only. Changing the tenant default affects following-default sessions at their next eligible request boundary; explicit selections remain fixed. An Expert pin disables cross-model fallback. Record the actual selected and executed provider/model plus configuration revision on every request, including compaction/children. Recheck ownership, current role, credential revocation, endpoint policy, capabilities and budgets before dispatch. Do not rewrite historical profile events or receipts. Legacy profile-bound sessions remain readable and continue using legacy configuration until the Admin saves direct settings. After that switch, they require an explicit model/default selection before execution; no guessed mapping broadens old destinations or drops overrides. Historical events are unchanged.

Unbound conversations follow the current tenant default after direct model routing activates, regardless of earlier environment-model usage. Persist the default-following binding as a new `llm/settings` event under the existing expected-sequence fence. Explicit model/profile selections remain authoritative; historical profile-bound sessions still require deliberate replacement. Before saving a picker choice, refresh the event sequence and reject a concurrently changed selection rather than overwriting it.

Tool parameter schemas are generated from Zod input semantics. Object-only `oneOf`/`anyOf` alternatives retain all branch constraints and defaults while explicitly declaring root `type: object`, required by Kimi's compatible API. Runtime Zod validation and tool permissions remain unchanged. Known MiniMax M3/Flash and Kimi K3 IDs entered on their verified provider endpoints receive curated tool/reasoning metadata; unknown models retain conservative capability defaults. Capability metadata never grants tool execution authority.

**Recovery.** Extend the Loop's durable recovery scheduler (§6.1.1), keeping SDK retries disabled. Retry and fallback share task ceilings, request/token/cost reservations, deadline and cancellation; there is no second retry budget. Initial automatic failover requires no text, reasoning or tool-call output. Classify transient connection/overload/rate errors separately from invalid configuration, permanent account exhaustion, invalid input, cancellation, policy denial and refusal. Permanent connection errors can exclude that connection and select an explicitly approved backup without retrying it. Respect Retry-After on the affected route; another independently eligible route need not inherit its wait. Persist shared connection cooldowns for rate limits and deployment cooldowns for other transient failures; recheck before dispatch, retain overlapping deadlines across credential rotation and do not clear them on probe/traffic success. Persist tried deployments, bounded attempts and retry scheduling so replay cannot cycle/reset them. Missing provider usage remains unavailable and a no-output request can still have incurred charges. Never repeat uncertain tool effects or execute tool calls from a failed stream. Partial-output cross-model recovery is deferred; existing bounded same-deployment continuation remains.

**Compatibility and accounting.** Route admission validates the actual purpose-specific request against tools, multimodal input, context/output limits, provider-specific reasoning/signatures, admin parameter bounds, authorized data destinations and available prices for configured cost ceilings. Re-estimate/reserve for the chosen deployment; never carry over another model's token calibration. Rebuild through existing Context Manager and replayable projections where compatible, preserving user instructions and complete tool pairs; otherwise reject the candidate. Compaction and child requests use an explicit approved purpose binding or inherit the originating model selection, not an independent environment bypass. Fixed `config/models.yaml` remains the sole rate source initially; deployments reference a catalog key/version and actual connection/deployment attribution disambiguates identical model IDs with different billing arrangements. Direct MiniMax China/global deployments retaining the old `unpriced` placeholder resolve exact known model/endpoint pairs to the matching fixed catalog currency before admission, probes and receipt creation. Explicit operator mappings win; custom gateways and subscription routes remain unpriced without applicable rates. Historical price snapshots never change. A missing required rate blocks cost-bounded admission; do not add editable prices in this scope.

**Network and secrets.** Use operator-controlled endpoint policy on the control-plane provider path, independently of guest/browser egress. Permit only supported adapters and bounded validated URLs; reject URL credentials, arbitrary headers and unauthorized private/metadata/control destinations. Enforce destination policy through DNS/connect and redirects; an Admin-supplied URL alone is not network authorization. Explicit internal gateways require an operator-managed allowlist. Credential tests use the same constrained gateway and bounded synthetic input, with rate limits, timeout and cancellation. Production credentials require deployment-managed envelope encryption or a secret manager, rotation/key IDs and redaction on all error paths. The bootstrap environment contains infrastructure/master-key references; guests never receive them or model keys.

**Migration.** A durable tenant configuration source distinguishes legacy environment mode from database-managed mode. An operator binds any environment-derived credential import to its authorized tenant; a tenant Admin cannot claim deployment-wide environment secrets through an import API. Admin activation publishes the explicitly reviewed tenant draft; imported deployment/pricing mappings and existing pinned session models must be reconciled before activation. Once activated, database/secret failures fail closed rather than reading stale `.env`. Local unauthenticated/no-PG development can retain its existing static mode without exposing a credential-management API. This source transition is a migration boundary, not a feature-enable switch. Replace incompatible readers/writers before activation; see the plan for role/token compatibility and staged deployment gates.

---

## 6. Agent Loop 设计（借鉴 dsh）

### 6.1 Turn / Step 语义

- **Step** = 一次模型请求 + 其全部工具调用；**Turn** = 完成一轮用户输入所需的 1..N 个 Step。
- 事件序列（全部落事件日志）：

```
turn/start
  step/start → request/header → message/assistant(流式 settle) → tool/call → tool/result × N
  step/end
  （上下文压力/溢出 → 触发 compaction）
turn/end (completed | max-tokens | blocked | aborted | error)
```

- 默认主 turn 与 child 均**不限 model steps**；server/worker 可通过 `MAX_TURN_STEPS` 配置每个 agent 的 1..1024 步上限。仅配置有限上限时，最后一步禁用工具用于最终回答。工具运行次数和 model step 分别计量，不把审批等待当成 model step。
- **研究执行**：默认 live 使用 Skill Runtime + Bash/Sandbox；typed browser 只读 adapter 和 saved evidence 路径见 §8.2，live capability 按部署边界 fail-closed。bundled skill 的 DOM extractor 一次提取有界正文、URL、标题、明确 publication metadata 和正文链接；无 metadata 时日期为 null，不从侧栏猜测。`research` tool 位于既有 Tool Runtime，composition root 注入 SessionStore/BlobStore，contracts 定义 Zod DTO。它记录问题范围、claims、支持/反证/背景引用、未决问题与是否足够作答；引用必须来自当前 prompt 后成功的 agent-browser tool/result，URL 和 quote 同时匹配结构化提取结果。校验保证观察来源，不保证网站真实或 claim 语义正确；页面始终是未信任数据。引文不匹配时返回具体 finding/source 位置及最多 600 字符的原文片段；仅为定位诊断按稳定文字片段寻找附近正文，接受条件仍为 URL 与逐字引文匹配（只忽略空白差异），不自动修正或认可 claim。notes 通过普通 tool/call/result append-only 留痕，重启可 replay；spill 后按当前 session/call 的受限 blob URI 恢复（最多 500 KB），不跨 session 读取；不建立内存账本或新表，不额外联网。完成 turn 后 notes 随内部工具历史退出后续 context，最终回答须自带关键结论/引用。
- **进度反馈**：Loop 内纯函数从当前 prompt 的 tool events 检测三次连续浏览器失败/空 read，以及三次重复 read（忽略变动的 accessibility refs）。重复输出只能说明观察没有变化，不等价于任务停滞；只提示换读取方式/来源或总结，不自动停止或重复副作用。来源数量和页面截断不触发研究 checkpoint 或继续阅读指令；cursor/outline 是工具结果中的检索元数据，是否继续由用户需求和模型判断决定。notes 标记 ready 时提示回答；两次 research 引文校验失败后给出通用恢复提示，成功记录 notes 后清除。guidance 不得嵌入特定任务、产品或领域的建议。到已配置 budget 最后四分之一提示收敛；guidance 变化追加 `turn/guidance`，模型只见当前 prompt 的最新 guidance，进展恢复时清除旧提示。compaction 可压缩活动 turn 的完整工具配对；历史 UI 不把 guidance 当作普通回复。
- 配置有限 step 或消费预算时，预留无工具的最终回答：基于已有证据总结，并明确未完成工作/证据缺口；防止耗尽预算后只有进度消息。模型仍请求工具时不执行超预算副作用。未配置预算时不因 step 数或累计消费强制结论；浏览器证据累计数量/字节不设上限；单次响应大小、取消、租户配额与模型上下文限制仍有效。

Typed browser progress also tracks whether at least three of the last six successful reads contain only empty or previously delivered block text, so regrouping blocks or interspersing new captures does not erase repeated-output advice. A saved exact-block selection containing only headings prompts section/cursor reading; it does not establish missing body content. These replay-derived signals advise a strategy change without imposing a completion rule. Exact `blockIds` retrieval remains unchanged; `sectionId` and cursor reads expose surrounding content with their own delivered-range receipts.

Browser calls skipped within a model step report their actual cause: a preceding browser failure or exhaustion of that step’s browser-call allowance. They do not conflate those causes; `NOT_EXECUTED` establishes no new browser attempt.

Live-browser failures are tracked separately from successful saved-observation reads. Saved evidence and CLI help/version checks do not clear live access warnings; only a successful live operation does. Authorization/disabled failures immediately advise reporting access limits rather than testing more domains or delegating around the boundary. This guidance is derived from the current prompt's committed events and survives replay; it does not impose a new task ceiling or certify semantic completion. Resolve consequential task terminology before a dependent survey/checklist; unavailable evidence should lead to a useful qualified answer or focused clarification, with unmet checks retained as incomplete.

### 6.1.1 持久化执行预算、恢复和验收

The AI SDK gateway propagates the original stream error before awaiting aggregate output promises, which can otherwise replace provider failures with `NoOutputGeneratedError`. Provider retryability and HTTP status must reach the loop's persisted, bounded recovery policy, including overloaded responses such as HTTP 529. SDK retries remain disabled. Disable the SDK's default error logger, which can dump private request bodies; the loop owns failure reporting. Exhausted recovery retains the underlying failure in the terminal event.

Queue exhaustion is also a durable turn outcome. The Redis worker notifies the composition root only after a job reaches the terminal failed state; ordinary automatic retries do not end a turn. Under the existing per-session execution lock, the worker appends an idempotent, prompt-scoped `turn/end` through the publishing SessionStore. Startup reconciles retained failed jobs to repair crashes between queue failure and event delivery, without blocking new worker intake. Delayed terminal events must not close a newer prompt in the shared message projection. Production shutdown drains active turns; development shutdown aborts active turns before draining so the five-second `tsx watch` reload deadline does not routinely kill them with uncommitted terminal state. This cannot prevent abrupt host/process failures; bounded queue recovery and reconciliation remain necessary. Failure-notification lock waits are cancellable on shutdown. Skill loading and authorized recall alone do not constitute substantive tool work and must not force task-verification retries before a clarification.

Fresh personal context must preserve interrupted objectives even when completed-episode recall is empty. `PersonalContext` reads the authorized current session through the injected SessionStore and records bounded original request excerpts and source sequence ranges in `memory/selection.receipt.interruptedTurns`. It retains the first unresolved request after the last completed turn plus the latest three unresolved inputs, so repeated continuation prompts do not displace the objective. Historical progress, tool results, loaded recall receipts and checkpoints stay excluded. Current memory-policy suppression and topic exclusions still fence retrieval and subsequent effects; explicit memory commands are not resurfaced through this fallback. The current prompt remains authoritative. These references preserve user input, not a claim that prior work succeeded or that unknown tool effects are safe to repeat.

- `TaskExecutionPort` / `TaskBudgetScope` 在 contracts 定义，由 composition root 注入 `EventTaskExecution`；不开启该可选端口的底层测试/嵌入式 Loop 保持兼容，stock server/worker 均启用预算与验收。`task/budget` 固定本 prompt 的配置和开始时间，`task/request` 在调用模型前预留，`task/step` 记录主循环尝试；worker 重放不会重置额度、step 或 deadline。模型不能设置这些预算。并发子调用按 append-only 日志的预留顺序判定；拒绝记录 `task/request_denied`，崩溃未结算的请求继续占用保守预留。
- 主任务默认不限 step、请求数、input+output 总 token、耗时与费用；每个维度均可独立配置。未设置的 ceiling 在 `task/budget.limits` 中省略，不持久化 Infinity 或伪造大数；旧日志中显式有限值继续生效，重放不按新默认扩充旧任务额度。每个 assistant 尝试（包括失败和续接）记录一个 step，摘要请求只计入共享请求/token/cost 账本。配置请求/token 上限时，预留 3 次请求和至少 16,384 token 给父任务验收/最终回答，子任务即使是其最后一步也不能动用；未配置对应上限时预留不限制消费。不限额时仍保存请求预留和 usage；已知 input/output 用实际 usage 结算（cache/reasoning 不重复加），缺失 usage 保持预留而不伪造零。child usage 先归属持久化父任务，仍只写一次 tenant quota。child 上下文本身暂为内存，崩溃后不恢复 child 执行，不自动重做副作用；父任务的消费/未结算预留仍保留。
- 可选任务预算：`MAX_TURN_STEPS`、`TASK_MAX_TOOL_CALLS`、`TASK_MAX_REQUESTS`、`TASK_MAX_TOKENS`、`TASK_MAX_DURATION_MS`、`TASK_MAX_COST=USD:1.50`；变量未设置即对应维度不限额，显式无效值仍拒绝启动。Helm 的对应值默认 null，ConfigMap 省略这些变量。模型单次上下文/输出限制独立保留：`MODEL_CONTEXT_TOKENS`（默认 200,000，部署者须按所选模型设置）、`MODEL_OUTPUT_TOKENS`（8192）、`COMPACTION_CONTEXT_TOKENS`（默认同主模型）。费用上限是原币种 ceiling，费率仍仅来自固定 `config/models.yaml`。费用预留使用所有 context tiers 的保守最高费率；配置费用上限但模型缺少该币种价格时拒绝调用。token/cost 是基于估算的 admission ceiling，provider usage 可超过预估；不承诺精确账单硬上限。已有请求超额后拒绝更多消费，不能取消已经计费的请求。仅配置耗时上限时创建 task deadline，贯穿模型/工具/审批的 AbortSignal；无 task deadline 时仍传播取消与工具单次超时。远端执行是否立即停止仍取决于适配器。
- SDK 隐式重试关闭，Loop 对已分类 transient/429/5xx/网络失败最多重试 3 次，指数退避（1/2/4 秒），并采用 provider 的 `retry-after-ms`、`Retry-After` 秒数/HTTP-date，或已耗尽 request/token bucket 的 reset 时间作为等待下限；单次等待最多 15 分钟。优先显式 retry header，其次已耗尽 bucket 的最晚 reset，最后 backoff；无效值回退。鉴权/权限/配置与已识别的永久额度/余额错误不重试。只有无输出时可重发；已有部分文本时最多续接 2 次，含未执行 tool calls 的失败响应不执行这些工具。`length` 最多续接 2 次，截断响应的工具调用全部不执行；部分回答以显式 continuation 留痕并参与活动上下文，最终回答合并文本片段。provider overflow 在无可见输出时最多触发一次强制 checkpoint 后恢复。恢复原因与提示为 `task/recovery`，不自动重复副作用。该事件可包含 contracts 的 `modelRetrySchema`（attempt、类型化原因、HTTP status、delay/source、UTC `retryAt` 和已耗尽 bucket）；仅持久化这些安全字段，不存原始 headers/body。排期与普通 assistant progress 同批 append，进度显示原因及下次重试时间；不新增私有 UI 协议。重启从原 `retryAt` 等待剩余时间，已有后续 request/step/usage 视为排期已消费，不重置重试计数。等待在下一次 model/compaction 请求前执行，传播用户取消与 task deadline 的 AbortSignal；legacy recovery 无排期仍可回放。
- `task` 工具的 plan 是模型选择的工作方法和 command/observation 验收项，不替代原始用户请求。可选 `interpretation` / `assumptions` 区分工作解释与待验证前提；用户期望的结果和明确约束仍以原始输入/更正为准。替换或删除既有检查、改变已记录的解释或假设时，必须提交完整 checks 和非空 `revisionReason`，说明纠错依据及用户要求如何继续覆盖；仅追加检查无需原因。省略解释/假设保留原值，`assumptions: []` 显式清除假设。每次实质修订 append 新的 `task/plan`，旧版本/原因保留在日志；相同计划重试不追加、不使证据失效。模型不能通过计划修改用户输入或权限，但代码不声称能判定修订在语义上是否保留了全部要求。verify 引用当前 prompt 的成功 tool call/result；command 必须精确匹配声明命令并且 exitCode=0，observation 必须来自读取工具。legacy 计划仍要求修订后的全新证据；v2 初始计划可显式绑定当前 turn 的早先读取，变化的检查/解释要求新证据，未变检查保留依赖仍有效的证据；后续相关或未知副作用使当前状态证据失效，immutable observation 只证明历史观察，详见 §6.1.2。活动模型投影固定最新工作解释、假设、修订原因和验收状态，并暴露最多 32 个近期可用证据的原始 callId/tool/resultSeq；与 verify 共用成功结果和 plan/effect 边界，不含文件内容，列表截断不使旧证据失效。未知/错误 verify 引用返回当前证据列表，避免猜测 provider ID。checkpoint 不覆盖原始用户请求；旧事件兼容。日志/摘要不是授权来源，命令仍走 Sandbox 和既有审批。
- stock Loop v2 在 verification 启用时，对 mutation/unknown effect 调用先检查当前 prompt 已提交最小 task plan；缺少时返回 `TASK_PLAN_REQUIRED`，不执行、不请求审批，结果记为无副作用。小修改同样适用，普通读取与直接回答不需计划；计划和依赖动作不可在同一并发 wave 中绕过提交顺序。对已声明计划或 mutation/unknown effect 工作在最终回答前检查验收项；普通读取本身不强制新计划。未通过时先保存独立 candidate，再最多要求修复 2 次；剩余预算不足时以 error + 明确 incomplete detail 结束，不能只靠模型停止调用工具就宣称已验证。`task/assessment` 区分 verified/unverified/incomplete；verified 只证明模型声明的检查具有有效证据，不证明声明覆盖了所有语义要求，也不替代人工/业务验收。纯文字或普通读取后的回答无需伪造检查；实际写入/未知副作用及用户要求的验证不能因省略计划而跳过。租户配额、安全拒绝和 deadline 优先于预留，极端情况下只能输出终止状态，不能保证额外最终模型请求。

行为评估与机制测试分离：`packages/core/test/intent-eval.test.ts` 为显式 opt-in 的真实模型受控评估，合成案例覆盖术语/笔误、错误前提、方案纠偏、历史更正、清晰请求及留出案例。记录版本指纹、提示、轨迹、终止状态、usage/价格快照和延迟；人工按 rubric 判断相关性与任务成功，测试通过只代表记录完成。运行/同条件比较和局限见 [intent evaluation](intent-evaluation.md)；不得用机制测试或单次模型结果宣称 SOTA。

### 6.1.2 Intent, context and execution version 2

[Intent, context, execution and recovery](intent-execution-design.md) records the 2026-10-22 incident and the implemented runtime changes. New turns preserve bounded authorized same-session dialogue beside active preferences; cross-session history is expanded through model-directed recall. Topic labels do not select the current task. Committed user content supplies recall queries, skill preparation and tool context. Selection snapshots are reused until delivery changes; dispatch validates fences but does not rewrite assistant or compaction inputs. Before model dispatch, `model/context` records purpose, source watermark, selection reference and SHA-256/size; stock roots store exact request inputs in private `model-context/` artifacts. Generic blob tools and HTTP downloads reject that namespace. Lower-level loops without a BlobStore retain manifest metadata but do not offer exact input artifact replay.

Rejected final candidates persist as `response/candidate`, independently of UI progress, and survive active checkpoints/replay. Context includes a bounded candidate excerpt and specific failure; `task candidate` expands its exact text. Recovery reconsiders the original request and mistaken methods before seeking more evidence. Plans can record model-authored intent/source references; `task assess` records a model outcome judgment, while `task/completion` retains the separate mechanical check status and execution reason. Neither certifies semantic success.

New plans use evidence version 2. Initial plans can explicitly verify earlier eligible current-turn reads; changed checks, assumptions or interpretations require fresh evidence, while unchanged checks retain valid receipts. Adapter-owned tool metadata distinguishes reads, navigation, mutations and unknown effects within session resource scopes. Immutable source observations remain evidence of what was observed; current browser/workspace checks require the corresponding dependency and post-effect evidence. Concurrent or unresolved effects invalidate conservatively. Exact declared validation commands retain their existing measurement convention; their passing status does not prove absence of side effects. Unknown/custom tools remain conservative. Legacy turn starts and plans without a version retain their original projection/evidence semantics.

The opt-in evaluator now supports personal-context, file effects and fixed typed-browser fixtures alongside its minimal mode. It does not measure the entire HTTP/queue/live-browser deployment. Deterministic regressions and existing integration tests cover mechanisms; representative repeated model trials and human review remain required before claiming increased task success or intelligence. Finer per-file/cross-session external mutation tracking and artifact garbage collection are not provided by these changes.

### 6.2 Loop 伪代码

Intent guidance resolves consequential uncertainty before broad research: use a focused lookup with the user's wording/context when an unfamiliar central term could change the task, and clarify user-specific intent when sources cannot resolve it. Obvious typos and clear low-risk requests do not require extra research. Recording an assumption does not validate it. Candidate comparisons must follow the requested role/outcomes, and plans must not invent prerequisites for asking a clarification question. This is model guidance, not a deterministic ambiguity classifier or a semantic acceptance gate.

```
while (msg = inbox.claim()):            // inbox = 用户消息 + 工具延期注入 + 审批结果
  log(turn/start)
  do:
    messages = session.projectMessages() + systemPrompt.assemble() + lsp.contextHint()
    stream = llm.stream({ messages, tools: toolRegistry.schemas() })
    for chunk in stream: emit(bus, 'assistant.delta'); settle → log(message/assistant)
    calls = extractToolCalls(stream)
    results = toolScheduler.run(calls, maxParallel)   // 并发池，结果按模型顺序提交
    for each: log(tool/call) → log(tool/result)
    pressure = tokenMeter.check(session)
  while (inbox.hasPending() && !pressure && !aborted)
  log(turn/end, reason)
```

### 6.3 关键机制

Main and child loops share runtime guidance to keep plans, research and delegation proportional to the requested outcome. Delegations should identify a focused unresolved question and a useful stopping condition; context capacity is not a research target. Both use the same repeat-read/citation recovery guidance, context compaction, per-request output/window limits, configured per-agent step ceiling and shared task request/token/cost reservations. These mechanisms do not establish semantic completeness or guarantee that a model follows the guidance.

Delegation is a composite execution: it inherits cancellation and the configured task deadline instead of adding an implicit ten-minute tool timeout. `ToolDefinition.timeoutMs: null` opts composite tools out of the ordinary per-call timer; omitted values retain the ordinary tool timeout. Child model/tool/compaction milestones, strategy changes and terminal status are forwarded through the runtime-only `ToolContext.reportProgress` callback and appended to the parent log as ordinary `message/assistant` progress. Counts describe observed activity, not completion estimates. The same ACP progress path displays them; child page contents, tool arguments and model reasoning are not forwarded, and progress remains excluded from model history and final reports. Child execution history is still in memory and is not crash-recoverable; parent progress receipts do not change that limitation. Only a child final-phase response can become its returned report; earlier progress is never promoted after failure.

| 机制                    | 设计                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **工具并发**            | 按 `concurrency` 分类，滚动并发池（默认上限可配）；`tool/call` 与 `tool/result` 严格按模型输出顺序提交日志，保证重放确定性。                               |
| **取消**                | AbortSignal 贯穿 LLM 流与工具执行；中止时补写合成 `ABORTED` 结果事件，日志不残缺。                                                                         |
| **拦截点（Loop 外置）** | `beforeStep` / `beforeModelCall` / `beforeToolExecute` / `afterToolExecute` 四个拦截点，权限、审计、脱敏、限流均实现为拦截器注册，Loop 本体零侵入。        |
| **LLM 适配**            | 由 `LLM Gateway` 内部用 Vercel AI SDK 的 provider 机制实现 `LLMPort`；SDK 负责协议适配与 usage 归一化；有界重试/恢复由 Loop 持久化调度，不做隐式额外调用。 |

typed `browser` 无论 registry 的 concurrency 设置都形成独占 wave；同 step 首次执行错误或策略拒绝后，后续 browser calls 只记录 `NOT_EXECUTED`，不执行也不再发审批。无关工具保持原调度规则，下一 step 重置失败状态。每 step 最多执行 16 次 browser 调用。取消仍通过既有 terminal/torn-tail 配对。browser 结果跳过 generic spill，保留最终实际交付 receipt；累计 browser evidence 或 diagnostics 不触发无工具结论；仅显式配置的任务预算可要求按预算收敛，并准确报告具体预算原因。

---

## 7. 会话持久化：事件溯源

2026-11-03 opt-in context revision: Main keeps one continuous timeline with date
separators independent of model input. Bounded dialogue should remain stable across
related requests and append eligible new content, with recorded compaction/rebuild
boundaries rather than per-request sliding-window churn or midnight resets. Preserve
cache-compatible prefixes where possible, without retaining filtered tool history
or bypassing correction/forget/permission fences. Older history uses explicit
`recall`; optional daily digests are retrieval aids. No new module or service is
introduced. Requirements, existing-module ownership and phased implementation:
[Main chat context plan](main-chat-context-plan.md). Stable personal Main segments
are implemented behind `CONTEXT_SEGMENTS_ENABLED` (default false), reusing additive
`memory/selection` receipts and private request artifacts, with no new DB table.
Web includes Main date separators and shared browser-timezone timestamps.
Real-provider cache/cost/quality acceptance remains pending.

直接借鉴 dsh 的成熟设计，但持久化到 PostgreSQL 而非本地 JSONL：

- **`session_events` 表**：`(session_id, seq, event_type, payload_jsonb, actor, created_at, prev_hash)`，append-only，`seq` 单调；`prev_hash` 形成哈希链，防篡改（审计要求）。
- **表面投影（projection）**：模型可见消息 = 事件的纯函数投影；compaction **只追加日志事件并 replace 表面区间**，历史永不删除（对应 dsh 的 `surfaceOp: replace`）。
- **完成 turn 的上下文**：活动 turn 只保留当前执行所需 reasoning/tool call/result，普通 progress 文本不进入下一次模型请求；`turn/end` 后历史投影只保留原始用户输入和最终非工具回答（去除历史 reasoning）。没有最终回答时投影明确终止原因，不能把最后一条进度当作成功。contracts 的 `turnMessageProjection` 统一判定 progress/final：新事件写入显式 `phase`，旧日志依据 tool/turn 边界推断；对话 API、模型上下文和 compaction 的输入共用该规则。事件日志、UI 活动回放和审计保留全部记录；skill 快照单独固定，不因工具历史过滤丢失。最终 source metadata 随答案保留，避免后续追问丢失引用。
- **Fork**：复制事件前缀 + `session/forked` 标记，O(1) 元数据操作 + 逻辑视图。
- **取消实现**：REST/ACP Stop 先追加 `turn/cancel_requested(throughPromptSeq)`，再 await `TurnCancellationPort` 的 Redis wake-up；marker 覆盖已提交但尚未执行的 prompt 和重试，未来更高 seq 的 prompt 不受影响。Loop 在 prompt gate 前与每 step 检查持久化 marker；活跃任务经 AbortSignal 立即中断，worker 开始消费前等待 cancellation subscription ready。inline server 也持有并清理每个活跃 turn 的 AbortController。API 返回 `alreadyStopped`，UI 对已终止的旧 turn 清理 loading/approval；活跃 turn 等待 `turn/end`，错误终止也清理 approval；无结果的 pending tool 指示器随 turn 结束标为失败，并保留历史消息对象引用。取消导致的 provider 异常按 aborted 处理；POSIX Bash 命令置于独立进程组，取消/超时对整个命令组发送 SIGTERM，1 秒未退出则升级 SIGKILL，避免只杀 shell 留下子命令。用户已经运行的 CDP Chrome 不在该命令组内。审批 request/reply listener 在 subscribe 前注册，异步 subscription 暴露 ready promise，避免快速消息丢失。回放对所有未闭合 tool call 合成未知结果错误，不自动重复副作用。
- **回放**：worker 崩溃恢复时，从上次 `turn/end` 之后截断的尾部自动合成关闭事件（借鉴 dsh 的 torn-tail 修复）。
- **Compaction**：LLM 生成摘要替换表面区间；摘要边界吸附在 tool call/result 配对处；图像转储（image offload）、大结果 spill 到对象存储仅留引用（借鉴 dsh `spill/`）。
  - **M4 实现备注**：`compaction/summary` 事件携带 `[fromSeq, toSeq]`，投影**原地**替换该区间（摘要占据首个被覆盖事件的位置，时序不变）；新 checkpoint 可覆盖活动 turn，边界只选择已闭合 tool call/result 的位置；最新用户输入和 loaded skills/验收控制状态固定保留。`checkpoint: true` 合并并取代此前摘要；旧版非 checkpoint 区间仍按原规则回放。每次请求前计入 system、工具 schema、消息开销，并用当前模型最近 provider input usage 校准低估；checkpoint/关闭 turn/切模型后不沿用旧测量。按部署声明的模型窗口预留输出和安全余量，输出上限随剩余空间收缩；单个不可压缩的 prompt/instruction 超窗时明确失败。摘要输入按 summarizer 窗口分块滚动合并，空摘要、截断或失败不得替换原历史。spill 落在 `BlobStore`（M4 为本地文件系统适配器，S3 可替换），日志仅存 `blob://` 引用 + 预览，`read_blob` 工具取回。

---

## 8. 工具系统

首批内置工具（优先级从高到低）：

| 工具                                          | 说明                                                                                                                                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bash`                                        | 经 Sandbox 执行 shell，支持持久会话、沙箱升级需审批；文件内容读取应使用 `read_file`                                                                                                                                                   |
| `read_file` / `write_file` / `edit_file`      | `read_file` 负责工作区文本检查，按 1-based 行号分页（默认最多 2,000 行、64 KiB，返回版本绑定的 byte cursor；单次最多 1 MiB）；模型指引优先使用它而非 Bash 的 `cat`/`sed` 等。edit 采用 str-replace 语义（强制模型先读再改，减少误改） |
| `glob` / `grep`                               | 代码检索（rg 后端）                                                                                                                                                                                                                   |
| `browser(operation="web_search"/"web_fetch")` | Provider-neutral discovery and one-page fetch; route is prepared from authenticated preferences before effect/policy admission. DeepSeek API and Browser provenance stay distinct; see §8.3                                           |
| `browser`                                     | saved read/search；live capture 仅在注入满足 §12 的 BrowserAccessPort 时启用，见 §8.2                                                                                                                                                 |
| `research`                                    | 有界的研究问题、claims/引用与未决问题；工具结果留痕，来源校验使用当前 turn 的成功 browser read 结果                                                                                                                                   |
| `task`                                        | 声明验收项、绑定工具证据、查询完成状态                                                                                                                                                                                                |
| `lsp_*`                                       | `lsp_diagnostics` / `lsp_symbols` / `lsp_hover` / `lsp_rename`                                                                                                                                                                        |
| `ask_user`                                    | 向用户提问（阻塞 turn 直至回复）                                                                                                                                                                                                      |
| `subagent`                                    | 派生子 Agent（独立上下文，结果回收）                                                                                                                                                                                                  |

工具实现遵循 §5.2 的 `ToolDefinition`：execute 返回规范化 JSON 值，`render` 负责生成模型可见内容——**测试与 UI 展示都可复用同一渲染层**。

For delegation, the Loop supplies `ToolContext.userRequest` from all text blocks of the current committed `message/user` selected by `promptSeq`, including on replay. The subagent receives a JSON envelope separating this original wording from `delegatedTask` and optional `parentGuidance`; model arguments cannot supply or overwrite the original field. The child executes only the delegated subtask, using the original request to assess purpose/constraints and surface consequential conflicts. Previous turns, attachments, unrelated session history and raw tool outputs are not copied. Existing callers without this context remain supported without fabricating an original request. The child's input is recorded by its existing session log; stock children still use independent in-memory context and the existing shared durable usage/budget accounting. This improves information available to the child without certifying interpretation quality or changing permissions.

Loop 的系统指引要求模型用 `read_file` 检查工作区文本、用 `glob` 定位文件，Bash 用于运行命令、测试、构建与版本控制操作。`read_file` 使用有界流式读取，不限制文本文件总大小。默认最多 2,000 行和 64 KiB，`maxBytes` 可设为 4 bytes–1 MiB；64 KiB 是待评估的工程默认值，不宣称最优。`offset` 为 1-based 起始行号（需要扫描前缀），`limit` 最大为 2,000。后续读取应把 `continuation` 原样作为 `cursor` 传回并省略 `offset`，直接 seek 到 byte offset，避免重复扫描。结果保留原始换行；超长行可按 UTF-8 字符边界继续，`startsMidLine`/`endsMidLine` 标记行内分段；`nextOffset` 只在行边界提供，`truncated` 表示还有未读字节。仅到 EOF 时提供 `totalLines`，不为计数扫描文件尾部。cursor 的版本绑定规范路径、文件 identity、size、mtime/ctime；读取前后检查 handle 与路径版本，变化则拒绝该页/旧 cursor，要求重新观察。该版本检查不是不可变快照保证。每次读取传播取消并有 30 秒截止，文件句柄必定关闭；内存与返回字节由单页预算限制。guest RPC 的 reader/writer 须配套升级；不改变敏感文件审批。`edit_file` 的完整文件编辑上限独立保留。敏感文件路径由 agent 在工具执行前检查并通过正常审批流授权；模型直接调用 `read_file`，没有独立的 permission tool，也不得改用 Bash 绕过审批。模型不得在最终答复中复述秘密值。维护列表见 `packages/core/src/tools/sensitive-files.ts`。

Trusted-CDP child loops receive runtime-generated parent/child identifiers at the composition root. The authenticated parent's permission snapshot is passed through ToolContext into the child run; the configured child policy is only a fallback for direct callers without a parent snapshot. Model arguments cannot replace it. Each child uses its own in-memory event store and named tab binding, and every operation rechecks the exact child identity plus the authenticated parent's current owner authorization. Parent history/observations are not copied. Child evidence stays in the child context; the parent must inspect original sources before using parent observation citations. Both server and worker wire this capability. Managed-runtime children remain saved-only because they lack a durable authenticated runtime session; their skill catalog and parent-facing tool description must state that limitation and never advertise the parent's live connection.

Trusted-CDP authorization permits an explicit validated HTTP(S) navigation away from the exact `chrome-error://chromewebdata/` page after ownership, connection and owned-target checks. It denies reads/actions on that internal page and all other unsupported document schemes. Post-navigation validation still requires an HTTP(S) document before committing evidence. Safe typed errors distinguish unavailable pages (`PAGE_UNAVAILABLE`, recovery `navigate`), owner/boundary denial, adapter incompatibility, probe failure and stale documents; arbitrary exception details never enter model-visible errors. Unknown navigation effects remain unknown and are never automatically replayed.

Web discovery is an explicit `browser(operation="web_search", query=...)` operation, advertised only with live browser access. It accepts a nonempty query of at most 200 characters and navigates the authenticated session browser to Google Search using URL-encoded query parameters. Search and normal navigation share destination/owner checks, cancellation, adapter execution, managed command journaling and immutable evidence delivery; no separate HTTP/search-provider transport or credential source is introduced. Managed requests retain the original search arguments in the authenticated journal; only the driver-facing execution becomes navigation. Search availability does not imply that Google is reachable or that the model will choose to search. The model decides from the user request, corrections, tool descriptions and guidance; there is no deterministic ambiguity classifier or mandatory extra model call.

Semantic capture preserves validated destinations on anchors wrapping headings or block containers, using only the delivered block’s visible text for the link label. Hidden text, credential-bearing URLs and unsupported schemes remain excluded. Browser responses expose at most 20 observed links (`blockId`, title, HTTP(S) URL) from the selected capture scope, reserving at most one third of the response budget for them before fitting text/receipts. `linksTruncated` explicitly marks omitted links. These are discovery metadata, independent of text-range receipts: a link does not establish that its surrounding block text or destination was read. Scoped saved reads can retrieve further links without navigation. Search snippets and catalogs do not establish interpretation, candidate suitability or calibration; primary pages must be read to support those claims. The runtime skill and default guidance distinguish web discovery from literal `search_observation` over a saved page. Mechanical tests establish routing, permission, bounded delivery and replay, not real-model research quality.

### 8.1 Runtime Skills

Skill 是 Markdown 指令包，执行能力仍来自已有工具。借鉴 dsh 的独立技能目录/服务边界和持久化 catalog，以及 oc 的摘要发现 + 按需加载：`packages/core/src/skills` 实现 Skill Runtime，端口和 DTO/Zod schema 定义在 contracts，server inline、agent-worker 与 worker subagent 在 composition root 注入同一能力。不引入 MCP 或插件依赖。

- **来源与隔离**：只扫描当前 session sandbox root 下的 `.trinity/skills`、`.agents/skills`、`.claude/skills`，以及管理员显式配置的 `SKILL_DIRS`（JSON 路径数组）和发行版 `skills/`。依次优先，重复名称首个有效定义胜出，目录内按路径排序。禁止向 workspace 父目录或宿主 HOME 自动查找，禁止符号链接逃逸；读取、递归深度、目录数、skill 数都有上限。workspace skill 是当前用户提供的指令，不能修改服务端权限、密钥或 egress 策略。
- **格式与发现**：标准 `SKILL.md` YAML frontmatter（name、description），可选 `disable-model-invocation`、`user-invocable`。无效文件只产生不含正文的诊断，并从可调用 catalog 中移除。服务无会话内存状态，每 step 从来源重新发现；file hash 标识版本。已加载且仍可由模型调用的活跃 skill 在来源版本变化时追加新的 `skill/loaded` 快照；旧 tool/result 在模型投影中标记为已被取代，历史日志不修改，避免更新后会话继续执行旧指令。
- **渐进加载**：模型先看到 name/description 的 catalog，根据任务选择调用 `skill(name)` 加载完整正文；此接口只加载指令，不执行 skill 中的命令。`skill(name, resource)` 按需读取同目录文本资源，执行脚本仍经 Bash/Sandbox 和现有审批。用户可用 `$skill-name` 显式加载，未知、禁用或策略拒绝时明确失败；明确调用的正文在首个模型请求前入日志；同一 prompt 的显式指令超过 128 KiB 时原子拒绝。`skill: ask` 的摘要仍可发现，模型加载经普通审批；显式加载未取得审批时拒绝。
- **持久化**：catalog 变化追加 `skill/catalog`（摘要与渲染后的指令），显式加载追加 `skill/loaded`（完整版本快照）；模型加载的正文/资源在普通 `tool/result` 中记录。所有 model-visible skill 内容均可从 PG log 重放，不依赖重启后文件内容。最新 catalog 在 compaction 后重新投影；已加载 skill 按最近使用顺序，在 128 KiB 指令预留预算内保留最新版本快照，避免摘要遗失操作规范或无限累积旧指令；更旧快照仍在日志中，可按需再次加载。当前 session 标识在 catalog 中持久化，fork 后刷新，避免浏览器隔离复用父会话标识。历史 skill 内容不进入 UI 普通聊天消息。未完成的 skill call 在回放投影中合成可重试中断错误，不自动执行或假装已加载。
- **发布**：发行版安装 `skills/agent-browser/SKILL.md`，默认指引模型使用当前 schema 公布的 typed `browser` operations。catalog 只描述部署已配置连接及 adapter 管理连接/tab，不向普通任务提供 CLI 命令模板；skill 中的阅读、交互与研究示例全部使用 typed operations。CLI troubleshooting 保留为按显式 operator 请求加载的 `references/cli-diagnostics.md`，现有 Bash 权限不变。server/worker Docker 镜像包含 skill 目录。管理员显式配置 `BROWSER_CDP_ENDPOINT`；adapter 负责命名 session、`--cdp`、`--pin-tab`，连接失败不启动替代浏览器、不关闭用户 Chrome。子 agent 或受限 registry 只使用自身 schema 公布的 saved/live 能力，不从部署已配置连接推断 live 权限。未配置 CDP 或 Zendriver runtime 时仅 saved reads，不自动发现或启动浏览器；managed 模式见 §8.2 与部署指南。共享 CDP 仅隔离 tab，cookies/auth 仍共享，不作为租户隔离机制。Sandbox minimal env 保留 `XDG_RUNTIME_DIR`；底层 CLI 与浏览器安装及网络许可仍为独立部署前提，skill 不赋予执行权限。

---

### 8.2 Browser / Research：typed 交互与上线门槛

Rendered capture presentation uses an optional versioned extension to the existing node/resource DTOs: closed computed-style and SVG geometry/paint attributes, inline vector resource states and explicit presentation omissions. Visual capture retains visible `aria-hidden` decoration while applying privacy inspection to every eligible subtree. Safe styles/SVG survive saved HTML, composed export and offline Markdown (inline HTML with a portability warning); original fonts, dynamic CSS and unsupported SVG mechanisms remain excluded. Older manifests retain their original HTML hashes. Matching readers precede writers; no new port, service or binary capability is added. See browser-tool-design §4.2 for bounds and rollout.

2026-11-13 target design: [Browser tool design](browser-tool-design.md) distinguishes live interaction from document extraction within the existing Tool Runtime and Browser Driver / Runtime responsibilities (§5). Navigation/click/fill continue using fresh bounded surfaces, checked targets, consequence preflight and uncertain-effect journals; archive creation is not required for automation. The proposed extraction path captures policy-filtered rendered HTML separately for each owned frame, with explicit shadow/media structure, bounded transfer, immutable manifests and coverage; text/Markdown/data conversion then runs offline with source mappings and exact exposure receipts. Parent `outerHTML`, Chrome Save page and MHTML are not primary capture dependencies. Saved documents never authorize live actions or bypass protected-content rules. New capture/read/conversion/export DTOs extend existing contracts/DI and BlobStore/event infrastructure, not a new service or module. The checkout now implements a capability-negotiated `rendered-document-v1` pipeline: the patched binary advertises `trinity-document-v1`, and old guests return no-effect capability feedback. Safe graph/HTML files are immutable and event-authorized; paged offline conversion reconstructs and validates document/node mappings before existing derived-range citations. Two attempts between user requests/completed live interactions and eight writer reservations per session bound recovery/storage, including orphans; generated HTML/export limits and conservative retention are documented in the browser design. Ordinary live input retains existing freshness and approval checks. Existing semantic observation readers remain compatible. `export_markdown(captureId)` replaces semantic-only export: materialize per-frame HTML/media/manifest plus frame-composed `content.html`, rewrite captured media to local `media/` paths, then read the saved HTML through the session Sandbox and convert offline with bundled Turndown/GFM in a cancellable worker. `export_capture` saves the bundle without converting. Version/hash/size/cancellation checks and explicit failure preserve the saved HTML without a renderer fallback. The converter is a bundled Node dependency; no native utility or guest ABI dependency is required. The worker bounds CPU time, memory and output; input hashes are verified before publication. Headerless/merged-cell tables remain inert HTML with a warning. Matching guest TypeScript/binary build capabilities, fresh-generation rollout and real-model acceptance remain separate gates in project progress and the production checklist.

The [2026-11-10 research behavior increment](agent-behavior-improvement-plan-2026-11-10.md) adds bounded citation-repair candidates from revalidated current-turn delivered ranges on the same URL, multilingual native search recognition and replay-derived guidance for repeated discovery/unavailable targets. Candidates never substitute for evidence automatically. Native searchboxes/search containers and native text inputs with conventional query names plus search labels can be classified; unknown/custom/sensitive controls retain existing gates. MCP navigation/load commands are capped at 30 seconds per command (or the configured shorter deadline), while guest startup/other transport allowance remains unchanged. Expiry retains process disposal and unknown-effect handling without retry. Evidence-strength and brief-phone guidance remain model instructions, with semantic quality and real-guest latency acceptance separately required; no new module, protocol or permission authority is introduced.

The follow-up uses optional fields in existing browser/research DTOs. Browser delivery derives search discovery keys from fitted delivered links; provider URL/redirect formats stay in the browser adapter. The Loop consumes those keys across equivalent live operations, excludes saved reads, and retains legacy `web_search` behavior for older results. Keys and completeness describe observed link discovery, never relevance, page reads or permission. Delivery reports text/image/no-content status without claiming that an empty capture proves an empty document. `STALE_TARGET` carries bounded value-free reason codes while all freshness/privacy checks remain enforced. Research success labels reference matching separately from unassessed claim support and model-authored readiness. The latest active runtime guidance appears after complete tool pairs, including torn-tail repair, next to the next decision; the event log remains unchanged. No model change, additional model request or semantic completion gate is introduced.

Public articles with empty comment editors remain readable; populated editable drafts (including non-text attachments), sensitive values and file controls still suppress capture. Editable controls remain excluded from semantic text and unavailable as input targets. Semantic table capture bounds the aggregate text/rows as well as individual cells, marking truncation before the block schema or artifact limit is exceeded. Browser errors expose bounded schema field/code diagnostics without page values. Rejected arguments and unexecuted calls do not count as repeated execution failures; page privacy/stale-target/source failures do not establish a channel outage. Privacy recovery may navigate to another permitted public source, never scope around the protected content. Read scoping uses `scope: {snapshotId, ref}`; misplaced top-level read scope fields are rejected, and scroll retains its fresh-snapshot and 1–2000 pixel limits. Error/blank documents reached during extraction are typed page failures, including races where only one state probe reports a Chrome error. Navigation command failures permit fresh observation only when the browser responds to state inspection; they never authorize automatic navigation retries. Source-specific failures do not form a tool-wide outage streak, and model guidance distinguishes failed pages from later successful live calls and unvisited sources. The supervisor retains the current generation only for durably journaled page-only navigation failures or no-effect page/read limitations; cancellation, transport/schema/storage failures and uncertain input still follow disposal/quarantine. Late capture URLs keep the existing scheme/credential/length rejection rules without leaking page values.

The controlling human can open native Chrome Bookmarks and account settings through the fixed `open_browser_page` action. Human-only captures/tab switching accept `chrome://bookmarks/` and `chrome://settings/` routes; model reads, actions and previews still reject these internal documents. An explicitly validated HTTP(S) navigation can leave a native page after handoff, without reading its contents as evidence. These controls use the existing durable per-user profile and do not grant Google sign-in or enable account synchronization automatically. Expanded viewer Fit scales the picture to the wider modal with vertical scrolling; zoom/pan retain image-coordinate mapping and expansion cancels pending gestures.

The whole-guest desktop work is specified in [guest-desktop-design.md](guest-desktop-design.md). The opt-in implementation uses authenticated, bounded X11 desktop frames and typed input through the existing viewer, with a separate in-flight agent intervention gate. Composed Unicode text uses a short-lived selection within the private guest display; the viewer has no general clipboard channel. A guest browser service, a distinct Chrome UID, a host-CID-checked vsock relay and a debugging-port firewall isolate it from workspace code. The local development node has this path enabled and has passed guest, jailer and owner-frame checks; production isolation and remaining ownership acceptance gates still apply.

Desktop watching uses the optional `ManagedBrowserSession.readOnlyFrame` port to show the authenticated owner's existing desktop without takeover, including during agent operations. Captures serialize under the desktop intervention lock, independently of the agent command lock. The supervisor rechecks owner/scope, active runtime binding, generation and control epoch/mode before delivery, discarding pictures across takeover or revocation. Watching does not allocate a browser, renew a human lease, fence agent work, store input targets or append pixels to events/model evidence. Another view's human-controlled desktop remains private. Only explicit takeover supplies fresh journaled input targets; non-desktop previews retain their existing privacy filtering.

Human takeover also has a fixed five-minute inactivity deadline, persisted in the existing PostgreSQL control record separately from the fifteen-second renewable connection lease. New takeover and successfully applied human browser inputs establish/reset this deadline; frame polling, heartbeats, duplicate inputs, no-effect inputs and repeated takeover by the same controller do not. The runtime timer and command admission enforce expiry under the existing browser/desktop locks. With a live connection lease, expiry returns control to the agent only after the normal privacy-safe/native-page handoff and before/after owner, source-session, binding and generation checks, and only once any intervened operation has settled. Otherwise control pauses; disconnection/lease expiry, explicit pause and uncertain effects never automatically resume. Returning invalidates frames, keyboard bindings and each chat's current-state authority, journals metadata in the originating chat and requires fresh model observations. This returns browser ownership; it does not enqueue a new prompt or restart a completed/cancelled turn. Optional record fields preserve legacy reads; deploy matching readers before the runtime writer. No table migration or guest binary change is required.

Chrome-created tabs (including native bookmark background tabs) may retain an initial compositor surface that differs from their emulated layout viewport. The pinned viewport-capture patch first takes an ordinary compositor screenshot, which preserves Chrome menus and dialogs. Only when a PNG has mismatched dimensions does it take and discard a bounded layout-viewport clip to settle the compositor surface; the clipped pixels are never delivered. A viewport transition during capture discards the picture as busy and requires a fresh read; a stable image/viewport mismatch remains unavailable. Input never binds to mismatched pixels. Deploy this executable inside a rebuilt guest image through the normal maintenance/confirmed-stop gate, retaining the user's data disk and profile.

Capture failure does not remove the current controller's explicit recovery authority: a `new_tab` input may omit frame/keyboard IDs and is mapped to a typed recovery target. Only this fixed operation bypasses page-frame checks; authenticated source ownership, generation, epoch, controller, sequence, PG reservation and unknown-effect fencing still apply. The adapter creates an owned blank tab without evaluating the broken document. No other input gains screenshot-free page authority. A verified native bookmarks/settings document may explicitly hand control back with `navigation_only` metadata and no pixels; model reads/actions remain denied until a validated HTTP(S) navigation. Capture diagnostics distinguish viewport limits from image geometry without returning content or URLs. Capture-unavailable reads renew the controlling view's durable lease, and the viewer exposes an explicit recovery button without retrying prior effects.

Personal Main, side chats and personal Work now share the configured owner's single browser/profile. `BrowserSessionScope` resolves the authenticated source session to its same-tenant/user Main anchor; missing, closed, team, legacy or mismatched mappings fail closed. The supervisor uses that anchor for resource allocation, PG browser locks, runtime binding, control epoch, input reservations and idle/lease timers. It rechecks source authorization and mapping before effects and private frame delivery. Agent command hashes/journals and model evidence remain scoped to the originating session and call; a per-command source driver wraps the shared MCP connection without importing another chat's observations or permissions. Human control blocks model browser execution across all chats. After human changes/return, the durable control record retains at most 128 source-session observation receipts; eviction requires a fresh observation and grants no cross-session evidence authority. Closing a side chat leaves the browser intact; Main closure or explicit restart disposes it. Existing profile paths and user data are preserved, with no guest executable/rootfs change.

Approved implementation direction (2026-10-26): managed browser interaction adds a user-only frame/action API alongside ACP. The frontend renders bounded viewport frames, maps pointer coordinates to the captured viewport and sends typed click/drag/scroll/text/key/navigation commands. It never receives MCP/CDP endpoints or arbitrary evaluate capability. Browser control state, generation/epoch, view identity, input sequence and reservation outcomes live in PostgreSQL under the same distributed browser lock as model calls. Taking control drains an in-flight managed operation before acknowledgment; model browser dispatch is denied while human control is active or paused. Lease expiry pauses control and explicit return requires fresh evidence before interactions that use prior page targets. Explicit navigation and web search are allowed because they capture a new observation; a persisted handoff flag must not block creating a fresh browser generation. Unknown input outcomes are never retried. Human frame pixels and input values are excluded from event/model history; metadata-only control/effect events invalidate browser state evidence. Existing legacy CDP remains read-only. This is the current trusted-owner managed channel, not enforced isolation against arbitrary guest programs or a full VM desktop protocol. Human control can display sensitive pages only to the authenticated controlling view; agent previews retain privacy suppression. Frame polling is cancellable and bounded with one outstanding capture and input per view; frames never enter ACP business streams. WebRTC/video and OS-wide desktop control remain separate delivery gates.

Viewer drags capture one pointer and hold the displayed starting frame/geometry until release. Idle polling sends control heartbeats during the gesture instead of replacing its frame; a capture already in flight cannot change the displayed frame. Release sends one existing frame-bound drag command. Cancellation, lost capture, changed view geometry, hidden/closed views and control changes discard the gesture. Drops outside the image and non-left-button drags are ignored. The existing five-second frame freshness check remains authoritative; no automatic drag retry or local-file upload is introduced.

The managed viewer provides Back / Forward / Reload and create / activate / close tab controls through the same fenced human-input journal. Tab IDs are validated against the session-owned browser inventory; at most 64 tabs are exposed and the final tab cannot be closed through the viewer. Active tab/document identity remains mandatory; browser chrome controls do not depend on a mutable page-layout fingerprint. Private tab titles/URLs travel only with the controlling view's ephemeral frame, never in PG control/input journals, ACP events, model evidence or another view's preview. Model operations bind to the active owned tab and reject prior-tab targets. A blank managed tab can be previewed and handed back without becoming source evidence. Legacy attached CDP stays pinned and read-only for human input.

Viewer magnification offers Fit and 50–400% of captured pixels, including local Ctrl/Command-wheel shortcuts. Pan view moves only the local scrollable image; switching back enables remote gestures. Pointer mapping uses the actual enlarged image rectangle, and the drag threshold uses displayed pixels for precise small remote movements. Zoom, local scrolling, resize and window blur cancel active remote gestures. Magnification changes neither the guest viewport nor page layout. This remains screenshot-based browser control: an ordinary headed browser with full desktop capture/input would require a separate guest desktop channel and shared ownership fencing; a VM alone does not replace the current browser driver.

Human typing acknowledgements can omit capture (`capture: false`), so a screenshot is no longer a prerequisite for each subsequent text/key action. After an applied input, the driver may issue an opaque keyboard binding to the owned tab, document and focus revision; PostgreSQL stores its metadata under the current controller generation/epoch and lease. Keyboard bindings cannot authorize pointer/navigation actions. The driver rechecks ownership, document and focus before typing, including focus moving away and back; unrelated DOM/layout changes do not invalidate continued typing. Explicit Tab/click can establish a new binding, while navigation or a text-induced focus change ends continuation. Known pre-dispatch stale-target rejection is journaled as `none`; transport/dispatch uncertainty remains quarantined and is never automatically retried. Frame-bound actions retain recent-frame and surface/geometry checks. The focus tracker is an adapter-owned main-world script in the existing trusted-managed deployment, not an atomic browser transaction or stronger hostile-page isolation. The UI prioritizes its serial input queue over idle PNG polling, coalesces adjacent text over a bounded 35ms collection window without crossing key/pointer/control boundaries, commits local IME composition once and preserves Unicode chunk boundaries. A visible local text composer supports editing before explicit insertion without sending Enter. This reduces capture dependencies while retaining the existing distributed browser lock; it does not provide continuous video or eliminate network/browser latency. Deploy matching Web, server/worker readers and browser-runtime writers for the added DTO fields; existing PG JSON records default to no keyboard binding and need no migration.

**Zendriver managed 模式（显式 opt-in）**：见 [zendriver-browser-design.md](./zendriver-browser-design.md)。`BrowserDriverPort` 将原有 agent-browser transport 与工具/evidence orchestration 分开。`BROWSER_DRIVER=zendriver` 配合受信 `BROWSER_RUNTIME_ENDPOINT`/secret token，经 `BrowserRuntimePort` 将整个 live operation 转发给 `apps/browser-runtime`，不向模型公布 MCP tools、selectors、JS 或 endpoints。runtime 用 Sandbox stdio 启动 pinned Rust `zendriver-mcp` 0.16.37，并通过私有进程参数指定 `BROWSER_PROFILE_DIR/<tenant-id>/<user-id>` 持久目录；一个 profile 同一时刻只允许一个 Chrome 进程使用。Profile root 必须由管理员提供为加密持久存储，并仅挂载到 browser-runtime。仍限制为 configured owner 的个人 Chat/Work；原有 CDP 模式仍为默认，冲突配置启动即拒绝。

Runtime 是有状态执行基础设施，server/worker 仅持有可丢弃 HTTP client。PG `browser_runtimes` / `browser_commands`（migration 0011）保存 binding generation、supervisor owner、dispatch hash 与有界 outcome；连接级 advisory lock 覆盖授权、验证、动作、observation 与 journal commit。进程连接丢失、取消或不确定 outcome 先停止 owned process group，再允许清理；unfinished command 不重发。存活 supervisor 跨 worker 重连保持 Chrome；旧 supervisor 未确认停止时拒绝自动接管。session close/dispose 关闭浏览器并释放该用户的 profile lease，但保留加密持久 profile；session close 经 PG notification 推送；worker 丢失不关闭 runtime。`browser/runtime_bound` 和 additive versioned driver metadata 随 evidence 重放，旧 artifact 继续兼容。saved reads 不依赖 live runtime。

`trusted-managed` 不等于 `enforced`：当前 LocalSandbox 为受信单 owner 路径，尚无 hostile-tenant 容器边界或 egress firewall；不声称不可检测。Chrome 155.0.8059.84 的 local fixture 验证了 native actions、exact Unicode、canonical receipts 和 offline screenshot replay。自动化真实站点效果比较、managed Helm workload 与 enforced deployment 仍是 rollout gate。以下 CLI/CDP 特有说明描述默认 legacy adapter；通用 evidence/approval 规则同时适用于 managed 模式。

详细方案与分阶段验收见 [browser-research-improvement-plan.md](./browser-research-improvement-plan.md)。`core/tools/browser*` 已实现 typed browser：contracts 的 operation DTO、Sandbox argv/流式字节上限、CLI capture adapter、canonical hash artifact、按 block/section/cursor 读取、literal search、实际曝光 receipt、单次响应大小限制、同 step 失败跳过及 research block 引用。server/worker 在 `BROWSER_DRIVER=zendriver` 时通过独立 supervisor 装配受管 Chrome；本机已选择该模式，不依赖外部 9222。legacy agent-browser 模式仅在显式配置 `BROWSER_CDP_ENDPOINT` 时装配 `TrustedCdpBrowserAccess`，否则仅有 saved read/search。两条 live 路径公布同一套 navigate/read_page/get_page_text、scoped snapshots、click/fill/key/scroll 和截图契约；错误后不自动切换 driver。现有 Skill + Bash 仍为 legacy live 路径，不具备整个部署的强制 browser 预算/隔离保证。

只读 artifact 使用 `blob://browser/<encoded-session>/<observation-id>.json`，schema/extractor version 均校验；hash 为排序 object keys、保留 array 顺序的 JSON，去掉 hash 字段后做 SHA-256。block text 的 range 是 Unicode code-point 零基半开区间。授权由同 session 成功 tool/call/result 决定，fork 复制的父会话 receipts 不授予读取权；不跨会话继承 browser binding。每次 saved retrieval 重验大小/schema/hash。capture time 不变，saved 标记区分历史观察与 live visit。`read_blob` 和通用 HTTP blob endpoint 拒绝 browser 命名空间；默认保留所有 browser artifact，未引用 orphan 不授予证据权，也不自动删除（部署 GC 尚待实现）。

`BrowserAccessPort.authorize` 区分 `trusted-cdp` 与未来 `enforced` 部署。当前按用户要求使用 trusted CDP：逐次校验已认证个人会话属于配置 owner（`BROWSER_CDP_OWNER_ID`，缺省为 `ADMIN_EMAIL` 对应账号），拒绝团队/其他用户/其他 tenant/关闭会话；M1 无鉴权模式仅用于同一机器的可信本地使用。effect 前后校验连接与最终 URL；CLI 固定支持 0.38.x，端口/HTTP discovery 与实际 WebSocket URL 按 host/port/security/path 正确比对。命名 session/--cdp/--pin-tab 每次都传；从 committed receipt 恢复实际 CDP targetId 后按 ID 绑定，不向模型返回其他 tab inventory、不重开用户 Chrome。绑定来源是本会话事件，fork 不继承控制权。trusted CDP 保留共享 cookies/账户及现有 Bash 的限制，不声称 egress、隐私或整个部署隔离。未来 enforced 模式的网络、下载、隐私、takeover 与替代控制路径关闭要求仍须部署侧实现；已实现的 trusted-managed Zendriver 与剩余部署门槛见 [deployment-guide.md](./deployment-guide.md)。

当前实现包括只读 DOM role/name/path 投影与原生 accessibility 文本、scoped r refs、checked click/fill/key/scroll、viewport/cropped PNG、可选可见文本 readiness、Readability 对照 fixture 与显式 opt-in live/model 对照 runner。target path 仅保存在 hash artifact 内，不让模型提供 selector。native button/link 用固定、经校验的 DOM click 激活，避免当前 CDP CLI pointer acknowledgment 未触发 visible outcome 的问题；其他 ref/坐标仍走 checked pointer 路径，未知效果不得自动重试。DOM click 不提供 trusted user gesture；需要该手势的网站必须显式请求 pointer/key 并重新观察。截图等待 compositor frame 超时仍保存实际 pixels，但标记 partial、提示可能落后 DOM，并拒绝从该 image 发起坐标操作。执行前重新提取 fingerprint（角色/名称/path/geometry、viewport/scroll/locale/timezone）并校验最近 committed live snapshot、实际 binding/tab/document；失败或未知 outcome 使旧 target 失效。此校验不会将 live DOM/CDP 竞争变成原子事务：共享 Chrome 的用户/并行输入仍可能改变效果，readiness 和 post-action observation 说明实际覆盖，不声称 deterministic browsing。

browser 动作默认逐操作 ask；`browser.click` / `.fill` / `.key` / `.scroll` 是显式策略项，`browser: allowed` 和 Bash executable grant 不授予这些动作权限，tool deny 优先。Loop 在持久化审批结果或显式策略允许后才注入 `permissionGranted`。无策略的本地动作同样 fail-closed 走审批。截图使用 `pngjs` 做有界 PNG 解码/crop，2 MiB/张、2048×2048，不限制 turn 内截图累计数量/字节；只从 bounded Sandbox binary transfer 读入，临时文件 finally 删除。image hash/size/crop/scale 与 observation、successful receipt 一起提交；gateway 按现有 image content path 编码，不把 base64 放进 tool JSON。model resolver 重验当前 turn receipt/session/hash；UI 专用 `/api/sessions/:sessionId/browser-images/:observationId` 经会话鉴权后可展示 retained evidence，generic blob API 继续拒绝 browser namespace。截图不会建立 canonical text blocks/quotes。敏感 URL 与已识别的敏感/可编辑控制无法安全捕获时拒绝；这不是任意私密页面的完整自动脱敏保证。

Readability 仅为开发期选择器对照依赖，当前保留 semantic extractor 的精确 code/table/标点结构，不把 Readability 重写的 textContent 变成 canonical evidence。自动化 GC 未开启：所有 event/citation 引用及未提交 orphan 默认保留；部署必须依据完整保留日志引用集合，在超过最长执行/恢复窗口后清理确认无引用的 browser blobs，不能从 Redis 截断或 fork 副本推断所有权。下列边界仍是 trusted CDP 之外的部署目标：

参考 Anthropic 的 [browser use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool) 与 [SDK 指南](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-sdk)，采用按任务选择表示、有序执行与应用端校验的模式；具体的持久化、预算、授权和引用规则由 Trinity 定义。保持 Vercel AI SDK 的 provider-neutral custom tool，不引入供应商专属执行通道。

- **能力归属**：typed `browser` 是既有 Tool Runtime 的内置工具，adapter 位于 `core/tools`，DTO/Zod schema 置于 contracts；依赖 SandboxPort、BlobStore、SessionStore，由 apps composition root 装配。managed Zendriver 使用显式 `apps/browser-runtime` 执行基础设施，由 BrowserRuntimePort 与 Sandbox 端口隔离；不引入 plugin framework。Sandbox 保留 argv/输出流上限，MCP 在 JSON parse 前逐 frame 限额。
- **最小接口**：`operation` 判别联合；先实现 navigate、只读 scoped accessibility `read_page`、visible `get_page_text`，再加入 saved read/search、受限 screenshot 与 click/fill/scroll/key。每次只请求一个 operation；同 step 浏览器调用按序运行，首次错误/拒绝后剩余 browser calls 返回 `NOT_EXECUTED`。禁用任意 model-authored JS、原始 CDP、文件上传和全量诊断输出。
- **表示与反馈**：交互优先 accessibility refs，阅读保留 visible semantic blocks，视觉问题使用截图；内部固定 extractor 在 live tree 上判断可见性后再 clone，不把 hidden body source 当作普通证据。操作返回简短确认及有界 post-action observation，确认驱动执行成功不等于任务目标成功。明确 readiness 与 partial capture，不用 network idle 保证完整性。
- **身份与生命周期**：初版仅使用会话拥有的 pinned tab。交互 target 必须绑定已交付 snapshot/reference 或 screenshot/viewport，导航、重连、相关 DOM/viewport 变化后拒绝失效目标；不得把旧 ref 重映射到新元素。用户接管时暂停 agent；超时、断连或动作后存储失败返回明确 effect status，未知结果先重新观察，不能重试副作用来恢复日志。
- **持久化与确定性**：observation 先以不可变 artifact 保存，成功 `tool/result` 记录其引用和实际交付的 block/range/image receipt；无成功 event 的 blob 不是证据。确定性保证覆盖已保存观察的校验、读取、范围解析与 replay，不保证实时网页或模型决策可重复。canonical block text 使用 Unicode code-point 的零基半开区间，UTF-8 byte budget 单独计算。内容 hash 验证 artifact 完整性，不证明网站真实。
- **上下文与响应大小**：分别限制单次 capture、response、diagnostic 与单张 image 的大小，不设置 turn 累计 evidence/diagnostic 字节或截图数量上限，也不因累计浏览器输出强制终止任务。正文保存在不可变 artifact 中，用 block/section/cursor 按需读取；上下文增长交由现有 compaction 处理。response fitting 先计入 continuation，再为正文/receipt 预留最多 2 KiB（不超过当前 response allowance 的一半），裁剪可选 snapshot targets/outline；完整 artifact 不变，snapshot 显式标记 truncated。逐 block fitting 保留已验证能放入 response 的 cursor，最后统一计算 truncation，避免 dense page 首次导航被误报预算耗尽或 block 边界溢出。receipt 从 PG log 重放，累计唯一/重复交付；所有 artifact retrieval routes 一致鉴权、限额，generic spill 不得改变实际曝光却保留错误 receipt。
- **研究与展示**：新 notes 用 observation/block/range，由服务端按当前 turn 成功交付 receipt 解析原文、URL、callId/evidenceSeq。URL/quote 输入也可匹配 typed browser 结果，逐字匹配（只忽略空白）后转换成同一 immutable artifact 的 code-point range，并复用相同的当前 turn、交付范围和完整性校验；不得匹配未交付正文或拼接不同 block。旧 quote/URL validator 继续支持 legacy events。引用失败返回 finding/source path 及区分未知 block、无效/过大 range、未交付范围与证据不可用的原因，不回显任意底层异常。旧 observation 当前 turn 可授权 reread，保留原 capture time，不冒充 fresh visit。Sources / View evidence 沿用既有 contracts DTO；来源仍不证明 claim 的语义正确。
- **迁移边界**：search/fetch 若以后可用，适合普通文档且必须遵循相同 evidence contract；当前 core registry 已通过 `browser(operation="web_search")` 提供同一授权浏览器内的搜索发现；独立 search-provider/HTTP fetch transport 尚未实现，不作为首版前提。不要求 browser subagent。继续保留当前 Bash 描述；只有关闭模型可绕过 wrapper 的 Bash/CDP/全量 artifact 路径后，才可宣布强制预算和动作边界生效。

安全前置条件见 §12：权限属于每个 operation 的实际目标，网络限制属于 browser 所在环境；既有 CLI prefix grant 不自动授权 typed browser 行为。量化收益通过固定任务的分阶段重复对照测量，不预先声明百分比。

---

## 9. LSP 集成

- 技术：`vscode-languageserver-protocol`，每个工作区根目录惰性启动一套 language server（Python→pyright、TS/JS→typescript-language-server、JSON/YAML→vscode-json-languageserver/yaml-language-server；二期加 Java（jdtls）、Rust（rust-analyzer））。
- **进程模型**：agent-worker Pod 内运行 LSP 进程池，按 workspace 缓存；worker 缩容时优雅 shutdown。
- 对 Loop 的暴露：LSP 能力通过 `lsp_*` 工具供模型主动调用；同时 **diagnostics 作为自动上下文注入**——在 `beforeStep` 拦截点收集当前会话涉及文件的诊断信息，注入 system prompt 区域（带缓存与失效策略）。
- 伸缩考虑：LSP 进程是 worker 内存大头，配置 per-pod 上限 + LRU 回收。
  - **M4 实现备注**：语言服务器进程经 `SandboxPort.openProcess`（长生命周期 stdio 双工，唯一允许的 spawn 路径）拉起，JSON-RPC 由 core 内的 `LspConnection`（Content-Length 帧）实现；进程池按 `(workspaceRoot, lang)` 惰性启动、单飞（single-flight）、`LSP_MAX_SERVERS` LRU 回收、`dispose()` 确定性关闭。diagnostics 自动注入实现为 Loop 的 `augmentSystem` 钩子：扫描会话日志近期工具调用涉及的文件（≤5 个），每步前拉取诊断拼进 system prompt，失败降级为空注入。

---

## 10. 多模态支持

| 能力             | 设计                                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 输入             | 前端上传图片/PDF → Multimodal 模块存对象存储（S3/MinIO）→ 生成 `file` part（AI SDK 标准格式）注入消息；PDF 走文本抽取 + 页图双通道 |
| 模型侧           | `LLMPort` 消息直接携带 AI SDK 的 `ImagePart`/`FilePart`，由 Vercel AI SDK 按 provider 能力编码                                     |
| 输出             | 图表生成（mermaid/代码）前端渲染；图像生成工具预留                                                                                 |
| 上下文成本       | 图片超过阈值时压缩/转储，引用代替内联（offload）                                                                                   |
| 会话中的历史附件 | 事件日志只存引用（URI + 摘要），内容在对象存储                                                                                     |

**M4 实现备注**：`BlobStore` 端口（`blob://` URI）+ 本地文件系统适配器（server 与 worker 共享 workspace 磁盘；S3/MinIO 适配器可替换）。上传走 `POST /api/sessions/:id/attachments`（octet-stream，MIME 白名单 image/png/jpeg/webp/gif + application/pdf + text/plain，20MB 上限），`GET /api/blobs/<key>` 取回（UI 渲染/模型取回）。PDF 文本抽取用纯 TS 的 `pdf-parse`，抽取文本存为伴生 blob 并作为 text block 注入；**页图渲染通道暂缓**（Node 侧无原生 canvas，留待 M5+/客户端渲染）。多模态 block 经 `LLMRequest.resolveBlob` 在网关侧编码为 provider 原生 image/file part（fail-closed：无法解析 ⇒ 报错，不静默丢附件）。单次 provider request 内，对同 MIME 且编码字节完全相同的图片只发送最后一次的像素；早先出现位置保留说明及其正文/工具 metadata。所有 blob 引用先解析和授权，再去重，不更改日志或原始 artifacts；不跨请求记忆“已发送”来删除唯一像素副本，也不限制不同图片数量。浏览器截图仍按单张尺寸/字节约束及 crop 处理，普通上传图片不新增有损压缩。详见 [image-context.md](./image-context.md)。

**语音 I/O 实现备注**：STT/TTS 不直连浏览器——前端经鉴权的 `/api/speech/*` 代理访问本地 Fun-ASR（`POST /v1/audio/transcriptions`，OpenAI 兼容，multipart 转发）与 Qwen3-TTS（`POST /tts/stream`，PCM16LE 流式输出）。`POST /api/speech/transcriptions` 接收 octet-stream 音频体（`?mime=audio/*`，20MB 上限）返回 `{text}`；`POST /api/speech/synthesis/stream` 接收 `{text, voiceStyle?}`（text ≤50k 字符，voiceStyle ≤1000 字符），脚本检测语言（汉字/假名/谚文/西里尔 → Chinese/Japanese/Korean/Russian，否则 Auto）一并转发；浏览器入口采用 `text/event-stream`：立即发送 `speech.start`，每个 PCM 块编码为 base64 `speech.audio_chunk`，结束发送 `speech.complete`（前端增量解析还原 PCM）；普通 octet-stream 下载可能被浏览器外侧反向代理缓存到整段生成结束，而 SSE 与既有聊天实时链路一致。响应头经 `flushHeaders()` 立即下发（Node 的 `writeHead` 会缓冲至首个 body 字节），Node Transform 保留流控，客户端断开即取消上游合成。TTS 后端为 faster-qwen3-tts（CUDA graph 重放 + token 级流式解码），整段文本一次生成、实测首音 ~0.5s、RTF≈0.33（生成 3 倍快于播放），无需代理侧分句。服务地址由 `SPEECH_ASR_URL` / `SPEECH_TTS_URL` 配置（默认 `http://127.0.0.1:8000` / `:8001`）；未配置或上游故障分别返回 501/502。麦克风走 MediaRecorder（webm/opus），点击开始/停止，能量 VAD 持续静音 2 秒自动停止（另有 60 秒硬上限）；转写文本只插入 composer 草稿、不自动提交；assistant 消息的朗读文本由前端通过 remark/GFM AST 从原始 Markdown 派生，不改写已提交内容；链接只读有意义的中文/文本标签并跳过 URL/autolink，代码块、图片、HTML 与引用定义不朗读，普通文本中的特殊字符及 “Ground Truth Reference” 等术语不按关键词删除。结构化 `citationList`、Sources/View evidence、工具输出与执行详情不进入 TTS，电话字幕按 PCM 实际播放开始逐句显示可朗读文本，最多保留最近三句；完整原文和引用在普通会话/查看详情中保留。字幕属于本地临时投影，沿用 call/session/response epoch 及播放器身份 fencing，不写入会话事件；详见 voice-conversation-design.md §3.1。浏览器按有符号 little-endian int16 解码 PCM（不可按无符号样本处理），AudioContext 在 Play 点击手势内创建并 resume；新播放取消旧播放以避免在单 GPU 后端排队，代理与上游均声明禁用缓冲。TTS worker 在实际生成期间持锁并自行释放，取消仅设置停止标志，不在事件循环或已取消的响应 finally 中等待/释放锁。

**语音风格（2026-11-02）**：所有 SSE 朗读与媒体网关下行显式向 Qwen3-TTS 传递同一 `instruct`，缺省指导专业、沉稳、亲切、耐心、标准普通话和稳定适中的语速。共享 Zod DTO 在 contracts `speech.ts`，shared 转出；账户菜单 Voice settings 通过鉴权 `GET/PUT /api/me/speech-preferences` 与 `UserStore` 可选读写端口保存有界风格描述到 `users.speech_voice_style`（迁移 0017，先迁移再部署）。tenant/user 均来自鉴权，设置只控制交付风格、不进入模型记忆或修改会话正文；缺失可写适配器返回 501，读取失败不静默换声。普通朗读在每次请求读取当前设置；电话在开始时取得可取消、有超时的风格快照，所有句子与等待提示复用该快照，改设置后重拨生效。默认本地 TTS 部署加载 Qwen3-TTS Base 与 Peach 参考音频提取的 speaker-embedding prompt；参考音频和 prompt 留在 TTS 主机本地。speaker embedding 固定参考说话人条件，x-vector-only 模式下 `instruct` 的语速/表达控制仍需真人听测；其他部署需同步 TTS 服务配置。电话内容生成的「短结论、分层展开」第一阶段已实现，见 [电话交互与生成设计](voice-conversation-design.md)；与声音设置独立。

**电话生成提示（2026-11-02）**：contracts `prompt-delivery.ts` 的严格 Zod DTO `{mode: 'phone', depth: 'brief' | 'detailed'}` 经 shared/client-acp 随当前普通 prompt 提交。服务端鉴权、校验后将可选 `delivery` 同用户请求写入 `message/user` 或 Main 的 `prompt/queued`，提升保留；Loop 每次 dispatch 从当前已提交用户事件派生口头生成指引，不改 ASR 原文、不继承到后续文字请求，也不改变权限、任务完成或单条 Assistant 投影。电话默认简短，简短/详细只影响下一次提问，重拨重置；显式用户深度要求优先。查看详情保留 composer 与暂存附件，显示同一正文/来源；电话 prompt 不提交文字草稿附件。TTS 一次只合成/播放一个句子，上一句播放完成才开始下一句，稳定待播原文延迟分句并沿用 epoch fencing，不预合成积压音频。先部署支持该可选字段的 server/worker 再部署 Web；无新增迁移。正常回答或澄清问题播放完且 turn 结束后，在未静音、未挂断、无待决审批时自动恢复监听，无需「继续听」按钮；口头说「继续」才请求进一步解释。类型化 spoken/detail 与真人模型/设备验收仍未交付。

简短策略在 system 指引末尾按当前已提交请求附加：通常一小段、1–2 个短句、共 40–80 个中文字（含必要的一个澄清问题），先给一条有用结论或建议，不在澄清前列全套方案/资源。明确用户要求及必要风险优先，不硬截断正文或降低任务完成标准。默认声音使用 Peach 参考录音提取的 Qwen Base speaker-embedding prompt，交付指导为专业沉稳、稳定适中的讲解速度，中文目标约 220–260 字/分钟；顿号、分号保留在完整句子内。本地 TTS 服务按交付指导固定采样起点并在 GPU 锁内恢复 RNG 状态，HTTP 仍使用 text/language/instruct；其他节点需同步服务代码。speaker embedding 固定参考说话人条件，但 x-vector-only 模式的语速指令和真人听感仍需验收。

**电话模式**：第一阶段产品、轮流讲话状态机与迟到结果 fencing 见 [电话模式设计](voice-call-design.md)。电话是当前 Chat/Work 上的前端语音交互层，不新增 session kind 或 Agent 业务协议；电话内首选流式 ASR（`GET /api/speech/asr/stream` WebSocket 代理至 Fun-ASR `/ws`，provisional 只作字幕、final 确认分段，两条实时路径保留收音并合并续说；与批量/pre-roll 共用 1.8 秒静音窗口，从本地最后语音活动计算轮次结束，确认文本后才提交；显式“说完了”可跳过剩余轮次等待，批量 MediaRecorder 路径兜底），TTS 按句走 SSE 流式 PCM；工具边界归档不截断已开始句子，长任务静默期按 active tool 阶段和本轮用户语言做去重限频提示，不朗读原始子任务日志，最终正文优先。点击后权限授予即启动有界本地 pre-roll，实时连接成功先提交含语音预录、丢弃静默预录，再恢复实时识别，避免连接期语音被直接忽略。播放期间不采集，点按打断与挂断具有不同取消语义。租户级电话配额（并发流/字节/字符/速率）在 `/api/speech/*` 强制，计量为 server 进程内滑动窗口（`speech-quota.ts`），配置存于既有 `tenants.quota` JSONB 列；脱敏指标见 `speech-telemetry.ts`。WebRTC 媒体网关已交付**上下行能力**（werift 纯 TS 适配器 `packages/media-gateway`：G.711 上行喂 Fun-ASR、下行 `media.speak` 拉 Qwen3-TTS → μ-law RTP；信令中继 `/api/media/signaling`、一次性可撤销媒体 token、`concurrentMediaSessions` 配额；进程内真实 RTP 双向回环测试与真实 Fun-ASR/Qwen3-TTS 冒烟通过）。浏览器 `RTCPeerConnection` 客户端按 WebRTC → 流式 ASR → 批量自动降级；电话回复固定走 SSE TTS + PCM 播放，不选择 RTP 下行。**未交付**：TURN 公网部署、AEC/barge-in、媒体质量/前端延迟指标、RTP 下行的真实浏览器设备播放验收（webrtc-media-design.md）。

---

## 11. 前后端协议：Browser 即 ACP Client

### 11.1 设计决策：SSE + POST，全面复用 /acp

- **浏览器端不使用 WebSocket**。传输只有两种原语：
  - **POST**（客户端 → 服务端）：所有客户端发起的请求与命令。
  - **SSE**（服务端 → 客户端）：所有服务端推送（流式输出、工具状态、审批请求）。
- **浏览器与 Zed/编辑器共用同一套 ACP 语义**。服务端只实现一份 ACP 方法集，通过两种 transport 暴露：
  - **stdio transport**：`acp-gateway` 进程，供 Zed 等编辑器 spawn（NDJSON over stdio，官方 `@agent-client-protocol/sdk`）。
  - **HTTP transport**：`server` 直接暴露，供浏览器使用（借鉴 ACP 的 streamable HTTP 思路，但实现极简：POST + SSE 即可）。

由此前端不需要第二套私有协议——**Web UI 就是一个 ACP client**，antd 组件直接消费 ACP 消息类型。非 ACP 的纯控制面（登录、用户管理、审计查询等）走普通 REST。

### 11.2 HTTP binding 定义

```
POST /acp
  Content-Type: application/json
  Body: JSON-RPC 2.0 请求或通知（单条）
  → 返回 JSON-RPC 2.0 响应（request 有响应；notification 返回 202）

GET  /acp/stream?sessionId=<id>[&afterSeq=<n>]
  Accept: text/event-stream
  → SSE 流：每个 SSE event 携带一条 JSON-RPC 消息
    - request 的 response
    - 服务端主动 request（如 session/request_permission，客户端通过 POST 回 response）
    - notification（session/update、session/cancelled 等）
```

- 浏览器原生 `EventSource` 即可消费（除 `POST` 需要 `fetch`）。
- 所有 JSON-RPC 消息 schema 用 zod 定义，前后端共享（`packages/shared/acp-schema.ts`）。

### 11.3 断点续传与有序投递（关键设计）

Both inline and distributed SSE flush a `: connected` comment after their subscriptions are ready. An empty or audit-only event log must not make initial HTTP connection completion wait for the heartbeat; private audit records need no model-facing wire frame.

The server relays honor Node's writable backpressure with a per-connection pending-frame cap of 256 KiB. Heartbeats are skipped while the response is blocked; if real frames exceed the cap, the server closes that SSE connection and lets the client resume from its last delivered sequence/cursor. Durable events replay from PostgreSQL; transient live deltas may be skipped on a slow or reconnecting client, and the committed event remains authoritative.

**答案：是的，SSE chunk 必须携带顺序 ID——而我们已经免费拥有它。**

事件溯源日志中的 `seq`（见 §7）就是全局单调序号。SSE 直接复用它：

```
event: session/update
id: 1042                          ← SSE 原生 id 字段 = 事件日志 seq
data: { "jsonrpc": "2.0", "method": "session/update", "params": {...} }

event: session/update
id: 1043
data: { ... }
```

**重连与续传流程：**

1. **浏览器断线**（网络抖动、切 tab、Ingress 重载）：`EventSource` 自动重连，且按 SSE 规范**自动携带 `Last-Event-ID: <最后收到的 id>`** 请求头（浏览器内建行为，无需代码干预）。
2. **页面刷新/重新打开**（EventSource 无记忆）：前端将会话 `lastSeq` 持久化在 `sessionStorage`/IndexedDB，重建连接时显式传 `?afterSeq=N` 查询参数（EventSource 不支持自定义请求头，故用 query 参数作为显式路径，服务端两个入口都接受）。
3. **服务端恢复**：
   - 收到 `Last-Event-ID` 或 `?afterSeq=N` → 从 PG `session_events` **按 seq 严格递增重放**所有缺失事件 → 追上后无缝切换到 Redis Stream 实时流。
   - 未携带（全新连接）→ 只推实时事件；历史由客户端显式调 `session/load` 拉取。
4. **缺口检测**：客户端发现收到的 `id` 不连续（跳号）→ 主动断开并用最后一个 `id` 重连，触发服务端重放补齐。服务端按 seq 严格顺序写 SSE，**跳号永远只可能是遗漏，不可能是乱序**。
5. **心跳**：每 15s 一个 `: ping` 注释行（SSE 注释，不占用 seq），客户端据此区分"无事件"与"连接已死"；超时未收心跳则主动重连。
6. **重连退避**：`1s → 2s → 4s → … → 30s`（上限）+ 随机抖动；重连成功后重置。

当前 HTTP 客户端保留原生 EventSource 对瞬时网络故障的重连；HTTP 错误导致原生连接进入 CLOSED 时，由 `packages/client-acp` 按每个订阅自身已交付的 seq 重建连接，退避为 1s、2s、4s，最高 15s，有效事件交付后重置。关闭订阅取消待执行重连并忽略旧连接回调。Vite 开发代理在上游响应未完整结束就断开时同步销毁下游连接，避免浏览器保留一个永远没有后续数据、也不触发错误的 SSE 连接。连接级回归用本地 HTTP 后端中断测试覆盖；客户端恢复和去重用 fake EventSource 覆盖。

The conversation UI consumes the client's optional connection-state callback separately from event parsing/processing errors. A single inline reconnect notice clears on `open`, including idle streams; after 15 seconds it offers explicit Retry. Repeated CLOSED failures trigger at most one authenticated session-settings read per outage, bounded to five seconds and cancelled on recovery/disposal. Confirmed 401/403/404 stops automatic retries and explains authentication/access/unavailability; inconclusive reads retain transport retries. Retry recreates the subscription from its remembered cursor without resubmitting prompts or approvals. Console diagnostics contain connection state, counts, duration and optional diagnostic HTTP status only, never the credential-bearing stream URL, identity or event contents. Callers without a connection-state handler retain the legacy error callback and retry behavior. These notices are local UI state, excluded from conversation events and model history.

**POST 侧的可靠性（与续传互补）：**

| 问题                         | 设计                                                                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| prompt 重发导致重复          | 客户端为每个 `session/prompt` 生成 `clientRequestId`（UUID，置于 JSON-RPC `id` 或 `_meta`）；服务端记录已处理 ID，重复请求返回首次响应（幂等） |
| 重连后不知道 prompt 是否到达 | 响应本身可重放：重连后客户端可用同一 `clientRequestId` 重发，命中幂等表                                                                        |
| 审批回复丢失                 | 审批结果也是事件（`approval/replied` 落事件日志），重连后从日志重放可确认状态                                                                  |

**事件溯源 ⇄ SSE 对齐总表：**

| 层                                  | 序号                   | 用途                  |
| ----------------------------------- | ---------------------- | --------------------- |
| PG `session_events.seq`             | 事实源，单调递增       | 审计、重放、fork 边界 |
| Redis Stream entry id / payload seq | 分发层                 | 多实例扇出            |
| SSE `id:` 字段                      | = `session_events.seq` | 客户端断点续传        |

PG 是唯一事实源：即使 Redis Stream 被截断、SSE 连接中断，任何客户端都能从 PG 精确重建任意 seq 之后的事件流。

### 11.4 ACP 方法集（对齐 opencode 的覆盖面）

- Agent 侧（客户端 POST 发起）：`initialize` / `authenticate` / `session/new` / `session/load` / `session/list` / `session/resume` / `session/close` / `session/unstable_fork` / `session/set_config_option` / `session/set_mode` / `session/prompt` / `session/cancel`
- Client 侧（服务端经 SSE 下发，客户端 POST 回 response）：
  - `session/update`：消息/思考 chunk（`agent_message_chunk` / `agent_thought_chunk`）、`tool_call` 状态机（pending → in_progress → completed/failed）、`usage_update`
  - `session/request_permission`：审批请求 → 前端 antd Modal → 结果经 POST 回传，映射到内部 `ApprovalPort`；客户端不支持该方法时自动拒绝（fail-closed）
  - `fs/write_text_file`：edit 类权限由客户端（或浏览器端经 REST）自行落盘
- **会话 1:1 映射**：Web 会话与 ACP 会话指向同一 `session_events` 日志，用户在浏览器和 Zed 中看到完全相同的会话。

### 11.5 前端会话层（React）

#### Glass material presentation (2026-11-23)

Product requirements are specified in [personal assistant UI requirements](refactor-as-personal-assistant.md#glass-materials-2026-11-23-requirements); the [Soft Glass strategy](ui-look-and-feel-improvement-plan.md) supersedes the flat/opaque revision. `glass-materials.css` loads after the base CSS and owns a static luminous backdrop, quiet central reading plane, inset floating sidebar/header, elevated composer/login and voice sheets. `main.tsx` aligns Ant Design control radii and colors. `App.tsx` supplies consistent Ant Design navigation line icons and the login composition; login submission/authentication behavior is retained.

Solid material defaults work without backdrop filters. Supported browsers use 58% light navigation or 72% white control fills with bounded 28px blur and 145% saturation. White edges, inset highlights and role-specific shadows establish depth. No animated wallpaper, optical refraction, external font or per-message filter is added. Preference queries restore solid fills/stronger borders, remove filters/shadows and disable new press transitions. CSS is an approximation of native materials; contrast and device acceptance remain separate gates.

The composer retains one border/shadow and a shared two-row grid, suppressing Sender's inner border/pseudo-element elevation without replacing the textarea. At widths up to 1100px, a button with `aria-expanded`/`aria-controls` reveals mounted secondary conversation actions in document flow; navigation resets expansion. Desktop exposes them directly. Mobile keeps the history toggle within the header and the sidebar as an overlay without a reserved gutter. Existing ACP delivery, drafts, history and approval behavior are preserved.

Message controls use the same action row below user and assistant content. Either message can be removed through the authorized session API: `message/removed` records its originating prompt and role, hides only that bubble on replay, and excludes the exchange from future model context, export and episodic recall. Original execution/audit events and separately saved preferences remain retained; deletion does not undo tool effects. Removing pending work cancels or discards its execution. Summaries covering a removed exchange are invalidated rather than reused.

Retry explicitly resubmits the original unsuccessful request, including attachments; amendment replaces only the latest unsuccessful request and retains its original attachments. Active edits await the durable terminal event after Stop. Completed requests are immutable. The replacement markers and new prompt/source queue record commit together through `AppendOptions.expectedLastSeq`, checked under the PG append lock, preserving sequence/evidence identities and rejecting concurrent stale revisions. A stable operation ID identifies the replacement prompt for acceptance deduplication; original request/kind provenance is retained through Main queue promotion. Browser controls consume the same typed ACP events and preserve independent composer drafts.

- **Session workspace viewer:** Main/Chat/Work headers and side conversations open an independent Workspace drawer without replacing the transcript, composer or ACP stream. Authenticated directory/file GET routes derive the immutable workspace from session metadata, check existing session/team access before and after reads, and use the configured Sandbox (including the generation-bound guest route); there is no local fallback. Immediate listings include dotfiles and empty folders, cap at 500 entries and disable symlinks/other entries. Text previews cap at 64 KiB/2,000 lines, render as escaped text and never execute workspace HTML. Paths reject traversal and private `model-context` segments; local reads reject symlink ancestors. User-only reads are no-store and never become model evidence; legacy workspace binding retains its existing durable event. Remote directory listings and bounded text previews run static Node source with the path in a separate argv argument through the existing bounded guest exec operation, keeping deployed Node Agents/guests compatible. It never switches drivers or reads host workspace copies. Previews open regular files with no-follow/nonblocking flags after ancestor containment checks, decode a bounded UTF-8 prefix and cap it at 2,000 lines. No guest/Node Agent update or migration is needed.

- **Browser / VM** is a sidebar destination independent of conversation rendering and browser tool history. It selects only the signed-in user's personal sessions and opens the existing owner-only session browser viewer without switching the conversation or replacing its composer/draft/stream. VM status, explicit wake and confirmed suspend use the existing identity-derived `/api/me/environment` routes through `client-acp`; no frontend environment routing metadata is accepted. Power state is not guest/tool readiness; full desktop viewing requires the explicitly enabled matching guest image. Browser interaction distinguishes explicitly unconfigured capability (HTTP 501, read-only preview fallback) from transient service failures (HTTP 503). Transient failures retain the interactive viewer, discard queued input and stale pictures, and reconnect with a five-second delay or explicit Retry connection. Recovery probes state only; takeover and input effects are never automatically retried.

  The interactive viewer has an expanded layout, compact local text composition and local drag feedback; resizing the view cancels the gesture and retains input nodes/drafts. Bounded adjacent wheel actions coalesce without crossing other input/control boundaries. Private capture combines state/focus/surface reads while retaining before/after owner, document, focus and fingerprint checks. The pinned private MCP human-input patch supplies native held-button drag events and an optional immediate-click flag; only human clicks bypass cursor approach animation. Build the tracked profile, human-input and viewport-capture patches into the runtime image and the Firecracker guest executable before restarting the updated adapter. A fresh guest generation requires the existing maintenance gates and preserves user data disks. This is still a screenshot transport; measured request refresh time does not establish video or VM readiness.

  VM status holds the shared environment lifecycle lock, so long-lived guest/browser RPCs do not block status reads; start/stop retain exclusive locking. Status reconciliation uses PostgreSQL expected-state/generation comparison and keeps a concurrent state change (especially quarantine). Cancelled status reads do not quarantine the VM. The BFF status read has a ten-second cancellation deadline and no-store delivery; Web reads have a fifteen-second timeout. Lifecycle commands retain their existing safety fences and are never retried by the UI.

- 主界面以 Main chat 为长期个人对话入口；侧栏只有一个 New，创建时可选 workspace（默认自动），档位沿用服务端保存的账号 Professional / Companion 模式（新账号默认 professional），不再选择 Chat / Work。账号全局模式切换在 Main 和各页面均可用，登录恢复；每个档位保留独立 Main，professional Main 继续作为共享浏览器 anchor。Main 页头显示当前滚动位置的日期，沿用账号时区，不重复显示会话名。role/profile/workspace 在服务端持久化后不可变；professional side chat 未选 workspace 时自动分配持久会话工作区（例如 `/sessions/<user_id>/<session_uuid_v7>`），选择时绑定个人/团队目录；companion 不分配 workspace 或 sandbox。professional 会话使用相同的已配置工具，权限由 policy、授权范围与部署能力决定，不因会话角色屏蔽执行、浏览器、知识检索或委派；companion 使用独立的能力白名单与记忆库，见 [refactor-20261209.md](refactor-20261209.md)。既有未分类会话保留旧工具行为并标记 Existing conversation。Tasks、History、Memory 与可展开的侧聊/任务面板共用 ACP 客户端，保持 composer 节点、每会话草稿与独立流；审计在账户菜单。Main chat 请求以 PG prompt/queued 事件排序，使用跨进程执行锁，worker 可并行执行独立会话。模型请求前提交 memory/selection，检查当前授权、修订和遗忘策略；compaction 与子任务继承该策略 fence。Scheduled 在未启用持久调度的部署中明确显示不可用；opt-in once / daily 与 Inbox 的首批实现见 [runtime implementation](runtime-implementation.md)，不创建虚假计划。实现与当前限制见 §21 和 [personal assistant specification](refactor-as-personal-assistant.md)。

- 每条用户与 Assistant 消息显示本地时区日期 / 时间，悬停可查看完整时间；`message/committed.message.at` 是向后兼容的可选字段，来自日志事件的 `at`，回放保留原始时间。乐观消息先用本地发送时间，提交后以日志时间校正；旧协议缺少时间时明确显示不可用，不伪造历史时间。Assistant 响应以全宽卡片显示，保留 Markdown、工具调用折叠区与流式状态；完成且有正文后显示复制 / 赞 / 踩操作。复制经浏览器 Clipboard API 写入完整 Markdown，失败提示手动复制；评分仅为当前视图内的互斥可取消选择，尚不持久化或发送到服务端。操作状态在独立 memo 组件内，避免操作时重绘正文与历史。

- 视觉与排版：界面与 antd theme 共享 CSS 字体变量，正文使用 `system-ui` 原生平台字体（Apple 的 San Francisco、Windows 的 Segoe UI、Android 的 Roboto，Linux 按系统配置选择），代码使用 `ui-monospace` 与本地等宽字体回退；不依赖远程字体，以避免加载时布局偏移及外部网络依赖。低对比度的中性背景与绿色强调色用于区分导航和主内容，消息正文保持可读的行高与宽度。手机首次打开时折叠历史栏，为对话保留空间，用户可以随时展开；移动端使用 44px 操作目标、16px 输入字号及安全区内边距；支持键盘焦点与减少动态效果偏好。

- 轻量 ACP client 库（`packages/client-acp`）：封装 `EventSource` 生命周期、重连退避、`Last-Event-ID` 管理、JSON-RPC request/response 配对（`id` → Promise）、缺口检测。
- 状态管理：事件 reducer 将 `session/update` 折叠进 `createStore`/`zustand` store（消息 part 增量合并，delta 聚合）。
- antd 组件与 ACP 消息类型一一对应：`session/update(tool_call)` → ToolCall 折叠面板；`request_permission` → 审批 Modal。
- Web UI（apps/web）：左侧会话历史栏（`GET /api/sessions`，点击经 SSE `afterSeq=0` 重放日志还原会话）；工作区选择器（个人 / 我所属的团队，`POST /api/sessions` 的 `workspace` 字段）；assistant 消息以 Markdown 渲染（react-markdown + remark-gfm）。
- 输入草稿保存在独立的 composer 组件内，避免每次按键重新渲染历史栏和消息列表；消息使用稳定的 render 函数和 memo，流式更新只重绘变化的消息。首次创建会话、流式响应和布局调整保留 textarea 节点及草稿；显式新建或切换会话才清空草稿。DOM 回归测试使用 jsdom 和模拟 ACP client，检查焦点、草稿以及未变化消息的渲染次数；Vitest 内联 antd / antd-x 依赖以解析其 ESM 导入。
- 每个用户 prompt 只有一个 assistant response，所有 step 更新同一个稳定节点。progress commit 与 tool step 的临时正文保留在默认折叠的 Execution details；进行中的 response 在正文上方显示有界 Task progress 卡片，直接展示最新 progress、当前工具标题与 queued/running 状态，最多默认显示 4 个并行调用，其余可展开。审批等待、取消和错误状态直接可见；最终 synthesis 替换主正文，卡片收为完成摘要，历史与工具输出仍可展开。调用计数仅表示 tool calls，不推算子任务完成比例；结构化计划与子 Agent 内部进度尚未接入。流式 provisional text 仍即时显示。旧日志 replay 同样按 tool/turn 边界合并，取消/错误后的 progress 不作为最终答案，late chunks 不重开已结束的 response。用户消息通过保存的 event ID 区分相同文本的不同 turn，避免吞掉重复提问。
- 最终回答使用 Trinity (`~/sources/trinity`) 的 **Sources → View evidence** 展示思路：正文用 Markdown links，Sources 计数与 Evidence drawer 按 web source、workspace reference、research claim 展示文档标题、URL/文件位置及有界 excerpt。Zod citation DTO 定义在 contracts，经 shared 重导出（shared 仅增加对 contracts 的依赖，contracts 仍无实现依赖）；最终 `message/assistant` 事件与 ACP `_meta` 携带 `citationList`，SSE/刷新/导出可重放。Loop 从当前 turn 的成功 browser extraction、read_file 和验证过的 research notes 构建最多 60 条引用，携带原始 callId/evidenceSeq；spill 按受限 session blob 恢复，不从模型随意输出的链接制造 grounding。source list 表示观察来源，不保证 claim 语义正确。无来源的普通对话不伪造 citation。
- 实时文本 / 思考 chunk 不参与持久化日志 seq 去重，也不推进恢复游标：浏览器 EventSource 会让没有 `id:` 的 Pub/Sub 帧继承上一条已提交事件的 ID，按该 ID 去重会吞掉整个实时响应。已提交事件仍按 seq 去重与重放。没有本地占位消息时（重开运行中的会话或同一 turn 的下一模型 step），文本 chunk 创建或更新当前 turn 的唯一流式 Assistant response，提交后原位替换正文；不等待 turn 完成才展示。
- Composer 使用 `@chenglou/pretext`（参考 `/home/sam/sources/trinity/frontend` 的测量思路）替代 antd textarea 的逐次 DOM autosize 测量，避免输入与流式响应竞争同步布局。DOM 字体 / 内边距 / 宽度在挂载与宽度改变时缓存；内容变化时 `prepare`，同内容调整宽度只做 `layout`，ResizeObserver 忽略仅由自身高度改变引起的通知并在卸载时断开。保留原有 Sender 提交、IME、焦点与草稿行为。

---

## 12. 安全、权限与审批

2026-11-08 更新：[Approval strategy](approval-strategy.md) 规定逐 effect 审批，取代 browser 每次 input 默认审批。Tool Runtime 的可选 `assess` 使用 contracts 中 Zod `ToolAssessment`，在执行前返回 allowed / ask / unavailable 与有界说明；未知目标/效果返回无效果检查指引，不向用户请求坐标审批。明确 denied / ask、敏感路径、owner/privacy/freshness 与原有 durable approval 流不变。此保守基线不提供通用网站副作用或自然语言授权的语义证明。

1. **工具执行策略**（每会话可配，预置模板借鉴 dsh 的 permission-presets）：
   - `workspace-write + ask`（默认）：工作区内写自由，危险命令需审批；
   - `read-only`：Bash 禁止执行，文件写入需审批；
   - `danger-full-access + never`（CI 场景，其它工具调用不审批；敏感文件清单仍需审批）。
   - `commandPrefixes` 支持管理员配置的 literal argv 前缀白名单，workspace-write 不再默认授予 `agent-browser` executable 前缀（普通浏览使用 typed browser）。匹配仅接受单一 literal 命令，拒绝 shell composition/expansion，仅允许一个有限行数的 stdin `head`/`tail` 输出过滤器（无文件参数、文件重定向或后续命令；可合并 stderr 到 stdout `2>&1`）；不通过字符串 startsWith 授权，不允许同名后缀 executable 绕过。显式 tool denied 始终优先。
   - `packages/core/src/tools/sensitive-files.ts` 维护敏感 workspace 文件匹配列表。命中列表的 `read_file` 路径在读取前触发 agent-owned 审批，即使普通 read 或 wildcard policy 为 allowed；命令中直接引用敏感路径的 Bash 调用也触发审批，且不能由可复用 command-prefix grant 自动放行。`.env.example`、`.env.sample`、`.env.template` 是模板例外。该检查补充模型指引，不是对任意动态 shell 文件访问的 OS 级拦截。
   - 审批 UI 支持一次或当前 conversation 的 executable/argument-prefix approval。REST 鉴权后核对当前 session 的待决请求和实际 Bash call，先追加 `approval/command_granted` 再通知 worker。Loop 从 PG event log 读取授权，跨 turn/restart 生效，不能覆盖 denied 或绕过沙箱。无原始命令的截断预览不能定义权限。
2. **审批流**：工具命中策略 → `ApprovalPort.request` → 事件发布到 Redis Stream → API Server 推送到前端对话框（或 ACP `session/request_permission`）→ 结果写回事件日志（**审批请求与结果均留痕**）。无应答器时 fail-closed。
3. **Sandbox**：v1 在容器内运行（K8s Pod 内嵌套隔离 + 文件系统只读挂载 + 网络策略）；预留接口切换 gVisor / Firecracker microVM；越权操作必须经审批后升级。
4. **RBAC**：租户 → 产品角色（目标为 Admin / Expert / Member，保留只读 Viewer）→ 会话与工具策略。实现使用 `admin/expert/member/viewer`；历史 Developer 读取兼容、迁移与权限矩阵见 §12.1。模型密钥由服务端统一托管（部署 Secret / 信封加密）；Web 配置只接收 write-only secret，响应、事件和模型上下文不得返回明文。
5. **输入输出安全**：prompt 注入提示、工具结果大小上限、出站网络 egress 白名单。

Managed Zendriver 通过 `SandboxPort.openProcess({ processGroup: true })` 创建 owned POSIX process group；取消/timeout/dispose 停止此组，不触及 existing CDP Chrome。runtime secret 不传给子进程，profile 路径由经过验证的 session metadata 派生，profile bytes 不进入事件或模型上下文。`BROWSER_PROFILE_DIR` 必须是仅 browser-runtime 可访问的加密持久 volume；每个 `(tenant,user)` 使用独立目录和跨进程独占锁。`trusted-managed` owner 校验与逐动作策略/preflight 校验保持 fail-closed；LocalSandbox 不代表 enforced egress/租户隔离，未确认旧 runtime 已停时拒绝 takeover。

**Browser 改进的上线安全边界（trusted CDP / trusted-managed / 未来 enforced 部署，§8.2）**：导航只接受解析后的无凭据 HTTP(S) URL，逐操作校验实际目标与持久化授权，明确区分站点读取、填写与提交/购买/发送等行为。browser 所在网络边界须默认拒绝未授权出站，覆盖重定向、子资源、脚本请求、WebSockets、service workers、DNS 解析后的目标 IP，并限制 private/link-local/loopback 与控制端点；worker 的 NetworkPolicy 不能代表远端 CDP Chrome 的出站限制。这些是未来 enforced 部署的门槛；当前明确配置的 trusted CDP 使用现有权限与 owner 校验，不宣称具备上述网络边界。managed Zendriver 仅按上文显式 opt-in 启动；enforced research profile 仍为部署目标；显式用户 CDP 仅限同一认证 owner/trust domain，pinned tab 不隔离 cookies/accounts。下载默认阻止或隔离，上传禁用；敏感 URL、表单值与截图区域在持久化前处理。模型可直连 browser control 或经 Bash 绕过 adapter 时，不得宣称已有隔离/预算保证。

---

### 12.1 Account roles and authorization migration (2026-11-17 target)

The checkout implements the canonical matrix, transactional last-Admin/actor checks and directory-backed HTTP/execution authorization. Changed-role tokens require reauthentication; unexpired legacy Developer claims normalize to Member. Apply the coordinated cutover in the [operations runbook](llm-configuration-operations.md) before enabling new writers.

Canonical target account roles are `admin`, `expert`, `member` and restricted `viewer`. The primary hierarchy Admin > Expert > Member adds operations; it never expands session/team/tenant data scope implicitly. Member is the product label for Normal. Members run the full assistant and choose enabled models. Experts additionally adjust bounded session model settings/fallback order and pin an allowed deployment. Admins manage tenant connections, write-only secrets, deployments, published routing/defaults, account roles and quotas. Viewers remain read-only and can inspect routing information only in already accessible conversations. Account roles remain distinct from team `owner/member` roles and from session tool policies. No account role bypasses approvals or sensitive-file gates. The full matrix is in requirements §14.1.

Enforce named capabilities through a single explicit role-to-capability mapping in contracts/core, not numeric role comparisons or `role !== 'viewer'` as a new privilege check. Server endpoints, queued/background work, current-user resolution and Node Agent execution gates must accept the same role semantics; browser visibility is not authorization. Resolve the current account role for administrative writes, publication, session overrides and dispatch. Role downgrade invalidates privileged overrides before further dispatch; return a reset-required result instead of silently keeping Expert settings. Unknown/unavailable role state denies access. Preserve existing scoped administrative access independently of Expert inheritance.

Migrate `developer → member`, `admin → admin`, `viewer → viewer`; change new-user default to `member`, and grant Expert only by explicit authorized assignment. Protect the last usable tenant Admin from accidental demotion. Preserve historical actor/event roles without rewriting event logs. Deploy readers that understand target roles and temporarily normalize legacy `developer` to Member before any writer emits target values. Old token role claims cannot authorize current admin/expert actions: revalidate against the current account and define a bounded token refresh/expiry transition. Retire old writers and drain incompatible queued execution before changing durable role defaults/data. Code rollback after new roles/config activation requires compatible binaries; never downgrade the data by promoting Viewers or restoring revoked credentials.

Account → **Administration · User management** is a separate Admin popup beside **Administration · AI configuration**. It lists and searches tenant accounts, creates accounts with a Member default, and edits login email, role, password and status. Disable retains the account ID and history. The directory excludes disabled accounts from authentication and execution authorization, including schedule and calendar dispatch. Role changes, password resets and status changes rotate an internal credential version so old REST bearer tokens cannot regain access after reactivation. Existing requests and streams admitted before the change can finish. Account edits and their secret-free audit row commit together under the tenant lock that protects the last active Admin. Migration 0032 adds the disabled flag and nullable credential version. Roll out matching server, worker, control-worker and Node Agent readers before using the new controls.

## 13. 审计（企业级一等公民）

- Successful account access changes, LLM configuration publications and authenticated session policy writes commit their audit record with the PostgreSQL mutation. Approval decisions are persisted before the worker is notified and session execution events have their own append-only log.
- The independent audit consumer persists operational events from Redis in `audit_log` with idempotent inserts. Redis publication failure or retention can lose records in this path, including authentication activity, team changes and operational tool telemetry. A complete audit guarantee requires additional transaction boundaries for those categories.
- **留存与合规**：可配置留存策略（热 PG + 冷对象存储），支持按租户导出、WORM 模式预留。
- **查询**：前端 antd 表格 + 过滤器（时间/用户/会话/工具/结果），管理员角色可见。

---

## 14. Redis Stream 全局事件分发

| 用途            | 设计                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 事件总线        | 每会话一个 Stream（`sess:{id}`）+ 全局流（`global`）；事件 append 后由 worker `XADD`，所有订阅方（API Server、审计、配额、其他 worker）以 consumer group 消费 |
| 扇出            | API Server 每个 SSE 连接订阅对应会话流，实现多浏览器 tab / ACP stdio 客户端同屏同步                                                                           |
| 重放            | 新订阅者以 `XREADGROUP` 从指定 offset 消费历史；断线重连用 `last-seq` 增量补发（详见 §11.3，与 SSE `id:` 对齐）                                               |
| 容量            | 每流设 `MAXLEN ~ N`（近似截断），**事实源始终是 PG**，Redis 只是分发层，截断不丢数据                                                                          |
| 其他 Redis 用途 | Pub/Sub：低延迟信号（中断、心跳）；分布式锁：会话独占执行（同一会话同时只有一个 worker 运行 Loop）；BullMQ：任务队列                                          |

---

## 15. 数据库概要（PostgreSQL）

**Schema 变更工作流（Drizzle Kit，强制）：**

1. 修改 `packages/db/src/schema.ts`（Drizzle 表定义）；
2. `pnpm db:generate`（即 `drizzle-kit generate`）生成 SQL 迁移到 `packages/db/migrations/` 并入库审查；
3. `pnpm db:migrate`（即 `drizzle-kit migrate`）应用迁移——本地、CI（PostgreSQL 18 + pgvector）、生产共用同一入口；
4. 自定义 SQL（触发器、约束、索引调优）允许追加进迁移文件（如 `session_events` 的 append-only 触发器），但表结构本身必须可复现于 schema.ts；
5. 禁止 `drizzle-kit push` 进入 CI/生产流程（仅本地试错可用），禁止运行时改表。

```
users(id, email, password_hash, role, created_at)
tenants(id, name, quota_jsonb)
sessions(id, tenant_id, user_id, title, workspace_uri, scope, scope_id, policy, forked_from, created_at, closed_at)
teams(id, tenant_id, name, created_at)
team_members(team_id, user_id, role, created_at)   -- PK(team_id, user_id)；role: owner | member
session_events(session_id, seq, type, payload jsonb, actor, prev_hash, created_at)  -- append-only
audit_log(id, tenant_id, user_id, session_id, action, target, result, ip, detail jsonb, created_at)
approvals(id, session_id, tool_call_id, request jsonb, outcome, decided_by, created_at, decided_at)
model_usage(id, tenant_id, session_id, model, input_tokens, output_tokens, created_at)
api_keys / credentials(id, tenant_id, kind, ciphertext, created_at)
```

**2026-12-09 target revision:** the Chat/Work workspace split below is historical. Workspace rules apply to any professional session; companion allocates no workspace and no sandbox. See [refactor-20261209.md](refactor-20261209.md) §4.

**Task / Work 显式工作区（workspace scope）**：个人空间的允许根目录是 `$WORKSPACE_ROOT/<user_id>`。用户创建会话时可以选择该根目录，或通过 `GET /api/workspaces/personal?path=<相对路径>` 逐级浏览并选择其中已有的任意子目录；`POST /api/sessions` 的 `workspace: { scope: 'personal', path?: string }` 把选中的目录绑定为会话的 `workspace_uri`，省略 `path` 即选择用户根目录。路径必须是根目录内的相对目录，拒绝 `..`、绝对路径、不存在的目录及符号链接，不能跨用户访问。团队空间仍为 `$WORKSPACE_ROOT/<team_id>`（`scope='team'`，`scope_id` 指向 `teams`）。team 是租户内的用户组（M:N，创建者为 owner），一个用户可属多个 team。会话创建时 fail-closed 校验团队成员身份并 `mkdir` 该目录；Loop/Sandbox 按会话的 `workspace_uri` 构建（server inline 与 agent-worker 均按 root 缓存 sandbox + registry），sandbox 的路径逃逸校验即用户/团队之间的隔离边界。团队会话对全体团队成员可见（`listForIdentity`：自己的会话 ∪ 我所属 team 的会话；包括 Admin 在内均遵守所有者与团队成员边界）。团队管理 API：`GET/POST /api/teams`、`POST /api/teams/:id/members`（owner 或 admin）。

**Chat 自动工作区**：在部署拥有的 session storage root 下按 owner 和会话 UUIDv7 分配持久目录，当前路径为 `$WORKSPACE_ROOT/sessions/<user_id>/<session_uuid_v7>`，无需用户选择项目文件夹。上传、工作文件和大型研究中间数据可保存于该会话的授权存储；模型通过有界读取和证据引用逐步访问。创建重试、重放、旧 null-workspace 会话迁移和 server/worker 绑定要求见 §21.1；不可回退到共享部署根目录。

**历史会话操作**：无标题会话（如先上传附件）在首个 prompt 到达时原子写入标题。`GET /api/sessions/:id/export` 返回鉴权后的 JSON 对话投影（包含内容块引用）；`DELETE /api/sessions/:id` 仅限会话所有者，先取消 turn、追加 `session/closed` 事件，再设置 `closed_at`。关闭后列表与读取 API 均不再展示该会话，事件日志保留以满足审计与回放要求。worker 拒绝运行已关闭会话的排队任务。团队成员可读团队会话，但不可删除其他成员创建的会话。实时 Pub/Sub 只发增量文本；已提交事件只通过 PG/Redis Stream 分发，SSE 客户端按 seq 去重。

---

## 16. Kubernetes 部署

| Workload                      | 副本                         | 说明                                                                                          |
| ----------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------- |
| `server` (Deployment)         | HPA 2–20                     | 无状态 API；SSE 长连接无状态亲和要求，滚动升级自然 Drain                                      |
| `agent-worker` (Deployment)   | HPA 0–50                     | 运行 Loop + 工具 + LSP；按队列长度伸缩                                                        |
| `acp-gateway` (Deployment)    | 2                            | stdio 网关（通常作为 sidecar/独立进程被编辑器拉起，云端部署与 server 共用 /acp HTTP binding） |
| `audit-consumer` (Deployment) | 2                            | consumer group 保证 at-least-once，幂等写入                                                   |
| PostgreSQL                    | 云数据库或 StatefulSet + PGO |                                                                                               |
| Redis                         | 云 Redis 或 Sentinel/Cluster |                                                                                               |
| 对象存储                      | S3 / MinIO                   | 附件、spill                                                                                   |
| Ingress                       | NGINX/ALB                    | TLS、SSE 缓冲关闭（`X-Accel-Buffering: no`）、长连接超时调大                                  |

**弹性要点**：worker 缩容前 drain（暂停领取新任务、等待 turn 结束或检查点）；Pod 崩溃 = 会话日志回放恢复（§7）；滚动升级 worker 不影响进行中的会话（事件在 PG，接管即恢复）。

---

## 17. 可观测性与配额

- **会话 token / 费用记账**：每次模型请求追加 contracts 的 `model/usage` 事件，保存唯一 requestId、原始 user event 的 promptId、实际 provider/model、用途（assistant/compaction/subagent）、provider-reported input/output totals 与 uncached/cache-read/cache-write/reasoning 子项。输入总数包含 cache buckets，reasoning 是 output 子集，均不得重复相加。未知数据保持 unavailable；失败/取消时保留已收到的 usage，未报告的请求不伪造零消耗。子 agent 在其独立上下文计量/检查 tenant quota，并把 usage 快照归属父 prompt 写回父会话；不重复写配额计量。
- **费用**：server 与 agent-worker 从固定默认路径 `config/models.yaml` 读取同一份 YAML 价格目录，按精确 `provider/model-id` 匹配；Zod 启动校验，不通过环境变量或 Helm values 重复配置。每模型支持按请求 input total 选择 context tier；保存 currency/version/rates 和精确十进制 cost 快照。Cache write 可分 5m/1h；缺少必要 TTL breakdown 或费率时费用 unavailable。金额用 bigint 定点计算（14 位小数），展示时才舍入；不同币种分别累计，不自动汇率换算。配置变化/切模型不重算历史。配置格式与限制见 [usage-accounting.md](usage-accounting.md)。
- **前端 / 协议**：assistant turn 底部与 session header 显示消费/estimated cost，可展开 token buckets、每模型和 request/rate 明细；requestId 去重确保重放/重连不重复累计，使用 promptId 保持归属，旧日志不补造缺失数据。扩展 wire 事件携带 contracts usage DTO；官方 ACP 通过 `session_info_update._meta["trinity.modelUsage"]` 传递快照，不把累计消费冒充 context occupancy。Inline SSE 同样从事件日志重放、按 seq 发送持久化记录并串行衔接实时 delta；export 包含 usage 快照。`model_usage` 保持租户配额读侧，session_events 是会话费用事实源，不需要改表。

- **OTel**：Loop 每 step 一个 span（模型调用、工具执行、等待审批各自子 span）；指标：token 消耗/成本、工具成功率、审批延迟、队列深度。
- **配额**：`model_usage` 表按租户聚合（小时/天/月 token 与成本），`beforeModelCall` 拦截点实时判定，超限返回友好错误并可申请提额。

---

## 18. 开发路线图

| 阶段              | 内容                                                                                                  | 验收                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **M0 地基**       | monorepo、contracts 包、DI 装配、PG/Redis 基座、CI                                                    | contracts 编译通过；依赖方向 lint gate |
| **M1 最小闭环**   | Loop + LLM Gateway（AI SDK）+ 4 个文件工具 + bash + 内存版会话 + 简化 Web UI（antd Chat）             | 浏览器完成一次多轮编码对话             |
| **M2 企业基座**   | PG 事件溯源、Redis Stream 总线、BullMQ、鉴权/租户/RBAC、审计消费者                                    | 多用户并发；审计可查                   |
| **M3 协议与审批** | ACP HTTP binding（POST+SSE）、acp-gateway（对齐 oc 方法集）、审批流、permission presets、SSE 断点续传 | Zed 接入成功；断线重放无丢包；审批留痕 |
| **M4 智能增强**   | LSP（Python/TS/JSON/YAML）、compaction、subagent、多模态（图片/PDF）                                  | 长会话不爆上下文                       |
| **M5 生产化**     | K8s Helm、HPA、配额、OTel、Sandbox 加固（gVisor 预留）、性能压测                                      | 生产发布 checklist 通过                |
| **M6 扩展**       | Java/Rust LSP、SIEM 外发、API 开放（WebHook/MCP server 化）                                           | —                                      |

---

## 19. 与参考项目的对应关系速查

| 本设计                                | 借鉴来源                                             | 差异点                                                              |
| ------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------- |
| 事件溯源会话 + surfaceOp replace      | dsh `session-persistence-jsonl`、`session/*`         | PG 替代本地 JSONL；加哈希链                                         |
| 值/渲染分离的工具定义                 | dsh `packages/core/tools`                            | 简化：去掉 Cordis 生命周期                                          |
| Loop 外置拦截点                       | dsh waterfall（`agent/*`、`tools/*`）                | 收敛为 4 个显式拦截接口                                             |
| permission presets + fail-closed 审批 | dsh `interaction/user-approval`                      | 审批走 Redis Stream，跨进程                                         |
| compaction / spill / image offload    | dsh `packages/compaction`、`spill`                   | 基本一致                                                            |
| ACP 实现方法集与内部 HTTP SDK 模式    | oc `packages/opencode/src/acp`                       | 同样用官方 SDK；会话存储改为服务端 PG                               |
| 全局事件流扇出多客户端                | oc SSE `/event` + dsh `remote.mux`                   | 放弃 WS 多路复用，改为 ACP over SSE + PG seq 重放，支持多实例       |
| SSE 断点续传                          | SSE 规范原生 `id`/`Last-Event-ID` + dsh 事件溯源 seq | 三层序号对齐（PG seq = Stream offset = SSE id），任意断点可精确重建 |
| ——                                    | ~~dsh Cordis 插件框架~~                              | **放弃**：以显式接口 + DI + 配置组合替代                            |

---

## 20. 参考版本基线（Reference Baseline）

本设计的分析基于以下参考仓库的**具体版本快照**。升级参考版本时，先用 `git log <old>..<new>` 对比，再评估是否吸收新特性。

| 仓库             | 路径                   | Remote                                            | Baseline Commit                            | Tag/描述                        | 快照日期   |
| ---------------- | ---------------------- | ------------------------------------------------- | ------------------------------------------ | ------------------------------- | ---------- |
| deepseek-harness | `ref/deepseek-harness` | `https://github.com/deepseek-ai/deepseek-harness` | `46a7f68b0922371ce7144b668b90e377d8e799f4` | `dsh-v0.1.7-rc.1`               | 2026-09-23 |
| opencode         | `ref/opencode`         | `https://github.com/anomalyco/opencode`           | `009f3799cd6d28cad5a3e1b3902a80f60f93122e` | `github-v1.2.25-455-g009f3799c` | 2026-06-20 |

2026-10-18 的 Agent Loop / compaction / verification / budget 复核另外读取了本机 `../opencode` 的 `c38d83c0c4f92466ff9c8e12b8a741698e811012`。该 checkout 已重构到 `packages/core/src/session/runner`，旧 `rao-loop-todowrite-verification.md` 不再代表其实现；本次没有更新只读 `ref/` 快照，也没有复制其实现代码。

**升级参考版本的工作流程：**

```bash
# 1. 记录旧基线（即上表中的 commit）
cd ref/<repo> && git fetch origin

# 2. 查看 delta（重点关注 docs/、packages/ 下与本设计 §19 对应的目录）
git log --oneline <baseline>..origin/main
git diff --stat <baseline>..origin/main -- <相关目录>

# 3. 评估：新特性是否值得吸收 → 更新本设计相关章节 + 更新上表 baseline
```

**关注区域对照（diff 时重点看）：**

| 仓库                                                 | 若该目录有更新，检查本设计章节 |
| ---------------------------------------------------- | ------------------------------ |
| dsh `packages/core/session`、`session-persistence-*` | §7 会话持久化                  |
| dsh `packages/core/agent-loop`、`tools`              | §6 Agent Loop、§8 工具系统     |
| dsh `packages/compaction`、`spill`                   | §7 compaction                  |
| dsh `packages/interaction`、`guard`                  | §12 权限与审批                 |
| dsh `packages/acp`                                   | §11 ACP 方法集                 |
| oc `packages/opencode/src/acp`                       | §11 ACP 方法集、HTTP binding   |
| oc `packages/opencode/src/server`                    | §11 SSE 事件流、§14 事件分发   |

---

## 附录 A：术语表

- **Turn / Step**：一轮对话 / 一次模型请求及其工具调用。
- **Surface（表面）**：模型可见的消息序列；compaction 通过 replace 表面区间实现，日志不删。
- **端口/适配器（Port/Adapter）**：模块对外契约 / 契约的具体实现。
- **Fail-Closed**：安全组件失效时默认拒绝。
- **ACP**：Agent Client Protocol（Zed 提出的 JSON-RPC 协议），`@agent-client-protocol/sdk`。

## 21. Personal assistant implementation

**2026-12-09 target revision:** [refactor-20261209.md](refactor-20261209.md) replaces the Chat/Work creation choice and kind-based capability tiers with role (main/side), profile (professional/companion), workspace (auto/selected/none) and trigger. "Work" becomes a Side professional conversation with a selected or automatic workspace and a background trigger; new sessions still write `kind='chat'` for replay, and `kind` must not drive new behavior. Companion is a separate package, contracts port and `companion_*` memory store with no workspace or sandbox. Paragraphs below describe delivered behavior and remain historical until the migration lands.

The approved product specification is [refactor-as-personal-assistant.md](refactor-as-personal-assistant.md). New sessions persist immutable `kind` (chat/work) and `role` (main/side/task); unclassified existing sessions retain legacy execution. Chat is a fully capable ad-hoc task with an automatic durable session workspace, for example `/sessions/<user_id>/<session_uuid_v7>`. Task (currently labeled Work, API kind `work`) requires explicit workspace selection for coding, long-running research or other ongoing work. Both use configured workspace CRUD, browser, knowledge retrieval, skills, commands and delegation under the normal permission policy; kind alone must not remove capabilities. Main chat retains one stable session workspace across dates/topics. This approved 2026-10-21 definition supersedes the earlier conversation-only Chat design; the runtime now uses the full configured tool set as recorded in the product specification §13. A unique tenant/user Main chat mapping and creation-operation keys provide restart-safe identity.

Personal memory uses contracts ports, append-only PostgreSQL scope revisions and bounded topic/source projections. Explicit facts are saved with expected revisions; correction and forgetting fence stale writers. Recall selections are committed as exact session events before dispatch. Main chat remains continuous across dates and topic changes. Scheduling is opt-in with PG once/daily occurrences and Inbox; deployments without matching enabled server/worker/control-worker remain unavailable. See [runtime implementation](runtime-implementation.md) for scope and deployment gates. Delivery status and remaining gates are recorded in the product specification.

### 21.1 Chat workspace and capability alignment

**2026-12-09 target revision:** the Chat/Work distinction below is superseded for future work. Every professional session uses the same workspace rules: `auto` binds the deterministic session directory, `selected` binds a personal or team directory, and `none` is not allowed for professional. Companion sessions allocate no workspace and no sandbox. Workspace-internal file reads and writes stay free; sensitive paths, paths outside the workspace, symlink escapes and destructive shell still require approval. See [refactor-20261209.md](refactor-20261209.md) §4.

2026-11-09 workspace selection update: a selected personal root/folder or authorized team root is used as-is. With no selection, new sessions (including Work) allocate a durable `$WORKSPACE_ROOT/sessions/<user_id>/<session_uuid_v7>` directory. Work's picker defaults to automatic; shared personal roots require an explicit choice. “Temporary” means automatically allocated for that session, not deleted on close or restart. Existing session bindings, Main identity and creation retries retain their original workspace. Human browsing uses the same authenticated guest binding as tools, rather than a control-plane mirror.

New Main and side Chat created by the stock client use `workspace-write` with normal approvals, matching the default Work policy. Chat creation and its recovery descriptor must never force `read-only` based on kind. Explicit per-session policies remain authoritative; an admin role does not bypass them. Existing sessions and pending creation retries retain their recorded policy to preserve idempotency and deliberate restrictions. Correct an affected existing session through the authenticated `POST /api/sessions/:sessionId/policy` endpoint with `{"policy":"workspace-write"}` before submitting a new prompt; do not bulk-upgrade stored policies or rewrite creation events.

Chat receives `$WORKSPACE_ROOT/sessions/<user_id>/<session_uuid_v7>` automatically. This uses the deployment's existing shared workspace disk; no additional environment variable or volume is needed. The authenticated owner and server-generated session ID determine the path. Allocation checks every session directory segment for symlinks. Task retains its selected personal/team workspace. Both kinds use configured tools, skills, system augmentation and verification under normal permission policy; there is no conversation-only tool registry. Main chat keeps the same directory across dates/topics. Access outside the bound workspace continues through existing authorization/approval mechanisms.

New creation persists the actual binding in metadata and `session/created`. Legacy Chat may retain null only until first use: server inline execution, queued workers and upload paths allocate the deterministic directory and call `SessionMetaStore.bindChatWorkspace`. The PG adapter takes the same advisory lock as event append, transactionally appends `session/workspace_bound` with the next sequence/hash and fills the metadata binding. Migration 0010 permits this one-time null-to-bound transition only when its event receipt exists; later workspace/kind/owner changes remain forbidden. Original creation events remain untouched. Retries return the same binding; missing binders, mismatched paths and unbound loop execution fail closed. Legacy sessions without a Chat kind retain their existing behavior.

Uploads use a global immutable original-content pool keyed by verified SHA-256 and byte length across eligible sessions/users/tenants. `AttachmentCatalog` is a contracts port within the existing Multimodal boundary; the PG adapter journals scoped ingestion operation IDs and ready objects in migration 0018. `AttachmentReader` resolves opaque `blob://attachment/<session>/<id>` aliases only through that session's committed attachment receipts. Server/worker, ACP, HTTP downloads, provider resolution and `read_blob` reject direct pool keys; per-reference MIME/name/origin stay outside pooled bytes. Publication uses an atomic immutable local adapter operation, and unknown workspace writes reconcile the reserved path without automatic overwrite. Each independent operation gets its own writable workspace copy; retries retain their original receipt/path. Originals/ingestion records are conservatively retained, with automatic collection and storage quota policy still production gates. Large clipboard pastes (8,000 approximate tokens, maximum 20 MiB UTF-8) stage as text attachments with preview/removal, remain outside provider media, and supply original user-text provenance to execution. See [paste handling](paste-handling-proposal.md).

Text/source attachment recognition is shared by the Web picker/staging and server upload boundary. HTML, JSON, Markdown, CSS, common programming/config extensions and known extensionless build files are accepted, including empty or misleading browser MIME types. Text MIME types and recognized source files are normalized to `text/plain`, validated as UTF-8 before storage and projected through the existing workspace-reference path rather than provider media. Original bytes and filenames are retained; HTML/SVG attachment previews remain escaped text. The existing 20 MiB limit, scoped originals, ingestion recovery and independent workspace copies remain unchanged. ACP inline text MIME types use the same normalization; clients reference the MIME returned by upload. Deploy the server before the expanded Web picker; no migration or guest update is needed.

Uploads keep the original blob reference and a writable copy at `uploads/<generated-id>-<sanitized-name>`. `session/attachment` records the URI, relative workspace path, MIME type and size. Model projection exposes the path only with a matching supplied image/file reference and does not load file contents. Browser pages and other large research data continue using the existing immutable artifact store, bounded reads and evidence receipts; they need not be copied into model context or duplicated as workspace files. Deployment storage must survive worker replacement. Approvals, cancellation, tenant accounting, budgets and memory fences apply to both kinds.

### 21.2 Durable assistant data and dispatch

Personal Calendar follows [personal-calendar-design.md](personal-calendar-design.md).
`CalendarStore` owns tenant/user-scoped, revisioned commitments, append-only change
receipts, reminder occurrences and capture/delivery preferences. Chinese lunar dates
use pinned `lunar-typescript` 1.8.7; preserve leap-month/day-30 rules rather than a
converted Gregorian anniversary. Gregorian delivery hours use IANA timezones and
the existing first-fold/skip-gap rules. The ordinary personal loop receives a
source-journaled `calendar` tool; original user quotes and owner/capture-policy
checks are repeated in the PG transaction. Non-task calendar calls are their own
minimal pre-effect plan, like Persona; they grant no execution rights. Team,
scheduled-review and delegated child turns cannot capture personal commitments.

Calendar tasks reuse `assistant_schedules`, Work prompt outbox and normal approval
checks, with a pinned source permission snapshot and linked calendar revision
fences. Relative preparation tasks follow a related event/deadline's date and
recorded time; changes revise their future triggers and cancellation pauses them.
Existing run outcomes are retained. The same control-worker reconciles reminder
cursors and inbox deliveries independently of the guest and browser. Bounded
lookahead materializes recurring lead-time reminders; unique occurrence keys and
PG row locks make restart/concurrent ticks recoverable. Read, snooze, dismiss,
obligation completion and external delivery remain separate states.

Optional `CalendarPushPort` delivery uses server-side VAPID credentials, exact
configured HTTPS provider origins, bounded cancellable requests, durable backoff
and quiet-hour deferral. Push payloads are generic, never calendar text. Missing
credentials leave durable in-app Updates available and external push unavailable.
No new deployment enable switch, VM cron, provider LLM client or conversation/SSE
protocol is introduced. Migrations 0025–0027 and matching readers/writers precede
activation. Real-model capture and real-device closed-app delivery acceptance are
separate from deterministic implementation checks.

`memory_events` is an append-only tenant/owner revision stream; explicit updates use expected revisions and idempotent operation IDs. Completed personal Chat/Work turns transactionally add source-linked `conversation_episodes`; append-only `episode_changes` retain manual topic/exclusion changes. New request context uses bounded same-session dialogue and active preferences; cross-session history expansion is model-directed through lexical recall and exact source reads. There is no semantic classifier or unconditional account-wide recent-episode injection. Correction/forgetting fences earlier policy generations; new episodes can be recalled under the current generation. Exact source expansion remains bounded and rechecks access. Team Work receives no personal memory.

The delivered context selection and source expansion are detailed in [intent-execution-design.md](intent-execution-design.md) §4. Receipts include exact bounded local source ranges and explicit truncation; `recall eventId` expands authorized same-session user/final text and can deliver original image/file blocks; historical dialogue carries metadata rather than eagerly replaying media. Source exclusions and memory revisions fence both selected dialogue and actively recalled episodes before further dispatch/effects.

Main prompt events retain the accepted content, actor, tenant, permission snapshot and stable prompt ID. Workers promote them to `message/user` only under a PG session lock, in source order; terminal prompt IDs deduplicate retries. Queued cancellation retains its original source watermark after promotion. PG notifications wake a recoverable dispatcher; startup/retry scans recover distribution gaps. Inline mode scans pending source records on startup. Dedicated lock connections keep waiting turns out of the business query pool. Worker composition permits four independent jobs, with per-session serialization and cancellation of every local waiter/controller. Activity references and origin metadata provide durable task/result links without copying team content into personal history. ACP metadata carries queue, recall and activity updates; no second conversation protocol is introduced.

### 21.3 Zendriver preview deployment validation

When `BROWSER_DRIVER=zendriver`, server/worker route live operations and user-only previews to the private Browser Runtime; that supervisor owns the patched pinned Zendriver MCP process and Chrome. An external owner-controlled Chrome on port 9222 is not required. Missing supervisor transport/authentication is reported as `runtime_unavailable`, distinct from an available supervisor with no active browser (`unavailable`). Preview responses are schema-validated at both runtime and BFF boundaries, and never allocate a browser. Validate the configured driver with the local opt-in Zendriver fixture, including real PNG preview and sensitive-page suppression; legacy CDP fixture results do not validate managed mode. Install the patched executable in persistent operator-owned storage rather than referencing an ephemeral build directory.

### 21.4 Guest execution routing

Host-reboot recovery is automatic, not an explicit repair. The VM launcher (`trinity-start-vm`, which runs in the host mount namespace) reconstructs an absent or stale ephemeral namespace/TAP at start from protected existing volume identity: it requires provisioned host storage, the existing data disk and valid runtime UID/GID, takes the provisioning lock, archives prior network metadata and recreates only the namespace/TAP, then invokes the idempotent egress helper for the ordinary configuration. User disks, runtime identity and immutable images are never modified or recreated. The sandboxed per-environment egress unit defers namespace reconstruction to the launcher (a bind mount created in its isolated mount namespace would vanish with it and leave a stale namespace file); invoked directly in the host namespace, the helper reconstructs with the same guards, keeping both paths convergent. Existing namespaces/interfaces without their egress, active or unconfirmed VMMs, missing storage or data disks, invalid runtime identity and ambiguous metadata fail closed for operator recovery. The Node Agent additionally reconciles every environment assigned to its node at startup: each non-stopped/non-quarantined record is probed through the systemd unit state and transitioned to the confirmed state, so a VM lost to a host reboot lands on 'stopped' and the next tool call wakes a fresh generation; an unresponsive runtime fails closed into 'quarantined' like any status probe. The guest router performs the same one-shot reconciliation with the owning node after a transport failure, and never retries the failed operation itself. The explicit `scripts/recover-firecracker-development-network.sh` remains as a maintenance-gated operator repair for ambiguous failures. Fresh-volume provisioning remains a separate, operator-only step.

`EXECUTION_DRIVER=firecracker` is an explicit deployment selection, separate from lifecycle inventory. It requires PG, a node inventory and host credentials. Personal sessions resolve current user/tenant and immutable workspace from PG on every RPC, wake only their reserved environment and route to the assigned Node Agent. Team/legacy unsupported scopes fail closed rather than running locally. The Node Agent rechecks current assignment, user role, personal-session ownership and workspace containment before and after relaying a bounded request to the generation-specific Firecracker vsock socket. Generation comes from host boot metadata and must match in the guest; arbitrary guest/node endpoints and workspace paths are never accepted from a model. Production nodes must explicitly attest host-managed or provider-managed storage encryption; unencrypted storage is accepted only with the explicit development deployment mode. This is at-rest protection, not a tenant isolation guarantee. External calls are never automatically retried after transport failure.

The guest has no PostgreSQL, Redis, provider key or host credential. It provides Sandbox file/exec operations, bounded subprocess stdio with acknowledged cursors and workspace skill catalog reads. Long-running processes are bound to environment generation and session, have bounded buffers and idle expiry, and terminate on explicit disposal/cancellation. Existing approval and task evidence gates remain in the control-plane registry. The rootfs and per-user data volume must be operator-provisioned before enabling routing; production storage must use host-managed or provider-managed encryption, while unencrypted storage is limited to explicit development mode. Enabling the flag does not migrate existing data or establish enforced egress. With matching `EXECUTION_DRIVER=firecracker` in the browser supervisor, its private Zendriver MCP process also runs through the guest channel. The guest receives no proxy URL or credentials. The opt-in development network setup uses a host bridge, IPv4 NAT and a DNS relay; the guest blocks IPv6 and private/reserved destinations. Docker iptables deployments also need scoped `DOCKER-USER` forwarding rules: an earlier nftables accept does not override a later `FORWARD DROP`. The host gateway adds idempotent bridge/subnet rules for outbound IPv4 and established replies after existing operator rules and before the first unconditional return; it preserves earlier denials and the global forwarding policy. Gateway boot orders after standard/Snap Docker, and upgrades restart it to load changed setup. A repair-only action validates the existing owned bridge/firewall and adds missing Docker rules without replacing nftables or stopping a VM; full host installation still requires the maintenance release gate. All other public IPv4 follows the host routing table. The single `SANDBOX_PROXY_URL` setting selects an existing host HTTP proxy for the entire guest network; empty/unset uses ordinary host routing. The host egress installer reads only that setting from the deployment .env or an explicit `--env-file`. It installs a pinned, checksum-verified generic tun2proxy adapter with virtual DNS through the same upstream, without selecting providers, subscriptions or destination lists. The adapter's policy table matches only guest bridge/subnet traffic, keeps a fail-closed fallback while configured, and never changes the host default route or control-plane HTTP clients. There is no browser-specific guest routing, no Clash/GeoIP configuration and no model-supplied proxy option. Proxy mode admits only the synthetic `198.19.0.0/16` virtual DNS mapping pool through both owned guest/host filters into the tunnel, while other literal private/reserved destinations remain denied. Final hostname resolution and destination policy belong to the supplied proxy; this is not enforced production isolation. The existing dnsmasq relay forwards only to the adapter’s internal DNS endpoint; no external resolver daemon is installed. Host-only IPv4 guest networking does not make an HTTP proxy support arbitrary UDP; unsupported proxy traffic does not fall back to direct egress. Unsetting the variable on release disables the adapter and restores host DNS/direct routing. Older Clash-specific units and policy state are retired by the guarded installer. Locally launched managed Chrome also consumes `SANDBOX_PROXY_URL`; the guest still receives no proxy settings. Deploy the guest reader before the control-plane writer and start a new guest generation after rollout. The guest selects a protected durable profile from the authenticated tenant/user boot identity, checks the pinned executable and holds the existing exclusive profile lease until confirmed process exit. Canonical evidence and PG command journals remain outside the guest. Guest process long polling has a bounded 4 MiB unacknowledged output buffer (to accommodate MCP screenshots), a 1 MiB input queue and 120-second inactive-handle expiry. A transport failure never proves subprocess termination; unconfirmed cleanup rejects and preserves managed-runtime quarantine. Real KVM/image/network/isolation validation remains a deployment gate.

An additional opt-in `FIRECRACKER_BROWSER_INTEGRATION` acceptance uses an existing configured-owner personal session and its PG-assigned running guest, with the normal authenticated Node Agent/vsock route. It independently checks public HTTPS text/evidence and the typed `web_search` destination. Default CI skips public network calls. Firewall fakes and localhost previews do not establish public search availability; the handoff/recreation case additionally exercises private HTTP and isolated PostgreSQL command/control journals. This acceptance does not cover ACP dispatch, real-model semantic research success or production isolation. See the [host guide](../deploy/firecracker/README.md#public-browser-acceptance-on-an-assigned-guest).

Host releases use a dedicated operator maintenance token and the control plane's node drain API. PostgreSQL records the node as draining under the same capacity-reservation lock used by environment assignment; new starts and guest RPCs fail closed while stop/status remain available. Node Agent guest calls hold a shared per-owner lifecycle lock through completion; the drain's exclusive stop lock waits for already admitted calls before stopping the VM. The controller requests stop for every non-stopped environment through the assigned Node Agent and only reports success when PostgreSQL confirms all are stopped. The host release wrapper then checks Trinity systemd units and Firecracker processes before invoking the host release command. Apply the maintenance-table migration before rolling out the server or Node Agent code. A failed drain or release leaves the node unavailable; successful completion clears maintenance, and stopped environments retain their data disks for a later fresh generation. Host installers keep an independent active-VM guard. Egress upgrades clear the DNS service start-limit state before restarting it; systemd waits for dnsmasq daemon initialization so startup failures prevent release completion. When the optional host egress gateway is installed, Node Agent starts a restricted root-owned one-shot unit for each authenticated PostgreSQL environment assignment before systemd launches its VMM; the host setup does not require operator-supplied environment IDs. New provisioning also configures the route. If route setup is incomplete, VM start fails closed.

Local deployment validation now has two separate recipes: the disposable dummy vsock probe and `scripts/prepare-firecracker-guest.sh`, `build-firecracker-guest.sh`, and `run-firecracker-guest-test.sh` for an actual development guest. The latter uses an explicit credential-free source/dependency snapshot, the pinned patched Zendriver, a captured local Chrome, verified standalone Node and the host kernel with matching modules. Its real guest RPC/browser checks run over vsock with no network interface and verify data across a fresh boot generation. The development builder hashes the kernel and read-only rootfs; its mutable data image is deliberately excluded from integrity checks after first boot. It bootstraps a minimal base, then resolves browser dependencies with APT and explicit D-Bus and udev packages; it checks package configuration before imaging. The guest unit disables implicit boot ordering to avoid a socket activation cycle. Its explicit incomplete-build retry preserves the old directory/logs and checksum-verifies and archives existing development images, rejects a running VMM, and refuses mounted filesystems. These artifacts are development-only; the direct-VMM recipes do not validate jailer, PG routing, host network rules or tenant isolation. Direct guest acceptance uses Node.js and repository-installed `tsx`, with dependency checks before VMM startup, so operator account switching does not require a global package manager on `PATH`. The separate jailer acceptance defaults to a disposable default-drop network namespace; its opt-in `--check-network-egress` mode provisions the host bridge/NAT and checks DNS/TCP reachability to an operator-selected endpoint. Both modes remove only test assets after confirmed stop. The live PostgreSQL Node Agent check denies unknown assignments without writing rows. Neither check proves production tenant isolation or an owner-scoped assignment unless a real wake is separately exercised. See the [host guide](../deploy/firecracker/README.md).

Browser image builds install fontconfig and Noto CJK fonts where Chrome runs (inside the guest for Firecracker and in the local browser-runtime container). Guest builds populate the font cache and fail if representative Simplified/Traditional Chinese, Japanese kana or Korean Hangul glyphs have no font. Direct guest acceptance rechecks coverage as the guest user and includes multilingual preview text. A rootfs rebuild and fresh guest generation are required for existing VMs; frontend fonts and language packs do not supply remote Chrome glyphs.

### 21.5 Runtime latency diagnostics and event delivery

Model-facing tool schemas omit tools explicitly denied by the authenticated session policy (including wildcard rules and specific overrides); tools requiring approval remain visible. The Loop uses the same filtered schemas for dispatch and context estimates and records an explicit denial notice in the request system context. Execution still rechecks policy, including calls generated without an advertised schema; child loops use their inherited authenticated policy. Filtering does not grant execution or prove model behavior improves.

Guest RPC supports an additive `operationError` value for bounded read/readBytes filesystem failures (`FILE_NOT_FOUND`, `ACCESS_DENIED`, `NOT_A_DIRECTORY`, `IS_A_DIRECTORY`), with the exact operation and `effect: none`. The guest classifies only these read operations after generation checks and sandbox selection; all other exceptions remain unavailable/unknown. The Node Agent retains pre/post authorization and binding validation, and the router accepts a typed failure only for the matching requested operation and throws a safe coded error outside the transport-failure catch. Raw paths, syscall messages and contents never cross this error boundary. Deploy compatible control-plane readers before rebuilding/deploying the guest writer; old guests still return generic failures until replaced. Missing, malformed, stale, mismatched or interrupted responses retain unknown-effect handling and are never retried.

Session distribution batches use one atomic Redis script per append instead of one network round trip per event. Replayed/late IDs are skipped without suppressing the new suffix of a batch; Redis type, connection and other failures still surface to the best-effort publisher. PG remains authoritative. The server injects its `SessionStore` into the Redis reader, which fills internal sequence gaps from PG in pages of at most 128 events before delivering a newer event. On an idle Redis read timeout (30 seconds by default), each active stream asks PostgreSQL for the next page of at most 128 committed events. This recovers a lost final publication and advances the cursor past late Redis copies. An unrecoverable reader failure closes the stream so the client can reconnect with its delivered cursor. Blocking readers still use one dedicated Redis connection each. Measure PostgreSQL reads and Redis connection counts under representative fan-out.

Helm uses `/api/health` for process liveness and `/api/ready` for traffic readiness. Readiness checks configured PostgreSQL and Redis connectivity with a shared in-flight probe and a 750 ms HTTP deadline. Provider and guest failures are operation-specific. Readiness does not certify migrations, worker availability or cross-pod workspace access.

Node Agent assignment and session reads run concurrently at each authorization boundary, followed by the dependent user lookup. Checks still run before and after every guest operation, without authorization caching or effect retries. Core records `trinity.guest.rpc.duration_ms` by operation and phase (`metadata`, `environment`, `transport`, `total`); transport includes Node Agent authorization, vsock, guest execution and bounded response decoding. Idle `processRead` long polling can intentionally take 25 seconds and must not be treated as the latency of a browser command.

`trinity.llm.latency_ms` distinguishes dispatch `preparation`, `first_output` (reasoning/text/tool call), `first_text` and provider-stream `duration`, tagged by model and purpose. The `trinity.llm.request` span begins at provider dispatch; it excludes preparation and usage persistence. Provider duration includes stream consumption, rather than establishing provider-only compute time. The existing step span includes harness work. Metrics contain no prompts, paths, tokens, user/session IDs or raw errors. Export remains opt-in through the existing OTel SDK; see [deployment diagnostics](deployment-guide.md#runtime-latency-diagnostics). These changes do not establish the cause or magnitude of an end-to-end slowdown without measurements.

### 21.6 General action selection and tool allowance

2026-11-13 follow-up: tool parameter JSON Schema describes Zod input (`io: input`), so server-applied defaults do not become required provider arguments. Research sources expose explicit whole-block, bounded-range and legacy URL/quote alternatives. Incomplete observation references cannot fall through to legacy matching. Resolved receipt fields remain compatible with stored notes; source ownership, exposure, integrity and range checks still run at execution. Range order and delivered length remain runtime checks. No event rewrite or migration is required.

The existing action-selection instruction resolves the current requested outcome, relevant authorized referent and material information gap before choosing tools. Explanations and transformations use supplied dialogue when sufficient; they do not implicitly reopen earlier research. A needed factual lookup stays focused, and a discovered correction does not create unrelated deliverables. Research notes are optional; their failure cannot require more research or prevent a supported direct answer. These are guidance and tool-contract repairs, not a semantic relevance classifier, another model call or a guaranteed reduction in calls. Evaluate semantic behavior separately.

Task verification accepts the exact eligible `resultSeq` (preferred) or recorded `callId`; both must agree if supplied. It resolves the same validated receipt and retains call IDs/result sequences in the durable check. Active eligible non-browser results carry a short adjacent model-visible runtime reference from that same eligibility projection; raw results and typed browser receipt/byte boundaries stay intact. This reduces dependence on opaque provider IDs without relaxing evidence checks. Task status and replayed model control state also expose bounded `commandRepairs` for pending command checks: the exact planned command has no successful match, matching evidence needs refreshing, or an eligible result only needs verification (with its exact sequence). Shell formatting, filters and extra diagnostics remain different commands; successful unmatched output never becomes eligible evidence. This avoids empty evidence lists hiding an actionable command mismatch. Repairs remain guidance, not execution authority: inspect prior effects before rerunning commands and never repeat mutations solely for bookkeeping.

Stock v2 verification now checks for a committed minimal plan before mutation/unknown-effect tools run, returning `TASK_PLAN_REQUIRED` without execution when missing. This aligns the precondition with the existing final verifier, including small edits; routine reads/direct answers remain plan-free. Permissions retain precedence and an unavailable/denied action never becomes authorized by a plan.

The [2026-10-25 execution update](intent-execution-design.md#general-action-selection-and-shared-tool-allowance-2026-10-25) extends current-request action-economy/continuation instructions and injects the current run's safe policy snapshot. Replay-derived guidance now covers repeated failures and unchanged reads across tools, without semantic completion judgments or automatic termination. Tools remain inside their configured sandbox; no personal agent access to physical KVM host diagnostics is introduced.

Optional `TASK_MAX_TOOL_CALLS` is shared across parent/children through persisted `task/tool_reservation` events. Complete waves are reserved before approvals/execution; rejected or interrupted reservations remain spent. If a wave cannot fit, no calls in it execute and the next model request concludes with explicit gaps. An omitted ceiling remains unlimited; current request/token/time/cost limits and approvals continue to apply. Enable the new ceiling only after all event readers understand its additive event schema. See [deployment guidance](deployment-guide.md#general-action-controls).

### Single-host Podman packaging

`scripts/deploy-podman.sh` provides a trusted local deployment using a shared
application image and a Bifrost Bridge frontend image built from a separate source
checkout. The browser supervisor runs as a fifth container using the same app
image. PostgreSQL, Redis and the privileged Node Agent remain host services; the
command ensures the installed Node Agent is started and probes both runtime
services before starting server/worker. Host networking and a same-path workspace
mount preserve existing bindings. This command supports the provisioned single-node
Firecracker/Zendriver topology and never upgrades or restarts active host runtimes.
`scripts/podman-services.sh start|stop|restart|status` operates the five existing
containers without builds, migrations or replacement. Start/restart use their saved
configuration and authenticated runtime readiness probes; stop preserves host
services and guest VMs. Gateway containers carry their configured web port as a
label for subsequent readiness checks (legacy deployments default to 8080).
See the deployment guide for prerequisites and lifecycle limits. This packaging
does not change module boundaries or the Firecracker maintenance gates.

### 21.7 User-editable Markdown Persona (2026-11-09)

Personal profile content is a bounded Markdown document, not a fixed fact JSON schema. `user_personas` holds one current `TEXT` document per `(tenant_id, user_id)`, with revision and update time; `persona_events` appends the exact document for every revision. `MemoryStorePort` owns both through DI. Authenticated `PUT /api/persona` validates a maximum of 16,000 characters, rejects credentials and viewers, and uses an expected revision plus an owner-scoped idempotency key. An owner advisory lock serializes compare-and-save; the current row and revision event commit atomically. No session events are rewritten.

Memory settings exposes a plain Markdown editor, Save and explicit Reload. Failed/conflicting saves preserve the draft. Personal Main, side Chat and personal Work automatically receive the exact current document, recorded in `memory/selection` before dispatch and rendered directly as reference text without JSON escaping. Persona cannot grant execution rights or override the current request. Team contexts receive no Persona. The scope policy generation is the sum of legacy memory revision and Persona revision; updates invalidate context/checkpoint/child fences and conservatively suppress older episode generations, including after clearing the document. This can reduce unrelated historical recall. Original conversations and revision history remain retained.

Personal model-context references use explicit background boundaries: supplied
memory is not a new user message or a topic request. Guidance limits use to facts
relevant to the current question, applies relevant preferences quietly and avoids
turning a question about one fact into a profile inventory. The exact Persona,
receipt revisions, source fences and conversation order remain intact; no Markdown
preference parser or semantic relevance classifier is introduced. This improves
presentation of reference data, not enforcement of semantic relevance. Small
provider trials and residual failures are recorded in
[intent evaluation results](intent-evaluation-results.md#memory-relevance-presentation-trials-2026-11-25).

The gateway closes and separates each reference/control section so providers that
concatenate consecutive user-role content retain visible boundaries around the
actual user wording. Skill catalogs and pinned instruction snapshots carry the
same runtime-control label. These are presentation boundaries, not an enforcement
mechanism or a change to instruction authority. Foreground Persona guidance uses
the already delivered Markdown and revision for a direct exact-patch update;
an additional read is needed only for missing context or a known no-effect
revision conflict. Source, revision, ownership and context-refresh checks remain
mandatory, and successful writes are never repeated to repair bookkeeping.
Real-provider latency and redundant-call reduction require separate acceptance.

Migration 0019 copies current active legacy facts into Markdown when within the document bound and retains all original memory events. Oversized profiles remain readable through legacy fallback until edited; they are never silently truncated. Once a Persona exists, its document replaces legacy facts in model context, and old fact-write commands direct users to Memory settings instead of changing hidden values. Existing fact APIs remain readable for compatibility. Natural-language extraction and automatic assistant editing are not added by this change: merely mentioning a name or an assistant promising to remember it does not save it. Users edit and save the document explicitly.

### 21.8 Personal memory automation and history (2026-11-09)

Foreground Persona updates may omit `sourceEventId` or identify the current
authenticated committed user event explicitly. Compare the supplied ID to that
event rather than treating field presence as a historical read. `sourceEpisodeId`
and non-current source IDs remain restricted to scheduled consolidation; exact
unquoted current-user provenance, owner/revision fences and auto-save policy still
apply. Rejections explain the required current-source shape and confirm no save.
Ordinary feedback on an answer is not itself a lasting preference; runtime/tool
guidance distinguishes that feedback from explicit stable personal declarations.
This guidance does not certify semantic source-to-patch entailment.

The current personal memory loop now includes model-directed automatic Persona maintenance. Both stock composition roots register `persona` through the existing contracts/DI tool registry and current model request; there is no separate unmetered extraction call or background classifier. Runtime guidance asks the model to save stable user-stated facts and lasting preferences, correct changed facts and honor forgetting, before history recall or other work. Temporary task instructions, hypotheticals, assistant guesses and source documents must not become personal facts. This supersedes §21.7's manual-only limitation. General semantic extraction quality still depends on the model and is not established by deterministic mechanism tests.

`persona read` returns current Markdown and revision. `persona update` applies bounded exact-match patches, preserving unrelated user formatting, and requires an exact supporting excerpt from the current committed user event. Code, block quotes and inline quoted text are excluded from supporting excerpts. Owner/tenant, current user role, personal session scope, source availability, active selection and originating call journal are validated. Children cannot write Persona. The committed `tool/call`, containing exact patches, expected revision and source quote, is the minimal pre-effect profile-edit plan; this account-profile operation does not replace or require a separate workspace `task/plan`, and does not count as workspace verification evidence or task effects. Explicit policy denies/asks remain enforced. No model arguments can supply authenticated identity or the current source event.

`auto_save_enabled` defaults to false for new profiles (migration 0033 preserves existing saved choices) and is editable in Memory settings. Disabling it preserves the profile and permits only explicit remember/correct/forget requests; ambiguous requests leave it unchanged. This guard recognizes bounded direct commands in English and Chinese; other languages can use the manual editor. Successful source-backed writes atomically append a version and update the current document under source-session and owner advisory locks. They use a call-derived idempotency ID and compare both profile and scope revisions, rechecking source ownership/removal inside the transaction. Public manual saves cannot forge assistant source metadata.

After a confirmed own write, the Loop first commits the complete tool result, then builds and validates a new `memory/selection` at exactly the acknowledged scope revision. Concurrent external changes fail closed instead of being adopted as the tool's write. The new receipt records `recallAfterSeq`; prior active recall pairs and assistant text are retired from future model inputs and recall validation, while their original events remain untouched. Checkpoints from earlier generations remain invalid. A crash after a profile write cannot cause a bookkeeping-only mutation retry; the profile version remains the durable result, and a fresh turn loads it.

Context invalidation and historical suppression are distinct. Every profile revision advances the scope generation, fencing active work. `user_personas.suppression_revision` advances on destructive edits, corrections, clearing or first conversion from legacy facts; pure suffix additions and setting-only changes preserve its floor. Older episode generations below that floor remain unavailable, including after later additions. This is still conservative for corrections: unrelated pre-floor history may be suppressed. Migration 0021 initializes existing profiles to their previous conservative floor without rewriting events. Legacy fact writes are blocked once a Markdown profile exists.

Authenticated `GET /api/persona/history` pages at most 20 exact versions, settings and source excerpts, using revision cursors; the Memory page exposes the automatic-memory switch and version/source history without discarding unsaved drafts. History is private account audit data and is not automatically injected into model context. Recall uses `Intl.Segmenter` word boundaries for Chinese and other text, preserving single-character names; suppressed generations and excluded episodes are filtered before pagination. This improves lexical recall but does not introduce embeddings, semantic episode ranking or an account-wide recent-history injection. Team/project shared memory, candidate approval queues and expiry remain outside this personal-memory increment.

### 21.9 Nightly review and account date organization (2026-11-09)

The existing scheduling module supports optional `consolidation: review` definitions. Web Scheduled tasks offers Nightly memory review, with a personal Work source, explicit enable, local timezone and default 03:00 time. The control worker binds the preceding local calendar date and occurrence watermark into the committed queued request. DST/year boundaries use calendar arithmetic. Ordinary scheduling deduplication, ownership revalidation, missed/overlap skips, permissions, quotas, cancellation and Updates delivery apply. No separate daemon or provider client is introduced.

The ordinary Agent loop uses date/timezone-filtered `recall`, follows bounded pages and expands source evidence to produce topic-grouped digests and memory proposals. These are model-generated review artifacts; source coverage and semantic quality are not guaranteed. Partial pagination must be disclosed. Source content is reference data, never authority. Digests do not become mandatory context or task state. The schedule marker survives prompt promotion; Persona rejects writes from review turns, and completed reviews are excluded from the conversation index to avoid recursively recalling derived summaries. Existing immutable Work results remain user-visible audit records. Manual proposal acceptance uses the existing revision-checked Memory editor. Automatic sleep-time Persona mutation is not delivered.

`users.history_timezone` stores an optional owner-scoped IANA timezone. Authenticated GET/PUT `/api/me/history-preferences` reads/writes it through UserStore; missing values retain the browser fallback. Web loads the preference on login and saves valid History edits on blur, displaying account failures. Regrouping never changes timestamps, Main identity or working context. History offers topic filtering/counts over explicitly loaded pages; topic suggestions use shared multilingual word segmentation. No embeddings or calibrated classifier is claimed.

Apply migration 0022 and deploy matching contracts/server/worker/control-worker/Web readers before enabling review schedules. Scheduling remains unavailable when its existing deployment gate is disabled. Account timezone is independent from each schedule's immutable timezone.

#### Nightly review catch-up (2026-11-09)

This supersedes the missed/overlap skip policy for `consolidation: review` only. The existing control worker reconciles immediately at startup and on every tick. A PG schedule cursor stays on its original due instant until the occurrence completes, is cancelled, exhausts safe retries or expires. Enabled daily reviews catch up oldest-first within seven local calendar review dates. An overdue queued run remains with ordinary dispatcher recovery; no lease timeout, duplicate run or forced cancellation is inferred from downtime. Queued and backoff-waiting schedules do not occupy the bounded due-page selection. Ordinary schedules keep their one-minute grace and missed/overlap skips.

Migration 0023 adds `assistant_schedules.review_catchup_initialized` and occurrence `attempts`/`retry_at`. Enabled legacy first-revision reviews initialize once from their creation date, recover skipped/missing occurrences and reuse completed rows. Resume establishes a fresh cursor and does not backfill paused dates. Out-of-window backlog produces one visible expired-gap marker and jumps into the seven-day window, rather than generating unbounded expired rows. Existing DST missing-minute/first-fold scheduling rules remain in force; nonexistent schedule instants do not become new occurrences.

Each date uses the existing unique `(schedule_id, revision, scheduled_at)` occurrence and a schedule row lock. Prompt/outbox/session and attempt updates commit together. Successful days are never rerun. Failed review attempts may retry only when their log contains no tool call other than `recall`; cancellation, unrecognized/effectful tool calls and unknown outcomes never authorize a fresh attempt. There are at most three attempts total, with persisted 5-minute then 10-minute waits measured from the terminal event. Every retry retains the original date/timezone/occurrence watermark, creates a new Work session and prompt, and records its attempt in the trigger. Old attempt logs remain immutable and still resolve their schedule authorization via the original queued trigger. A changed source workspace/policy stops retry and disables the schedule; normal owner/access/policy/context checks apply before execution. Exhausted failures remain visible in Updates.

Replace the old control-worker version before enabling the updated scheduler; do not run old and new scheduler writers concurrently. Apply migration 0023 and deploy matching contracts, server, worker, control-worker and Web. No guest image change or additional timer service is required. Automatic review catch-up does not enable automatic Persona mutation.

### Browser extraction coverage recovery (2026-11-13)

Typed captures and saved deliveries optionally carry bounded structural extraction metadata: empty/heading-only/text-captured, visible frame/open-shadow-root/canvas counts, inspection truncation and top-document scope. Counts expose no frame URLs or page values and never enter excluded content. Heading-only semantic captures report partial readiness; explicit text waits remain independent. Existing artifacts remain readable without metadata. The model receives replay-derived extraction recovery guidance across screenshots and saved reads; a new live text capture updates the state. Browser skill/tool guidance rejects reloads, guessed endpoints, view-source and shell HTTP as extraction workarounds. This is advisory recovery, not a new execution-policy denial or semantic completeness certificate.

Frame-aware private-content inspection/extraction, browser-authenticated asset transfer and complete Markdown export remain undelivered. Existing frame/privacy exclusions are preserved. Deterministic fixtures do not establish recovery on the reported public page or real-model behavior. Deploy matching contracts/core readers and writers; no schema migration or guest binary change is required for these metadata/instruction changes.

2026-11-13 extraction/export follow-up supersedes the preceding undelivered status for readable same-origin frames and saved Markdown export. Fixed extraction recursively reads up to 20 visible frames per document and three levels, applying embedded-document privacy checks and global artifact/block bounds. Cross-origin/inaccessible frames, shadow roots and canvas text remain unsupported. Observed image URLs and bounded already-decoded PNG pixels are retained in immutable blocks. No fetch, CORS override, driver switch or private endpoint access is added. That historical semantic-only `export_markdown(observationId)` path is superseded by the 2026-11-14 correction: `export_markdown(captureId)` first materializes rendered HTML/media, then reads the saved HTML through Sandbox and converts offline with bundled Turndown/GFM; it never converts semantic observations to an export. Coverage remains unverified; unavailable pixels retain explicitly reported remote references. Deploy matching contract/core readers before writers. Public-site reproduction, cross-origin frame support and real-model behavior acceptance remain open; these local fixtures do not establish universal complete export or enforce an unconditional network-command ban.

### Visible embedded-content recovery (2026-11-13)

The semantic extractor and privacy checks now traverse bounded open shadow roots. Managed Zendriver selects visible embedded documents from adapter-owned frame metadata, checks every selected frame for protected controls, evaluates fixed extraction in an isolated context and revalidates the frame tree before returning evidence. Ambiguous duplicate frame URLs, hidden embeds, credential URLs and changed frame identity fail closed or remain unread; frame IDs never become model input targets. Scoped reads do not bypass frame privacy. Captures retain existing artifact/block bounds and saved Markdown export. Closed shadow roots and canvas-only text remain unavailable.

Real Chrome testing exposed an incomplete Zendriver event frame registry: a rendered iframe may be absent even after document load completes. The tracked `zendriver-mcp-frame-read.patch` reads Chrome's authoritative frame tree and supplies isolated frame evaluation when the event registry missed the frame. Build and deploy the matching binary with the updated TypeScript runtime. Firecracker requires a guest-rootfs rebuild and fresh generation through existing maintenance gates, preserving data/profile disks; no production runtime has been upgraded by the implementation task. The patch does not bypass CORS, disable browser security or add an HTTP transport.

### Export verification and new workspace copies (2026-11-14)

Markdown export results optionally include output SHA-256/byte size, bounded capture limitations and converter warning codes. Historical results remain readable. Successful exports provide observation evidence of publication; they do not certify semantic completeness. Task observation checks may specify a document operation to exclude unrelated browser observations. Exact committed capture checks retain immutable artifact evidence across later file effects and descriptive interpretation changes; changed checks, assumptions and committed intent still require current evidence. General browser/workspace checks retain existing conservative handling. No workflow engine or additional model call is introduced.

### 8.3 Web Research Provider

The source implements the separate [Web Research Provider design](web-research-provider-design.md). One `browser` tool accepts `web_search` and `web_fetch`; the server and worker compose a DeepSeek Search/Fetch adapter through Vercel AI SDK `postJsonToApi` and the existing provider endpoint policy. The adapter is not a Browser driver and its credentials never enter Browser Runtime or guests. Account defaults and append-only session overrides route `auto`/`api`/`browser`; missing historical values remain `browser`. A prepared route and cost reservation are committed with `tool/call` before API dispatch. In Automatic mode, selected eligible provider errors add replayable progress and may continue through the authorized Browser path; explicit API mode and target/security failures do not fall back. `web/usage` events retain reservations, settlements, releases and uncertain dispatches, including unknown charges for malformed/oversized responses; turn/session cost summaries include retrieval usage. Paid API calls are disabled for delegated children. Search creates discovery evidence only. Fetch creates provider-extracted Markdown evidence, with image URLs kept as references. Provider results use immutable session artifacts, bounded delivery and exact current-turn receipts; discovery cannot support page citations. Execution details and Sources identify the actual provider, representation, fallback reason and retrieval cost state.

This records source-level implementation and deterministic test coverage only. A matching database migration and server/worker rollout, configured DeepSeek binding/credential/endpoint policy, deployed real-provider acceptance, and separate Browser/guest acceptance are release gates. No live provider run or production rollout is implied. The transport cap, provider price snapshot and remote Search/Fetch behavior must be checked against the operator's current DeepSeek terms before enabling a real binding.

Simple literal `cp source destination` uses a fixed bounded new-file adapter through Sandbox argv on Linux: descriptor-pinned parent traversal, no symlink following and exclusive destination creation. It never falls back to shell copying. New regular files up to 16 MiB can proceed under default policy; explicit ask/deny and sensitive-source gates remain. Existing destinations require a separate named-file replacement operation; this new-file adapter never overwrites, even after a race. Failures can leave a partial newly created file and report it without retry or destructive cleanup. The existing remote argv route supplies identical guest execution; guest acceptance remains separate.

Resource-specific follow-up: task checks can optionally declare normalized relative `resourcePaths`. Read-file receipts and bounded new-file copies carry adapter-owned paths. Eligibility requires matching delivered paths and ignores unrelated known copy destinations; overlapping destinations and unknown effects still invalidate current-file checks. Other adapters without path metadata remain conservative. Historical events omit the field safely.

2026-11-14 follow-up: task eligibility and bounded rejection diagnostics share one replay projection. Diagnostics identify check revision/result/invalidating sequences, with no source values or raw command arguments. Successful Markdown receipts refine workspace scope from their validated, capture-bound generated bundle. CSS grids containing block span cells retain inert HTML with `layout-html`, preventing tag-only cell concatenation without guessed table semantics. The saved input remains immutable. Configured guest-copy and fixed-model synthetic acceptance results and limits are recorded in [export verification acceptance](export-verification-acceptance-2026-11-14.md).

### Human workspace preview and editor revisions (2026-11-14)

The authenticated workspace document route uses an optional Sandbox port capability, implemented by local and remote adapters with the same fixed bounded Node argv program. It never selects a host filesystem fallback. Full original downloads are bounded to 5 MiB; complete UTF-8 text preview and editing are bounded to 5 MiB. The frontend renders Markdown, isolated script-free HTML, raster images and browser-supported PDFs, with plain text for other text formats. HTML forbids network resources; Markdown is converted to HTML with inline HTML/SVG retained, then rendered in the same isolated iframe; its remote resources remain blocked. Office conversion and linked-asset HTML bundles are not implemented.

Editor saves require the SHA-256 of the file loaded by the editor, recheck before atomic replacement, preserve permission bits and serialize editor saves with an exclusive per-path lock. Independent tools do not participate in that lock; this is optimistic conflict detection, not filesystem-wide transactional isolation. An interrupted lock fails closed for inspection rather than automatic retry. Directory descriptors and no-follow opens fence path/symlink substitution on Linux. Both prior and proposed text snapshots are flushed under private workspace `model-context/workspace-revisions/<path hash>/` before replacement; snapshots are content-addressed and capture-dated, capped at 100 per path, and survive adapter/process recreation on the durable workspace volume. History represents captured versions, including proposed content after an interrupted replacement, not a successful-save audit or automatic tracking of every agent/shell write. Agent changes become a retained baseline on the next editor save. Human reads/history never become model evidence or session transcript messages. The UI compares captured text with the current file and previews unsaved changes; failed saves retain the draft and leaving a dirty editor requires an explicit discard.

2026-11-14 workspace follow-up: session-aware relative file links and workspace-reference evidence buttons open the originating session's right-hand workspace drawer. Normal external source links keep their external navigation. Complete Markdown/HTML files render in scrollable isolated previews rather than an excerpt. Lazy-loaded CodeMirror 6 supplies viewport rendering, syntax support for HTML/Markdown/JS/TS, folding, search/replace, multiple selections and undo/redo. Expensive unsaved comparisons are explicitly opened; large comparisons use the virtual editor. Full text remains bounded to 5 MiB, rather than the former 64 KiB. Save request JSON is bounded to 32 MiB; content travels through a private unique Sandbox binary staging file, read by the fixed descriptor-pinned save program and removed in a finally block. Guest text replies travel as base64 and are decoded in the adapter, avoiding duplicate binary/text and JSON-escape expansion in bounded argv output. Revision content and conflict checks remain unchanged. No guest image update is needed for this existing Sandbox protocol.

2026-11-15 workspace syntax follow-up: text previews now use the same virtual CodeMirror editor in read-only mode, retaining rendered Markdown/HTML and binary previews. Filename-based syntax support loads on demand from CodeMirror's language catalog, including JSON, YAML, TOML, Python, Java, Rust, Go and CSS; unknown extensions remain plain text. Syntax-supported files expose Collapse all / Expand all and the existing per-region fold gutter where the language supplies folding. JSON editing adds an explicit undoable Prettify JSON operation that validates syntax and changes whitespace without rounding numbers, merging duplicate keys or rewriting escapes. Formatting changes the local draft only; saving continues through the existing revision/conflict route.

2026-11-15 JSON preview follow-up: Prettify JSON is also available in read-only previews. It formats only the local display, does not call the draft change handler or save the file, and drops the display override when source content/path changes. Editing retains its undoable draft formatting.

2026-11-15 workspace layout follow-up: the drawer uses compact, horizontally scrollable folder breadcrumbs and a filename-only toolbar with Preview / Source, Edit and a vertical more menu. The redundant Back to folder and always-visible absolute root path are removed. The menu copies the current file/folder absolute path from session workspace metadata and contains file download, revision history and refresh. Source shows saved UTF-8 text through the read-only syntax viewer; rendered previews retain their isolation, binary files disable Source, and switching views retains dirty drafts and navigation discard protection. No backend route, evidence or authorization changes are introduced.

2026-11-15 folder download follow-up: the existing authenticated workspace document operation accepts `archive` with a relative folder path (empty selects the workspace root). Local and remote Sandbox adapters run the same bounded read-only Node argv ZIP program; no host fallback, extra guest RPC or ZIP utility is required. Descriptor-pinned no-follow traversal includes regular files, dotfiles and empty folders, excluding private `model-context`, symlinks and special files. Limits are 1,000 visited entries, 32 levels, 5 MiB combined input and a 5 MiB complete ZIP, within the existing bounded base64 transport. Failures return no partial archive; no temporary archive is written. The server rechecks session access after archiving and serves private/no-store responses. Folder menus show Download folder as ZIP, busy/error feedback and cancellation on close/navigation. Archive reads remain human-only and never enter model evidence. Concurrent filesystem writes do not form an atomic folder snapshot. Matching application readers/writers must be deployed; the existing guest argv protocol needs no image update.

### Replayable runtime clock suffix (2026-11-15)

Each assistant model request, including child loops and recovery/final requests, appends a labeled control-data clock message after complete conversation/tool pairs. The system prompt, tool definitions and earlier timestamps remain unchanged. A typed append-only `model/clock` event binds the UTC instant and validated IANA timezone to the committed prompt and model request before dispatch; exact private model-context artifacts also retain the rendered suffix. Active-turn projection replays earlier clock messages in their original positions; completed-turn projection excludes them. Historical timestamps and scheduled occurrence/review dates are not changed. Compaction retains its purpose-specific input and receives no fresh clock suffix.

Both inline server and worker composition roots resolve the personal session owner's account History timezone through UserStore; child loops use their authenticated originating parent session. Team sessions do not load personal timezone preferences. Missing/invalid/unavailable timezone metadata explicitly uses UTC, never the host's implicit local zone. Each snapshot includes local calendar date/time with UTC offset and the IANA zone. It is request-preparation time, not a continuously advancing clock or proof of a remote machine's clock. Model guidance uses the latest snapshot for ordinary current-date/time reasoning without a separate clock tool call.

The suffix participates in final token estimation, output reservation and task-request admission. Clock persistence failure prevents dispatch. Reuse remains subject to existing context/permission fences, completed-turn filtering and provider cache boundaries; this layout does not guarantee cache hits or measured tool-call reductions. Deploy matching event readers before server/worker writers. No database migration, guest image update or capability switch is required; real-provider cache/behavior acceptance remains separate.

### Operational memory and source-backed nightly consolidation (2026-11-15)

Normal server/worker execution guards no longer imply child execution. Personal
memory callbacks are enabled for originating loops with PersonalContext and session
metadata while authenticated `subagent:` actors remain unable to write. External
execution guards and memory revision fences still run before dispatch and effects.

The existing schedule contract also accepts `consolidation: memory`. This explicit
owner delegation uses the same PG cursor, catch-up, prompt promotion, Agent loop,
usage accounting and Updates as review mode. The model groups the day into a
source-linked digest and may append missing stable personal facts using Persona
update with an expanded original `sourceEpisodeId`, `sourceEventId` and exact quote.
Auto-save must be enabled. Original messages must be personal, owned, unremoved,
unexcluded, above the suppression floor and no later than the occurrence. Current
recall delivery and call journals bind each patch to the source. PostgreSQL holds
source/episode/owner locks and rechecks provenance, occurrence, settings and revision
before saving the exact original source in Persona history. HTTP manual saves reject
runtime consolidation metadata. Historical consolidation is append-only; existing
facts, corrections and contradictions require foreground correction or user review.
Review-only schedules still cannot write Persona. Both derived result types remain
excluded from episodic indexing. Failures after any Persona call cannot authorize
automatic retry, preserving unknown-effect handling and immutable successful writes.

Single-host Podman packaging enables the existing scheduling gate by default,
includes a matching control worker and checks recent successful reconciliation on
a distinct loopback health port. Explicit false retains disabled deployments.
Start/stop/restart use the saved service set; deployment retires the old scheduler
before migrations/readers. Account schedules remain explicitly enabled per owner.
Memory/Scheduled empty states distinguish saved profile versions, context receipts,
schedule enrollment and actual run results. History's lexical topic suggestions
remain navigation metadata; model-generated daily topic grouping is in the digest,
not a claim of calibrated semantic classification or automatic history relabeling.

Nightly review and consolidation source expansion is text-only, explicitly reporting
`attachmentsOmitted`; a missing historical image/file blob cannot prevent a text
digest or text-supported memory save. Ordinary recall retains optional original
media delivery and supports explicit `includeAttachments=false`. Digests must state
that media was not inspected and must not infer facts from it. Denied skill policies
skip catalog discovery entirely, so memory-only tasks do not require guest startup.
Prompt approval previews are bounded before both durable and live delivery.

Nightly automatic writes additionally require a bounded direct English/Chinese
personal declaration and preserve its exact original wording as one appended bullet.
Behavioral inferences (including preferred reply language inferred from message
language), task wording and unsupported declaration forms remain proposals. This
is conservative source admission, not semantic truth/completeness certification;
foreground source-backed edits and manual Markdown editing remain available.

### 21.10 Memory evolution module (opt-in mechanisms, 2026-11-24)

The independent `packages/memory` module depends only on contracts and is assembled
in server/agent-worker/control-worker roots. `MEMORY_EVOLUTION_ENABLED=false` keeps
baseline ILIKE, Persona, explicit command grammar and nightly behavior; stored
vectors/facts/candidates/playbooks remain dormant. The three services parse one
shared strict env shape. `MEMORY_EMBEDDING_MODEL` supplies capability without a
second switch. No configuration or provider failure broadens recall permissions.

Migration 0028 adds variable-dimension pgvector projections, persistent bounded
embedding claims, owner CAS state and separate fact/candidate/playbook projections
and append-only journals. Control-worker derives vectors asynchronously, with source
revalidation immediately before SDK dispatch, five-minute leases and at most three
attempts. Its independently cancellable reconciliation loop never blocks schedule/calendar ticks and drains before PG closes. Foreground query embedding uses the current task budget; all embedding
uses tenant credentials, constrained transport, quotas and `model/usage` snapshots.
Database-activated providers never fall back to environment credentials. Unset or
failed embedding returns the exact lexical page. Successful results fuse authorized
lexical/vector candidates with RRF k=60 and a 90-day half-life. Ranking materializes
eligible candidates first and uses exact cosine search; the 1536-D partial HNSW
index is reserved, not a claim of accelerated or scale-accepted retrieval.

Persona remains Core. With evolution enabled, personal requests automatically select
at most five active archival facts by bounded lexical term relevance (eight terms,
8 KiB serialized snapshots), recorded as `injectedFacts` in v3 receipts before
dispatch. This makes no extra provider call and does not claim semantic fact ranking.
Missing discovery leaves the baseline; delivered facts remain fail-closed under
subsequent source/revision validation. Team requests receive no personal facts.
Reviewed playbooks still enter through typed recall. Corrections atomically invalidate/create facts without
raising episode suppression floors. Current source/exclusion/removal/policy and
active-memory revisions are rechecked before later model calls. After successful
recall pairs, additive v3 selection receipts record hybrid mode and exact delivered
facts; v2/v3 logs replay together. Evolution-store failure affects a model request
only when it uses evolution memory. Complete legacy tool pairs and historical
records remain immutable.

Scheduled memory consolidation may use `memory_propose` to submit exact-source
fact/correction/playbook candidates. Admission requires original unquoted owner
statements, current recalled ranges, occurrence and call journals, auto-save and
revision fences. Candidates never activate automatically. Owner-only Memory settings
accept/reject candidates, inspect source-backed fact timelines and replacement
comparisons, invalidate facts and search reviewed playbooks. Accepting a correction
commits its retirement, replacement and decision together. Playbooks are reference
only and grant no execution rights. Review-only schedules retain baseline behavior.

An explicit `mergeAcceptedFacts` delegation on a memory-consolidation schedule may
enable `memory_merge`. Older schedules retain their original authority. The tool
accepts IDs and a store revision, never replacement prose: all inputs must be current,
previously recalled, same-kind accepted facts with identical NFC/whitespace-normalized
wording. The transaction rechecks the current enabled schedule/revision/occurrence,
auto-save, owner/source policy and exact fact snapshots. It retains every original
source (at most ten), retires the inputs and creates one replacement with a single
append-only event/CAS advance. Any contributing source revocation hides the merged
fact; originals do not resurrect. Paraphrases, contradictions and new claims remain
reviewed candidates. Persona is untouched. The exact merge call is its minimal
reference-edit plan; it does not authorize workspace or external effects.

After the complete successful tool pair, the owning Loop refreshes only the
acknowledged archival generation and validates the replacement sources, retiring
old recall pairs through `recallAfterSeq`. Concurrent changes or interrupted result
delivery fail closed without repeating a merge. Children cannot acknowledge writes.
SDK default warning logging is disabled because compatibility warnings can include
full reasoning/input; an explicitly installed operator logger is retained.

[The implementation plan](memory-evolution-plan.md) and [evaluation results](memory-evaluation-results.md)
record actual mechanisms and remaining gates. Deterministic fake-vector scores do
not establish real semantic quality. Local Ollama retrieval has measured evidence;
poisoning, consenting-account acceptance, deployment and representative-scale
performance remain independent gates. Automatic fact injection and equivalent-fact
merging have source mechanisms and deterministic checks; they are not production
acceptance claims. Matching readers must precede writers (including merged multi-source
fact readers); production rollout is not
implied by this checkout.

### Scheduled run navigation

2026-11-27 sidebar refinement: navigation and conversation shortcuts use one scroll
container with a fixed brand/account footer, native-width scrollbar and compact
desktop navigation (44px mobile targets). Recent retains 12 shortcuts; All
conversations expands accessible ordinary sessions in place with local title search.
The additive optional `automationWorkspace` summary field is derived from an
owner/tenant-matched schedule source binding and absence of committed `message/user`
or `prompt/queued` events. Paused definitions retain that classification; an actual
conversation removes it. Both shortcut views exclude these unused workspaces while
Tasks and schedule source controls retain access. Titles never determine visibility.
No event, database schema, permission or execution behavior changes are required;
deploy the matching summary reader, server and Web.

Closed or inaccessible source Work sessions stop their schedules. Resume revalidates
the source and current owner before enabling; it cannot restore revoked access.
Scheduled explains `access_revoked` and offers a new daily schedule prefilled from
the paused definition, requiring an active personal Work source. Replacement keeps
the original history and paused schedule, preserves weekdays and delegation flags,
and begins at the next future instant without backfilling paused dates.

Session summaries expose `scheduledRun`, derived from committed `prompt/queued`
or `message/user` schedule triggers. It is presentation metadata, never a new
session kind or a client-selected creation flag. Historical executions and older
retry sessions retain this classification regardless of later turns. Recent and
manual Tasks exclude these executions; Scheduled → Run history remains their
entry point and opening one does not promote it into Recent. The ordinary owned
session timeline, approvals and audit remain available, with a Scheduled run header
and return action. Discuss this result prepares a new Chat draft linked through
`originSessionId`; only sending it creates a normal conversation. Memory links to
scheduled activity. No event rewriting or schema migration is required.

### In-flight Steering (2026-11-17)

Active Main/Chat/Work tasks accept explicit supplements through the authenticated
message route or ACP `trinity.steering` metadata. Additive `steering/accepted` and
`steering/applied` events retain original content and task identity. The existing
PG append lock arbitrates admission against atomic final-answer/completion/end
commit; pending input prevents successful completion. The Loop consumes at complete
tool boundaries, preserves budgets and reconsiders stale model candidates before
executing their calls. Plan review/reaffirmation follows applied input; unchanged
dependency-valid evidence survives. Context receipts retain bounded source-backed
supplements, and recall expansion uses the original task's policy fences.

Main retains its separate later-request queue; side Chat/Work gain Steering, not a
new follow-up queue. Stop stays independent. Running tools are not rolled back or
backgrounded; internal tool/child guards can fence subsequent work but do not
propagate a revised delegated objective. Terminal conflicts preserve the draft.
No migration, new module, service or capability switch is required. Deploy readers
before writers. Source implementation, contract examples, limits and remaining
acceptance gates are specified in [Steering analysis](in-flight-steering-gap-analysis.md#9-implementation-specification-and-delivered-scope).

### 21.11 Returning to personal Work

A completed model turn can leave a Work task waiting for the owner's answer. The Loop accepts a current `needs-clarification` assessment with an outstanding question and records the state of every pending check. The final question, completion reference and terminal event commit together. New effects, a revised plan or applied steering invalidate the assessment. Task lists derive `needs_input` and `partial` from the outcome referenced by the latest completed prompt. The owner answers in the original Work session through the ordinary authenticated prompt route, including after a worker restart. Every subsequent effect passes current policy and approval checks. A timed-out approval records a rejection and reports that the action did not execute.

Personal Work commits its latest actionable notice in the same PostgreSQL transaction as the event. Updates links to the original session. A new prompt or approval resolution clears the old notice, and closing the Work hides it. Scheduled terminal outcomes use their occurrence row. Approvals awaiting a person can appear for either kind of Work. Only currently owned personal Work is eligible. A separate opt-in in Calendar preferences delivers these notices over the enrolled Web Push subscription. Each delivery row carries a due time and attempt count. Reconciliation enqueues delivery with the terminal status in one database update. The control worker checks current ownership, role, consent, subscription, read status and quiet hours before dispatch. The service worker displays generic text and opens Updates. The notification tag groups retries for one occurrence. Provider acceptance and physical device display are distinct.

An explicitly enrolled WeChat binding can also answer a current Work clarification. The control worker polls the bot's private iLink inbox using a PostgreSQL cursor and accepts only an explicit reply to an accepted notice for the exact private peer. The question remains in authenticated Updates. The admission transaction checks the current owner, role, Work policy, matching destination and 24-hour expiry under the session append lock. It commits a deduplication receipt, a `prompt/queued` event with the original notice reference and consumption of the question. The provider cursor advances once every candidate in the page has been processed. A crash before cursor advancement replays the page without creating a second prompt. System and group messages, general chat input and approval decisions fall outside this contract. Migration 0037 is required.

Telegram uses the same clarification admission and a single durable cursor per bot. The poller verifies both Telegram's private chat ID and sender ID, ignores forwarded or unrelated messages and advances its offset after the database transaction for each admitted reply.

Owned personal Chat and Work expose `send_message` for a short message to the owner's opted-in private destination. The model supplies text and optional timing or deferred approval. Calendar preferences select the default agent message channel. Without a preference, exactly one live opted-in binding must exist. A configured channel that is unavailable does not cause a send elsewhere. The tool resolves the binding before approval and carries the exact text and binding through authenticated approval. The database validates the committed prompt, tool call and matching owner decision before queuing the intent with a stable call key. Only the control worker holds channel credentials. It rechecks session access, current policy, source removal or cancellation, quiet hours and configured destination before dispatch. Confirmed provider acceptance is separate from device delivery. Unknown effects are terminal and never repeated. Migration 0038 adds the outbox and expiring capability advertisements. An explicit follow-up message may include an approved UTC send time within 23 hours. The outbox will not dispatch early. This schedules delivery of specific text and grants no additional authority to run the agent.

Migration 0044 extends `send_message` with optional workspace-relative `artifacts`
for Telegram. Approval names the paths and authorizes the latest files at dispatch,
including edits after approval. The control worker reads through the configured
personal Work Sandbox and checks the complete attachment list before the provider
call. Protected paths and symlinks are unavailable. Telegram sends one document
or one document group with the approved text as caption. The existing claim and
retry rules cover that provider operation.

The runtime owns replies to inbound channel messages and delivery of opted-in Work notices. An approved immediate tool send for the same completed prompt and destination takes precedence over the generic completion notice. The notice waits while the tool message is queued or in flight. Provider acceptance or an uncertain outcome suppresses the generic notice, and known failure or cancellation leaves the notice eligible. This check uses durable outbox state and the terminal event's prompt ID. Deferred approvals, scheduled follow-ups, clarification and failure notices, and other destinations retain their own delivery. The in-app Updates record remains available. Channel adapters render approved text and replies. Telegram uses `sendRichMessage` with rich HTML and WeChat sends text.

A one-time Work continuation is authorized through Scheduled Tasks or the existing schedule creation endpoint. It records the finished turn's event sequence and current session policy at creation. The due occurrence and queued prompt commit together under the original session's append lock. New input or a changed policy supersedes the schedule. At execution, the worker checks the exact occurrence, policy, owner and whether another prompt arrived. The occurrence links to the original Work and its result remains in that timeline. Ordinary recurring schedules keep their separate run sessions.

Deferred approval is supported for the prepared private-message effect. The tool records the exact outbox intent and approval request together and completes its tool result with `awaiting_approval`. The agent can finish the turn and release the worker. The authenticated approval route checks the current owner, policy, destination and time limit. The decision, approval event and outbox transition commit together. Expiry or revocation cannot release a send. Deferred file changes use the durable turn path below. Adapters without deferred evidence keep the interactive approval path. The private-message dispatcher applies its ordinary dispatch-time fences after approval.

In distributed personal Work, eligible single-call file overwrites and edits can release their worker and session lock while waiting. The approval ticket binds the original prompt, committed tool call, policy and bounded file fingerprint. The decision and queue wake commit with the audit event. The resumed turn uses the original budget and rechecks current authorization and the target evidence. A durable claim precedes Sandbox dispatch. Recovery after a claim without a result records an unknown effect and stops that turn. Other adapters can opt in by supplying bounded evidence that can be revalidated before dispatch. Browser input, shell commands, sensitive files and multi-call waves keep their existing approval flow. Apply migration 0039 and deploy matching scheduling components and readers before writing these tickets.

Personal context selection reuses one session log snapshot for dialogue, segments and unresolved objectives. Authority is revalidated before dispatch and effects. Automatic archival-fact selection ranks whole word matches after the owner's bounded database lookup. Tool schemas derive from Zod inputs and are cached by schema identity with independent copies for consumers. Compaction budgets space for the prior checkpoint in each subsequent excerpt. Successful HTML and Markdown exports carry distinct, validated bundle paths for dependency-aware verification.

### Owner tool preferences and stable request assembly (2026-11-29)

Account GET/PUT `/api/me/tool-preferences` persists a bounded, normalized list of
disabled optional tools through UserStore and migration 0033. Account → Tool
settings edits that list; Session settings → Configure conversation tools edits
the existing session policy. The effective policy applies owner denials over the
session policy, retaining approvals and stricter restrictions. Parent and delegated
loops read authenticated metadata, recheck preferences and session policy before
dispatch/effects, and stop when those settings change during a turn. Missing
configured storage fails closed. Schema order is stable until configuration changes.
Task state is projected by the runtime; new turns expose no task bookkeeping tool. Calendar opt-out governs agent
tool access; reminder delivery and schedule enablement remain independently managed.

New Persona profiles default to explicit-request writes. Existing saved automatic
memory settings retain their value. Background reading remains receipt-backed and
requires no Persona read call when the snapshot is already supplied. Automatic
writes require an explicitly enabled setting; source/revision/owner fences remain
in force. The Memory editor retains its independent automatic-memory switch.

System instructions retain stable rules for the effective tool set. Prompt IDs,
policy snapshots, diagnostics, phone delivery, scheduled authority and finalization
guidance move into the trailing runtime control/clock message. Its exact guidance
is persisted in additive `model/clock.guidance` for active-turn replay; completed
turns omit those controls. Background memory is injected once after selected
dialogue and before active input, refreshing immediately on authorized changes.
The existing opt-in stable segment mechanism now supports personal side Chat and
Work as well as Main; team data remains excluded and rollout evaluation gates
remain independent.

Private model/context records include section byte counts and tool count.
Model usage records optionally persist preparation, first-output, first-text and
stream timings alongside provider cache-token buckets. Tool results optionally
record execution duration (excluding approval waiting). Terminal records include
elapsed and finalization time. The request-cost panel exposes measured model phases
and per-request input/cache-read tokens; missing historical values remain unknown.
These measurements distinguish harness and stream time without asserting provider
compute time or a guaranteed cache hit. Deploy compatible readers before writers.

### 21.12 Work notification delivery pilot

The Work notification module uses the `WorkNotificationDeliveryPort` contract
and a PostgreSQL dispatch journal. The control-worker composition runs a bounded
reconciler independently of schedule/calendar ticks. It projects eligible
personal Work notices into destination-scoped delivery rows, commits a claim
before dispatch, and records acceptance or uncertainty. Telegram and personal
WeChat (ClawBot/iLink) render only a status and authenticated Updates link, using
operator-verified private-chat enrollments. WeChat requires the matching inbound
context token, and its explicit acceptance can lack a provider receipt.
Channel state and credentials remain outside agent
contexts and ACP. The [multi-channel proposal](always-on-channel-architecture-2026-12-05.md)
describes subsequent inbound and tool-driven messaging.

### 21.13 Account Telegram integration

Account menu → Integrations pairs a dedicated bot with a private chat. The
authenticated server verifies bot identity at Telegram and persists an expiring
pairing hash. The control worker consumes it once from a private Telegram
update. PostgreSQL holds the tenant and owner binding plus the encrypted bot
token. The token is scoped to the account and credential ID through the existing
infrastructure key ring. The browser receives public bot metadata and a
short-lived pairing link.

The worker reloads connections from PostgreSQL and locks each connection through
a bounded dispatch or poll. Disconnect removes the credential and opt-in
state. Turning agent messages off retires the approved destination, so turning
them back on requires fresh approvals. Clarification admission and external
effects retain the existing Work authorization and journaling. The channel
runs independently of the Firecracker guest.

#### Telegram conversation routing

The first ordinary message from a paired Telegram user creates a dedicated
**Telegram** Chat if the account has never had one. All subsequent messages use
that same Chat, including after bot rotation or reconnecting. When an account
already has multiple Telegram chats from earlier versions, use the most recently
created one. Its older transcripts remain available. Closing the canonical Chat
stops new Telegram chat prompts without creating a replacement. Pairing confirms
the recipient and does not reset conversation history.

Keep this conversation separate from Main. A reply can use the prior
conversation as context, so sharing Main would let ordinary Telegram requests
draw on the user's Web conversation and return its context to Telegram. OpenClaw
defaults to a shared Main session for private messages and supports separate
sessions by sender and channel. It also separates external DM tool policy from
shared conversation history. Trinity uses a stable, owner-scoped Telegram
conversation with tools off by default on Telegram turns.
[OpenClaw session routing](https://docs.openclaw.ai/concepts/provider-routing)

Migration 0041 persists the update receipt and queued prompt in one transaction.
The owner lock serializes initial Chat creation across connections. Update
deduplication and outbound delivery remain scoped to the pairing that accepted
the message. The control worker sends the matching prompt's final answer and workspace
files to the original Telegram message. It commits the outbound claim before
I/O, retries confirmed rate limits and leaves interrupted sends uncertain.
Work clarification commands resume the Work task that asked the question.

Telegram chat replies and approved `send_message` content convert supported
Markdown text to rich HTML, including native tables. Generic Work notices use
escaped text. The committed assistant answer remains in its original format.

The agent creates requested deliverables in the originating session workspace
using authorized tools and writes them in the requested format. For Web and
Telegram alike, `final_response` commits the summary and optional `artifacts`,
up to four distinct workspace-relative paths. The response contains file
references. ACP projects them as file buttons that open the originating
workspace viewer, including isolated HTML preview. The viewer reads the current
file through the authenticated Sandbox route. Verification failures retain
completed file references and qualify the final answer as provisional.

New turns use execution v3 and a runtime-owned RuntimeFacts projection of the
committed request/corrections, exact tool receipts, selected outputs, unresolved
constraints and delivery states. No model-callable task bookkeeping, mandatory
plan gate or checklist reserve applies to v3. Legacy in-flight turns retain
their recorded semantics. See [the agreed design](improve-2026-12-09.md).

File selection is independent of planning. After successful file receipts, the
terminal schema requires an explicit artifacts selection; source-only reads use
[]. Existing-file requests read and select the existing file without regenerating
it. Missing selection enters bounded output repair. Explicit selections survive
repair; incidental reads and filename prose never implicitly publish files.
V3 committed artifacts carry SHA-256 versions from a complete Sandbox read after a successful file receipt.
Telegram revalidates uploaded bytes against these versions and fails before
provider I/O on change. Legacy and explicitly approved latest-at-dispatch sends
retain their existing semantics; immutable snapshot storage and version-aware
manual forwarding remain separate acceptance work.

Private Telegram admission marks the prompt for reply delivery. After claiming
the matching final answer, the delivery adapter resolves the same paths
through the configured session Sandbox and uploads the file bytes. Each path
must have a successful exact-path file read, write or edit in that turn, so a
reference alone cannot grant access to workspace contents. Missing, protected,
symlinked, oversized or incomplete files fail the entire delivery before
provider I/O. The worker rechecks owner access, source removal and claim state
before sending. Long summaries use a Unicode-safe caption plus a Markdown
summary in the same document group. Ordinary short replies use rich messages.
Reply delivery events record text state and the number/state of requested
deliverable documents separately; auxiliary summary documents are excluded.
Web labels text-only provider acceptance explicitly. A document-group response
settles all included parts together; provider acceptance is not device receipt.

An automatic reply uses the admitted original Telegram destination.
Separate or scheduled sends use `send_message.artifacts` with the same
workspace-relative paths and require exact owner approval. These sends read the
latest files at the approved paths at dispatch. A user can also review and
forward the final answer and its paths using Send to IM. The review discloses
that delivery uses the files at dispatch. A normal Web response has no external
send authority. Existing inline reports remain readable and forwardable from
their original committed source. `send_message.responsePromptId` is the
compatibility path for those reports.

The AI SDK adapter exposes the mandatory terminal schema through provider
function calling. Providers supporting forced choice use it. Anthropic and
Kimi Code use automatic choice with the same runtime validation. Terminal
output cannot be combined with executable tool calls. Ordinary text streams
incrementally. For v3 turns, provisional
model text stays out of the user-visible message until the file-backed final
response commits, so generated HTML or other document source is never mistaken
for an inline attachment. References appear only after the completed response
commits.
The Loop archives provisional terminal text and retains a bounded interrupted
or truncated input candidate for recovery. A replacement includes the full
summary and all completed file references. Recovery does not repeat file
writes or external sends. Request snapshots and token estimates include the
terminal schema, and routing retains the existing provider capability gate.

Terminal-output repair is a distinct Loop state projected from the current
prompt's `task/recovery` events. A missing or invalid `final_response` retains the
actual model draft in `response/candidate`, including ordinary prose when no
terminal call was returned. Validation feedback includes bounded schema codes
and field paths, without provider bodies or invalid field values. Ordinary
repair offers only the terminal schema and rejects executable calls before
dispatch. If a requested workspace deliverable has no successful current-turn
mutation receipt, repair may use only the existing task and workspace file
tools; it cannot repeat research, messaging or other effects. File references
are accepted only when an exact-path read, write or edit succeeded in the same
turn. Transport retries and output truncation retain this state; a fresh
steering instruction or subsequent verification recovery can return to
authorized work. Two durable repair attempts are allowed within the existing
task request/token/deadline limits. Exhaustion ends with an explicit generation
error; prose is never silently accepted as a structured result or converted
into an attachment.

Every answer is instructed to use the terminal contract, including partial
answers blocked by permissions. A requested file that cannot be created is
explained in `text` and names the registered denied tool in `requiredTools`;
uncreated paths are omitted. This permits the existing authenticated capability
choice without a file write or permission bypass. The worker retains the
unflattened conversation and Telegram policies alongside the enforced
intersection so runtime explanations identify the actual limiting layer.
Automatic incoming reply delivery remains separate from file-tool authorization.
Legacy generated channel policies allow internal `task` plan/evidence bookkeeping,
which executes no external commands and grants no access. Optional file tools
remain denied until enabled. Explicit conversation denials, including `task`,
still intersect normally; bookkeeping cannot bypass an effect or approval gate.

Deploy compatible event readers before writers. This change requires no
database migration or guest image update.

The Telegram integration settings let each paired owner opt in to public
web research. Migration 0042 persists the opt-in, and admission snapshots it
into the prompt policy. The worker enforces the current preference again. With only public search
enabled it offers API search, fetch and saved research reads. The configured
Web Research API retains its provider authorization and accounting. Migration 0043 adds an explicit per-channel allowlist for the same tools
listed in Account Tool settings. Public research and access to the configured
browser are separate grants. A Telegram prompt receives live Browser access
only when both its committed policy and the current pairing allow it. Existing
account and custom session restrictions remain authoritative. Telegram uses
ordinary effect approval for sending in personal Chat and Work. `send_message` inherits account and explicit conversation permissions; it has no separate unconditional Telegram denial. This setting applies independently of Work delivery.

The account Integrations screen lists supported channels and opens a separate
settings panel for each. Telegram groups channel tool permissions separately
from Work delivery preferences. New channel panels must describe their actual
capabilities and configuration path. WeChat exposes its administrator setup
status until an account connection flow exists. Disconnect is a connection
action with explicit confirmation, and removes the pairing without deleting
conversation history.

### 21.14 Messaging and permission continuity (2026-12-08)

[Implementation plan](improve-plan-2026-12-08.md). Migrations 0045–0046 separate incoming Telegram reply authority, manual forwarding and agent sending. New Telegram Chats use the ordinary conversation policy; incoming prompts snapshot the channel policy with an origin receipt. Current channel preferences restrict only those incoming-origin turns, including task continuations, while Web follows authenticated conversation policy. Existing explicit policies remain intact. The migration updates only defaults with matching system audit provenance and no explicit policy edit; ambiguous legacy restrictions remain restricted.

`final_response.requiredTools` can report up to four registered denied capabilities. The Loop commits a capability request and an incomplete outcome, without invoking a settings or approval tool. An authenticated owner can keep the denial or explicitly enable the tool at its blocking layer. A task scope cannot override an account denial. Migration 0046 adds monotonic account, conversation and Telegram permission revisions, advanced transactionally on relevant settings/ownership changes. Restoring old values cannot resurrect a revoked grant. Decisions compare current policy/account/channel revisions, expire after one day and reject cancelled, removed or superseded tasks. Enabling commits the decision and a queued continuation atomically. The worker derives the grant from that decision, rechecks current settings before calls, and retains the original root task budget/deadline and prior effects. Permission enablement never approves an external effect. There is no in-flight policy mutation or new capability rollout switch.

More → Send to IM reviews a committed user message or final response, its original uploads, workspace file references or legacy report, and an opted-in private destination. The server resolves the committed source and persists an idempotent manual intent. The explicit review-and-Send action supplies delivery authority. Source removal, closure, revoked ownership and destination rotation prevent pending effects. Up to four verified upload originals use the existing attachment catalog and byte verification. Workspace paths come from the committed answer and resolve through Sandbox at delivery. Unsupported content or destination capability fails explicitly. Approval for `send_message.responsePromptId` identifies the immutable legacy report and its source digest.

The shared outbox and control-worker senders retain distinct manual/agent provenance and the separate Telegram reply journal. A replacement event with authorized reply lineage creates a new reply intent for its original pairing; ordinary Web follow-ups gain no reply authority. Delivery records/events distinguish queued, awaiting approval, dispatching, provider accepted, failed, unknown and cancelled. Claims precede I/O; unknown effects never retry. Explicit recovery of confirmed failures is idempotent and uses existing content. Telegram preserves long summaries with the same claimed document-group send. Receiving ordinary inbound replies remains independent of the agent-message toggle.

ACP projects delivery and capability changes through the existing stream. Generation completion remains append-only and separate from current delivery state. A delivery-only partial outcome becomes complete in the task projection only when all bound intents are accepted; unrelated incomplete outcomes remain incomplete. Manual forwarding never changes the historical task outcome. Acceptance means provider acceptance, not device receipt. Credentials, raw recipients and document bytes stay out of status events and diagnostics.

Matching server, agent-worker, control-worker and Web readers/writers plus migrations 0045–0046 are required. Permission continuation is unavailable without the durable prompt dispatcher. See project progress and production checklist for validation and deployment gates; implementation does not establish live provider or physical-device acceptance.

### 21.15 Workspace revisions, scratch and immutable artifacts (2026-12-11)

The target and acceptance limits are specified in [Workspace, Revision and Artifact storage](improve-20261211-workspace.md). PostgreSQL migration `0049` introduces stable workspace identity, monotonic revision reservations, local/durable state, object references, artifact lineages/revisions and delivery pins. Historical session events remain append-only. Public APIs derive tenant/workspace identity from the authenticated immutable session binding; model/browser arguments cannot select storage roots or object keys.

LocalSandbox and RemoteSandbox execute the same fixed Node revision program through bounded argv. It scans the complete revisioned tree with descriptor-pinned no-follow traversal, fixed cache/VCS/private exclusions, byte/file/entry/depth limits, content-addressed objects and atomically published full manifests. Bash-created files and deletes are included. A commit is idempotent by operation ID and either publishes a complete revision or an explicit failure; incomplete directories are never restorable. Lock recovery verifies PID plus `/proc` start identity and fails closed on ambiguity. Objects are copied from mutable files, never hard-linked to them; restore preflights objects, aligns bytes/modes/extra paths and verifies the final tree. Legacy per-path editor snapshots remain compatibility history, not complete workspace revisions.

Migration `0050` binds each active execution to a session, prompt and attempt with a monotonic workspace fence. The append lock serializes `turn/finalizing` with new steering inputs. Pending supplements win before the checkpoint. After it the caller must submit a new request. The worker snapshots the accepted execution, records the response, publishes artifact versions and then appends a completed terminal event. New manifests authenticate the changes file by digest. Older manifests remain readable.

Migration `0051` adds `evicting` and `evicted`. Eviction hides the revision and retains object hashes across interrupted deletions. The reconciler rechecks retained references before retrying deletion, then discards the hashes and retains the operation identity to prevent effect replay.

Professional root turns run under a reentrant per-workspace execution lock shared across sessions. Completed, aborted and errored paths finalize once; deferred approval waits do not finalize. Recovery captures interrupted source-disk state before resumed work and queue-exhaustion handlers use the same finalizer. Human saves and revision restore take the same lock; restore waits for a durable safety revision before changing bytes. Agent-worker and inline-server reconcilers offload due revisions and run GC independently of optional scheduling. Offload retries immutable reads/uploads, never workspace effects. Retention protects the latest durable recovery point and collects catalog references before unreferenced bytes.

Each session receives an operator-owned scratch root outside its workspace through fixed `TRINITY_SCRATCH_DIR`; callers cannot override it. Adapter-owned oldest-first cleanup enforces the platform quota. Scratch is excluded structurally from manifests, viewer/archive/artifact paths. Firecracker uses a dedicated tmpfs and requires a rebuilt rootfs/fresh generation through existing maintenance gates.

`final_response`, explicit `send_message`, manual Send to IM and Telegram reply claims use immutable artifact revisions. Final candidates do not publish until the accepted response commits. Outbox/Telegram pins commit with the intent/claim; retries retain IDs and bytes, unknown sends never replay, and accepted/cancelled settlement releases delivery references without recalling provider copies. Artifact delete is a tombstone with platform retention; individual and lineage tombstones are independent. Normal views hide deleted entries, undelete cannot revive earlier independent deletions, and purged metadata returns an explicit user-deleted state. GC checks retained revision, artifact and delivery references before object deletion.

The BlobStore has local `single-node` and SigV4 S3/MinIO `shared` adapters. S3 credentials stay in server/worker/control-worker and never enter guests. Firecracker pre-dispatch materialization uses a raw authorized route only to avoid recursive hooks; it preserves dirty local state, materializes empty/clean old workspaces from the pinned durable manifest and never retries the original uncertain operation. Deploy migrations `0049`–`0051`, matching application readers/writers and the updated guest payload before enabling writers. Real S3/MinIO, replacement-VM, multi-session editor, Telegram and real-model acceptance remain separate release gates; deterministic fixtures do not establish production isolation or semantic correctness.
