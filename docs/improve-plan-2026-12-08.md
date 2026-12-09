# Messaging, delivery and permission continuity — 2026-12-08

2026-12-09 follow-up. The report-generation and delivery design now uses
workspace files with paths in `final_response.artifacts`. Web opens those paths
in the Workspace viewer, and Telegram uploads the files through the authorized
session Sandbox. Separate sends use `send_message.artifacts`. References to
immutable report documents below describe the prior inline report format,
which remains supported for historical messages. See [design §21.13](design.md#2113-account-telegram-integration).

Status: implemented in this checkout; deployment and live-channel acceptance pending. The Kimi Code forced-tool-choice fix was deployed during diagnosis. Messaging continuity requires migrations 0045–0046 and matching server, agent-worker, control-worker and Web. Implementation and release evidence belong in [project-progress.md](project-progress.md) and [production-checklist.md](production-checklist.md).

## 1. Goal and governing references

A user should be able to request work, obtain the answer and requested documents, and receive them through the intended integrated IM channel. Moving between Telegram and Web, retrying a failed turn, or discovering a disabled tool must not silently lose the task, delivery destination or completed work.

Treat this as one coordinated product change across permissions, conversation execution, documents, delivery and UI. Unlocking a checkbox or adding a menu entry alone does not meet the goal.

Follow [design.md](design.md), [approval-strategy.md](approval-strategy.md), [intent-execution-design.md](intent-execution-design.md), [refactor-as-personal-assistant.md](refactor-as-personal-assistant.md) and [always-on-channel-architecture-2026-12-05.md](always-on-channel-architecture-2026-12-05.md). This plan proposes replacing the current personal-Work-only sending restriction with consistent personal Chat/Work behavior. Update the affected governing documents and repository instructions together with implementation; do not silently relax unrelated permission or data-access fences.

## 2. Observed failures and current implementation

The inspected account had no disabled account tools, a paired Telegram connection, and agent messages enabled. Its Telegram conversation was a personal Chat with a policy denying tools other than prompt/public research. Telegram's tool policy explicitly skips `send_message`, its integration checkbox is permanently disabled with “Available in Work,” and the private-message outbox requires a personal Work session. Account permission therefore did not make sending available.

The incident exposed several independent problems:

1. An inbound Telegram request failed before model output because Kimi Code rejected forced tool choice. A synthetic SDK request succeeded with automatic choice; that adapter fix was deployed.
2. A Web retry generated the requested HTML report successfully, but the replacement prompt had neither the original Telegram reply marker nor a corresponding Telegram delivery record.
3. A later Web request to deliver the report encountered the Chat sending restrictions. The assistant described messaging as disabled without explaining the actual permission layers.
4. The conversation remained subject to Telegram restrictions when used from Web, while outbound reply delivery remained tied to individual inbound Telegram prompts.
5. The turn reported completion even though the requested Telegram delivery had not happened. The message menu offered no direct forwarding action.

Current code entry points:

| Area                              | Entry points                                                                                             |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Message actions                   | `apps/web/src/message-controls.tsx`, `response-actions.tsx`                                              |
| Telegram settings and policy      | `apps/web/src/telegram-settings.tsx`, `packages/contracts/src/telegram-integration.ts`                   |
| Effective runtime permissions     | `apps/agent-worker/src/main.ts`, `packages/core/src/loop/agent-loop.ts`                                  |
| Retry admission                   | `apps/server/src/server.ts`                                                                              |
| Telegram reply admission/delivery | `packages/db/src/telegram-chat-store.ts`                                                                 |
| Agent-requested sending           | `packages/core/src/personal-assistant/send-message-tool.ts`, `packages/db/src/private-message-outbox.ts` |

### December 9 terminal-output incident

The latest inbound report request (`01a25868-f302-7000-a944-d8048f021ea0`,
Telegram session `01a2462f-47b4-7000-8468-bb1767c61388`) ended with generation
error at seq 1361 after 282.9 seconds. Its three finalization attempts returned
prose rather than `final_response`. Candidates at seq 1305/1327/1358 contained
`"null"`, losing the draft, and the two recovery steps still exposed research
tools. Telegram accepted the subsequent failure notification at seq 1363; that
receipt did not establish successful report generation or file delivery.

The conversation policy was `workspace-write`, while the admitted/current
Telegram channel allowed public research and had no enabled file tools.
`write_file` was therefore correctly denied. Flattening the policies caused
runtime guidance to label this as a conversation denial. No file was created,
and no `requiredTools` capability event was committed because finalization never
succeeded. Repair now preserves the draft, restricts generation to the terminal
schema, rejects executable calls, keeps transport/truncation recovery in that
phase, and identifies denial provenance from the original policy layers.
The generated channel policy also retains the internal `task` bookkeeping tool,
so enabling file tools can satisfy the mandatory plan and verification gates.
This does not override an explicit conversation denial or grant file access.
File-tool enablement still requires the authenticated owner's choice. The same
terminal contract and recovery apply to Web and Telegram.

## 3. One product model, three sending operations

| Operation                      | Authority and expected behavior                                                                                                                                                                                      |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reply to an inbound IM request | The runtime returns the matching answer and requested documents to the authenticated originating conversation. This is inherent reply delivery, independent of the agent's `send_message` tool permission.           |
| User selects **Send to IM**    | An authenticated user selects an existing committed message/report, a verified destination and exact content, then presses Send. This is a direct user action, without a model call or a Work-only tool requirement. |
| Agent invokes `send_message`   | Available in personal Chat and Work when account/conversation permissions and destination consent permit it. Existing exact-content/destination approval and dispatch checks remain authoritative.                   |

“Always available” means automatic replies do not require an agent sending toggle, and Telegram adds no unconditional prohibition on `send_message`. It does not override explicit account/conversation denials, owner consent, revoked bindings, role restrictions or unavailable capabilities.

Do not expand this change to team-session sending, arbitrary recipients, groups or cross-user messaging. Keep these outside scope until their destination and authorization models are explicitly designed.

## 4. Permission consistency and explanations

Provide one effective-capability resolver through contracts and dependency injection, reused by settings, runtime tool advertisement, pre-dispatch validation and user-facing explanations. It must identify which layer limits an operation: account policy, conversation policy, channel grant, session support, integration state or required approval. Missing/error states fail closed.

- Remove the hardcoded Work-only UI, Telegram-policy and outbox restrictions together for eligible personal Chat sends.
- Make Telegram sending follow account permission and explicit conversation restrictions instead of adding an unchangeable channel denial. Distinguish permission to use tools from consent to receive messages.
- Show inherited, explicitly disabled, approval-required and unavailable states accurately. An account-level allowed setting is not a promise that every destination or operation is usable.
- Preserve explicit custom conversation denials. Identify generated Telegram default policies separately before migration; do not broadly rewrite all matching-looking policies or enable unrelated tools.
- Define the channel-policy boundary explicitly: Telegram-origin prompts retain their admitted channel grants plus current-preference checks; Web prompts use the authenticated Web admission policy and explicit conversation restrictions. Legacy generated policies need an audited migration, not a route-dependent bypass. Choosing Web must not erase explicit restrictions.
- Give the assistant bounded, replayable capability explanations. “Disabled in this conversation” and “Telegram disconnected” must not become the generic claim “this environment cannot send messages.”

## 5. Disabled-tool choice and task continuation

When an authorized user request requires a disabled tool, present a trusted app card rather than ending with a refusal:

> **Enable messaging to continue?**
>
> To send this report to your verified Telegram destination, this task needs `send_message`. It is disabled in this conversation.
>
> **Keep disabled** · **Enable and continue**
>
> Scope: **This task**, with conversation/account scope offered only when the user is authorized to change it.

Requirements:

1. The agent may report a required capability; it cannot grant itself permission. Use bounded Zod contracts and durable request/decision events. This is not an LLM-callable approval or settings-mutation tool.
2. The server derives and validates the blocking layer, source request, tool, owner, tenant, allowed scopes and current settings revision. Never trust a model-supplied denial reason or destination as authority.
3. Default to the narrowest supported task scope. A task grant cannot override an account/admin denial; offer the authorized change at the actual blocking layer or explain why no change is available. Broader grants require explicit selection.
4. Persist the authenticated decision before acknowledging it. Keep disabled leaves settings unchanged and records the blocked deliverable; complete independent work when possible without repeatedly asking.
5. Bind a pending request to the original task across navigation/reconnect. Disabling, closing, cancellation, expiry and superseding input must fence stale continuations.
6. Enabling a tool does not approve its consequential effect. Show the exact destination, content and attachments through the existing effect-approval path where required.
7. Continue through a durable continuation admitted with fresh authenticated authority and current policy. The existing runtime aborts on changed tool preferences; do not bypass that check or mutate an in-flight permission snapshot. Preserve the original request, corrections, budgets, completed work and artifacts. Never repeat completed or uncertain effects.
8. Do not infer that a denied tool is needed merely because the model requested it. Validate actual tool availability and reject invalid requests. Disconnected integrations get a connection action; unsupported operations get a precise explanation, not a misleading Enable button.

## 6. Message menu: Send to IM

Add **Send to IM** to the message three-dots menu for committed, accessible user messages and assistant responses. Exclude progress, reasoning, removed messages and incomplete streamed output. An assistant report includes its summary and document attachment by default.

Flow: **More → Send to IM → select integrated channel/destination → review content and attachments → Send → delivery status**.

- Discover current owner-bound destinations and their real capabilities. Preserve a configured default without silently switching destinations when it is unavailable.
- Telegram supports report/document delivery today. Other integrations must advertise their supported content and setup status; do not imply equivalent WeChat or other-channel document support without implementation and acceptance.
- Resolve source content from authorized immutable message/artifact references on the server. Never trust arbitrary client-supplied workspace paths, recipients or document bytes as proof of access.
- Preserve requested document format, authored HTML and source links. Reuse existing safe Markdown-to-HTML conversion and channel formatting. Do not send reasoning or the whole conversation.
- The authenticated review-and-Send action authorizes the exact manual send. It does not grant the model a tool permission or require a redundant model approval round trip. Apply the manual-action authorization and destination consent checks explicitly.
- Support idempotent submission and recovery from lost acknowledgements. An intentional second send is a new explicit operation; network retries of the first submission are not.

## 7. Delivery continuity and shared infrastructure

Use shared delivery contracts and dispatch primitives for automatic replies, manual sends and agent sends, while retaining each operation's distinct authorization provenance. Keep Work notices, clarification replies and scheduled follow-ups explicit; do not merge their meanings into ordinary replies.

Every delivery should identify its source message/report, originating prompt and any replacement lineage, authenticated owner, bound destination, authorization kind, content/attachment references, idempotency identity and provider outcome. Use durable PostgreSQL records; events project relevant status to ACP/Web. Credentials remain exclusively server-side/control-worker-owned.

For Web retries of inbound IM requests, deliberately retain the authorized original reply target and create a new delivery intent for the replacement prompt. Recheck current ownership, consent and source visibility. Copying a reply marker alone is insufficient. Do not alter the accepted historical delivery or replay the failed turn. Normal Web follow-ups do not automatically inherit external sending authority merely because they occur in a Telegram-named Chat.

Track at least pending, dispatching, provider accepted, confirmed failed, outcome unknown and cancelled states. Commit a dispatch claim before I/O. Confirmed retryable failures can retry under bounded schedules; unknown sends must not repeat automatically. Recheck access, destination binding, applicable quiet hours and content authorization immediately before dispatch.

Delivery recovery sends the existing committed artifact, without model regeneration. Preserve current suppression of duplicate generic Work notices when the corresponding immediate tool message was accepted or is uncertain. Deduplicate within the relevant intent; do not suppress unrelated destinations, clarifications or explicit new sends.

## 8. Completion, errors and observability

Show generation and delivery separately: **Report generated · Telegram delivery pending/accepted/failed/unknown**. Provider acceptance is not proof of device delivery or reading.

An agent-requested delivery remains pending or incomplete until its required outcome settles; generation completion alone must not claim the whole request succeeded. Manual forwarding has its own operation status and must not rewrite the historical task result. Keep original append-only execution events intact and derive the combined user-facing state from generation and delivery records.

Provide actionable recovery: retry confirmed failed delivery, reconnect a channel, review permissions or inspect an uncertain send. Give the model delivery receipts only when it needs to reason about the current task; never fabricate success from a queued intent.

Retain safe provider diagnostics and route receipts. Distinguish request-format incompatibility from bad model settings where evidence permits, without exposing provider bodies, prompts, keys or recipient identifiers. The Kimi incident demonstrates that process readiness and a successful model probe do not establish delivery readiness. Logs and metrics remain free of content, identities and secrets.

## 9. Coordinated implementation and rollout

1. **Contracts and design:** define effective capability reasons, capability-change requests/decisions, source/destination references, manual send intents and delivery status projection. Update the conflicting Chat/Work policy guidance. Reuse existing ports and ACP; no new plugin framework or per-component event protocol.
2. **Durable backend:** implement capability resolution, permission continuations, retry delivery lineage, manual-send authorization and shared dispatch behavior. Inventory existing policies/outboxes before defining any migration. Follow schema → generated migration → SQL review → migrate; preserve historical events and unknown-effect fences.
3. **Product UI:** ship consistent settings explanations, disabled-tool cards, Send to IM previews and delivery status/recovery controls. Preserve drafts, focus and streams across navigation.
4. **Acceptance and deployment:** deploy compatible readers before new event writers, with matching server, worker, control-worker and Web versions. Disabled/unmigrated deployments report unavailable. Record migration, rollback constraints and release evidence in the progress/checklist documents.

Ship this as a coherent capability. Backend contracts can land incrementally, but do not expose an enabled checkbox or menu action until the complete authorized dispatch and status path works. This document does not itself authorize a deployment or external message send.

## 10. Acceptance matrix

| Journey or boundary                                 | Required evidence                                                                                                                            |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Inbound Telegram request                            | Matching final summary and requested document reach the original reply target, without `send_message` permission.                            |
| Provider failure → Web retry                        | Replacement preserves the authorized reply lineage; report is generated and delivered once. Historical failure remains intact.               |
| Web response → Send to IM                           | Preview matches the selected committed response; correct summary/document reaches the selected verified destination without a model call.    |
| Agent send in personal Chat and Work                | Same effective account/conversation rules, exact sending approval and current destination checks apply.                                      |
| Account allowed, conversation denied                | UI/model identify the conversation blocker; no misleading account-disabled explanation.                                                      |
| Disabled tool → Keep disabled                       | No grant/effect occurs; independent work can finish and the blocked outcome remains explicit.                                                |
| Disabled tool → Enable and continue                 | Authenticated scoped decision persists, task resumes with fresh policy, original request/artifact survives, completed effects do not repeat. |
| Revocation, expiry, cancellation, superseding input | Stale capability cards, grants and pending sends cannot dispatch.                                                                            |
| Acknowledgement lost, rate limit, process crash     | Idempotent admission and durable claims prevent accidental duplicate sends; unknown effects remain unknown.                                  |
| Multiple channels / unsupported attachments         | No silent destination switch or document-format downgrade; unsupported capabilities explain the limitation.                                  |
| Navigation, refresh, concurrent settings edits      | Pending choices/status survive; revision conflicts and current ownership fences are enforced.                                                |
| Security boundaries                                 | Cross-tenant/owner access, removed sources, arbitrary recipients/paths, unauthorized role changes and account-policy bypass are rejected.    |
| UI and runtime reporting                            | Task completion and delivery status remain distinct; provider acceptance is never represented as device receipt.                             |

Use deterministic contract, policy, database and dispatch tests plus browser flow checks. Retain separate opt-in real-provider/Telegram acceptance with an explicitly authorized test destination. Passing unit tests, synthetic probes or container readiness checks alone is not completion evidence for this plan.
