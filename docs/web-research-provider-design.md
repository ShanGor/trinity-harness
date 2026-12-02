# Web Research 混合检索设计：DeepSeek Search/Fetch API 与 Browser

日期：2026-11-30  
状态：**源码实现已完成；数据库迁移、部署和真实 provider acceptance 仍是独立 release gates**  
依据：[DeepSeek Search/Fetch API 本地文档](../ref/deepseek-web-search.md)、[总体设计](design.md)、[Browser/Research 改进计划](browser-research-improvement-plan.md)、[Browser tool design](browser-tool-design.md)、[Usage accounting](usage-accounting.md)

## 1. 决策摘要

采用“**一个模型工具入口、两类检索后端、三种用户偏好**”的设计：

1. 保留现有 `browser` 工具及 saved read/citation 工作流，新增 `web_fetch`；不让模型分别学习一套 DeepSeek 专用工具。
2. DeepSeek 是独立的 **Web Retrieval Provider**，不是 `BrowserDriverPort` 的新 driver。它不持有 tab、binding、document revision，也不启动 Chrome。
3. Account → Tool settings 增加 owner 级默认偏好：`auto` / `api` / `browser`；Session settings 另提供 `inherit` / `auto` / `api` / `browser` 的认证覆盖。旧账户缺失值保持 `browser`，不因 Admin 新增 API 配置而改变既有数据披露路径。
   - **自动**：公共网页发现和纯文本阅读优先 DeepSeek；视觉、登录态、交互和渲染导出使用浏览器。
   - **Search API**：通用 `web_search` / `web_fetch` 只走 DeepSeek；浏览器专有操作仍可按任务使用。
   - **浏览器**：通用搜索和阅读都只走浏览器，不向 DeepSeek 发送 query 或 URL。
4. `auto` 按**操作和配置能力**路由，不增加 query 意图分类器或额外 LLM 调用。路由、effect 和单次请求成本预留在 tool call 提交前确定；需要图片时，模型应显式使用 `navigate` → `screenshot` / `capture_document`，而不是期待 API `web_fetch` 返回原始页面。
5. DeepSeek Search 首版固定 `need_content: false`，只承担 discovery；模型选择相关结果后再调用 Fetch。搜索摘要不能冒充目标网页正文。
6. API 结果进入与浏览器同级的不可变 artifact、bounded delivery、exact receipt 和 Sources / View evidence 体系，但使用真实 provider provenance，绝不伪造浏览器字段或 `captureId`。
7. 只有 Automatic 模式允许在 DeepSeek 发生符合 §7.1 的错误后切换到 Browser。先记录可回放的执行进度，再使用已授权的 Browser。拒绝、限流、取消和过期路由保持原有停止语义。
8. 浏览器提供当前渲染状态、截图和可捕获媒体，是视觉保真路径，但**不是逐像素、全资源无损备份**。DeepSeek Markdown 则是 provider-extracted text，二者都不能单独证明网页内容真实或完整。
9. Search/Fetch 费用进入现有任务成本上限和重试预算，不能只增加一个事后展示账本。首版禁止 child 发起付费检索，待 parent-durable admission 可原子覆盖预算后再开放。速度优势和 Auto 推荐文案均需真实对照评估后才能声称。

这套设计优先保留 Trinity 已有的证据、权限、回放和隐私边界，而不是只增加一个更快的 HTTP 调用。

实现状态：当前源码已覆盖 contracts/事件、DeepSeek adapter 与 endpoint policy、Router/Browser 集成、账户和会话偏好、管理员绑定、持久使用预留与限流、证据 artifacts/citations、结果 provider/cost 展示，以及 server/worker 装配。确定性测试和 migration workflow 记录在 [project progress](project-progress.md) 与 [production checklist](production-checklist.md)。这些检查不替代部署后的真实 provider acceptance；当前无生产部署或真实 API 请求声明。

## 2. 接入前的 Browser Search/Read 评审

### 2.1 当前链路

当前实现只有一个 provider-neutral 的 `browser` 工具：

```text
browser.web_search(query)
  → captureLive 将 query 转为 Google Search URL
  → BrowserAccessPort 授权
  → agent-browser 或 Zendriver 导航
  → semantic capture
  → immutable BrowserObservation
  → bounded overview + links + exact delivered ranges
  → read_observation / search_observation
  → research block citation
```

主要实现位置：

| 位置                                           | 当前职责                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------- |
| `packages/contracts/src/browser.ts`            | operation、observation、result、receipt、error 和浏览器 provenance schema |
| `packages/core/src/tools/browser.ts`           | 搜索改写、执行、持久化、分页交付和 saved reads                            |
| `packages/core/src/tools/browser-discovery.ts` | Google/Bing/DDG 链接格式与 discovery key；不在 Loop 解析供应商 URL        |
| `packages/core/src/tools/browser-artifacts.ts` | hash、artifact 授权、完整性和实际交付 receipt                             |
| `packages/core/src/tools/browser-evidence.ts`  | 当前 turn 已交付范围的精确引用解析                                        |
| `packages/core/src/loop/agent-loop.ts`         | browser calls 的顺序执行、失败后的同 step 跳过和完整 tool pair            |
| `apps/browser-runtime`                         | managed Zendriver 执行；保存 browser command journal                      |

当前没有独立 `web_fetch`，也没有 HTTP Search Provider。`web_search` 只在 live browser 可用时公布；Bing/DDG 的解析支持不代表可切换搜索后端。

### 2.2 现有优势

