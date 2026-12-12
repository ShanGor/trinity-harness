# Workspace、Revision 与 Artifact 存储设计

2026-12-11 评审草案。本文描述目标架构，不是分阶段的临时方案。评审通过后，各组件按最终形态落地；发布与验收证据记录在 project-progress.md 和 production-checklist.md。本文取代 approval-strategy.md “Files and commands” 中基于请求文本的授权推断，并扩展 improve-2026-12-09.md 的 artifact 版本绑定。

## 背景

最近一次 Telegram 会话中，Agent 先用 `write_file` 创建 `enterprise-agent-intent-contract-report.html`，30 秒后用 `edit_file` 修正其中一个链接，却被要求审批。原因是：`assessFileChange` 发现文件已存在，而模型自己起的文件名从未出现在用户原始请求里；`requestsWorkspaceChange` 也没有匹配上中文的“研究/生成报告”表述。同样的机制对“修改上一轮的 output”、“改一下”、“换成”等自然表述都会失效。

这套启发式在两个方向上都是错的：它打断 Agent 对自己刚创建文件的正当迭代，同时只要命中一个动词，就放行整个工作区内与此无关的局部修改。它的全量覆盖判断（`old_text === current.content`）可以轻易绕过，并且与 `workspace-write` 预设的文档语义（“工作区内写自由”）相矛盾。**基于请求文本的词法匹配无法建立语义级的文件修改授权，不能再作为安全边界。**

与此同时，现有存储模型混合了三种不同诉求。目前 workspace 是 host 共享盘或 Firecracker 每用户数据盘上的 POSIX 目录树；BlobStore 通过可替换的本地/S3 适配器存放附件、model-context 快照和证据。VM 数据盘虽然持久，但绑定单节点：跨主机迁移、快照恢复和空闲回收均未实现。

## 目标

- workspace 内部的 `write_file`、`edit_file` 和新增的 `delete_file` 都是普通授权操作。**用户不需要为可逆的 workspace 变更做审批。**
- 每个轮次边界都产生一个可恢复的 workspace revision。每个 workspace 保留最近 20 个（平台级可配），超出后淘汰最旧版本。
- 恢复始终可用，包括 VM 重建或替换之后；恢复操作本身也可撤销。
- 交付 artifact 是不可变的、有版本谱系的对象，保留策略独立于 workspace revision。用户可以查看历史、把某个 artifact 版本恢复到 workspace，并删除不满意的版本。
- VM 本地盘降级为“缓存 + 未提交工作区”。已提交的 workspace 状态通过对象存储获得可移植性，PostgreSQL 是元数据权威。
- 不引入新的执行依赖（尤其不引入 git 二进制），不在 Sandbox 固定脚本之外 spawn 原始子进程。本地与 Firecracker guest 共用同一实现模式。

## 非目标

- 不做分支、合并、分布式版本控制语义，也不做每次写入的同步远程持久化。
- 不让对象存储直接充当活文件系统（不使用 s3fs/FUSE workspace，不做每次写入的 S3 上传）。
- 不涵盖 scratch/构建缓存的持久化、浏览器 profile 重设计；除下文明确说明外，不改变破坏性 Bash 命令的既有审批策略。
- revision 存储不保证 Agent 工作的语义正确性，只提供可恢复性。

## 设计原则

1. 审批保护的是不可逆或对外部世界产生的后果，而不是可逆的 workspace 编辑。对 workspace 文件工具，用可恢复性取代打断。
2. 轮次进行期间，POSIX 执行语义留在本地存储。对象存储持久化的是轮次边界的快照和不可变 artifact 字节，永远不是活文件系统。
3. PostgreSQL 是 workspace 身份、revision 目录、artifact 谱系和投递 claim 的权威。本地 revision 数据和数据盘，对已提交状态而言都是可重建的缓存。
4. 无论一轮内发生多少次写入，一轮最多产生一个 workspace revision。已提交状态、未提交工作区和已交付 artifact 是三种不同的事实。
5. 模型参数永远不构成存储授权。revision 存储位于现有受保护的 `model-context/` 目录内；对象存储凭证留在控制面；模型只能看到 workspace 相对路径和经鉴权的引用。
6. 显式的会话/账号限制（`read-only`、`ask`、`denied`）、敏感文件门禁、`model-context` 保护和 workspace 边界 containment 仍然权威，并保持 fail-closed。

