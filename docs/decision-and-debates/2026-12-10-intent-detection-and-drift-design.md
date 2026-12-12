# Intent 识别与任务漂移（Drift）设计：事实与思考

日期：2026-12-10
状态：设计事实与讨论记录，非实现承诺。涉及 Trinity 当前行为的内容以源码为准；涉及参考项目的内容仅为只读调研，不复制其实现。

## 1. 背景与问题

围绕三个问题展开：

1. Harness 如何获取并理解用户的任务意图（Intent）？
2. 有没有更好的方式，在任务开始时就明确“要输出什么”（尤其是文件交付物）？
3. 如果没有前置规划，如何检测任务漂移（Drift），例如重复打转、偏离原始需求、自信地交付了错误产物？

本文记录 Trinity Harness 的现行机制、两个只读参考项目（`pi`、`deepseek-harness`）的事实调研，以及由此得出的设计取舍。

---

## 2. 事实：Trinity Harness 的现行机制（Execution v3）

### 2.1 Intent 的权威来源是原始用户事件，而不是模型的计划

- 没有独立的意图分类器，也没有强制的“规划器 LLM 调用”。语义理解由主模型在现有请求中完成。
- 用户的原始输入以 `message/user` 事件追加到 PostgreSQL `session_events`，其 `eventId` 即本轮 `promptId`。模型的理解、计划、主题标签都属于可修正的工作假设，**永远不能改写或覆盖原始用户请求**。
- `session_events` 只允许 `INSERT`/`SELECT`（触发器 `session_events_append_only` 拒绝修改），`(session_id, seq)` 由事务级咨询锁保证单调递增。模型可见上下文、UI 展示、运行时状态都必须能从这份事件日志重放。

### 2.2 `RuntimeFacts`：纯机械事实投影，不是“任务契约”

- 2026-12-10 起，原 `TaskContract` 全量重命名为 **`RuntimeFacts`**（含 `runtimeFactsSchema`、`runtimeFacts()`、`packages/core/src/loop/runtime-facts.ts`）。
- **重命名理由**：`Contract` 暗示约束、验收标准或义务，但该对象只是从事件日志算出的只读事实投影（回执、可选文件、执行状态、投递状态），注释明确写着 *“Runtime facts only; this projection does not certify semantic fulfillment.”*。旧名会误导后续开发，以为这里存在一套需要满足的语义契约。
- 每轮请求时，`RuntimeFacts` 以控制上下文（`role: 'user'`, `context: 'control'`）注入模型输入末尾，字段仅包括：
  `promptId`、`requestEventIds`、`execution`、`receipts`、`eligibleArtifacts`、`selectedArtifacts`、`unresolved`、`deliveries`。
- **它不包含模型的语义意图**（没有 goal/outcome/constraints 等自然语言理解字段）。模型看完事实后如何理解任务，是模型内部的黑盒，Runtime 不解析、不担保。

### 2.3 文件交付：显式选择 + 确定性回执校验

- 每个回合（包括简单问答）都以 `final_response` 工具调用收尾；对支持强制工具选择的 Provider 设置 `toolChoice: 'required'`。若模型只输出普通文本而未调用 `final_response`，网关不会把它当成完成，而是进入有界的 **Output Repair**（最多 2 次持久化尝试）。
- 交付物通过 `final_response.artifacts` 显式声明（最多 4 个工作区相对路径）。Runtime 只做机械校验：
  1. 路径必须有**本轮**成功的 `read_file`/`write_file`/`edit_file` 精确回执（`callId` 配对、路径一致、非敏感文件），进入 `eligibleArtifacts`；
  2. v3 中只要存在可选文件，`artifacts` 字段必须显式出现（仅读取参考资料时传 `[]`）；
  3. 校验通过后通过 Sandbox 完整读取并计算 **SHA-256**（`artifactVersions`），将回答绑定到具体文件版本。
- “文件存在”“读取过文件”“选为交付物”是三件独立的事。**绝不通过扫描正文、扩展名、目录或历史计划来推断用户要哪个文件。**
- 已选中的交付物在 Output Repair 与重放中自动保留；修复阶段只允许读取文件，不能重复执行副作用。

