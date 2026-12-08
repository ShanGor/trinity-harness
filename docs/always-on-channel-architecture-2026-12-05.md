# Trinity Always-on Agent 与多渠道通信演进

**2026-12-05 · 架构提案 · 对照 checkout `c91637d`**

保留 ACP/SSE 作为 Web、编辑器和程序化调用的交互接口。在同一套 Agent Loop 和 PostgreSQL 会话之上，增加持久的外部事件接入、可恢复等待，以及独立的站外投递。这样，一个任务可以从 ACP 发起，在客户端断线后继续，通过用户绑定的渠道发出结果，并在收到对应回复时回到原 Work 会话。渠道协议和凭证由服务端适配器处理。 [上一份架构评审](architecture-review-2026-12-05.md) · [现有设计](design.md)

**实施进度。** 源码已接通人工启动的个人 Work 通知到 Telegram 和个人微信。控制 worker 用经过运营核验的私聊绑定投递通用状态及 Updates 链接，PostgreSQL 保存发送认领及回执。Telegram 和个人微信均支持回复当前 Work 澄清。普通渠道来信由运行时回复，Work 状态由事件触发。个人 Work 可调用 `send_message` 提议额外发送。渠道由日历偏好或唯一启用的私聊绑定决定，模型不传渠道。本人审核目标及正文后才入队。同一轮和同一目的地上，普通完成通知等待即时工具消息的投递结果。服务商已接受或结果不确定时，取消普通完成通知。确认失败时保留完成通知。已授权的私聊 follow-up 消息也可定时投递。已支持私聊发送的延迟审批与一次性定时继续原 Work。有界文件覆盖和编辑已支持持久等待与原轮恢复。其余工具继续使用原审批流程，适配器须能复核效果证据才能接入延迟审批。WhatsApp 已延后。 [Telegram 部署说明](deployment-guide.md#telegram-personal-work-notification-pilot) · [微信部署说明](deployment-guide.md#personal-wechat-work-notification-pilot)

个人微信已实现明确关联原问题的私聊回复。运营核验的绑定可以单独开启轮询。回复与问题消耗在同一 PostgreSQL 事务提交，游标在该批处理完成后推进，原 Work 通过现有持久队列恢复。实时设备验收已暂缓。 [部署说明](deployment-guide.md#personal-wechat-work-notification-pilot)

## 五个原语与 Trinity 现状

已通过 agent-browser 读取用户打开的公众号文章，并核对 Anthropic 原文。两篇文章的架构要点是让同一个 agent loop 在事件到达时运行一段、提交状态后释放执行资源。事件接入和投递各自处理恢复，等待人工输入也可以结束当前运行片段。 [公众号文章](https://mp.weixin.qq.com/s/IdgI0KKsLLHd_gho31_48g) · [Anthropic 原文](https://claude.com/resources/articles/building-always-on-agents)

| 原语       | Trinity 已有基础                                                                                                        | 建议演进                                                                                                                                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 事件收件箱 | PG 持久 prompt、Main 有序提升、工作队列与恢复分发。产品里的 Updates/Inbox 展示待办及结果。                              | 扩展外部事件的身份绑定、去重和路由，最后接入已有 prompt 准入与恢复路径。明确区分入站事件记录与用户可见 Updates。 [Prompt dispatcher](../packages/db/src/prompt-dispatcher.ts) · [调度实现](runtime-implementation.md)                                                      |
| 定时器     | control-worker 处理 PG schedule、occurrence 和日历提醒，已支持一次性和每日任务。                                        | 在已有到期机制上加入绑定具体 Work 的提醒、过期或授权范围内的 follow-up，记录原触发和期限。到期只提交可分发的持久事件。 [调度轮询](../apps/control-worker/src/runner.ts) · [日历设计](personal-calendar-design.md)                                                          |
| 记忆       | 会话事件、Persona、按需 recall、压缩与可选 Memory Evolution 已有独立语义。                                              | 沿用原会话上下文和 owner/source fences。任务进度从运行事件和检查投影恢复。用交付回执定位已经告知用户的内容，外部系统资料优先保留来源引用。 [设计 §21.2](design.md#212-durable-assistant-data-and-dispatch) · [意图与执行](intent-execution-design.md)                      |
| 权限       | 有工具 preflight、持久审批决定和 Work 澄清。现有 Work 可结束一轮后等用户回来。审批中的 Loop 仍等待 approval requester。 | 先做跨渠道、绑定原问题的澄清恢复，再为后台任务加入持久化的 deferred approval。保留现有 ACP 审批交互。 [返回 Work](design.md#2111-returning-to-personal-work) · [Loop 审批](../packages/core/src/loop/agent-loop.ts#L2550) · [审批策略](approval-strategy.md)               |
| 发件箱     | Updates 与可选 Web Push 有持久投递、退避、安静时段和用户确认机制。                                                      | 复用这些约束，补上通用消息意图、每目的地交付记录及 `send_message`。首次允许的是给已绑定的本人送达。 [Work 通知](deployment-guide.md#personal-work-outcomes-and-notifications) · [既有主动通信提案](personal-assistant-runtime-architecture.md#10-主动帮助与主动找用户沟通) |

## 目标数据流

```mermaid
flowchart LR
    A[Web / IDE / API 客户端] -->|ACP POST| I[持久事件准入]
    M[Telegram / WhatsApp / 微信] -->|Webhook 或轮询| C[入站适配器]
    C --> I
    T[control-worker 定时器] --> I
    I --> P[(PostgreSQL 会话和待分发记录)]
    P -->|现有分发与队列| W[agent-worker / Agent Loop]
    W --> P
    P -->|事件投影 / Redis 分发| S[ACP SSE]
    S --> A
    W -->|send_message 或请求用户输入| O[(PG 消息发件箱)]
    O --> D[投递调度器]
    D -->|渠道 API| M
    D -->|投递回执| O
    P --> U[站内 Updates]
```

**ACP 继续承担调用和实时观察。** 保留现有 prompt、Stop、审批、SSE 游标和断线恢复语义。API 客户端可以发起同一个 Work，IM 可以在获得绑定和授权后为该 Work 提供回复。渠道默认投递有明确用途的结果、提醒或问题。过程、引用和产物保存在 Trinity，必要时发送鉴权链接。ACP 流与站外通知可以同时存在，只有显式规则或获授权的工具调用才创建发送意图。 [ACP 设计](design.md#11-前后端协议browser-即-acp-client) · [事件投递](design.md#215-runtime-latency-diagnostics-and-event-delivery)

### 入站与会话路由

- 每个连接器实例属于一个已配置的租户。Webhook 先验签或验证渠道凭证，再提交有界事件，提交成功才确认。轮询渠道在事件入库后推进持久游标。按渠道实例和外部事件 ID 去重。保留原始来源类型和顺序，外部正文及媒体保留有界授权引用。
- 用绑定记录区分渠道连接、外部发送者、会话或线程以及 Trinity owner。首次私聊绑定由登录的 Trinity 用户发起，用短期一次性挑战完成。普通新消息进入该绑定的专用会话。经过关联验证的 Work 回复进入原 Work。已确认的平台身份仅在当前绑定、范围和权限内生效。
- 沿用当前按会话串行、不同会话有界并发。回复、取消、审批及普通消息保留各自语义。首版逐事件处理，后续可从同一私聊合并尚未开跑的连续普通消息，保留每条消息来源。
- 先用按渠道实例去重的入站记录，并通过事务或可重试幂等提升进入现有 prompt/outbox。禁止出现已确认入站却无法找回待分发记录的窗口。Redis/BullMQ 继续承担唤醒与派发。 [现有持久分发](../packages/db/src/prompt-dispatcher.ts) · [会话顺序](../packages/core/src/personal-assistant/ordered-turns.ts)

### 出站与授权

- 将 `send_message` 定义为有副作用的工具。模型输入提供有界正文及可选的发送时间或延后审批。服务端解析并绑定目的地，适配器负责渠道格式。发送给本人、回复来源会话、发给第三方是不同授权。首版开放本人已绑定的私聊，按用户授权约束用途、渠道、频率和内容范围。跨用户或群聊发布需要单独的目标及效果授权。
- 工具提交消息意图并返回 `deliveryId` 和 `queued`。用源调用或 occurrence、版本及目的地生成稳定的去重键。把意图和来源收据放在同一事务内，或通过可重放的持久记录幂等生成。常规任务完成的 ACP 回答和静默完成均沿用原有路径。
- 投递前再次检查账号、绑定、同意和撤权版本、内容访问、安静时段和平台限制。渲染器把同一意图转换成渠道支持的文本、模板或链接。模板的数据范围与审批绑定。凭证及渠道上下文令牌只在服务端适配器可见。
- 分开记录待发、渠道接受、实际送达、已读、失败、取消及结果未知。只在平台有相应证据时更新送达或已读。对明确无副作用的失败按退避策略恢复。网络超时或进程在派发后崩溃时，只有渠道提供可靠查询或幂等机制才可自动核对或重试，否则保留未知状态。跨渠道补发采用明确的用户偏好。
- 投递回执更新可见状态，进入模型上下文时只提供当前任务需要的有界结果。正文默认保持最小披露，尤其是站外审批提醒、私有产物和团队数据。 [通知可靠性](personal-assistant-runtime-architecture.md#103-通知可靠性与打扰控制) · [效果审批](approval-strategy.md)

### 挂起与恢复

首版复用 Work 澄清，把问题保存为带原 Work、问题 ID、授权身份、允许的回复绑定和过期时间的待答事项。IM 内引用回复或通过单次回跳链接可关联原问题。普通文本、模糊回复和重复回调仍按入站规则处理。问题的创建与站内可见性需要一起落盘，站外投递失败时用户仍可回到原 Work。 [现有 Work 澄清](design.md#2111-returning-to-personal-work)

下一步让后台审批在实际效果派发前保存待审批动作及参数摘要、当前预算、原调用记录与版本，释放 worker 和会话执行锁。审批决定与恢复事件在 PG 中以一次性事务联动。恢复后检查原动作摘要、当前权限、目标和证据，必要时重新取证或重新审批。保留完整模型工具调用/结果对，区分主动挂起与 crash 导致的未完成调用。普通 ACP 客户端继续按现有语义完成审批，等支持等待状态的新读者就绪后再扩展协议。首版外部渠道审批使用返回 Trinity 的鉴权链接。 [Loop 恢复](intent-execution-design.md) · [现有 ACP 审批](design.md#11-前后端协议browser-即-acp-client)

## 各渠道交付范围

| 渠道     | 建议首版                                                              | 单独验收                                                                                                                                                                                                                                                                                                          |
| -------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Telegram | 官方 Bot API，私聊启动后配对，先做文字结果、问题与鉴权链接。          | 用户需先与普通 bot 建立交互。确认 webhook 去重、机器人被屏蔽、休眠后主动下发及真实设备显示。 [Telegram Bot 说明](https://core.telegram.org/bots) · [Bot API](https://core.telegram.org/bots/api)                                                                                                                  |
| WhatsApp | 官方 WhatsApp Business Platform，通过已同意的收件人和允许的模板交付。 | 窗口内回复与窗口外投递分别测试。超过上次用户消息开启的 24 小时服务窗口，需要适用的已审核模板。验证撤回同意、模板不可用、状态回调及已知费用。 [WhatsApp Business 政策](https://whatsappbusiness.com/policy/)                                                                                                       |
| 个人微信 | 验证腾讯公开的 ClawBot/iLink 接入，优先做已配对私聊的回复路径。       | 用受控账号实测扫码绑定、重登、游标恢复、会话上下文失效、静默数小时后的主动发送及手机实际可见性。腾讯协议文档说明客户端缺少上下文令牌时会尝试发送，服务端是否接受仍待验证。主动能力按实测结果开放。 [腾讯 iLink 协议文档](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md#sendmessage) |
| 企业微信 | 若需要团队通知，用独立的企业微信应用或群机器人接入。                  | 群推送和双向会话分别验收，使用专门授权的群或应用范围。个人微信会话继续走自己的绑定。 [腾讯云企业微信群机器人资料](https://main.qcloudimg.com/raw/document/product/pdf/1263_46195_cn.pdf#page=34) · [企业微信应用消息](https://developer.work.weixin.qq.com/document/path/90236)                                   |

## 模块落点与实施顺序

1. **先做持久出站和 Telegram 私聊。** 在 `packages/contracts` 定义绑定、消息意图、交付记录和小型发送端口，`packages/db` 持有事务与恢复状态，`apps/server` 管理配置与绑定，`agent-worker` 通过注入的工具产出发送意图。让 `control-worker` 启动独立、有界的投递循环，网络投递故障不拖住 schedule/calendar tick。现阶段沿用 app composition root；当吞吐、部署或凭证隔离出现明确需要时再拆独立部署。
2. **接通入站与 Work 澄清。** 实现认证、去重、配对和回复关联。验收从 ACP 开始 Work、关闭客户端、收到 Telegram 问题、由绑定本人回答并恢复原 Work，最终用 ACP 重连看到同一份结果。附测重复回调、错误身份、撤权、过期和 worker 重启。
3. **接第二种 provider，验证抽象。** 先验证个人微信绑定与实际接收。不带回执的接受、上下文更新和长时间静默送达分别验收，保持渠道字段在适配器内部。WhatsApp 延后。
4. **加入可恢复的后台审批及 follow-up。** 先验证普通澄清的恢复链路，再扩展待审批动作。验收发送前撤权、执行前策略或证据变化、崩溃后效果未知、同意被撤回以及晚到或重复的决定。按持久预算和到期规则恢复，保留站内入口。

第一阶段的交付标准是浏览器关闭时仍能把一条获授权的 Work 结果发到已绑定私聊，重复分发不会再发，撤权能拦截尚未发送的消息，未知发送结果可追踪。交付观测先记录排队时延、渠道接受率、未知结果及主动消息量，同时保留 Web/ACP 原有的交互验收。 [控制 worker](../apps/control-worker/src/main.ts) · [架构评审](architecture-review-2026-12-05.md)

本报告基于文章、渠道公开资料与仓库实现。渠道账号资格、个人微信离线主动下发以及真实设备送达均需实测。以下落地边界和验收以进度及发布清单为准。

## 2026-12-08 implementation extension

The coordinated messaging implementation now covers owned personal Chat/Work agent sends, immutable response-document references, manual Send to IM, durable permission choices/continuations and retry reply lineage. It reuses the outbox/control-worker and ACP rather than introducing a new channel framework. Migration 0045 preserves explicit restrictions and changes only audited generated Telegram defaults. Release and real-channel acceptance remain separate; see [design §21.14](design.md#2114-messaging-and-permission-continuity-2026-12-08) and [the implementation plan](improve-plan-2026-12-08.md).
