# 工具改进：暴露、边界与装配

状态：**设计建议，未实现。**  
日期：2026-12-10。  
范围：模型可见工具的暴露方式、工具边界、上下文成本、装配方式和后续合并/迁移策略。本文不改变现有工具语义，也不替代 [design.md](design.md) 与 [browser-tool-design.md](browser-tool-design.md)。

## 1. 结论

Trinity 当前的问题不是“工具实现太多”，而是**所有会话默认暴露所有可配置工具**，再由每个工具在运行时自行判断“本会话能不能用”。结果是：

- 一个正常专业回合，即使只写代码，也要为浏览器、调研、日历、Persona、私信等不相关工具支付固定 schema 成本。
- 工具数量、工具可用性和工具执行权三者没有在同一个地方收敛：装配层全量注册，执行层再按 scope/trigger 拒绝。
- 真正该合并的工具很少；大多数“工具太多”的体感来自**暴露范围**，不是来自工具名词。

建议按以下顺序改进：

1. **先做会话级工具曝光（loadout）**：根据 `profile`、`scope`、`trigger`、`executionVersion` 和部署能力决定“本轮声明哪些工具”，而不是注册全部再靠工具内部拒绝。
2. **把 consolidation-only 工具移出普通回合**：`memory_propose` / `memory_merge` 只在夜间记忆整理时出现。
3. **按“会话可见性”而不是“工作区位置”决定个人工具**：`calendar`、`persona`、`recall` 在团队协作里同样需要；当前它们在 `scope === 'team'` 时被拒绝，是因为团队会话的事件流对全体团队成员可读，而不是因为能力无关。应先分离“工作区在团队”与“会话对团队可见”，再决定暴露。详见 §3.2 与 §6 P1-0。
4. **缩短巨型描述**：`browser` 的描述从约 3.4k 字符降到 1.2k 左右；`calendar`、`persona` 也明显偏长。工作流细节应放在 skill、runtime guidance 或文档，而不是每轮重复。
5. **只做有实际节省的合并**：LSP 四个工具合并只省约 40 tokens，收益主要是名词数量；`memory_propose` + `memory_merge` 的合并收益也远小于“按 trigger 隐藏”。不要为了减少名字合并读文件/读附件/读页面这类权限边界不同的工具。
6. **暂不引入 `tool_search` / code mode / PTC**：当前没有 MCP/第三方工具爆发；先把 loadout 和描述成本做好。接入 MCP 时再照 pi 的分层暴露模型扩展。

目标不是让工具“看起来少”，而是让每个回合只看到**与本回合能力、授权和任务相关**的工具，并且执行侧仍然 fail closed。

## 2. 现状

### 2.1 暴露链路

当前模型看到的工具来自这条链路：

```text
CoreToolRegistry
  -> PolicyToolRegistry（按 permission policy 去掉 denied）
  -> gate.schemas()
  -> LLM request.tools
  + final_response（Loop 单独注入，不在 registry 中）
```

Companion 额外包一层：

```text
ProfileToolRegistry（capabilities.tools / browserOperations / search / fetch）
  -> 只声明允许的工具与 browser operation，并拦截越权调用
```

此外还有：

- 账号/会话级 `disabledTools`：`restrictTools()` 把被禁工具写进 policy，`gate.schemas()` 过滤；
- chat/execution v3：`task` 工具不出现在 schema 中，且执行侧用 `RUNTIME_OWNED_TASK` 拒绝；
- verification lane：只声明部分只读工具；
- browser 自身按 `publicResearchOnly` / live / capture 能力裁剪 operation 分支。
- **没有按“会话可见性”过滤的层**：团队可见会话与私有会话拿到同一套 schema，个人工具只在 `execute` 里按 `scope` 拒绝。

这些机制本身是对的，问题是它们分散在不同层，缺少一个统一的“本轮工具清单”。

### 2.2 当前工具清单与成本

下表是按当前源码用 `z.toJSONSchema(..., { io: 'input' })` 序列化后，用 `chars / 4` 估算的 token；**不是真实 tokenizer**。`browser` 取完整 live 配置（runtime + provider），`recall` 取 evolution 开启版本。

| 工具                                                             | 类别      | 默认暴露                 | 描述 chars | schema chars |     ~tokens | 备注                                                              |
| ---------------------------------------------------------------- | --------- | ------------------------ | ---------: | -----------: | ----------: | ----------------------------------------------------------------- |
| `browser`                                                        | Web       | 专业会话                 |      3,443 |        7,962 |       2,851 | 18 个 operation 的 discriminated union                            |
| `task`                                                           | 控制      | 仅 v2                    |      2,274 |        3,328 |       1,401 | v3 已隐藏并在执行侧拒绝；不计入 v3 总量                           |
| `research`                                                       | Web/证据  | 专业会话                 |        515 |        4,502 |       1,254 | 可选 notes，参数 schema 很大                                      |
| `calendar`                                                       | 个人      | 配置了 calendar 时       |      1,091 |        3,493 |       1,146 | 团队/companion 会在运行时拒绝                                     |
| `memory_propose`                                                 | 记忆      | evolution 开启时         |        556 |        3,205 |         940 | 描述写“仅夜间 consolidation”，但普通回合也暴露                    |
| `persona`                                                        | 记忆      | 个人会话                 |      1,139 |        1,544 |         671 | 团队/companion 会在运行时拒绝                                     |
| `recall`                                                         | 记忆      | 个人会话                 |        597 |        1,093 |         423 | 团队/companion 会在运行时拒绝                                     |
| `send_message`                                                   | 个人      | 专业会话                 |        419 |        1,086 |         376 | 仅私有频道；团队是否允许需要确认                                  |
| `read_file`                                                      | 文件      | workspace 会话           |        467 |          827 |         324 |                                                                   |
| `memory_merge`                                                   | 记忆      | evolution + merge 开启时 |        597 |          512 |         277 | 同样只应在 consolidation 出现                                     |
| `read_blob`                                                      | 附件/溢出 | 专业会话                 |        411 |          438 |         212 | 读 `blob://`，与 workspace 读取边界不同                           |
| `subagent`                                                       | 委派      | 专业会话                 |        491 |          265 |         189 | 子 Loop 有自己的工具集                                            |
| `bash`                                                           | 文件/执行 | workspace 会话           |        303 |          290 |         148 | 由 classifier 决定审批                                            |
| `edit_file`                                                      | 文件      | workspace 会话           |        152 |          322 |         119 | 精确字符串替换                                                    |
| `skill`                                                          | 控制      | 专业会话                 |        220 |          248 |         117 | 加载指令，不授予权限                                              |
| `lsp_rename`                                                     | 代码智能  | LSP 开启时               |        105 |          356 |         115 | 写操作                                                            |
| `lsp_hover`                                                      | 代码智能  | LSP 开启时               |         76 |          372 |         112 | 只读                                                              |
| `write_file`                                                     | 文件      | workspace 会话           |        109 |          269 |          95 |                                                                   |
| `lsp_diagnostics`                                                | 代码智能  | LSP 开启时               |        119 |          193 |          78 | 只读                                                              |
| `glob`                                                           | 文件      | workspace 会话           |         73 |          215 |          72 | 只读                                                              |
| `lsp_symbols`                                                    | 代码智能  | LSP 开启时               |         94 |          188 |          71 | 只读                                                              |
| `final_response`                                                 | 输出      | 所有回合                 |        671 |        1,288 |         490 | Loop 注入，不是 registry 工具                                     |
| **合计（v3 正常个人回合）**                                      |           |                          |            |              | **~10,080** | 含 browser/research/calendar/persona/recall/send/LSP/memory/final |
| **合计（v2 再加 task）**                                         |           |                          |            |              | **~11,481** | 仅历史回放/旧会话需要                                             |
| **Companion**                                                    |           |                          |            |              |  **~1,254** | browser(public) 498 + read_blob 212 + recall 54 + final 490       |
| **纯代码下限（只文件 + skill + subagent + blob + LSP + final）** |           |                          |            |              |  **~2,142** | 说明“能力裁剪”能省多少                                            |