## 三类存储

| 类别 | 内容 | 访问语义 | 生命周期 | 权威位置 |
| --- | --- | --- | --- | --- |
| Scratch / 工作缓存 | clone、`node_modules`、构建缓存、临时渲染、中间产物 | 本地 POSIX、可执行、可加锁 | 可丢弃；会话/VM 回收时清理 | 仅 VM 临时存储 |
| Workspace | 项目文件、报告草稿、`uploads/` 可写副本、进行中的交付物 | 执行期间为本地 POSIX | 持久；每轮一个 revision；保留最近 20 个 | 未提交时在本地盘；已提交 revision 在对象存储 + PG 目录 |
| Artifact Store | 已发布/交付的文档及其版本，以及现有附件/证据/model-context blob | 不可变、内容寻址 | 独立于 workspace revision 保留策略；用户可删除 | 对象存储 + PG 元数据 |

artifact 是 workspace 状态在特定时刻的不可变投影，而不是可编辑工作的唯一副本。**否决“workspace 只存 artifact”**：那会破坏多轮编辑（“修改上一轮的 output”）、人工编辑器接续编辑和长期项目，并且仍然需要一块可写的 POSIX 工作区。

## Scratch / 工作缓存

- 在 VM 临时存储上为每个会话分配 workspace 之外的 scratch 根目录，通过固定环境变量（例如 `TRINITY_SCRATCH_DIR`）和工具指引暴露给工具。构建、依赖安装、clone 和中间渲染默认使用 scratch。
- scratch 通过实现上的构造被排除在 workspace manifest、revision、artifact 选择、workspace 查看器列表和打包下载之外，而不是依赖模型可编辑的 ignore 文件。
- scratch 有独立的平台级配额和确定性清理。丢失 scratch 绝不能丢失已提交 workspace 状态或已交付 artifact。

## Workspace Revision

### 身份与粒度

- 在 PostgreSQL 中引入 workspace 目录（catalog），为每个绑定的 workspace（个人、团队或自动分配的会话 workspace）分配稳定的 `workspaceId`。revision 属于 workspace 而不是 session，因为多个会话和人工编辑器可能共享同一 workspace。
- 每个 revision 记录：`workspaceId`、单调递增的 revision 序号、turn/prompt/session 来源（人工编辑或恢复产生的 revision 可为空）、时间戳、manifest hash、变更摘要、offload 状态和保留状态。
- 一轮内的所有写入——文件工具、二进制写入、删除和 Bash 子进程写入——在轮次结束前都是未提交的。completed、aborted、errored 的轮次都恰好 commit 一次。

### 本地表示

复用受保护的 `model-context/` 位置和固定脚本 Sandbox 模式（`workspaceDocumentScript` 的 fd 固定、`O_NOFOLLOW`、临时文件 + rename + fsync）。不向 host 或 guest 镜像引入 git 可执行文件。

```
model-context/workspace-revisions/
  objects/<sha256>                    # 内容寻址字节；本地各 revision 之间用硬链接共享
  turns/<seq>-<revisionId>/
    manifest.json                     # commit 时完整的 path -> {hash,size,mode} 映射
    changes.json                      # 相对父版本的新增/修改/删除 + 来源信息
```

- commit 通过固定 Node 脚本扫描 workspace。`mtime + size` 快速跳过未变文件，只有变化的条目重新计算 hash。这能捕获 Bash 子进程写入，而不是只包装 `writeFile`/`editFile`。
- 排除项（`model-context`、scratch、VCS/缓存/构建目录）写死在固定脚本中。模型无法通过修改 ignore 文件让文件脱离保护。
- 内容寻址 object 以硬链接挂入各 revision，因此删除最旧 revision 目录即可释放无引用字节，不需要引用计数或本地 GC。
- commit 由 per-workspace 锁串行化。中断的 commit 只留下明确标记的不完整目录，由恢复流程收尾或清除，绝不覆盖有效 revision。

### 持久化表示与 offload