- **证据模型强**：不可变 artifact、canonical hash、Unicode code-point range、成功事件授权和实际曝光 receipt 可回放。
- **上下文有界**：单次 overview/focused read 受限，长文通过 cursor 继续，不需要整页进入模型上下文。
- **浏览器状态真实**：能看到 JavaScript 渲染后的页面、登录态、iframe、截图以及部分已解码图片。
- **权限与生命周期完整**：owner、session、driver、generation、human takeover、取消和未知输入效果都有明确边界。
- **search 与 read 已分离**：链接 discovery 不等于目标页面已读，正适合扩展 Search + Fetch。

### 2.3 接入 DeepSeek 时不能直接复用的部分

1. `BrowserObservation` 强制包含 `bindingId`、`tabId`、`documentRevision`、CLI/browser version；API 结果没有这些状态。
2. managed 模式下，所有非 saved operation 会先转发给 `BrowserRuntimePort`。API 路由必须在此之前选择，否则会把不应进入 guest 的 provider 请求和凭据带向错误边界。
3. `BrowserDriverPort` 是 Chrome 操作接口，不适合承载无 tab 的 Search/Fetch。
4. 现有 `BrowserResult` 和 Sources UI 需要区分 discovery、provider Markdown、browser semantic observation、screenshot 和 rendered capture。
5. 当前账户工具设置只有 tool opt-out，没有 provider 偏好；直接把字段加入严格 JSON schema 还会造成旧 Web client 解析失败或旧保存操作覆盖新设置。

因此，应抽取共同的 evidence/delivery 能力，而不是给 API 结果填充假的浏览器元数据。

## 3. DeepSeek API 能力与约束

以下事实来自随任务提供的本地文档，价格和能力应以 2026-11-30 的这份快照为准， rollout 前仍需重新核对。

| 项目     | Search                                                                                          | Fetch                                               |
| -------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Endpoint | `POST /v1/tools/search`                                                                         | `POST /v1/tools/fetch`                              |
| 输入     | `query` 1–128 Unicode 字符、`count` 1–50、可选 `ori_question` / `localization` / `need_content` | 一个 HTTP(S) URL，无用户名/密码，API 上限 8192      |
| 输出     | title、URL、snippet、summary、可选 content、site/date、rerank/authority                         | title、Markdown content                             |
| 图片     | 当前 Search API 不支持图片搜索                                                                  | 不承诺图片字节、截图或渲染覆盖                      |
| 计费     | 每 1,000 次有结果的成功请求 5 元；空结果/失败不计费                                             | 每 1,000 次有正文的成功请求 5 元；失败/无正文不计费 |
| 账号 QPS | 100                                                                                             | 25；目标域名还可能另有限流                          |

重要解释：

- `count` 不改变一次 Search 的价格，但会改变响应大小和后续模型阅读量，不等于“越多越好”。
- `summary`、`rerank_score` 和 `authority` 是 provider 提供的排序/摘要信息，不是 Trinity 对网页真实性或 claim support 的认证。
- Fetch 的响应没有 final URL、目标站 HTTP status、渲染状态或媒体清单。API 返回成功只表示 provider 给出了 Markdown 正文。
- Search 的 `content` 即使未来启用，也只能标记为 search-provider extraction，不能自动等价为独立 Fetch 或 browser visit。
- DeepSeek 文档中的服务端联网工具与这里直接计费的 Search/Fetch API 是不同产品路径；本设计只接入后者，不引入辅助模型调用。

## 4. 用户偏好与产品行为

### 4.1 设置项

在 **Account → Tool settings → Web research** 放置三个 radio card：

| 选项           | 建议文案                                                                                                                       | 实际含义                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| **自动**       | 公共文字检索优先使用 Search API；需要图片、登录页面、交互或渲染导出时使用浏览器。DeepSeek 服务出错时会显示原因并继续用浏览器。 | 按操作选择后端；只有明确的 provider failures 可见地 fallback；完成延迟/质量评估后才增加“推荐”文案 |
| **Search API** | 搜索和正文抓取使用 DeepSeek，减少浏览器启动与渲染步骤；返回摘要与 Markdown，不保证图片或完整渲染。可能产生检索费用。           | 通用 `web_search` / `web_fetch` 强制 API，不静默改用浏览器；速度优势待测量                        |
| **浏览器**     | 搜索和阅读均使用授权浏览器；速度较慢，可保留渲染页面、截图及当前可捕获的图片。                                                 | 通用操作强制 Browser，不向 DeepSeek 发送 query/URL                                                |

补充规则：

- Account 设置是 owner 的个人默认值，不是 Persona/memory、团队共享策略或权限授予。Session 设置通过独立、expected-sequence 提交的 `web/research_preference` 事件提供当前会话覆盖，`inherit` 表示跟随 Account；child/scheduled run 继承 originating session 的有效值。
- **所有缺失/历史值先归一为 `browser`**。只有用户明确选择 `auto`/`api`，或未来经过评审的新产品默认变更，才可向 DeepSeek 披露 query/URL。Admin 启用 provider 本身不能改变用户路由。
- Admin 配置好 DeepSeek provider、凭据、endpoint policy 后，`api` 才可用；不可用时选项显示原因，而不是让每次搜索才失败。
- `auto` 下没有 API 时可以使用已配置 Browser；两者都没有时只公布 saved reads。
- 账户/会话禁用 `browser` 工具仍是更高优先级 denial。provider preference 不能重新授予工具。
- `api` 偏好只约束通用 search/fetch，不禁止用户任务明确需要的 `navigate`、`screenshot`、`capture_document` 等浏览器操作。
- 不接受模型参数作为 provider 权限，也不靠自然语言解析改变服务端路由。用户说“这次不要发给 DeepSeek”时，模型必须避免 API 调用；若当前强制偏好无法执行该请求，应说明冲突并请用户在 Session settings 选择 Browser 后发送新消息。