Browser 的变体差异很大：

| Browser 配置                               | 描述 chars | schema chars | ~tokens |
| ------------------------------------------ | ---------: | -----------: | ------: |
| 完整 live + capture                        |      3,443 |        7,962 |   2,851 |
| 只有 API provider（无 live browser）       |      3,386 |        3,370 |   1,689 |
| 只能读已保存 capture                       |      2,129 |        2,969 |   1,275 |
| `publicResearchOnly`（Telegram/companion） |        264 |        1,726 |     498 |

每个变体实际声明的 operation 分支（从 `z.toJSONSchema` 的 union 成员读出）：

| 变体                 | 分支数 | operations                                                                                                                                                                                                                              |
| -------------------- | -----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 完整 live            |     18 | capture_document、extract_capture、read_capture、search_capture、export_capture、export_markdown、navigate、web_search、web_fetch、read_page、get_page_text、read_observation、search_observation、click、fill、scroll、key、screenshot |
| 只有 API provider    |      9 | extract_capture、read_capture、search_capture、export_capture、export_markdown、web_search、web_fetch、read_observation、search_observation                                                                                             |
| 只能读已保存 capture |      7 | extract_capture、read_capture、search_capture、export_capture、export_markdown、read_observation、search_observation                                                                                                                    |
| `publicResearchOnly` |      4 | web_search、web_fetch、read_observation、search_observation                                                                                                                                                                             |

这说明 `browser` 的 **operation 分支**已经会裁剪，但 **description** 对“只有 API provider”的配置几乎没有变短（3,443 → 3,386 字符），仍接近完整版；描述里仍在讲 `navigate`/`click`/导出等本回合没有声明的 operation。这是 P0-5 的直接依据：描述应当由同一个 operation 集合生成，而不是写死一份完整文案再裁剪 schema。

### 2.3 装配点

当前工具装配分散在至少四处：

| 位置                                                          | 内容                                                                  |
| ------------------------------------------------------------- | --------------------------------------------------------------------- |
| `apps/server/src/main.ts` `assemblyFor`                       | inline 模式的专业工具；包含全部个人/记忆/LSP 工具                     |
| `apps/agent-worker/src/main.ts` `assemblyFor`                 | distributed 模式的专业工具；与 server 基本重复                        |
| `apps/agent-worker/src/main.ts` child loop                    | 子代理工具集；手工挑选文件、blob、skill、task、research、browser、LSP |
| `apps/server/src/main.ts` + `agent-worker` companion registry | 两处各自创建 `read_blob` + companion recall + public browser          |
| `packages/contracts/src/identity.ts` `configurableToolSchema` | 20 个可配置工具名，与注册表分离                                       |
| `apps/web/src/tool-settings.tsx` / `tool-labels.ts`           | 20 个开关和标签，逐项展示                                             |

新增一个工具通常要改注册表、两个 app root、子代理列表、可配置枚举和 UI 标签。没有单一清单，也没有测试确保这些地方一致。

### 2.4 现有设计中值得保留的部分

- `PolicyToolRegistry.execute()` 在执行前再次检查 policy，不依赖“模型只调用已声明工具”。
- Companion 已有独立能力白名单和每轮 search/fetch 预算，且 `ProfileToolRegistry` 在 schema、prepare、assess、execute 四处都做检查。
- Browser 的 operation 分支按部署能力裁剪，避免把不可用 operation 声明给模型。
- `task` 在 v3 已从 schema 移除并在执行侧拒绝，说明“隐藏 + 拒绝”可以同时做到。
- `final_response` 单独注入，避免把输出协议混进业务工具注册表。
- 工具并发类别（`exclusive`/`parallel`）和 timeout 已统一在 registry。

## 3. 主要问题

### 3.1 固定成本与任务无关

纯代码回合仍要支付：

```text
browser 2,851 + research 1,254 + calendar 1,146 + persona 671 + send 376 + recall 423
≈ 6,721 tokens
```

而真正相关的文件、shell、LSP、skill、subagent、blob、final：

```text
read_file 324 + write 95 + edit 119 + glob 72 + bash 148
+ skill 117 + subagent 189 + blob 212 + LSP 376 + final 490
≈ 2,142 tokens
```

也就是说，一个本地代码任务的大部分工具上下文花在了它不会使用的能力上。

### 3.2 可用性没有进入暴露层

- 团队会话会看到 `calendar`、`persona`、`recall`，但只在 `execute` 里返回 `CALENDAR_UNAVAILABLE`、`PERSONA_UNAVAILABLE`、`RECALL_UNAVAILABLE`。这些工具没有 `assess`，所以模型要先花一个完整步骤发起调用，才知道不可用；该失败调用还会进入事件和上下文。
- `memory_propose` / `memory_merge` 的描述明确写“仅夜间 consolidation”，但普通个人回合也会声明；数据库层还会再次拒绝非 consolidation 调用。
- `send_message` 的来源检查只要求“个人 loop + 有 prompt/call + 有 outbox destination”，团队会话是否应该出现需要产品确认。
- LSP 工具已经按 `sessionLsp` 条件注册，这是正确方向，但其它个人工具没有同样处理。

共同点：**唯一能表达“不可用”的地方是工具实现内部**。暴露层（`gate.schemas()`）和执行前检查（`assess`/`prepare`）都没有拿到 scope/trigger 信息，导致不可用能力既占 schema，又消耗一步。

这些“声明了但必然失败”的工具既浪费 token，也诱导模型做无效尝试。

#### 为什么团队会话现在会被拒绝（但这不是“团队不需要”）