### 2.4 Trinity 现有的防打转与恢复手段

- `progressGuidance`：近 6 次结果中 2 次失败给出恢复建议；3 次相同参数的读取提示复用证据；发生相关副作用后重置重复计数。只提供建议，不阻断执行，也不证明语义相关。
- `response/candidate`：被拒绝的最终回答连同具体失败原因保留并喂回模型，避免“让模型修复一份它自己都看不见的草稿”。
- In-flight Steering：补充指令以 `steering/accepted` / `steering/applied` 事件绑定原始 `promptId`，在完整工具边界消费，不覆盖原始请求。

---

## 3. 事实：参考项目的做法（只读调研）

> 调研对象：`pi`（v1.9.0，2026-12-10）与 `deepseek-harness`。两者均为只读参考，仅借鉴设计思路，不引入其实现。

### 3.1 如何获取 Intent

两个项目都**不做前置意图分类，也不强制独立的规划 LLM 调用**，而是让主模型在第一次请求中直接理解。

| 机制 | pi | deepseek-harness（dsh） |
| --- | --- | --- |
| 基础路径 | 极简系统提示词 + `AGENTS.md` + Skills 元数据，直接进工具循环（`packages/coding-agent/src/core/system-prompt.ts`） | 系统提示词组装 + `AGENTS.md` 链式加载 + Skills 渐进披露（`packages/core/agent-loop/src/agent.ts`） |
| 前置规划 | 默认无（README 明确不内置 plan mode/sub-agents）；仅示例扩展 `plan-mode` 提供只读探索与提问 | 可选 Plan Mode：先探索，`exit_plan_mode` 提交 Markdown 计划并弹卡片由用户 Approve/打回（`packages/plan/plan-mode/src/index.ts`） |
| 长期目标 | 无原生目标工具 | `create_goal` 由模型从直接用户请求推断长期目标并跨轮推进（`packages/goal/tool-goal/src/index.ts`） |
| 歧义澄清 | 示例扩展 `questionnaire` | 内置 `ask_user_question`（阻塞等待用户回答） |

注：`pi` 的示例扩展 `jev-router.ts` 用分类器判断 standard/complex 是为了**路由模型**，不是理解任务交付目标。

### 3.2 是否在任务开始时规划输出物

两者默认都**没有启动时的结构化交付物清单**：

- **pi**：模型直接 `write`/`edit` 到工作区，系统提示词只要求 `Show file paths clearly when working with files`。示例子代理 `planner.md` 虽要求输出 `## New Files (if any)`，但只是 Markdown 文本，框架不校验。
- **dsh**：Plan Mode 的 Markdown 计划关注工程决策完整性（子系统、API/Schema、测试与验收标准），不是机器可读的文件清单。真正的交付发生在**回合结束时**：
  - `present` 工具声明 1~8 个已存在文件路径，写入 `deliverables/presented` 事件供 UI 渲染卡片（`packages/deliverables/tool-present/src/index.ts`）；
  - `workspace-changes` 用私有 Git 索引做回合首尾 `write-tree` 快照，生成 Diff 变更卡片；
  - 提示词引导模型在最终回复中使用绝对路径 Markdown 链接交付文件/图片。

### 3.3 如何检测任务漂移

两者都**没有语义级漂移检测器，也没有独立的完成度评估器（Evaluator）**。`dsh` 的 Goal 文档明确写了 “No independent evaluator”，实验性 Ralph 循环的完成状态也是工作者自我声明。