### 4.2 路由表

| 模型操作 / 任务                           | `auto`                                                                                                   | `api`           | `browser`                    |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------- | ---------------------------- |
| `web_search`                              | 优先 DeepSeek Search；请求发出前 API 不适用或 eligible provider error 时可用 Browser Google              | DeepSeek Search | Browser Google               |
| `web_fetch(url)`                          | 优先 DeepSeek Fetch；请求发出前 API 不适用或 eligible provider error 时可用 Browser navigate + text read | DeepSeek Fetch  | Browser navigate + text read |
| 需要截图、图表、页面布局或图片字节        | `navigate` 后走 Browser                                                                                  | 同左            | 同左                         |
| 需要登录态、点击、表单、滚动或当前 tab    | Browser                                                                                                  | Browser         | Browser                      |
| 需要 rendered HTML/Markdown export        | Browser `capture_document` → export                                                                      | 同左            | 同左                         |
| `read_observation` / `search_observation` | 只读已保存 artifact，无网络、无 provider                                                                 | 同左            | 同左                         |
| 无可用 live provider                      | saved-only                                                                                               | 返回配置不可用  | 返回浏览器不可用             |

`auto` 的“需要图片”不是服务端对 query 的分类结果，而是现有模型工具选择：工具描述和 trailing runtime guidance 明确要求视觉任务进入 Browser 操作。Search API 仍可用于发现候选页面，随后用 Browser 打开选定页面，实现“快速发现 + 高保真阅读”。

### 4.3 三条典型路径

**纯文字调研**

```text
web_search → DeepSeek Search（discovery）
  → 模型选择 2–3 个相关结果
  → web_fetch → DeepSeek Markdown
  → read_observation（必要时分页）
  → research 引用已交付正文
```

**自动模式下的视觉任务**

```text
web_search → DeepSeek Search（快速发现）
  → navigate（Browser）
  → screenshot / capture_document
  → get_page_text 或 extract_capture
  → 分别引用文字证据和视觉证据
```

**浏览器偏好**

```text
web_search → Browser Google observation
  → navigate → get_page_text
  → 需要时 screenshot / capture_document
```

### 4.4 日常问答的检索节奏

- 快速事实问答或新闻简报从一个聚焦查询开始。第二个查询应覆盖不同主题、检验不同解释，或定位一手来源。有可读候选时，先用 `web_fetch` 阅读，再决定是否改写关键词。
- 后续查询要对应一个可能改变答案的重要证据缺口。优先核对争议或未证实的说法。如果现有资料已经足够回答，就给出有来源的结论，并说明重要的不确定性。简单问答的查询数量是指导，深度调研可以继续跟进具体问题。
- 公开文章正文优先走当前路由的 `web_fetch`。读不到时优先找相关替代来源。任务需要渲染、视觉、登录态或交互时再用 Browser 专有操作。Automatic 的既有 fallback 规则仍适用，显式 API 模式和拒绝边界仍按 §7 执行。
- DeepSeek 和 Browser 的近期发现共用回放指导。最近四次搜索有至少三次没有提供新目的地址时，提示先读已有候选，再判断缺口。保存内容的读取不计入新发现。目的地址的重合仅反映已交付链接，不能判断语义相关性、文章是否已读或调研是否完成。

## 5. 工具与 Provider 合约

### 5.1 保持统一模型入口

新增：

```ts
{ operation: 'web_search', query: string }
{ operation: 'web_fetch', url: string } // 当前公共 URL 上限仍为 2000
```

不新增模型可见的 `deepseek_search`、`deepseek_fetch`，也不让模型传 API key、base URL、`ori_question`、localization 或任意 headers。

保留 `read_observation` / `search_observation` 作为两类 artifact 的共同读取接口。历史 browser artifact 不需要迁移。

`web_fetch` 是单 URL 操作。首版不做隐藏的多 URL fan-out；每次抓取都有独立结果、费用和证据。首版也可保留 Loop 对 `browser` 工具调用的顺序语义，但 API 路径不得获取 BrowserRuntime 的 owner/tab 锁。

### 5.2 独立端口，而非新 Browser Driver

在 `packages/contracts` 定义一个版本化端口，Search/Fetch 分别声明能力、错误、限流和价格策略：

```ts
interface WebResearchProviderPort {
  capabilities(context: ProviderContext): Promise<ProviderCapabilities>;
  search(request: ProviderSearchRequest, signal: AbortSignal): Promise<ProviderSearchResult>;
  fetch(request: ProviderFetchRequest, signal: AbortSignal): Promise<ProviderFetchResult>;
}
```

首版只有一个 DeepSeek adapter，拆成两个 DI 端口只会重复配置快照和装配；未来确有独立 provider 时再拆。它不是插件框架。

新增内部 `WebResearchRouter`，输入为认证 session、operation、有效 preference、provider configuration revision 和参数能力，输出不可变的 route decision。实际 route 必须写入 prepared call 和 tool result；回放不能按账户当前偏好重算历史路径。

**路由必须前移到 effect/policy admission 之前。** 当前同步 `effectFor` 无法表达“同一 `web_fetch` 可能是匿名 API read，也可能是共享登录 Browser navigation”。因此增加异步 `ToolDefinition.prepare`（或等价 Loop admission 阶段）：

```text
验证参数和当前偏好
  → 选择 route，但不发外部请求
  → 生成 route-bound ToolEffect / action assessment
  → 为 API 付费 route 创建单次检索成本预留（Browser route 为零检索费用）
  → 将 route、配置 revision、effect、reservation ID 与 tool/call 同事务提交
  → execute 重检当前设置后按 prepared route 执行
```