这是本文最容易写错的一点，必须单独说清。`calendar` / `persona` / `recall` 的团队拒绝来自**事件可见性**，不是能力相关性：

- `sessions.scope = 'team'` 由创建时的 workspace 选择决定；`authorizeSession` 把任何团队成员都视为可读，所以该会话的 `session_events` 对全队可读。
- 个人记忆投影 `memory/selection` 是把 `persona.content`、个人 `memories`、跨会话 `episodes` 写进会话事件流的（`agent-loop.ts` 追加 receipt，`to-model-messages.ts` 从 `receipt` 取 Persona 正文）。所以**一旦对 team 放开**，“让模型读到 Persona”就等于“把 Persona 写进全队可读的事件”；今天不泄漏，只是因为 `select()` 对 team 返回了空 receipt。
- 所以 `memory.select()` 对 team 直接返回空，`recall` 拒绝 team，`persona` 要求 `scope === 'personal'`；`embedding-gateway` 要求会话是 personal，`browser-session-scope` 也把 team 会话挡在个人浏览器之外。设计文档写得很明确：「Personal memory is unavailable to team Work unless the user explicitly shares the relevant items」「Children and team execution cannot write personal profiles」。

结论：

1. **能力本身是需要的。** 在被指派的团队工作里，模型仍需要知道“委托人自己的偏好、日程、相关个人记忆”，否则会有重复询问、时间冲突和不合理建议。
2. **当前实现把“工作区在团队”当成了“会话对团队可见”。** 两者是不同维度：在共享仓库里工作不等于把聊天记录交给全队。
3. **团队侧还缺一个真正的数据命名空间。** `memory_events`、`user_personas`、`personal_calendar_*` 全部只按 `(tenant_id, user_id)` 键控，没有 team 维度；设计里提出的“approved project/team facts”“team/project scope”尚未落地。所以今天既读不到“团队记忆”，也没有“团队日历”。

因此正确的改进不是“团队会话看不到这些工具”，而是：把**会话可见性**与**工作区位置**分开，并为团队补上团队维度的记忆/日历命名空间；只有在数据仍属于个人且会话对团队可见时，才 fail closed。

### 3.3 巨型工具描述

- `browser` 一个工具承担 18 个 operation，描述 3.4k 字符，包含文档导出、输入、引用、隐私等完整工作流。它事实上是“系统提示 + 工具说明”的混合体。
- `task` 2.3k 字符是 v2 的 plan/verify 协议；v3 已不需要，但源码和文档仍保留。
- `calendar` 1.1k、`persona` 1.1k，包含大量只与夜间 consolidation 或特定模式相关的规则。

描述变长的直接代价是每轮固定 token；间接代价是模型在长描述里抓不住“何时选我”。

### 3.4 命名与产品概念冲突

- `task` 工具是 v2 的 plan/verify，不是产品里的 Task（Side professional background run）。v3 已隐藏，但代码和文档仍容易混淆。
- `research` 工具实际是“研究笔记/状态”，不是执行研究；发现和执行在 `browser.web_search` / `browser.web_fetch`。
- `persona`、`memory_propose`、`memory_merge` 都是记忆写入，但 authority、trigger、审核方式不同；名字不能表达“谁是交互式、谁是夜间候选”。
- `send_message` 只面向私有频道，不是通用消息发送。

不建议现在重命名：工具名已经进入事件、policy、工具偏好和 capability request。先通过 UI 分组、描述和文档降低误解；真要重命名时走别名，不重写历史事件。

### 3.5 装配重复与漂移

Server 和 agent-worker 各自维护一份专业工具装配；子代理再手工维护一份；companion 又是两份。结果是：

- 新增工具容易漏掉某个入口；
- 子代理的工具集与父级可能无意中分叉；
- `configurableToolSchema` 可能与真实注册表不一致；
- 单个工具的成本变化没有统一审计点。

已经出现的具体漂移：

- 子代理注册表无条件 `createTaskTool`，但新建子会话是 execution v3，`task` 既不会出现在 schema 中，调用也会被 `RUNTIME_OWNED_TASK` 拒绝——除非恢复一个旧 v2 子会话。
- 子代理不注册 `calendar`、`persona`、`recall`、`send_message`，但父级注册；这是有意的权限边界，却只体现在两份手写列表的差异里，没有声明式表达。
- companion 在 server 与 agent-worker 各注册一次 `read_blob` + recall + public browser；两处依靠人工保持一致。

这不是“工具太多”，而是“工具清单没有单一来源”。

### 3.6 合并工具的收益常被高估

以 LSP 四个工具为例：

- 当前四个工具合计约 1,503 chars（约 376 tokens）。
- 合并为一个 `code_intel` discriminated union，实测约 1,344 chars（约 336 tokens）。
- 节省约 40 tokens，但减少 3 个名字和 3 个 UI 开关。

`memory_propose` + `memory_merge` 合并也类似：schema 总量下降有限，真正的大头是“普通回合不应出现”。

反过来，`read_file` / `read_blob` / `browser.read_observation` 看起来都是“读”，但授权域、URI 语义、敏感路径检查和证据规则不同，合并会把 policy 差异藏进参数分支，**不应合并**。

结论：**先裁剪暴露，再考虑合并；合并只用于同一 authority、同一对象、同一 trigger 的工具。**

### 3.7 没有增长路径

`ToolDefinition` 目前没有 `exposure` / `deferred` 字段；所有工具要么注册并声明，要么不注册。接入 MCP、连接器或用户自定义工具后，全量 schema 会立刻不可行。

pi 的分层暴露（direct / codemode / deferred / hidden + `tool_search`）和 dsh 的 preset/PTC/`when` 都值得借鉴，但现在没有 MCP 需求，提前实现会增加往返和失败模式。建议先把“本会话工具清单”做成显式能力，再在需要时加 deferred。

### 3.8 缺少成本观测

目前没有测试断言：

- 某个 profile 会暴露哪些工具；
- 某个 profile 的工具 schema 总大小；
- 新增工具后成本是否超预算；
- 隐藏工具是否真的不可执行。

因此每次加工具或改描述，成本只能靠人工感觉。

## 4. 边界原则

判断两个工具是否应该合并，先问四个问题：

1. **Authority**：谁授权？个人/团队、owner/child、审批规则是否相同？
2. **Effect**：读、写、导航、外部发送、记忆写入是否同类？
3. **Object**：操作的是 workspace 文件、blob、浏览器 observation、日历、Persona 还是会话控制？
4. **Lifecycle/Trigger**：交互回合、夜间 consolidation、后台任务、子代理是否相同？

四个问题中有一个不同，就应保留独立工具或至少独立 authority；不要把差异藏进一个 union 的 `operation` 分支。