- 同一套 manifest + 内容寻址格式直接映射到 BlobStore key，例如 `workspace-revisions/<workspaceId>/objects/<sha256>` 和 `workspace-revisions/<workspaceId>/<seq>/manifest.json`。使用 `putImmutable` 语义，不覆盖任何可变对象。
- commit 分两阶段：先写不可变 object 和 manifest，再在 catalog 锁下推进该 workspace 的 PG revision 指针。未完成的上传只是孤儿对象，由保守、有界的清理处理，永远不会成为可见 revision。
- offload 异步进行，不阻塞轮次完成。PG 明确记录 `local_committed` 与 `durable` 状态；持久化上传失败的 revision 必须如实报告为“远程不可恢复”，而不是被默认当作安全。有界重试由 worker 调度驱动，绝不通过重复 workspace 变更来实现。
- offload 使用已配置的 BlobStore 端口，不新增功能开关。使用本地文件系统 BlobStore 的部署保持单节点持久性语义；共享 S3/MinIO 提供跨节点可恢复性。这一部署属性必须在状态/诊断中可见。

### 保留策略

- 默认每个 workspace `WORKSPACE_REVISION_LIMIT=20`，**平台级统一配置，不提供账号级覆盖**。
- 淘汰在较新 revision 已 durable 之后，删除最旧已提交 revision 的记录及其远端 manifest/object；本地硬链接副本随 revision 目录一并删除。
- PG catalog 淘汰与对象删除的顺序必须保证：崩溃不会删除仍被最新保留 manifest 引用的字节。任何被保留 revision 或 artifact revision 引用的内容对象都不会被回收。
- artifact revision 不受此 20 个上限约束（见下文）。

### 完整性与配额

**不存在“partial revision”概念。** 每个已提交 revision 都是 revisioned workspace 范围的完整快照，恢复语义不允许“半个可恢复点”：

- revisioned 范围之外的只有明确定义的排除类别（scratch、缓存、构建产物、`model-context` 等），它们按设计就不属于 workspace 状态。
- 体积控制通过三条边界实现，而不是通过残缺的 revision：scratch 归类、平台级 workspace 配额、平台级存储上限。revision 数量上限（20）已经界定了单 workspace 的保留总量上界。
- 若 commit 因 I/O 错误或平台配额无法完成，该轮次记录为**明确失败的 revision 提交**并在状态中可见，之前的最近有效 revision 仍是唯一恢复依据；系统不提交、也不展示任何不完整快照。

### 崩溃与恢复语义

- 持久性粒度是轮次边界。轮次中未提交的写入只存在于来源数据盘。
- 轮次被中断时，恢复流程在新工作开始前，把恢复到的变更提交为一个 `interrupted` revision，保证恢复前状态仍可回滚。若来源数据盘不可用，则只能恢复到最后一个已提交 revision；这一限制必须显式呈现，不能隐藏。
- 替换/重建的 VM 会用 PG 最新已提交指针校验本地 manifest。一致则原地继续；否则从对象存储物化 workspace。本地未提交残留绝不被远程状态静默覆盖。

### 恢复

- `revision` 工具和人工 UI 支持 `list`、`show`（有界的逐文件变更/diff）和 `restore`。
- restore 先把当前 workspace 提交为一个安全 revision，再按目标 manifest 对齐目录树：多余路径删除、缺失路径创建、hash 不符的用内容对象替换。因此恢复本身也可撤销。
- restore 使用 per-workspace 锁，并对进行中的工具效果和人工编辑器版本做 fencing。编辑器的乐观版本校验必须能发现被恢复的字节，而不是覆盖它们。
- 用户发起的 restore 不需要模型审批。模型发起的 restore 必须指明确切 revision 和原因，走同一安全 revision 路径；它不能选择或上传任意远程内容。

## Artifact Revision 与投递

### 谱系与版本（全自动）

- 一个 artifact 谱系（lineage）代表 workspace 内一个逻辑交付物，以 workspace + 归一化 workspace 路径为键，展示元数据在选择时生成。路径重命名会开始新谱系；旧谱系保留到用户删除为止。
- 一个 artifact revision 是不可变的内容寻址字节，附带 hash、大小、MIME、来源路径、来源 workspace revision（如可得）、创建 session/turn 和时间戳。
- 新 artifact revision **只在发布检查点自动产生**：`final_response.artifacts`、`send_message.artifacts`、手动 Send to IM。**不提供、也不要求用户手动保存版本**；普通 workspace commit 已捕获每次编辑，不自动制造 artifact 版本噪音。
- 这扩展了 improve-2026-12-09.md 的版本绑定：每个投递意图都钉住一个确切的 artifact revision，包括目前仍使用“投递时最新字节”的显式 `send_message` 和手动转发。