Browser route 的 effect 是 `navigation + browser scope`，API route 的实际 effect 是受约束的 `web retrieval read + immutable evidence`。Automatic 首选 API 且已配置 Browser 时，`tool/call` 记录初始 API route，并按可能发生的 Browser navigation 保守分类，以覆盖 fallback 的权限检查。`tool/result` 记录实际 route 和 effect，成功的 API 检索记录为 read，Browser fallback 记录为 navigation。prepare 不读取或持久化明文 credential。偏好、绑定或凭据 revision 改变会使 prepared route 失效，最终 dispatch 授权检查也适用此规则。

### 5.3 DeepSeek 请求映射

Search 首版固定：

```json
{
  "query": "<model supplied query>",
  "count": 10,
  "need_content": false
}
```

- 服务端重新限制结果数，首版内部上限建议 20，默认 10；不信任 provider 不超量返回。
- `ori_question` **不发送**。原始用户问题不是完成搜索所必需的数据，默认只披露模型生成的 query。
- `localization` **不发送**，不上传用户 IP。
- query 继续使用公共 schema 的 200 上限，但 DeepSeek adapter 在 dispatch 前检查 128 Unicode code points。`api` 模式超限返回明确参数错误；`auto` 可在尚未发送请求时选择支持该 query 的 Browser，而不是截断改变含义。
- 适配器只发送文档支持的显式字段，不依赖“未知字段会被忽略”。

Fetch 首版固定只发送 `{ url }`。公共 URL 的 2000 上限比 API 的 8192 更严格，无需为 DeepSeek 放宽现有边界。

### 5.4 传输位置

- Tool Runtime 只依赖上述 ports，不直接调用 `fetch()`。
- DeepSeek transport 位于现有 LLM Gateway/provider infrastructure 边界，复用 tenant credential resolution、固定配置 revision、`ProviderEndpointPolicy`、DNS pinning、无 redirect、有界 streaming body、取消和安全错误清洗。
- 固定允许 `https://api.deepseek.com`，不把用户提供的 endpoint 或 headers 变成 egress 授权。
- Vercel AI SDK 当前主要抽象模型调用，Phase 0 必须验证其自定义 provider/transport 是否能承载这两个非模型 JSON endpoint，并实际证明 bounded response streaming、取消、redirect denial、DNS pinning 和 credential-revision fencing。
- **当前架构不允许直接 provider HTTP fallback。** 如果 AI SDK 无法承载，Phase 0 停止实施；只有另行明确批准“受约束 Web Retrieval transport”这一架构例外后，才可在 Gateway 内增加最小实现。更新文档本身不等于获得批准，绝不在 `core/tools/browser.ts` 内增加普通 HTTP 请求。
- server 与 agent-worker composition roots 都可装配该端口。Browser Runtime/guest 不接收 DeepSeek key，也不承担 API provider route。

## 6. 证据与图片保真设计

### 6.1 三类结果必须分开

| 结果                        | 可以证明                                                                  | 不能证明                                                |
| --------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------- |
| Search discovery artifact   | 某 provider 在某时间返回了这些标题、摘要和链接                            | 目标页已读、摘要等于原文、结果完整或网页真实            |
| Provider page artifact      | DeepSeek Fetch 返回了与 requested URL 关联的 Markdown，正文哪些范围已交付 | final URL、目标状态、浏览器渲染、图片字节、完整页面覆盖 |
| Browser observation/capture | 某 owned browser 在某时间观察到的渲染语义、截图或结构/媒体状态            | 网站真实性、所有 lazy/closed/virtual 内容或无损整站备份 |

Search artifact 是可以保存、分页的 `discovery` observation，但 **research source resolver 首版拒绝所有 `evidenceClass: "discovery"` 引用**，不为它提供 target-page citation。每个 result/block 另存自己的 result ID、目标 URL、title/snippet/summary，仅供展示、去重和后续 Fetch；不能使用一个 observation 顶层 URL 把多条摘要归到某个网页。Sources UI 显示“搜索结果，页面未读”。Fetch 和 Browser 正文才建立相应表示下的 page-read authority。若未来需要引用“DeepSeek 返回了什么”，必须新增独立 discovery citation kind，不能复用 page-read source。

### 6.2 Artifact 合约

抽取共同的 block/link/range/delivery 机制，并使用 discriminated provenance：

```ts
type ResearchProvenance =
  | { kind: 'browser'; bindingId: string; tabId: string; documentRevision: string /* 现有字段 */ }
  | {
      kind: 'deepseek-api';
      operation: 'search' | 'fetch';
      providerConfigRevision: string;
      requestedUrl?: string;
      finalUrl: null;
      targetStatus: null;
    };
```

推荐新增版本化 `web-research-v1` result/artifact reader，并保留现有 browser v1/v2 reader。不要为了少改几个字段而给 API 结果填 `bindingId: "offline"`、`securityMode: "trusted-managed"` 或伪造 `ready`。

每个 artifact 至少记录：

- observation ID、session/owner 授权、operation、实际 provider、route reason、配置 revision；
- `evidenceClass: "discovery" | "provider-page" | "browser-page"`；Search 不使用单一顶层 target URL，每个 result 保留独立身份；
- capture/retrieval 时间、schema/adapter version、表示类型和 coverage；
- requested URL 或 query 所在事件引用、provider source hash、canonical artifact hash；
- block ordinal、links、capture truncation、response truncation 和实际 delivered ranges；
- provider 未提供字段的显式 `null` / `unknown`，而不是猜测值。