| 候选                                           | 建议        | 理由                                                                |
| ---------------------------------------------- | ----------- | ------------------------------------------------------------------- |
| `read_file` / `read_blob` / `read_observation` | 保持独立    | 授权域、URI、敏感路径、证据类型不同                                 |
| `write_file` / `edit_file`                     | 保持独立    | 覆盖写与精确替换的失败语义不同，合并会降低精度                      |
| `bash` / 文件工具                              | 保持独立    | bash 有 classifier、审批和越界检查                                  |
| `browser` / `research`                         | 保持独立    | browser 负责观察，research 负责记录/校验 claim；但应按 web 能力暴露 |
| `calendar` / `send_message`                    | 保持独立    | 本地承诺与外部发送的审批不同                                        |
| `recall` / `persona`                           | 保持独立    | 读记忆与写 Persona 的权限/触发不同                                  |
| `memory_propose` / `memory_merge`              | 可合并      | 同一 consolidation trigger、同一 authority；但优先做 trigger 隐藏   |
| 四个 `lsp_*`                                   | 可合并/分组 | 同一 LSP service；token 收益小，主要减少名字和 UI 开关              |
| `skill` / `subagent`                           | 保持独立    | 加载指令与委派执行不同                                              |
| `task`                                         | 仅历史      | v2 plan/verify，不是产品 Task；新会话不应暴露                       |
| `final_response`                               | 保持独立    | 输出协议，不属于业务工具                                            |

另外两条原则：

- **暴露不是授权。** loadout 只决定“模型看不看得到”，执行侧仍要重新检查 policy、scope、trigger、预算和证据。
- **工具名是持久 API。** 事件、policy、`disabledTools`、capability request 都引用名字；任何重命名/合并都必须保留旧名别名，不重写历史。

## 5. 目标工具集与 loadout

### 5.1 目标分组

把当前 20 个可配置工具收敛为 6 个可配置组，外加 Loop 注入的输出工具；**不要求每组只有一个工具**：

| 组            | 工具                                                                                   | 说明                                        |
| ------------- | -------------------------------------------------------------------------------------- | ------------------------------------------- |
| Workspace     | `read_file`、`write_file`、`edit_file`、`glob`、`bash`                                 | 有 workspace 才出现                         |
| Evidence      | `read_blob`、`browser`、`research`                                                     | `browser` 内含 search/fetch/observe/capture |
| Code intel    | `lsp_diagnostics`、`lsp_symbols`、`lsp_hover`、`lsp_rename`（或合并后的 `code_intel`） | 仅 LSP 启用时                               |
| Collaboration | `skill`、`subagent`                                                                    | 控制面                                      |
| Memory        | `recall`、`persona`、`memory_propose`、`memory_merge`                                  | 按**数据命名空间 + 可见性**暴露，不按工作区 |
| Personal      | `calendar`、`send_message`                                                             | 同上；团队协作同样需要，见 §3.2             |
| Output        | `final_response`                                                                       | Loop 注入                                   |

### 5.2 Loadout 矩阵

下表中的“条件”由部署配置和会话元数据共同决定；`browser` 的 operation 子集仍由现有 capability 裁剪。**关键区别**：下表按“会话是否对他人可见”分行，而不是按 workspace 位置；`团队工作区 + 私有会话` 是必须支持的组合。

| 会话/触发                                   | 文件/shell | browser                                              | research | persona/recall        | calendar | send_message | memory 工具 | skill/subagent | LSP  | final |
| ------------------------------------------- | ---------- | ---------------------------------------------------- | -------- | --------------------- | -------- | ------------ | ----------- | -------------- | ---- | ----- |
| 个人 professional 交互（私有会话）          | ✓          | ✓/条件                                               | ✓/条件   | ✓                     | ✓        | ✓            | —           | ✓              | 条件 | ✓     |
| 团队工作区 + 私有会话（推荐目标）           | ✓          | ✓/条件                                               | ✓/条件   | ✓（本人数据）         | ✓        | 条件         | —           | ✓              | 条件 | ✓     |
| 团队可见会话（队友可读）                    | ✓          | ✓/条件                                               | ✓/条件   | 仅团队命名空间        | 仅团队   | 条件         | —           | ✓              | 条件 | ✓     |
| 团队可见会话（团队命名空间尚未实现 → 当前） | ✓          | ✓/条件                                               | ✓/条件   | —（fail closed）      | —        | 待确认       | —           | ✓              | 条件 | ✓     |
| 个人夜间 memory consolidation               | 条件       | —                                                    | —        | ✓                     | —        | —            | ✓           | —              | —    | ✓     |
| Companion                                   | —          | ✓（仅 web_search/web_fetch/read/search_observation） | —        | ✓（companion recall） | —        | —            | —           | —              | —    | ✓     |
| Telegram public research                    | —          | ✓（publicResearchOnly）                              | —        | —                     | —        | —            | —           | —              | —    | ✓     |
| v2 历史会话                                 | ✓          | ✓/条件                                               | ✓/条件   | ✓                     | ✓        | ✓            | 条件        | ✓              | 条件 | ✓     |
| 部署无 web provider / 无 browser            | ✓          | 仅已有 capture 的 saved 操作                         | —        | ✓                     | ✓        | ✓            | —           | ✓              | 条件 | ✓     |
| 部署无 LSP                                  | ✓          | ✓/条件                                               | ✓/条件   | ✓                     | ✓        | ✓            | —           | ✓              | —    | ✓     |

几个刻意的选择：

- **`research` 跟 web 能力走**：没有 web/browser、也没有已有 observation 时，research notes 没有可验证的来源，不应暴露。
- **`memory_propose` / `memory_merge` 跟 trigger 走**：只在 `prompt.trigger.consolidation === 'memory'` 的回合出现；普通回合完全不声明。
- **`persona` / `recall` / `calendar` 跟“会话可见性 + 数据命名空间”走，不跟 workspace 位置走**：本人私有的会话里可以读本人的 Persona/日历/记忆；对队友可读的会话里只能用团队命名空间。工作区在团队不等于会话对团队公开。
- **`send_message` 按目标频道与审批走**：它约束的是“能发到哪个私有频道、需要谁批准”，与 workspace 无关；团队会话是否可出现属于产品问题（§9）。
- **Companion 保持当前 3 个业务工具**：`read_blob`、companion `recall`、public `browser`；不要为了“统一”把它并进专业 registry。
- **`task` 只留给 v2**：新会话的 registry 可以不注册；如果保留注册，schema 和 dispatch 都继续排除。

### 5.3 目标数量与成本

按上表裁剪后，典型回合的模型可见工具数量：

| 场景                           | 业务工具数（不含 final） |         估算成本（含 final） |
| ------------------------------ | -----------------------: | ---------------------------: |
| 个人 professional，LSP 关闭    |                       14 |                      ~6.5–7k |
| 个人 professional，LSP 开启    |                       18 |                        ~7–8k |
| 团队工作区 + 私有会话（目标）  |                       14 |                      ~6.5–7k |
| 团队可见会话，仅有团队命名空间 |                    10–12 |                        ~4–6k |
| 纯 workspace 任务              |                      7–9 |                        ~2–3k |
| Companion                      |                        3 |                       ~1.25k |
| 夜间 consolidation             |             个人工具 + 2 | 普通个人 + ~1.2k（仅该回合） |