| 防线 | pi | dsh |
| --- | --- | --- |
| 重复调用护栏 | 默认没有。重复调用会持续到上下文压缩、Provider 报错或用户中断 | 默认开启 `repeat-tool-reminder`：按 `(工具名, 规范化参数)` 连续计数，在第 3/5/8 次注入提醒；排除 `todo_write` 等控制工具防止“洗白”计数 |
| 停滞/目标约束 | 无 | 可选 `todo-reminder`（默认关闭，64 步未更新 Todo 时提醒）；Goal 要求连续 3 轮阻塞才允许报 blocked，且每轮提示以当前工作区与工具结果为准 |
| 上下文锚定 | 压缩摘要固定结构保留 Goal / Constraints & Preferences / Progress / Key Decisions / Next Steps | 压缩保留进展、关键决策、约束与用户偏好、剩余待办；工具结果裁剪与大结果外溢 |
| 人类 Steering | steering 队列在当前批次工具执行完后注入；扩展钩子 `agent_before_settle` 可自定义审查闭环 | Inbox 双队列在步骤边界消费 steering；`Stop` Hook 可强制追加一步 |
| 局限 | 无语义纠偏、无循环熔断，依赖用户和扩展 | 重复提醒只认完全相同参数（微调参数即可绕过）、只提醒不拦截、第 8 次后不再提醒 |

---

## 4. Trinity 的历史教训：为什么从强制前置计划退回轻量机械凭据

### 4.1 v2 的强制计划曾带来反效果

旧版 Execution v2 要求模型在修改/未知副作用调用前提交 `task.plan`，包含 `intent.outcome`、`deliverables`、`constraints`、`artifacts` 和检查项（checks）。

`docs/intent-execution-design.md` §2 记录的 2026-10-22 事故说明了问题：用户只要求“翻译成中文”，但无关的跨会话记忆、模型自拟的计划和全局证据边界互相叠加，最终演变成对旧话题的重新调研，14 次模型请求、11 次工具调用后仍未交付翻译。

核心教训：

- **计划文本是模型的假设，不是用户需求的真理**。一旦理解偏了，围绕计划的检查会迫使模型在错误方向上做更多“合规但无关”的工作。
- 更多的结构化记账、更多的模型调用，不等于更好的语义理解。
- 缺失交付物应当显式暴露，但**绝不能为了补齐计划/簿记而重复执行副作用或重新生成本来已存在的文件**。

### 4.2 v3 的取舍

- 移除强制 `task.plan` / `task.verify` 记账和计划门禁；保留权限、审批、预算、取消、未知副作用防护。
- 语义判断留给模型；Runtime 只负责确定性事实（`RuntimeFacts`）、结构化输出 Schema、回执交叉核验与版本绑定。
- 交付物选择独立于计划存在，已存在文件的再交付只需读取并选择，无需重写。

---

## 5. 思考与权衡（Design Debates）

### 5.1 为什么不引入前置意图分类器或强制规划器？

- 短消息（“翻译一下”“继续”“发给我”）高度依赖会话上下文，静态分类器很难可靠判断指代与交付形式；错误分类比不分类更危险。
- 额外的规划 LLM 调用增加延迟和成本，其输出仍是可错的模型假设；没有评估证明它能提高任务成功率之前，不应成为强制门禁。
- 更合适的位置是**行动选择时的内省**：在每次工具决策前，模型应在现有请求内确认“当前要解决的未满足需求是什么、指代对象是什么、还缺哪条关键信息”，而不是另起一套任务状态机。

### 5.2 任务开始时是否应该计划好要输出什么？

结论：**支持“按需、极简的前置交付声明”，反对“强制、详尽的前置计划”。**

建议的取舍：

1. **按需声明**：仅当用户明确要求文件/格式交付物，或模型首次判断需要创建交付文件时，声明极简的交付意图（目标路径、格式、来源）。纯文本问答、解释、翻译完全豁免。
2. **区分草稿与交付物**：中间产物自由读写；只有进入交付清单的路径才接受 `final_response.artifacts` 的显式选择与版本绑定。
3. **前置声明只做差异提示**：若前置声明与最终选择不一致，Runtime 只提示缺失/未确认项，绝不为了“凑计划”重新生成或重复副作用。
4. **澄清优先于猜测**：当不同理解会产生完全不同的输出物（Markdown 还是 PDF？新建还是覆盖？发到哪里？），动手前问一个聚焦的问题，通常比写长计划更能防止返工。

### 5.3 机械规则能检测什么，不能检测什么？

**能可靠检测（确定性事实）**：