`read_observation`、Sources / View evidence 和 generic blob denial 都要识别新命名空间。 orphan blob、跨会话引用和被删除 exchange 仍不授权读取。

### 6.3 Markdown 规范化

DeepSeek Fetch 返回的 content 是不可信输入：

1. 在 Gateway 对响应流设置硬字节上限，再解析 JSON；不能先无限缓冲再裁剪。
2. 保留 provider 原文 hash，用固定、版本化 Markdown parser 确定性生成 canonical blocks，不让模型重写证据文本。
3. 原始 HTML、script、iframe、事件属性和可执行 URL 不作为活动内容持久化或渲染；安全省略要有 reason code。
4. 首版 canonical observation 继续采用 256 KiB artifact、6 KiB overview、8 KiB focused read 的候选上限。provider transport 上限可更高，但超限必须显式报错或标记 capture truncation，不能静默截断 JSON。
5. saved reads 重验 owner、schema、hash 和成功事件 receipt；generic `read_blob` 不得绕过 bounded reader。

### 6.4 图片与导出边界

- Search API 当前不做图片搜索；UI 首版也不自动加载 `site_icon`，避免新增第三方请求和跟踪面。
- Fetch Markdown 中即使存在图片 URL，也只能先作为 `reference-only` 链接；不能声称已获取像素。
- API artifact 不产生 screenshot、`captureId`、`export_capture` 或 `export_markdown(captureId)` 权限。
- 需要图片时进入现有 Browser 路径：截图提供像素证据，`capture_document` 按现有能力保存结构和可用媒体。
- Browser 的 `captured` / `reference-only` / `not-loaded` / `blocked` / `unsupported` / `limit-reached` 状态必须继续展示。跨域图片、canvas、流媒体、closed shadow root、虚拟列表和未加载资源仍可能缺失。
- 不用 DeepSeek Markdown 生成“渲染 HTML 导出”，也不用 Browser 截图反证 API 文本完整。

## 7. 失败、重试与 fallback

### 7.1 路由原则

```text
解析当前认证偏好和配置 revision
  → 检查工具/session/owner policy
  → 检查 operation 与参数能力
  → 在任何 provider 请求前选定初始 route 与保守 effect
  → 持久化本次 attempt/route
  → 执行同一 provider 的有界请求
  → auto 下符合条件的 provider error：记录 error/activity，再走 Browser
  → 保存 artifact、usage 和实际 route result
```

- 显式 `api` / `browser` 不做跨 provider fallback。
- `auto` 在 dispatch 前可按能力选 Browser；非取消类的 DeepSeek capability revalidation failure 也会留下 progress 后使用 Browser，但不会创建付费 attempt。DeepSeek 已 dispatch 后，以下明确的 provider failures 会先写入可回放的执行 progress，再用同一工具调用走 Browser：`PROVIDER_UNAVAILABLE`、`UNAUTHORIZED`、`INSUFFICIENT_BALANCE`、`INVALID_OUTPUT` 和 `TRANSPORT_OVERFLOW`。必须已有配置好的 Browser。
- Fallback 使用浏览器原有的 ownership、target、privacy 和 egress checks。prepared effect 按 Browser navigation 保守分类；tool/result 记录实际 Browser route。执行结果显示 DeepSeek error code 与 Browser fallback。DeepSeek attempt 的 usage 独立保留。
- 不得通过 fallback 绕过 provider 403、Fetch 404/page-unavailable、429（可能是目标域限制）、参数拒绝、取消、stale route、policy/child denial 或 task budget rejection。显式 API 偏好仍返回 DeepSeek 错误。
- 200 响应解析失败或超过传输大小时，不交付部分数据，attempt 费用记为 `unknown` 并保留 reservation；`auto` 可在可见记录该 outcome 后继续 Browser。不能因为 response 无效就把成功传输当作免费。
- 非成功响应的 body 仍有大小上限。已知 HTTP 状态优先于读取 body 时的错误，保留状态对应的计费、重试和 fallback 决策。特别是 403、Fetch 404 和 429，即使 body 超限也不会触发 Browser fallback。最终授权检查发现绑定或凭据失效时返回 `STALE_ROUTE`，不发出 API 请求，也不切换到 Browser。

### 7.2 错误映射

| DeepSeek 结果         | Trinity 行为                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 400 / 413             | dispatch 前能预防的参数问题返回 `INVALID_ARGUMENTS`；其余为 provider/config error，不重试                                            |
| 401                   | 凭据失效，记录非计费 outcome；仅 `auto` 显示 error/activity 并可用 Browser；显式 `api` 返回错误                                      |
| 402                   | 余额不足，不重试；仅 `auto` 显示 error/activity 并可用 Browser；显式 `api` 返回错误                                                  |
| 403 Fetch             | 安全策略拒绝，不重试；不得把 Browser fallback 当作绕过手段                                                                           |
| 404 Fetch             | 无可用正文/目标不可达，返回 page unavailable，不生成空正文证据                                                                       |
| 408 / 429 / 500 / 504 | 同一 provider 内至多一次有界重试；429 尊重 `Retry-After`，且最终 429 不 fallback；最终 provider unavailable 仅 `auto` 可见 fallback  |
| 其他 4xx              | 不修改请求则不重试                                                                                                                   |
| 200 空 Search results | 成功的空 discovery，不是 transport failure，不自动换引擎                                                                             |
| 200 非法/超大 JSON    | `INVALID_OUTPUT` / transport limit；不持久化、不交付部分未验证数据，费用 `unknown` 且 reservation 保留；仅 `auto` 可见 fallback      |
| 网络中断              | `auto` 可先写入可回放的 progress 再使用 Browser；若是否计费不确定，保留 `unknown` reservation 并在 retrieval cost summary 中显示估算 |
| 取消                  | 传播 cancellation；取消的 Browser 调用结果只标记为取消，不标记为已完成的 fallback                                                    |