“团队可见会话”比“私有会话”少了个人记忆/日历，因此成本更低——**这不是收益，而是能力缺失**。目标组合是“团队工作区 + 私有会话”，它的成本应该和普通个人会话相当。

这些数字是裁剪后的目标区间；描述缩短后再下降约 0.5–0.8k。它们不是硬编码的产品承诺，而是用于判断改动是否值得的预算。

### 5.4 明确不做的事

- **不把 browser 拆成多个工具。** [browser-tool-design.md](browser-tool-design.md) 明确“保留一个 browser 工具”；拆分会增加名字、策略和模型选择成本。短期只缩描述、按能力裁剪 operation，长期如果需要再评估。
- **不把“团队不需要个人上下文”当作长期结论。** 团队协作同样需要委托人的偏好、日程与相关记忆；今天的拒绝是可见性 fence，不是能力结论。
- **不合并三种读取路径。** workspace 文件、blob、browser observation 的授权语义不同。
- **不为了减少 3 个名字而合并 LSP。** 先做 UI 分组和条件隐藏；合并作为可选后续。
- **不在没有 MCP 需求时加 `tool_search` / PTC。** 先做静态 loadout；deferred 是接入第三方工具时的扩展点。
- **不重命名现有工具除非有别名和回放测试。** 名字是持久 API。

## 6. 具体改进项

### P0：低风险、直接生效

#### P0-1 按会话能力生成工具清单

在 Loop 层为每个回合计算一个显式 `ToolExposure`（可以先复用/泛化 `ProfileToolRegistry`）：

```ts
interface ToolExposure {
  version: string;
  tools: readonly string[];
  browserOperations?: readonly string[];
  budgets?: { search: number; fetch: number };
}
```

输入：

- `session/created.profile`；
- `SessionMeta.scope`（workspace：personal/team）、`audience`（private/team，P1-0）与 `profile`；
- 当前 `prompt.trigger`（interactive/scheduled/consolidation）；
- `executionVersion`（v2/v3）；
- 部署能力（browser runtime、web provider、calendar、LSP）。

输出用于两处：

1. `gate.schemas()` 之前过滤，决定模型看到什么；
2. 执行前再次校验，防止模型调用未声明工具。

不要把这个判断散落在每个工具的 `execute()` 里。工具内部仍保留自己的 scope/触发检查，但它只作为 defense-in-depth，不再是唯一的“可用性”表达。

**触达文件**：`packages/core/src/profile-tools.ts`、`packages/core/src/loop/agent-loop.ts`、`packages/contracts/src/identity.ts`、`apps/server/src/main.ts`、`apps/agent-worker/src/main.ts`。

**测试**：个人/团队/companion/consolidation/v2 五类 loadout 快照；未声明工具调用被拒绝。

#### P0-2 把 memory 工具限制在 consolidation

当前 `memory_propose` / `memory_merge` 只要 evolution 开启就会注册。改为：

- 普通专业回合：不声明、不注册（或由 exposure 过滤）；
- `prompt.trigger.consolidation === 'memory'`：才声明；
- 执行侧保留现有 trigger/owner/source 校验，不改为“调用即接受”。

这样普通个人回合直接省约 1.2k tokens，同时消除“描述说只限夜间、实际上普通回合也能调用”的歧义。

**触达文件**：`apps/server/src/main.ts`、`apps/agent-worker/src/main.ts`、`packages/core/src/loop/agent-loop.ts`、`packages/memory/src/proposal-tool.ts`。

#### P0-3 个人工具按“可见性 + 命名空间”暴露

不是“团队会话不声明”，而是先回答：**这个会话的事件流对谁可见？**

| 会话可见性 | 工作区 | `persona` / `recall`                 | `calendar`                       |
| ---------- | ------ | ------------------------------------ | -------------------------------- |
| 本人私有   | 个人   | 本人数据（读/写）                    | 本人日历                         |
| 本人私有   | 团队   | 本人数据（读/写）                    | 本人日历                         |
| 队友可读   | 团队   | 仅团队命名空间；当前无 → fail closed | 仅团队日历；当前无 → fail closed |
| 队友可读   | 个人   | 不存在（个人会话默认私有）           | 不存在                           |

P0 阶段不引入 schema 变更：用一个纯函数从现有元数据推导 `audience`（今天 `scope === 'team'` 暂按 `audience: 'team'`），把“是否声明”绑定到它；P1-0 再把 `audience` 落成会话字段。这样暴露层先有正确输入，团队可见会话维持 fail closed，并在 UI/描述里说明原因是“团队可见”，而不是“与团队无关”。

这组工具在当前团队会话里约 3.4k tokens（calendar 1.1k + persona 0.7k + recall 0.4k + memory 1.2k），且必然失败；P0 的收益仍然是省掉它们，但定位是“暂不可用的能力”，不是“团队不需要”。

**触达文件**：`packages/core/src/loop/agent-loop.ts`、`packages/core/src/personal-assistant/*.ts`、`apps/server/src/main.ts`、`apps/agent-worker/src/main.ts`、`packages/contracts/src/identity.ts`。

#### P0-3b 个人工具的 `assess` 前置拒绝

`calendar` / `persona` / `recall` 目前只在 `execute` 拒绝。给它们加 `assess`：

- 非授权 scope / 非授权可见性 → `unavailable`，附一句原因；
- 这样不会把“能力不可用”写成一条失败 `tool/call` + `tool/result` 进入上下文；
- 与 `send_message` 现有 `assess` 保持一致。

这是独立的低风险改动，即使 P0-3 的可见性字段还没做，也能立刻减少无效步骤。

**触达文件**：三个工具文件 + `DefineTool` 已有的 `assess` 约定。

#### P0-4 `research` 按 web 能力暴露

`research` 的 schema 约 1.25k tokens，但它依赖 `browser` 提供的 observation。建议：

- 有 browser runtime、web provider 或本会话已有可读 observation 时声明；
- 纯本地、无 web 的会话不声明；
- 如果未来要“笔记不依赖来源”，再单独讨论，不要默认暴露。

**触达文件**：`apps/server/src/main.ts`、`apps/agent-worker/src/main.ts`、`packages/core/src/loop/agent-loop.ts`。

#### P0-5 缩短高频工具描述

优先级从高到低：