- 相同参数重复调用、失败率升高、读取后未复用证据；
- 交付声明缺少成功回执、路径越界/敏感、文件缺失或版本变化；
- `final_response` 缺失、Schema 不合法、回合无可见回答；
- 上下文溢出、工具调用/结果配对残缺、预算耗尽。

**无法靠规则证明（语义问题）**：

- 模型是否真正理解了用户意图；
- 选中的文件是否是用户想要的那一份；
- 工具调用虽然合法、不重复，但整体方向是否已经偏题；
- 摘要、翻译、报告是否忠实、完整。

因此，任何“机械检查通过”都不能被表述为“任务已语义完成”。

### 5.4 防漂移应当是分层的，而不是单点门禁

1. **第一层：确定性轻量护栏**。重复/失败提醒、回执校验、Schema 修复、预算与取消。特点是零额外模型调用、可重放、只提示不伪造授权。
2. **第二层：状态锚定**。原始用户请求与修正始终可见；压缩不得丢弃权威约束；`RuntimeFacts` 提供当前事实而非历史叙述。
3. **第三层：候选答案修复**。被拒答案连同具体失败原因回喂，允许模型修正错误解释或撤回无关方法检查。
4. **第四层：人类 Steering 与关键节点确认**。对高成本、高歧义或不可逆动作，让用户在极简计划/交付声明上做一次确认（类似 dsh 的 `exit_plan_mode` 卡片），比全自动语义审查更可靠。
5. **可选第五层：真实模型评估**。只有在固定模型/工具/预算下，用预声明任务集和人工评分证明收益后，才考虑引入独立审查器或更重的规划流程。

---

## 6. 当前结论与待验证问题

**当前结论**：

- Intent 获取保持“主模型直接理解 + 原始请求权威”，不引入前置分类器或强制规划器。
- 文件交付保持“显式选择 + 回执校验 + 版本绑定”，必要时增加**按需、极简的前置交付声明**，但不恢复强制长计划。
- 漂移检测保持“机械异常可确定、语义漂移不伪造保证”的边界；优先投资状态锚定、候选修复和人类 steering，而不是承诺一个能自动判断语义对错的检测器。
- 命名必须准确反映权责：`RuntimeFacts` 只承载运行时事实，不承担“任务契约/验收”的暗示。

**待验证问题（Open Questions）**：

1. “按需前置交付声明”在真实模型上能否降低漏选/错选交付物，而不增加无关计划与延迟？需要对照实验，而非仅凭推断。
2. 现有 `progressGuidance` 的失败/重复阈值在不同任务族上是否过敏或迟钝？
3. 对高歧义交付请求，前置澄清的最佳触发条件是什么，怎样避免把清晰请求也变成反复确认？
4. 若未来引入独立审查器，必须先证明它在相同预算下提升人工评分的任务成功率，且不能获得额外授权或成为语义完成度证书。

---

## 7. 参考资料

内部文档：

- `docs/design.md`（§6–7、§21，2026-12-09 execution update）
- `docs/improve-2026-12-09.md`（Runtime-owned RuntimeFacts 与交付物设计）
- `docs/intent-execution-design.md`（含 2026-10-22 事故复盘与 v2/v3 演进）
- `docs/intent-evaluation.md`（语义评估方法）

关键源码：

- `packages/contracts/src/task.ts`（`runtimeFactsSchema` / `RuntimeFacts`）
- `packages/core/src/loop/runtime-facts.ts`（确定性投影）
- `packages/core/src/loop/to-model-messages.ts`（控制上下文注入）
- `packages/core/src/loop/agent-loop.ts`（`final_response` 校验与 Output Repair）
- `packages/core/src/loop/workspace-deliverables.ts`（交付物回执匹配）
- `packages/core/src/tool-registry.ts`（Sandbox 完整读取与 SHA-256 绑定）
- `packages/core/src/loop/progress-guidance.ts`（重复/失败提醒）

外部只读参考（仅借鉴思路，不复制实现）：

- `https://github.com/earendil-works/pi`
- `https://github.com/deepseek-ai/deepseek-harness`