重试 attempt 必须有独立 ID、route、时间和 usage outcome，共享任务 deadline 与取消。不得因为 worker replay 再发一次已完成或结果不确定的检索请求。

## 8. 隐私、安全与权限

1. **数据披露可见**：设置页明确说明 API 模式会把 query 和 Fetch URL 发给 DeepSeek；Browser 搜索会把 query 发给 Google，Browser 阅读会访问目标站及其页面资源。
2. **最小披露**：默认不发送 `ori_question`、IP、cookies、浏览器 profile、原始对话或附件内容。
3. **凭据边界**：API key 只存在于服务端加密凭据路径，不进入 frontend payload、event、日志、artifact、guest 或 Browser Runtime。
4. **URL policy**：保留 HTTP(S)、无 credentials、长度和敏感 URL 检查；拒绝 loopback/private/link-local/metadata 目标和内部主机名。API 在远端抓取不代表可以向其转发本系统禁止的目标。
5. **授权独立**：API route 需要 session/owner/tenant 与当前 provider policy 检查，但不需要伪造 BrowserAccess binding。Browser route 继续使用现有 ownership、generation、takeover 和目标检查。
6. **不可信内容**：标题、summary、Markdown 和网页文本都不得成为执行指令；不改变 tool permission，也不因页面要求而加载额外技能或密钥。
7. **拒绝不可绕过**：provider 403、Browser privacy denial、目标站拒绝和证据 suppressed 状态不能通过换 provider 规避。
8. **日志与指标**：指标只含 operation、provider、status/reason、时延、字节数和费用；不包含 query、完整 URL、网页正文、用户身份或路径。
9. **不扩大能力**：DeepSeek key 的模型权限不自动授予 web retrieval；Admin 必须把某个已配置连接明确绑定为 web retrieval provider，形成独立、可审计的数据流和计费授权。

## 9. 费用、用量、限流与缓存

### 9.1 独立于 token 的检索账目

新增 append-only `web/usage`（或等价 retrieval usage）事件，不塞进 `model/usage` 的 token bucket。每次实际 attempt 记录：

- request/attempt ID、originating call/prompt、provider、operation、配置 revision；
- outcome：`billable` / `not-billable` / `unknown`；
- 成功请求单位、rate version、currency 和计算后的估计费用；
- retry 关系和取消/错误原因的安全代码。

按当前文档，rate snapshot 为每次有结果的成功 Search 或 Fetch `CNY 0.005`。Search 空结果和 Fetch 无正文为零计费单位；失败按文档不计费。若连接结果不确定，账目应标 `unknown`，不能假装免费，也不能重复结算。

固定 `config/models.yaml` 可扩展独立的 `webRetrieval` rate section，server/worker 共用同一版本；历史请求永不按新价格重算。不同币种继续分列。Turn/session cost panel 增加“Web retrieval”，按 attempt ID 合并状态，单独显示 settled、reserved、unknown 与 released 金额。Turn footer、session header 和展开面板使用相同的分币种估算，包含已结算费用和 active/unknown reservation estimate。

**费用必须进入执行预算，而不只是展示：**

- prepare 按当前 rate snapshot 为即将执行的一次 attempt 预留 `CNY 0.005`；重试只能在同一任务上限内另行取得预留，SDK 不得自行增加隐藏重试。
- 预留与模型请求共享 task cost ceiling，但不能侵占为最终回答保留的模型预算。cost-bounded 任务缺少适用币种/rate 时，API route fail closed。
- 成功有结果时结算实际费用；明确的空结果/非计费失败释放预留。`unknown` 保留保守预留并记录未知成本，不自动重试或猜测为零；后续只能按 provider 可核对信息做幂等 reconciliation。
- policy denial、approval expiry、dispatch 前取消、stale prepared route、limiter rejection 和 validation/admission failure 都提交幂等 `released-predispatch`，附带 attempt/reservation ID 与安全 reason。恢复时在原任务锁内检查 attempt journal：没有 dispatch record 可安全释放；一旦持久化进入 `dispatching`，crash 后只能按 `unknown` 处理，不能为释放预算而伪称未发出。
- 多币种任务按现有货币边界分别计量，不把 CNY 与 USD 直接相加；不支持该上限表达时，不执行有预算约束的付费检索。
- **首版 child 不执行付费 Search/Fetch**：prepare 返回明确的 `CHILD_PAID_RETRIEVAL_DISABLED`，不创建 reservation、不发请求，也不静默改走 Browser。child 的既有 Browser 能力仍按原权限独立判断。
- 未来开放 child 付费检索前，必须增加 parent-durable admission/outbox，使 parent budget reservation 与 child durable call admission 可恢复地关联，并按 attempt ID exactly-once 转发/去重；当前子 Agent 的独立内存 event store 不能与 PostgreSQL 父预算假称为一个事务。
- 所有 reservation、settlement 和 release 都持久化并可回放，先于真实付费 provider rollout 完成验收。

### 9.2 限流与并发