### 投递语义

- Telegram、Web 及未来渠道都上传/读取被钉住的不可变 revision。之后的 workspace 编辑不会改变重试所发送的内容；重试保留原始 revision 和回复谱系。
- 被 Telegram 接收的文档此后也是 Telegram 自己的副本。Trinity 不召回、不修改、也不担保该远端副本。
- 进行中的 outbox/投递 claim 持有其钉住 revision 的引用。artifact 删除等待或显式结算这些 claim；绝不为了满足删除簿记而重复一次结果不确定的发送。

### 删除、保留与恢复删除

- 用户可以删除不满意的单个 artifact 版本或整个谱系。删除是经鉴权、可审计的操作，与删除可编辑的 workspace 文件相互独立。
- **删除采用软删除（tombstone）+ 平台级可配置保留期**：`ARTIFACT_DELETED_RETENTION` 默认 **7 天**，企业合规场景可配置为例如 7 年。删除后谱系立即从正常视图隐藏，字节在保留期内按引用检查结果保留；保留期内支持用户恢复删除（undelete），保留期到期后由 GC 物理删除。
- 引用检查覆盖：保留中的 workspace revision、进行中的投递、其他 artifact revision。被任何有效引用使用的字节都不会因删除谱系而被回收。
- 历史会话事件只保留有界元数据/hash；保留期过后再取回，返回明确的“已被用户删除”状态，而不是泛泛的 blob 缺失，也不重新生成内容。
- artifact 历史 UI 列出版本及其来源和投递状态，提供有界预览、把所选版本作为普通 revisioned 变更恢复进 workspace，以及删除/恢复删除；这些操作都不需要模型参与。

## 权限与工具变更

- 移除 `requestsWorkspaceChange` / `explicitlyRequestsFileChange` 的请求文本授权检查，以及默认 workspace-write 行为下针对已存在文件的覆盖审批。保留字面路径校验、containment、symlink/`..` 拒绝、`model-context` 拒绝和敏感文件门禁。
- 新增 `delete_file`，作为经 Sandbox 的有界 workspace 变更。它参与同一 revision 体系，不需要常规审批。
- 显式的 `read-only`/`ask`/`denied` 会话或账号策略仍然优先。Telegram 等渠道策略同步调整：启用 workspace 文件工具意味着授予可逆的 workspace 变更能力，而不是为每次编辑制造审批；live browser、对外发送、机密信息和破坏性 Bash 效果保留现有的“指名后果”审批。
- revision 工具只能通过自己的端口读取 revision 元数据/内容；通用 file/blob/HTTP 工具不能遍历 revision 存储或对象存储凭证。

## 契约、模块与数据

- `packages/contracts`：workspace catalog/revision DTO 与 `WorkspaceRevisionPort`；artifact 谱系/revision DTO 与 repository 端口扩展；Sandbox revision 固定脚本的请求/响应 schema；可判别联合事件，如 `workspace/revision_committed`、`workspace/revision_durable`、`workspace/revision_restored`、`artifact/revision_published`、`artifact/deleted`（有界、无机密 payload）。
- `packages/core`：LocalSandbox 与 RemoteSandbox 共用的固定 revision Node 脚本；扫描/diff、硬链接 object、加锁、原子发布与恢复实现；revision 与 artifact 工具；移除被取代的 file-assessment 授权启发式。
- `packages/db`：workspace catalog、revision catalog、artifact 谱系/revision 元数据的 migration，以及 artifact 软删除 tombstone/保留期字段。现有 session events 保持 append-only；历史 artifact/路径引用保持可回放。
- `apps/agent-worker`：通过 DI 组装 revision 服务，在所有终止轮次路径 commit，执行中断轮次恢复 commit 和有界 offload 重试。
- `apps/server` / control worker：经鉴权的 revision/artifact API、删除/恢复删除与 GC 调度、经现有 outbox claim 的投递钉版。guest 进程不获得 PG/对象存储凭证。
- Web：workspace revision 时间线/恢复、artifact 版本历史/删除/恢复删除，以及相关 scratch 与持久化状态展示。状态通过 ACP/事件投影传递，不新增私有 UI 协议。
- 实施时同步更新 design.md、approval-strategy.md 和 AGENTS.md；发布证据另行记录。