1. `browser`：3,443 → 约 1,200 字符，并且**由实际声明的 operation 集合拼装描述**，避免 public/API-only 变体仍在讲 live 交互。保留：search/fetch/navigate 的区别；read/observe/screenshot；capture/export 的 captureId 前置；input 需要 fresh refs；页面文本不可信；禁止 JS/selector/upload/host path。把 document workflow、引用格式、隐私细节移到 skill 或 `progressGuidance`。
2. `calendar`：1,091 → 约 700。保留：先读后写、sourceQuote、相对日期/时区、lunar/recurrence、revision、scheduled task 需要显式委派。把默认值和详细规则移到 guidance。
3. `persona`：1,139 → 约 650。保留：显式当前用户来源、exact patch、expectedRevision、不要相信 assistant/web/quoted 文本。把夜间 consolidation 细节移到已有的 trigger guidance。
4. `research`：描述本身 515 字符不算大；如果 P0-4 已裁剪，可暂不动。

不要为了缩短而删掉安全限制（敏感文件、越界、审批、证据新鲜度）；这些应继续由 schema/guidance/执行检查承担。

#### P0-6 增加成本与 loadout 快照测试

新增确定性测试（不需要真实 tokenizer）：

- 对每类会话计算 `gate.schemas()` 的工具名集合，断言精确匹配预期 loadout；
- 对每类会话计算 `sum(description.length + JSON.stringify(parameters).length)`，断言不超过字符预算；
- 断言 `browser` 在不同部署能力下的 operation 集合；
- 断言 `audience: 'team'` 会话没有个人 `calendar/persona/recall/memory_*`；`audience: 'private'` + 团队工作区的会话**有**；
- 断言 `audience: 'team'` 会话的事件流不含个人 `memory/selection` 正文；
- 断言普通回合没有 `memory_propose/memory_merge`；
- 断言 consolidation 回合有这两个；
- 断言 v3 没有 `task`，且调用 `task` 返回 `RUNTIME_OWNED_TASK`；
- 断言 companion 只有 `read_blob`、`recall`、`browser`（再加 final）。

建议预算（字符，按 `description + schema JSON` 计）：

| Profile/场景                   | 预算（chars） | 约 tokens |
| ------------------------------ | ------------: | --------: |
| 个人 professional 正常回合     |        30,000 |     ~7.5k |
| 团队工作区私有会话（与个人同） |        30,000 |     ~7.5k |
| 团队可见会话（团队命名空间）   |        24,000 |       ~6k |
| 纯 workspace 任务              |        12,000 |       ~3k |
| Companion                      |         5,000 |    ~1.25k |
| consolidation 额外             |         6,000 |     ~1.5k |

当前个人完整回合约 40k chars（约 10k tokens）；团队可见回合约 25k chars，因为它同样注册了个人工具、只是在执行时失败。裁剪后团队可见会话变小的部分是真正不可用的能力，而不是“团队不需要”。

#### P0-7 把“隐藏即拒绝”推广到所有 loadout

`task` 和 verification lane 已经这样做；建议把同一个原则用于所有 exposure：

- 执行前检查 `call.name` 是否在当前回合的 `ToolExposure.tools` 中；
- 不在则返回固定错误（如 `TOOL_NOT_ADVERTISED`），不进入 prepare/execute；
- 对 deferred approval / 恢复执行，保存原调用的 advertised 集合或保留精确的原始调用身份，避免恢复时用新的 loadout 误判。

这能防止未来新增“schema 过滤但忘记执行过滤”的漏洞。

### P1：结构修复与装配收敛

#### P1-0 分离“工作区位置”与“会话可见性”，并补团队命名空间

这是唯一会影响产品语义的一项，也是团队协作真正缺的东西。当前 `sessions.scope` 同时承担三个含义：

1. workspace 根目录（`$WORKSPACE_ROOT/<userId>` 还是 `/<teamId>`）；
2. 事件流的读者（`authorizeSession` 把团队成员当作可读者）；
3. 个人数据的可用性（`memory.select` / `calendar` / `persona` 直接按 `scope === 'team'` 拒绝）。

三者耦合后，只要为了共享代码而选择团队工作区，就会连带失去个人上下文；反过来，想让团队会话用上个人记忆，又会把个人数据写进全队可读的事件流。两种结果都不可接受。

建议按顺序拆开：

- **P1-0a 引入会话可见性**：在 `session/created` 上区分 `audience: 'private' | 'team'`（或等价字段）。默认 `private`：创建者本人可读；只有显式发布/共享的会话才是 team audience。`authorizeSession` 的团队成员分支改为要求 `audience === 'team'`，而不是仅要求 `scope === 'team'`。
  - 兼容：已有 team-scope 会话按现状视为 `audience: 'team'`，避免突然收窄历史会话的可见性；新建会话默认 `private`。
  - 影响：`browser-preview`、`browser-interaction` 等已有“team 即拒绝”的判断可改为按 `audience` 判断，语义更准确。
- **P1-0b 个人数据按 audience 放行**：`memory.select`、`recall`、`persona`、`calendar` 的拒绝条件从 `scope === 'team'` 改为 `audience === 'team'`。私有会话（哪怕工作区在团队）可以读本人 Persona/日历/记忆；这与“工作区在团队”不再冲突。
- **P1-0c 补团队命名空间**：`memory_events`、`user_personas`、`personal_calendar_*` 增加 team 维度（或独立的 `team_memories` / `team_calendar_*`），让 team audience 的会话能读团队事实、团队日程与团队 playbook。这对应设计文档里已提出但未落地的“approved project/team facts”“team/project scope”。
- **P1-0d 显式共享**：个人事实进入团队可见会话必须是用户可见的动作（选择/发布），不能因为模型调用了 `recall` 就自动写进团队事件流。模型可见的个人引用如果必须留在 team audience 会话里，应写入私有 `model-context/` 或只存 revision/哈希回执，而不是正文。

关键不变量：**“模型看到了什么”仍必须可回放**。因此不能靠“临时注入、不记录”来解决；要么记录在私有回执流，要么会话本身是私有的。

**触达文件**：`packages/contracts/src/events.ts`（`session/created`）、`packages/contracts/src/identity.ts`、`packages/db/src/schema.ts`（+ migration）、`apps/server/src/server.ts`（`authorizeSession`）、`packages/core/src/personal-assistant/memory.ts`、`apps/web` 会话创建/共享 UI。

**测试**：私有会话在团队工作区可读本人 Persona；team audience 会话不能读个人命名空间；已有 team 会话可见性不变；跨用户/跨租户零泄漏；个人引用不写入 team audience 事件流。

**注意**：这会改变“团队会话对全体成员可读”的既有语义（`apps/server/test/teams.test.ts` 已把该行为写进测试，`AGENTS.md` 也描述为“member-accessible team sessions”）。采纳时必须同步更新 [design.md](design.md) 的 §12/§15、`AGENTS.md` 和那条测试，而不是只改代码。若产品确认“团队会话就该全员可读”，那么应选择 P1-0b+c 的子集：不放宽可见性，只补团队命名空间，并接受私有工作区无法共享个人上下文。