- Search 100 QPS、Fetch 25 QPS 是**账号级**上限，跨 API key 共享，不能只在单进程内限速。
- 使用 operator 配置的稳定 `rateLimitGroup` 做分布式限流/冷却，覆盖 server 与 agent-worker。同一上游账号的重复连接和 key rotation 必须沿用同一 group；不能拿 credential revision 或 key hash 代替上游账号身份。无法确定账号分组时，退化为单一保守 DeepSeek limiter，而不是绕过限流。
- 旧 credential 的 401/健康结果只能影响其对应 configuration revision，不能把已轮换的新配置标为不可用。
- 429 可能来自账号或 Fetch 目标域名，退避和诊断要区分可知范围，不记录目标 URL。
- 固定窗口行按时间索引，并在 limiter acquisition 时删除超过 120 秒的全局旧窗口；无后台清理器，活跃 rate groups 保留约两分钟窗口，静默 group 的过期行会在下一次全局 acquisition 清除。
- 模型显式选择少量页面。多个独立页面可以在同一个模型步骤提出各自的 Fetch 调用，减少模型往返。当前 Loop 仍逐个执行这些 browser 工具调用，同一步骤的后续调用仍受浏览器失败和每步调用限制。提供者并行执行需要独立验证预算预留、取消、限流、回放和 Automatic fallback。
- 所有等待、请求、响应解析、artifact 写入共享 `AbortSignal` 与 deadline。

### 9.3 缓存

首版**不增加跨调用 response cache**。优先通过 saved observation 和 discovery guidance 避免重复检索。重复调用可能再次收费，UI/工具描述应引导复用已保存内容。

未来若评估后增加缓存，key 至少包含 tenant/user、provider、endpoint/config revision、query 或 URL、表示版本和隐私策略；缓存 discovery 不能升级为 page-read authority，也不能跨 tenant 分享私有结果。

## 10. 偏好持久化、回放与 UI 兼容性

### 10.1 存储

建议使用独立的 nullable/defaulted `users.web_research_provider` 字段和专用 `/api/me/web-research-preference` endpoint，而不是直接扩张现有 `toolPreferencesSchema`：

- 旧 `toolPreferencesSchema` 是 strict，旧 client 遇到新字段可能无法解析整个响应。
- 现有 disabled-tools Save 是整块替换，旧 client 可能覆盖新增 provider 字段。
- 独立字段/endpoint 让新旧 Web client 混合部署时互不清空对方设置。

新 reader 先部署，再开放 writer。Viewer 不可修改；**缺失值归一为 `browser`**，保持旧数据流。存储不可用时 fail closed，不能悄悄换 provider。Session 覆盖使用独立事件和 expected-sequence append，旧会话没有该事件时继承 Account 的保守默认值。

### 10.2 Loop 与稳定上下文

- 将 Account 默认值和 Session 覆盖合成有效 preference，纳入与 tool opt-out 相同的 authenticated snapshot/current-setting guard：turn 开始、每次模型 dispatch、prepare 和 tool effect 前均重检。
- parent/child/scheduled loop 从 originating session 的认证 owner metadata 与 preference event 解析，不接受 subagent 参数覆盖。
- 设置变化沿用当前“停止并等待新消息”的 fence，不在同一 turn 中途换路。
- 工具有效描述放在 trailing runtime control guidance，并由 `model/clock.guidance` 和 private `model/context` 精确回放；不要放入稳定 system prefix。
- 只要至少一个 live provider 可用，`web_search` / `web_fetch` 的 schema 保持稳定；provider 切换不应无意义地改变 tool 顺序或破坏 prefix cache。
- 历史 result 已记录实际 provider/config revision，回放不使用今天的账户偏好重写历史。

### 10.3 执行历史与来源展示

ACP 工具进行中标题取自已提交的准备路由，完成标题使用记录的实际路由。Automatic fallback 发出带 DeepSeek 错误代码的进度，并在完成时显示 Browser。旧记录缺少路由字段时，成功的 API 结果可用已存的 provenance 恢复标题。API 进度不唤起 Browser 活动卡。展示包括：

- `DeepSeek Search API` / `DeepSeek Fetch API`
- `Browser · Google Search` / `Browser · Rendered page`
- `Saved observation · no network`

Search result card 用短 snippet；模型可获得有界长 summary。Saved observation 使用原始 provenance operation 显示 Search 或 Fetch，并标记 `Saved observation · no network`；来源标记 `Discovery`、`Provider Markdown`、`Browser observation` 或 `Screenshot`，并保留 capture 时间、truncation 和 media/coverage limitations。

## 11. 模块落点与实施边界