## 失败与一致性要求

| 情形 | 要求的行为 |
| --- | --- |
| 一轮内多次写入/删除后结束 | 恰好一个 revision；包含 Bash 写入在内的全部变更被完整捕获 |
| commit 前崩溃 | 恢复时从来源数据盘提交 interrupted revision；若盘已不可用，明确只恢复到最后已提交版本 |
| 本地 commit 后对象上传失败 | 轮次照常结束；revision 标记为非 durable；有界重试；不重复 workspace 变更 |
| 淘汰与 restore/投递竞争 | catalog/引用检查阻止删除被引用对象；restore 使用钉住的 manifest |
| 活跃工作期间 restore | per-workspace 锁与 generation fencing；进行中的效果不被静默覆盖 |
| Telegram 投递后 artifact 被编辑 | 已交付 revision 不变；新的发布产生新的 artifact revision |
| 有待投递时用户删除 artifact | claim 结算或显式失败；不自动重发不确定结果；Telegram 远端副本不受影响 |
| 保留期内误删 artifact | 用户可 undelete；到期后物理删除并如实返回已删除状态 |
| 全新/替换 VM | 从对象存储物化已提交状态；绝不静默丢弃本地未提交残留 |

## 安全、隐私与租户

revision 与 artifact 元数据按 tenant/user/workspace 隔离，每次读取、恢复、删除和恢复删除都重新鉴权。本地 revision 存储保持 `model-context` 保护；对象 key 不可猜测，绝不暴露为原始凭证或公开 URL。日志、指标和事件不包含文件内容、机密，也不包含超出现有有界约定的完整私有路径。浏览器/profile 存储与不可变 guest 镜像保持独立；revision offload 不削弱 guest 凭证隔离。

## 测试与验收

- 扫描/diff、硬链接淘汰、快照完整性（不存在部分快照）、保留顺序、artifact 谱系/版本钉版、软删除/undelete 与引用检查的单元测试。
- 确定性崩溃/撕裂写测试：扫描、对象上传、manifest 发布、PG 指针推进、restore 和淘汰过程中的中断；回放不得重复 commit 或重复变更。
- 多会话共享 workspace 加锁、人工编辑器版本冲突、恢复可撤销、scratch 排除（含 Bash 生成文件）的测试。
- 覆盖 artifact 编辑/删除/恢复删除、Telegram 确认与不确定结果、重试谱系的投递测试。
- 使用实际部署固定脚本的 LocalSandbox 与 Firecracker guest 验收，以及从对象存储物化到替换 VM 的验收。脚本化测试不构成生产隔离或真实模型任务质量的证明。

## 实施顺序（只落地最终形态组件）

1. workspace catalog + revision 契约 + 固定 Sandbox revision 脚本，含本地轮次末 commit 与崩溃恢复。
2. 全路径轮次生命周期集成（completed/aborted/error/interrupted）、revision 工具/UI restore、scratch 分离与平台配额。
3. 权限变更与 `delete_file`：在 revision 可用的同一发布中移除被取代的请求文本启发式；不得先移除保护再补可恢复性。
4. durable offload、PG revision 指针/offload 状态、保留/GC、替换 VM 物化。
5. artifact 谱系/revision 存储、所有发送路径的投递钉版、历史/恢复/删除/undelete UI 与带保留期的可审计 GC。
6. 文档更新与上述验收矩阵，含真实 guest 和渠道验证。

每一步都同时交付目标数据模型及对应读写方。不引入过渡性的逐写审批启发式、临时 revision 格式或一次性 artifact 拷贝方案。

## 已确认决策

- **Revision 保留数量**：平台级统一配置（默认 20），不做账号级覆盖。
- **快照完整性**：不引入 partial revision；revision 要么完整可恢复，要么明确提交失败。体积控制由 scratch 归类与平台配额承担。
- **Artifact 版本产生方式**：全自动，仅在发布检查点产生；用户无需手动保存版本，可手动删除不满意的版本。
- **已删除 artifact 字节保留**：软删除 + 平台级可配置保留期，默认 7 天，支持企业级长期保留（如 7 年）；保留期内可 undelete，到期物理删除。