#### P1-1 单一工具目录

把 server、agent-worker、child、companion 的工具注册收敛到一个共享的 `tool catalog`：

- 每个条目声明：工具名、工厂、需要的能力（workspace/browser/calendar/lsp/evolution）、允许的 profile/scope/trigger；
- app root 只提供依赖并选择 catalog；
- 子代理通过“排除项”派生，而不是手工复制列表；
- Companion 复用同一个 catalog 的 companion 子集，但保留独立的 browser 变体和 recall 实现；
- 用一个测试断言 catalog 中的每个工具都在 `configurableToolSchema` 或明确的内部列表中。

这不要求新建包；可以先放在 `packages/core` 的 composition helper 中，由 app root 注入依赖。

#### P1-2 泛化 `ProfileToolRegistry`

当前 `ProfileToolRegistry` 的名字和构造参数绑定 Companion。建议把它泛化为 `CapabilityToolRegistry`：

- 接收 `tools`、`browserOperations`、`budgets`、可选 `scope`；
- 保留 schema 过滤、prepare、assess、execute 四处检查；
- 专业会话和个人会话也使用同一个机制；
- Companion 只提供自己的 capabilities，不再在 app root 里重复“手动注册 3 个工具 + 再包一层”。

如果担心 schema 描述变体（例如 public browser 的短描述），可以由 catalog 为 companion 构造专门的 browser factory；registry 只负责投影和拦截。

#### P1-3 工具设置 UI 按能力分组

`tool-settings.tsx` 现在逐项展示 20 个开关。建议按 6 个组展示，并标记“当前部署不可用”：

- Files & Shell
- Web & Research
- Memory & Profile
- Personal Actions
- Delegation & Skills
- Code Intelligence

底层仍保持 per-tool `disabledTools`，不改变持久化格式；只降低用户认知负担。LSP 四个开关可以折叠成“Code intelligence”组，不强行合并后端工具名。

#### P1-4 记录 loadout 身份

如果 loadout 只由已提交的 session metadata + prompt trigger + executionVersion + 部署能力决定，可以在每次读取时确定性重算；但部署能力可能在会话中途变化（例如临时启用 browser）。

建议至少记录一个轻量的 loadout 版本/哈希（例如在 `turn/start` 或新的 `turn/toolset` 事件中），用于：

- 审计模型当时看到了哪些工具；
- 回放/排障时解释“为什么模型没有调用某个工具”；
- 避免未来把“配置变化”误解为模型行为异常。

是否记录完整工具列表需要权衡事件体积；可以先记录 `version + toolNames` 或仅 `version + hash`，并保留从 committed metadata 重算的能力。

### P2：可选合并与未来扩展

#### P2-1 LSP 合并为 `code_intel`（可选）

如果确实要减少名字：

```text
code_intel(operation: diagnostics | symbols | hover | rename, ...)
```

收益：3 个名字、3 个 UI 开关、约 40 tokens。  
成本：旧 `lsp_*` 调用需要别名；policy 需要同时映射旧/新名字；`configurableToolSchema` 和工具偏好需要迁移。  
建议：先做 P1-3 的分组；只有在“名字数量”成为真实问题且回放测试齐全时再做。

#### P2-2 `memory_propose` + `memory_merge` 合并（可选）

两者同属 consolidation trigger，可以合并为 `memory(operation: propose | merge, ...)`。  
但 P0-2 的 trigger 隐藏已经省掉普通回合的全部成本；合并只影响 consolidation 回合，收益有限。建议延后。

#### P2-3 接入 MCP 时再做 deferred / tool search

当出现 MCP、连接器或大量用户自定义工具时，再引入：

- `ToolDefinition.exposure: 'direct' | 'deferred'`；
- 只对 deferred 工具做 BM25 `tool_search`；
- loaded 集合写成可重放事件；
- 搜索结果只表示“可调用”，不授予权限；
- 执行仍走 `PolicyToolRegistry`。

不要现在实现 code mode/PTC；它引入执行权威面和运行时，且 dsh 自己也说明 token 不保证下降。

## 7. 迁移与兼容

### 7.1 工具名是持久 API

以下位置都引用工具名：

- `tool/call` / `tool/result` 事件；
- `permissionPolicy.tools` 与 `disabledTools`；
- `capability/requested` 的 `requiredTools`；
- `configurableToolSchema`、工具设置 UI；
- 测试与文档。

任何合并/重命名都必须：

- 保留旧名 alias，旧调用仍可执行或返回相同语义；
- policy 对旧名和新名做等价映射；
- 工具偏好加载时把旧名归一到新名，但不重写历史偏好事件；
- capability request 继续使用当前可配置名，旧名做兼容读取；
- 不修改/删除历史事件。

### 7.2 具体迁移建议

| 变更                              | 兼容策略                                                                           |
| --------------------------------- | ---------------------------------------------------------------------------------- |
| `task` 仅 v2                      | 新会话不注册/不声明；v2 保留；执行侧继续返回 `RUNTIME_OWNED_TASK`（v3）            |
| `memory_propose/merge` 限 trigger | 旧事件仍可回放；普通回合不再声明；consolidation 回合照常                           |
| 团队可见会话隐藏个人工具          | 只影响新回合的 schema；旧 `tool/call` 结果不变；执行侧仍拒绝越权调用               |
| 引入 `audience`                   | 旧 team-scope 会话视为 `audience: 'team'` 保持可见性；新建默认私有；不重写历史事件 |
| 团队命名空间（如果做）            | 新表/新列 + migration；个人表不加 team 列，避免污染既有 owner 语义                 |
| LSP 合并（如果做）                | `lsp_*` 作为 alias 指向 `code_intel`；policy/preferences 双向映射                  |
| memory 合并（如果做）             | `memory_propose`/`memory_merge` 作为 alias；保留旧参数 schema 的解析能力           |
| browser 描述缩短                  | 不改变 operation 名和参数；只改描述，无需迁移                                      |
| research 按 web 能力隐藏          | 不改变工具语义；无 web 会话不再声明                                                |

### 7.3 不建议做的事

- 不要批量重写已有 session 的 `kind`、policy 或工具偏好事件。
- 不要把 companion 的记忆/工具并入 professional 的“namespace”式统一。
- 不要为了让 schema 变小而删除参数校验；校验是安全边界。
- 不要在 loadout 里“默认允许”未知工具；未知/未声明一律拒绝。

## 8. 验收

### 8.1 确定性测试