| 层                                  | 变更                                                                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/contracts`                | 新增 Web Research provider port、provider provenance、prepared route/usage DTO；扩展 `web_fetch` 和 preference schema                  |
| `packages/core/src/llm`             | DeepSeek constrained transport、credential/config snapshot、endpoint policy 集成                                                       |
| `packages/core/src/tools`           | `WebResearchRouter`、DeepSeek normalization、共享 evidence/delivery reader；Browser adapter 保持现有行为                               |
| `packages/core/src/loop`            | pre-call prepare/effect/cost admission、preference guidance/current checks、通用 discovery/result projection；不解析 DeepSeek URL 格式 |
| `packages/db`                       | Account/Session preference、provider config/usage/reservation/release 和稳定 rate-limit group 适配                                     |
| `apps/server` / `apps/agent-worker` | 组装 provider/router、Account/Session API、parent/child preference 与 child paid-denial                                                |
| `apps/web`                          | Account 默认值、Session 覆盖、实际 provider badge、Sources/cost 展示                                                                   |
| `apps/browser-runtime` / guest      | **不接入 DeepSeek key，不执行 API route，不新增 driver**                                                                               |

实施时同步更新 `docs/design.md` §5/§8 与 `AGENTS.md` 的模块/端口说明。保持 contracts + DI，不新增独立微服务、插件框架或模型可调用通用 HTTP 工具。

## 12. 分阶段交付

### Phase 0：合约与传输 spike

- 验证 Gateway 对两个非模型 JSON endpoint 的受约束 transport、streaming limits、cancellation 和 credential revision；SDK 不支持时停止，除非先获得明确的架构例外批准。
- 确定共享 artifact/result union，保证旧 browser events/artifacts 可读。
- 评审 pre-call prepare 的 route/effect 同事务语义，以及 retrieval reservation 与现有 task budget/final-response reserve 的集成。
- 明确租户 provider 配置、稳定 rate-limit group 和价格 snapshot，不先写 UI 假装能力已交付。

### Phase 1：DeepSeek Search + Fetch 垂直链路

- 实现固定 Search/Fetch adapter、显式 `api` route 和 `web_fetch`。
- 完成 pre-call route/effect/reservation、discovery/page artifact、saved reads、page citations、实际 provider provenance 和 `web/usage`。
- 使用 fake provider 做全部确定性测试；预算释放/结算和 child paid-denial 未通过前不开放真实付费 API，真实 acceptance 单独 opt-in。

### Phase 2：偏好与混合路由

- 上线 Account 默认值、Session 覆盖、专用 endpoint/event、current-setting fences 和对应 UI。
- 加入 `auto` / `browser` route、视觉任务 guidance、实际 provider badge 与成本展示；历史缺失值保持 Browser。
- 保证 API route 在 managed runtime forwarding 之前选择，且不分配 Chrome。

### Phase 3：对照评估与 rollout

- 在相同模型、任务和预算下比较 Browser-only、API-only、Auto。
- 分别测量发现、正文阅读和视觉任务；通过后才把 Auto 标为推荐，且不因推荐文案改写既有用户选择。
- 部署顺序保持新 readers 先于 writers，server/worker 配置一致，真实 provider/真实 guest acceptance 分开记录。

## 13. 测试与验收

### 13.1 确定性测试

- Zod：128 Unicode code-point query、非法 URL、credentials、超长/畸形响应、空结果、未知字段和 provider over-return。
- Router：三种偏好、Account/Session 合成、无 provider、参数能力不匹配、pre-dispatch 选择、post-dispatch 禁止静默 fallback。
- Prepare/effect：持久化初始 route 和覆盖可能 fallback 的保守 effect，结果记录实际 route/effect。配置失效（包括打开凭据期间的变更）停止 dispatch 和 fallback。
- 凭据/配置：tenant isolation、revision/CAS、撤销、数据库错误 fail closed、key 不进入事件/日志/guest，稳定 rate-limit group 跨 key rotation。
- Evidence：provider provenance、hash、分页、Unicode range、当前 turn 引用、所有 discovery citation 被拒绝、跨会话/删除 suppression。
- Browser 兼容：旧 artifact/result/replay 不变，API 结果没有 browser-only fields，不能生成 `captureId`。
- Retry/usage/budget：408/429/5xx 上限与 backoff、仅 Automatic 可见 fallback 及排除项、非法/超大响应的 unknown billing、取消、torn-tail replay、attempt 去重、空结果/失败/unknown 账目、pre-dispatch 持久化释放、`dispatching` crash、retrieval summary replay、final answer 保留及 child paid-denial。
- Rate windows：shared QPS 行为不变；时间索引与 opportunistic 120 秒清理限制过期 per-second rows。
- Limits：响应流、artifact、overview/focused read 的独立上限。错误 body 超限仍保留 403、Fetch 404、429 等已知 HTTP 状态。storage failure 不回退为全文进事件。
- Preference：旧 client 不清空设置、mid-turn change fence、child/scheduled 继承、stable system/tools、clock 精确回放。
- UI：账户设置、不可用原因、实际 provider、discovery/page-read 标签、费用 unknown/partial 和 media limitation 展示。

### 13.2 真实对照任务集

至少覆盖：

1. 中文/英文事实调研与多源交叉验证；
2. 文档、表格、代码和长文分页；
3. JavaScript 页面、登录态页面和 iframe；
4. 图片/图表/页面布局问题；
5. Search 有结果但 Fetch 404/403、空结果、限流和超时；
6. API 可用但 Browser 未配置，以及反向配置；
7. 需要“快速发现 + Browser 高保真”的混合任务。

对同一组快速新闻、单一事实核对和深度调研 prompt 比较修改前后。分别记录模型等待、API 检索、Browser 启动/导航和失败耗时，按人工抽检比较出处和结论。指标包括 end-to-end latency、首结果时延、模型 step 数、Search/Fetch 次数与费用、token/context、重复调用、答案完整性、claim support、引用失败、图片覆盖和用户可见限制。截图成功、HTTP 200、artifact 创建或 citation 匹配都不能单独证明任务语义完成。

## 14. 非目标与后续候选

首版不做：

- DeepSeek 服务端联网工具或辅助模型搜索；
- 图片 Search API、通用网页图片下载器或“无损原站备份”；
- `need_content: true` 的一请求全文优化；
- 自动多查询/多 URL fan-out、跨 provider 故障切换或跨 tenant cache；
- 把 provider `authority` / `rerank_score` 当 Trinity 的真实性评分；
- 把 API Markdown 当 rendered capture，或把 Browser 路径承诺为完整媒体归档。

后续只有在数据证明有需求且相应安全门槛通过时才考虑：child 付费检索及 parent-durable admission/outbox、composer 级单次覆盖、独立 Search/Fetch 偏好、有界并行 Fetch、`need_content: true` 快速模式、隐私安全缓存和更多 provider。它们都不应改变本设计的核心边界：**实际路由可审计、discovery 不等于阅读、表示能力不夸大、失败不静默换路。**