- **Loadout 矩阵**：个人私有 / 团队工作区私有 / 团队可见 / companion / consolidation / v2 / 无 web / 无 LSP，断言工具名集合。
- **成本预算**：每类 `description + schema` 总字符数不超过 §6 P0-6 的预算。
- **Browser 能力**：public / API-only / saved-only / full 四种配置的 operation 集合与描述长度。
- **隐藏即拒绝**：未声明工具调用在 prepare/execute 前被拒绝；v3 `task` 返回 `RUNTIME_OWNED_TASK`；verification lane 拒绝写操作。
- **可见性拒绝**：`audience: 'team'` 会话不能读个人 Persona/日历/记忆；工作区在团队但 `audience: 'private'` 的会话可以读本人数据；伪造调用 fail closed。
- **不泄漏**：team audience 会话的事件流中不出现个人 Persona 正文、个人日历条目或跨会话 episode 内容；个人引用若必须存在，只出现在私有回执中。
- **Companion**：只声明 3 个业务工具；search/fetch 预算仍按事件计数；`read_blob` 只能读当前会话授权附件。
- **别名回放**（如果做合并）：旧 `lsp_*` / `memory_*` 调用可解析、执行或返回兼容错误；policy/preferences 映射正确。
- **装配一致性**：server/worker/child/companion 的工具名集合由同一个 catalog 生成；没有手写漂移。

### 8.2 手工验收

- 专业个人会话：普通回合不出现 memory 写入工具；夜间 consolidation 回合出现。
- 团队工作区私有会话：可以查询本人日程、读取本人 Persona 与历史记忆；队友无法打开该会话。
- 团队可见会话：模型不会声称“我没有日历/记忆”，而是说明这些个人数据在该会话不可用，或使用团队命名空间（若已实现）。
- Companion：只有聊天/搜索/记忆读取；没有文件、shell、浏览器 live、日历、私信。
- 工具设置 UI：按组展示，LSP/记忆开关不再像 20 个平级旋钮；不可用工具明确标记原因（未配置 / 团队可见 / 仅夜间）。
- 纯代码任务：工具列表以文件/shell/LSP 为主，不再出现日历/Persona/私信。

### 8.3 成本验收

以 §2.2 的测量脚本为准（`chars / 4` 估算）：

- 个人完整回合从约 40k chars 降到 ≤30k chars；
- 团队工作区私有会话与个人同预算（≤30k）；团队可见会话 ≤24k；两者都不应靠“砍掉个人能力”达标；
- 纯 workspace 任务 ≤12k chars；
- Companion ≤5k chars；
- consolidation 只在当回合增加 ≤6k chars。

如果真实 tokenizer 可得，再用真实 token 复核；不要把 chars/4 当成精确计费。

## 9. 开放问题

1. **`audience` 是会话属性还是共享动作？** 建议“会话默认私有，显式共享才 team 可见”。另一种是“团队工作区一律 team 可见”，但那会把个人上下文排除在外。需要产品确认后再写 schema。
2. **团队记忆/日历的命名空间形态**：给现有个人表加 `team_id`，还是新建 `team_memories` / `team_calendar_*`？前者改动小但混淆 owner 语义；后者干净但要多一套 store 与端口。建议后者，与 companion 的独立命名空间做法一致。
3. **个人引用进入 team audience 会话的形态**：整段禁止（最简单、会失去能力）、私有 `model-context/` 回执（保留可回放）、还是显式“分享给团队”动作（用户可见）。三者可以组合：默认禁止，显式分享才写入。
4. **Main 与 Side 是否应该有默认 loadout 差异？** 例如 Main 保留个人工具，Side 默认任务型工具。当前建议先按可见性/trigger 裁剪，不按 role 自动推断意图。
5. **`send_message` 是否允许团队会话？** 现有实现来源检查较宽；需要产品明确“仅个人私聊”还是“团队也可发送”。
6. **`research` 是否长期保留独立工具？** 如果 v3 主要靠 `final_response` + browser evidence 生成引用，可评估把 notes 合并进 browser 或只在明确研究任务暴露。
7. **LSP 四工具是否合并？** 建议先 UI 分组；如果名字数量仍是问题，再做 `code_intel` + alias。
8. **`task` 何时彻底删除？** 需要确认 v2 会话回放/工具恢复的保留窗口；在此之前只做“新会话不暴露”。
9. **loadout 是否必须写入事件？** 如果只依赖 committed metadata + deployment capability 确定性重算，可能不需要新事件；但配置中途变化时的审计需要明确。
10. **是否引入真正的 tokenizer 预算？** 当前用 chars/4 只适合回归对比，不适合计费。
11. **MCP 到来时的 deferred 设计**：是否需要 provider 级 `defer_loading`，还是客户端 BM25 `tool_search`；两者都需要 loaded 集合的可重放表示。

## 附录 A：测量方法

- 工具定义来自当前源码的工厂函数；用假依赖构造，仅用于测量 schema。
- 参数使用 `z.toJSONSchema(parameters, { io: 'input' })` 序列化；描述取 `ToolDefinition.description`。
- token 估算为 `(description.length + schema.length) / 4`，未使用真实 tokenizer。
- `browser` 的 full 变体使用 `runtime + webResearch.provider`；public 变体使用 `publicResearchOnly`；API-only 使用仅 provider；saved-only 使用无 runtime/provider。
- 总计不含系统提示、对话历史、工具结果和 `final_response` 之外的输出协议开销（`final_response` 已单列）。

## 附录 B：代码地图

| 关注点                  | 位置                                                                             |
| ----------------------- | -------------------------------------------------------------------------------- |
| 工具注册与 schema       | `packages/core/src/tool-registry.ts`                                             |
| Policy 过滤与执行前检查 | `packages/core/src/policy-tool-registry.ts`                                      |
| Companion 能力投影      | `packages/core/src/profile-tools.ts`、`packages/contracts/src/companion.ts`      |
| Loop 工具声明/执行      | `packages/core/src/loop/agent-loop.ts`                                           |
| 输出工具                | `packages/core/src/loop/response-output.ts`                                      |
| 文件/shell 工具         | `packages/core/src/tools/builtin.ts`、`bash-classifier.ts`、`sensitive-files.ts` |
| Browser 工具            | `packages/core/src/tools/browser.ts`、`packages/contracts/src/browser.ts`        |
| Research 工具           | `packages/core/src/tools/research.ts`                                            |
| Task（v2 plan/verify）  | `packages/core/src/tools/task.ts`                                                |
| LSP 工具                | `packages/core/src/tools/lsp-tools.ts`                                           |
| Subagent                | `packages/core/src/tools/subagent.ts`                                            |
| Skill                   | `packages/core/src/skills/skill-tool.ts`                                         |
| 个人工具                | `packages/core/src/personal-assistant/*-tool.ts`                                 |
| 记忆 proposal/merge     | `packages/memory/src/proposal-tool.ts`                                           |
| 可配置工具名            | `packages/contracts/src/identity.ts`                                             |
| Server 装配             | `apps/server/src/main.ts`                                                        |
| Agent worker 装配       | `apps/agent-worker/src/main.ts`                                                  |
| 工具设置 UI             | `apps/web/src/tool-settings.tsx`、`apps/web/src/tool-labels.ts`                  |
