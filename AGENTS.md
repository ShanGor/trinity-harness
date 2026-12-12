# AGENTS.md — Trinity Harness

Repository instructions for coding agents and contributors. User requirements take precedence over this file; repository guidance takes precedence over reference implementations.

## 1. Start here

Trinity Harness is a multi-user browser ↔ server AI agent platform for coding, research and other tasks.

- Read [docs/design.md](docs/design.md) before acting; it governs architecture. Read the relevant topic documents below before changing their mechanisms. Clarify consequential uncertainty rather than guessing.
- Make the smallest change that meets the user's goal, follow existing style, and avoid speculative abstractions. Do not add feature-enable switches when configured adapters and capability negotiation already determine availability; additional rollout controls need a concrete requirement.
- `ref/deepseek-harness` and `ref/opencode` are gitignored, read-only references. Borrow ideas, never import their implementations or copy large code blocks; respect licenses. Reference upgrades follow design §20.
- Implementation status and release gates belong in [docs/project-progress.md](docs/project-progress.md) and [docs/production-checklist.md](docs/production-checklist.md), not this file.

## 2. Stack and architecture

- TypeScript strict mode, Node.js 22+, ESM only. pnpm is primary; maintain npm compatibility. No `workspace:*`, `patchedDependencies` or `.pnpmfile.cjs`.
- Vercel AI SDK for provider access; no direct provider HTTP calls. Fastify + Zod, React 19 + Ant Design 5 + Vite, PostgreSQL 18 with pgvector + Drizzle, Redis 7+, Vitest, ESLint and Prettier.
- All module boundaries use ports in `packages/contracts`. Do not import another module's concrete implementation. Assemble services only in `apps/*` composition roots; business modules receive dependencies through injection.
- Extension points are contracts + DI + MCP; do not introduce a plugin framework.
- Session state is projected from the event log. Everything visible to the model must be replayable; never bypass events by directly editing message projections.
- PostgreSQL is authoritative. Redis Stream/SSE distribute events and may lose or truncate them. Server/worker services keep durable state in PostgreSQL, Redis or object storage, not local mutable state.
- Permissions, approvals and secrets fail closed on missing components, errors or timeouts.

## 3. Implementation rules

- Advertise tool parameter JSON Schema from Zod inputs, so server defaults stay optional. Object-only unions retain their alternatives and an explicit root object type for provider compatibility. Keep citation alternatives explicit; rejected notes do not invalidate successful source reads or create research requirements.
- Define cross-process/module DTOs with Zod and infer types using `z.infer`; shared frontend/backend schemas live in `packages/shared`, with port/event contracts in `packages/contracts`. Use discriminated unions for events.
- Require explicit public return types. Allow `any` only at external JSON boundaries, immediately narrowed with Zod. Use coded errors or Result types for recoverable failures; no empty catches or exceptions for normal control flow.
- Propagate `AbortSignal` through concurrent work. Give resources deterministic disposal. Use events or `AbortSignal.timeout`, not bare `setTimeout` polling.
- Treat `session_events` as append-only (`INSERT`/`SELECT`); never add application `UPDATE`/`DELETE` paths. Use transactions for multi-row writes and per-session locking for monotonic `(session_id, seq)` appends.
- Schema changes: edit `packages/db/src/schema.ts` → `pnpm db:generate` → review generated SQL → `pnpm db:migrate`. No runtime schema changes or `drizzle-kit push` outside local experiments.
- Validate bounded user input at boundaries. Keep secrets server-side and out of frontend payloads, logs and events; redact full file contents. Metrics must not contain secrets, prompts, identities or paths.
- Tool execution goes through Sandbox and policy checks; worker business logic must not spawn raw child processes. Out-of-policy operations require approval. Outbound web access uses the configured egress policy, off by default.
- Approval protects consequential effects rather than input syntax; follow [approval-strategy.md](docs/approval-strategy.md). Tool-owned preflight may allow routine reads/navigation, request a named consequence, or return no-effect unavailability for unknown targets. Never ask the user to approve unexplained pixels. Keep explicit denials/asks, sensitive-file gates, fresh evidence and ownership checks.
- Command allowlists match literal argv prefixes, rejecting shell expansion/composition except the supported bounded output filters. Sensitive paths are defined in `packages/core/src/tools/sensitive-files.ts`; reads and literal Bash references require approval. Reusable command grants and skill content cannot bypass policy. Persist authenticated approval decisions before replying; do not add an LLM-callable approval tool.

## 4. Read before changing a subsystem

The linked documents contain detailed invariants, deployment steps and acceptance limits. Preserve them when editing these areas.

| Area                                                        | Required reading                                                                                                                                                                                                                    |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Intent, context, plans, evidence, recovery and task budgets | [intent-execution-design.md](docs/intent-execution-design.md), design §6–7/§21.6; [intent-evaluation.md](docs/intent-evaluation.md) for semantic evaluation                                                                         |
| Chat/Work, conversation profiles, memory and workspaces     | [refactor-20261209.md](docs/refactor-20261209.md), [refactor-as-personal-assistant.md](docs/refactor-as-personal-assistant.md), design §11.5/§15/§21                                                                                |
| Typed browser tools, research and evidence                  | [browser-tool-design.md](docs/browser-tool-design.md), [browser-research-improvement-plan.md](docs/browser-research-improvement-plan.md), [web-research-provider-design.md](docs/web-research-provider-design.md), design §8.2–§8.3 |
| Managed browser, profiles and human interaction             | [zendriver-browser-design.md](docs/zendriver-browser-design.md), [runtime-implementation.md](docs/runtime-implementation.md), design §8.2/§21.3                                                                                     |
| Firecracker, guest routing, host networking and releases    | [deploy/firecracker/README.md](deploy/firecracker/README.md), design §21.4                                                                                                                                                          |
| Runtime delivery, VM lifecycle and scheduling               | [runtime-implementation.md](docs/runtime-implementation.md), [personal-assistant-runtime-architecture.md](docs/personal-assistant-runtime-architecture.md) (proposal; not a delivery/isolation guarantee)                           |
| Usage and pricing                                           | [usage-accounting.md](docs/usage-accounting.md), design §17                                                                                                                                                                         |
| Account roles, LLM configuration and outage routing         | [refactor-as-personal-assistant.md](docs/refactor-as-personal-assistant.md) §14, [improvement-plan-2026-11-17.md](docs/improvement-plan-2026-11-17.md), design §5.4/§12.1; [operations](docs/llm-configuration-operations.md)       |
| Deployment, event delivery and latency diagnostics          | [deployment-guide.md](docs/deployment-guide.md), design §21.5                                                                                                                                                                       |
| Memory evolution (semantic recall, facts, consolidation)    | [memory-evolution-plan.md](docs/memory-evolution-plan.md) (opt-in mechanisms; semantic/deployment gates remain open), design §21.10                                                                                                 |

### Intent and execution

- Preserve the committed user request and corrections across continuations. Plans, assistant proposals, topic labels, recency and historical permissions are not user requirements or current authority. Resolve consequential terminology with a focused source lookup; assumptions remain unverified.
- Keep bounded authorized same-session dialogue separate from preferences and model-directed cross-session recall. Enforce owner/tenant, exclusion and memory-revision fences before dispatch/effects. Keep exact request artifacts in private `model-context/`, inaccessible to generic blob/HTTP tools.
- Main context evolution follows [main-chat-context-plan.md](docs/main-chat-context-plan.md): prefer stable bounded segments and deliberate rebuilds over per-request window churn; date grouping never resets context. Cache reuse cannot override completed-turn filtering, source suppression or current authorization. Stable personal Main/Side professional segments are opt-in via `CONTEXT_SEGMENTS_ENABLED` (default false); use matching readers before writers and retain real-provider evaluation gates.
- New execution v3 uses a runtime-owned RuntimeFacts projection and explicit response artifact selection, with no model task bookkeeping or plan gate. See [improve-2026-12-09.md](docs/improve-2026-12-09.md). Recorded legacy v2 turns require a committed minimal plan before mutation/unknown-effect calls. Changed checks or interpretations require fresh evidence; unchanged checks retain dependency-valid receipts. Preserve legacy evidence semantics, candidate recovery and exact eligible command/result references. Never repeat mutations just to repair bookkeeping. Valid checks do not prove semantic completeness.
- Persist budgets, request/tool reservations, deadlines and safe retry schedules across replay. Unset task ceilings remain unlimited; configured step ceilings reserve a final response. SDK retries stay disabled; bounded runtime recovery honors provider timing and cancellation without repeating uncertain effects.
- Checkpoints preserve user input, loaded instructions, verification state and complete tool pairs; empty/truncated summaries must not replace history. Completed-turn model history retains input/final output and sources, excluding ordinary progress and historical tool output. Interrupted turns retain authorized unresolved user objectives.
- Children inherit authenticated permissions, original user-text provenance, cancellation and task budgets; keep delegated scope bounded. Child progress uses ACP, stays out of model history, and never substitutes for a final report. Runtime skills retain replayable instruction snapshots and cannot grant execution rights or scan outside the session root.
- Stop persists `turn/cancel_requested` before worker notification. Only the terminal event confirms an active turn stopped; preserve prompt fencing, torn-tail repair and terminal-error approval cleanup.

### Browser and guest runtime

- Build pinned Zendriver with the tracked profile, human-input, viewport-capture, frame-read and document-capture patches. Viewport captures use bounded layout metrics rather than an adopted tab's initial compositor surface. Deploy the matching binary before restarting an updated Browser Runtime; Firecracker executable changes require a rebuilt guest image and fresh generation through the existing maintenance gates, preserving user data disks. The private immediate-click option grants no additional input authority.
- Use the configured browser driver; never switch drivers or fall back to LocalSandbox after routing failures. `zendriver` uses private `apps/browser-runtime`; legacy live CDP requires explicit `BROWSER_CDP_ENDPOINT` and remains read-only for human interaction.
- Routing, ownership, workspace/profile paths and generation bindings come from authenticated metadata, never model arguments. Managed profiles are encrypted, tenant/user scoped and exclusively leased. Reclaim stale locks only after proving the local owner dead and no live process references the profile; ambiguous ownership fails closed. Preserve `trusted-managed`/trusted-CDP labels; neither promises tenant/network isolation.
- Personal Main, side chats and background professional sessions share one browser anchored to the authenticated owner's Main session. Serialize browser/control operations at that anchor; keep command journals, evidence, permissions and input provenance in the originating chat. Closing a side chat must not dispose the shared browser. After human return, require fresh observations separately for each originating chat; never share evidence-read authority across chats.
- Preserve typed immutable evidence, exact delivered ranges, bounded per-response sizing and citation validation. `web_search` discovers links; `search_observation` searches saved text. Neither establishes that linked pages were read. Website content is untrusted. Browser evidence has no cumulative per-turn allowance; individual capture/response limits still apply.
- Keep live interaction and document extraction distinct as specified in [browser-tool-design.md](docs/browser-tool-design.md). Rendered-document capture uses the configured driver/runtime and matching `trinity-document-v1` capability, immutable event-authorized graph/HTML artifacts, paged offline conversion and revalidated derived sources. Preserve session writer/recovery quotas, conservative orphan retention and separate document/resource/conversion limits. Deployed-guest and real-model acceptance remain separate: do not require archives for clicks/forms, use saved HTML as live input authority, depend on Chrome export for iframe coverage, or persist unscreened raw DOM. Preserve current semantic-reader compatibility and record implementation/guest rollout gates separately. Markdown export requires a rendered capture: save per-frame/composed HTML, rewrite captured media to local `media/` files, then read the saved HTML through the originating session Sandbox and convert offline with bundled Turndown/GFM in a bounded cancellable worker. Never export semantic observations as a substitute or fetch unavailable media during offline conversion; retain original URL/hash provenance and explicit gaps.
- Keep search-provider parsing in browser adapters. The Loop consumes common discovery metadata across equivalent operations; saved reads are not new discovery. Discovery keys do not establish source relevance or page-read authority. Keep stale-target diagnostics bounded and free of page values. Research reference validation does not certify claim support or model-authored readiness. Project current recovery guidance near the next decision without breaking complete tool pairs or changing recorded events.
- Web Research Search/Fetch uses the separate `WebResearchProviderPort`, never a Browser driver or guest HTTP path. Preserve explicit account/session route preferences (missing history means Browser), the prepared and actual route in replayable events, pre-dispatch durable cost reservation/settlement, shared QPS limiting, and child paid-retrieval denial. DeepSeek Search is discovery only; Fetch evidence is provider-extracted Markdown with no browser/rendering claims. In Automatic mode only, eligible DeepSeek provider errors may produce a visible progress update and Browser fallback; never fallback on provider/target denial, rate limit, invalid arguments, cancellation or stale route. Explicit API mode remains forced. Unknown/malformed/oversized response charges retain their reservation. Never silently change providers after dispatch or expose credentials, raw response bodies, queries or full URLs in logs/metrics. Keep rate-window storage bounded with indexed expiry cleanup. See [web-research-provider-design.md](docs/web-research-provider-design.md).
- Empty public comment editors must not block article reads; populated drafts and sensitive values remain protected, and editable controls remain excluded from model input targets. Keep table aggregates within capture/schema limits. Distinguish invalid arguments, page privacy and stale targets from channel failure; privacy recovery must not scope around protected content. Diagnostics expose bounded schema fields/codes, never page values or raw arguments. Treat internal error/blank captures as unavailable pages, including tab/document races. A responsive state probe after navigation failure authorizes fresh observation, not automatic effect retries or a claim that the destination loaded. Retain true transport/adapter failures and report limitations only for sources actually attempted. Preserve the shared browser after durably journaled page-only navigation failures or no-effect page/read limits; retain teardown/quarantine for cancellation, channel/schema/storage failures and uncertain input. URL classification must not relax scheme/credential/length checks.
- Whole-guest desktop delivery is specified in [guest-desktop-design.md](docs/guest-desktop-design.md). Preserve the distinct guest browser/Chrome identities, host-CID-checked fixed vsock endpoint, private X11 credentials, debugging-port firewall, desktop frame/focus fencing and the independent in-flight intervention gate. It is enabled on the local development node; production isolation and remaining acceptance gates are separate. Never expose raw RFB or silently fall back.
- Owner-only desktop watching uses `ManagedBrowserSession.readOnlyFrame` without taking control, allocating a browser or granting input targets. Recheck ownership, generation and control after capture; discard pixels on changes. Serialize captures with desktop intervention, keep another human-controlled view private, and exclude watch pixels from model evidence and durable events.
- Human viewer pixels are user-only, never model evidence. Preserve exclusive control, PG generation/epoch/sequence fencing, five-second frame freshness, drag cancellation, focus-bound keyboard tokens and metadata-only journals. Explicit new-tab recovery may omit a frame only under the same authenticated input fencing; it grants no page-input authority. Verified native bookmarks/settings may hand back control without pixels, retaining model-read denial and requiring web navigation. Unknown input effects pause/quarantine control and are never retried automatically. Human return requires fresh observations; explicit navigation/search must work after runtime disposal.
- Human takeover returns browser control after five minutes without applied browser input, using a durable activity deadline independent of polling/heartbeats and the connection lease. Preserve privacy-safe handoff, originating-session authorization/journaling, settled-operation and fresh-observation gates. Lease expiry, explicit pause and unknown effects remain paused/quarantined; idle return never creates a new prompt or restarts ended work.
- Guests receive no PG/Redis/provider/host credentials or proxy settings. Processes belong to a session/generation and require bounded stdio, cancellation and disposal. Never expose physical host diagnostics or escape paths to personal agents.
- `SANDBOX_PROXY_URL` configures host-provided egress for the entire guest (and locally launched managed Chrome), without changing control-plane networking or the host default route. Preserve owned bridge/firewall/DNS checks, scoped Docker forwarding, private/reserved destination blocking and the synthetic DNS pool exception. Production storage requires explicit host/provider encryption attestation; `none` is development-only.
- Host upgrades use the maintenance API and `scripts/release-firecracker-node.sh`: drain, stop through Node Agent, confirm local VMM shutdown, then upgrade. Failed/unconfirmed stops leave the node drained. Preserve active-VM guards, initialized DNS, build logs/images and test assets when cleanup is unsafe.
- Host-reboot recovery is automatic: the VM launcher (`trinity-start-vm`, running in the host mount namespace) reconstructs a missing or stale ephemeral namespace/TAP at start and then invokes the idempotent egress helper, preserving the existing volume, runtime identity and data disk (never rerunning the fresh provisioner). The sandboxed egress helper unit defers namespace reconstruction to the launcher because bind mounts do not propagate out of its isolated mount namespace; invoked directly in the host namespace it reconstructs with the same guards. The Node Agent reconciles stale durable environment states with real unit state at startup, so a VM lost to a host reboot lands on `stopped` and the next tool call wakes a fresh generation. Ambiguous failures still fail closed for the operator; the explicit `scripts/recover-firecracker-development-network.sh` repair remains available behind the maintenance gate.
- VM power state does not prove tool readiness. Fake/local fixtures and development images do not establish public search readiness or production isolation; retain separate opt-in real guest/jailer/network acceptance gates. Install/cache Noto CJK fonts where Chrome runs; guest font updates require a rootfs rebuild and fresh generation.

Manual Send to IM uses authenticated immutable message/upload references and explicit destination review, without a model call or agent tool grant. Capability requests and owner decisions are durable events; enabling admits a fresh scoped continuation, preserves root budgets and never authorizes its consequential effect. Preserve explicit restrictions and migrate only audited generated Telegram defaults.

For private messaging, bind the destination through authenticated preferences before approval. The `send_message` tool supplies content and timing. Automatic Work completion notices consult the outbox for an immediate send from the same prompt to the same destination before dispatch. Preserve separate clarification, failure and follow-up delivery.

Personal Work can wait for an answer across visits through a bound clarification outcome and a fresh authenticated prompt in the original session. Preserve outstanding check status, approval expiry, and fresh authorization for subsequent actions. Personal Work and scheduled task push require a separate owner opt-in, migrations 0029–0030 and quiet-hour/acknowledgement checks. See design §21.11. WeChat clarification replies require a verified private binding, a current accepted notice and migration 0037. Preserve atomic prompt admission and receipt deduplication. Advance the provider cursor only after admission checks settle. Telegram clarification polling uses one cursor per bot. Private `send_message` is available in owned personal Chat and Work and requires migrations 0038/0045–0046, verified opt-in, exact owner approval and dispatch-time revalidation. Keep channel credentials in the control worker. One-time Work continuations bind the finished event sequence and policy, and queue in the original session. Deferred private-message approvals persist the exact outbox intent and resolve it atomically. Never use a deferred receipt to authorize a different tool call. Durable file approval uses migration 0039 and requires exact call, current policy, bounded file evidence and a one-time dispatch claim. A claimed operation without a result must never repeat automatically.

### UI, delivery and accounting

- Telegram enrollment uses the authenticated account Integrations screen, PostgreSQL encrypted credentials, verified private chat pairing and explicit per-account consent. The control worker owns delivery and polls under a connection lock. Never pass bot credentials into guests, model contexts or event logs. Revoked agent destinations require fresh approval after reconnect. Ordinary paired Telegram text uses its own owner Chat, durable update deduplication and an admitted channel tool policy. Web turns use the conversation policy; Telegram-origin turns retain admitted and current channel restrictions. Sending inherits account and explicit conversation settings. Deliver the matching final response and document with a durable dispatch claim; authenticated retries retain reply lineage. Telegram can opt in to tools in the account Integrations screen. Require both the durable Telegram prompt policy and current channel preferences for live Browser access. Public Web Research must remain API-only unless the distinct live Browser grant is present. Preserve account and custom conversation policy denials. See design §21.13.

- Role/configuration changes follow design §5.4/§12.1: Admin > Expert > Member is the operation hierarchy, with restricted Viewer preserved. Migrate Developer to Member without automatic Expert promotion; account roles never bypass session/data/approval fences. Admins list/access only their own personal sessions and member-accessible team sessions; tenant administration grants no access to another owner’s personal conversation. Members may select supported bounded reasoning effort; output/reasoning token budgets, pinning and fallback overrides remain Expert-only. Connection forms accept inline API keys with one atomic Save; use direct provider/model selection, a default model and optional fallback settings rather than new routing profiles. Historical profile bindings require explicit selection after conversion; never rewrite their events. Keep credentials write-only and tenant-scoped, routing decisions replayable and fallback within the existing durable recovery/budgets; never replay tool effects. After database configuration activation, unavailable configuration/secret state fails closed rather than using stale environment settings. Record delivery status and release evidence in the progress/checklist documents.

- Account user management lives beside AI configuration in the Admin account menu. Retain tenant fences, the last active Admin and account history. Disabling an account fences subsequent authentication and dispatch, and password, role and status changes invalidate old bearer tokens.

- User-facing model text follows the current request's language from the first acknowledgment through progress and final output, unless the user explicitly asks for another language. English tool/source/runtime text does not change that language; TTS preserves the generated reply rather than silently translating it.

- Target conversation model: [refactor-20261209.md](docs/refactor-20261209.md) replaces Chat/Work kinds with role (main/side), profile (professional/companion), workspace (auto/selected/none) and trigger. New sessions write `kind='chat'`; `kind` remains only for replay and must not drive new capability branches. A delegated or scheduled task is a Side professional conversation; Task state is projected from events. Professional Side conversations without a chosen workspace allocate a durable folder named with the session UUIDv7; bindings remain immutable after creation. Companion is a separate package, contracts port and `companion_*` memory store with no workspace, sandbox, file/shell/browser tools or professional memory access. Existing Chat/Work sessions and policies remain for replay; do not bulk-upgrade them. Preserve Main identity, queued prompts, drafts, composer nodes/focus and streams across navigation; keep audit in the account menu.
- Phone turn completion is separate from ASR segment finalization: realtime uplinks stay open while collecting continuations, and all three paths share the 1.8-second silence window measured from local speech activity. Never stack a second full window after a delayed final or send provisional text. Explicit finish still requires confirmed ASR text; mute, interruption, hangup, session changes, approvals/work and disconnects discard unsubmitted collections and timers. PCM activity taps are local/ephemeral and must release their graph and transport resources.
- TTS style is authenticated account delivery metadata, never Agent instructions or memory. Keep the bounded contracts/shared schema, tenant/user-scoped `UserStore` persistence and explicit upstream `instruct` consistent across SSE and media downlinks; an active call pins its style until reconnect. Read failures must not silently switch to a different voice. The default local TTS deployment uses the Peach Qwen3-TTS Base speaker-embedding prompt stored on the TTS host; `instruct` controls delivery style while the reference prompt supplies the speaker identity. Phone presentation uses bounded per-request `delivery` hints committed with user/queued events and preserved on Main promotion; Loop guidance derives from the current committed prompt only. Brief/detail controls never shorten authorized tasks, grant approvals or change ASR text. Preserve text drafts/staged attachments and lazy one-sentence synthesis with epoch fencing. After answer/clarification playback and turn completion, automatically resume listening when unmuted and free of approvals; no Continue listening button is required. Phone captions reveal at PCM playback start, retain at most three sentences and preserve the full original in ordinary chat/details; stale player callbacks cannot advance captions. Typed spoken/detail blocks in `docs/voice-conversation-design.md` remain a conditional proposal.
- Voice call mode is a turn-taking speech layer over the current conversation, not a new session kind or Agent protocol; see [voice-call-design.md](docs/voice-call-design.md). Preserve dictation drafts, ordinary prompt/ACP events and manual approvals. Fence ephemeral ASR/TTS by call/utterance/response epoch; hanging up releases media without cancelling Agent work, while interruption may use the existing turn-cancel path. Foreground hiding ends the MVP call. Once microphone permission is granted, a bounded local pre-roll captures connecting speech; realtime handoff submits heard pre-roll through batch ASR before resuming and discards silence without persistence. Tool archival lets active provisional speech finish, while localized, deduplicated long-task hints use only active-tool stage and never raw child arguments/logs; final answers take priority. Streaming ASR (`/api/speech/asr/stream` WS proxy → Fun-ASR `/ws`) is delivered with the batch path as fallback; speech quotas are enforced server-side (`speech-quota.ts`, tenant quota row). The WebRTC media plane is delivered in both directions at the gateway (werift pure-TS adapter in `packages/media-gateway`: G.711 PCMU uplink to Fun-ASR; `media.speak` downlink pulls quota-metered Qwen3-TTS and paces μ-law RTP, settled by `media.tts_ended`). The browser `RTCPeerConnection` client degrades WebRTC → streaming ASR → batch; phone replies always use the delivered SSE TTS + PCM path rather than RTP downlink until real-browser/device playback acceptance. Signaling relay `/api/media/signaling`, one-time revocable media tokens and `concurrentMediaSessions` quota are delivered; TURN, AEC/barge-in (interruption stays explicit), media-quality metrics and RTP-downlink browser acceptance remain undelivered; see [webrtc-media-design.md](docs/webrtc-media-design.md).
- Keep the human workspace viewer on the authenticated session Sandbox route, with bounded listings/previews, private `model-context` exclusion, path/symlink containment and post-read authorization. Viewer reads never become model evidence; remote directory listing uses static bounded Node argv through the existing guest Sandbox route, with no local fallback or additional guest RPC requirement.
- Keep Browser/VM sidebar access independent of conversation/tool history. Use owned personal sessions and authenticated environment routes, with explicit wake/confirmed suspend. Recover transient browser 503s; only explicit unconfigured capability (501) selects preview. Retry state reads, never takeover/input. VM status cancellation must not quarantine or overwrite concurrent lifecycle state.
- Scheduling requires migrations and matching enabled server/worker/control-worker; disabled deployments show unavailable. Do not present proposed runtime capabilities as delivered.
- Use ACP types and `packages/client-acp` SSE handling, not private UI protocols or per-component EventSource logic. Repair Redis gaps from PostgreSQL before newer delivery and reconcile missing tails in bounded pages on idle reads; reconnect from delivered cursors with cancellable backoff. Vite must close incomplete upstream streams. Live chunks bypass committed-sequence deduplication. Preserve Pretext autosizing and stable message/history references.
- Show one assistant response per prompt with bounded progress and expandable execution history; display approvals/terminal states directly. Trinity answers retain Sources / View evidence metadata, without treating source collection as proof of truth.
- Message deletion appends `message/removed`; never rewrite execution events. Exclude the removed exchange from future context/recall and invalidate summaries containing it. Retry/amend commits replacement markers with the new prompt under an expected-sequence append check; editing active work requires confirmed termination, and only the last unsuccessful request is editable.
- Attachment originals deduplicate globally by verified bytes; session-scoped references govern access. Preserve independent writable workspace copies, durable upload operation recovery, and private pool keys. See [paste-handling-proposal.md](docs/paste-handling-proposal.md); originals currently use conservative retention without automatic collection.
- Usage derives from append-only `model/usage` events and per-request model/price snapshots. Preserve unavailable buckets/prices, separate cache from uncached input, count reasoning within output and never reprice history. Server and worker share only the fixed `config/models.yaml` catalog.

## 5. Verification and delivery

- Personal calendar changes follow [personal-calendar-design.md](docs/personal-calendar-design.md). Use pinned lunar-typescript for Chinese date conversion (ICU Chinese dates differ at some year boundaries). Preserve original Chinese lunar dates/leap policies, explicit source provenance, owner/revision fences and distinct reminder versus execution authority. Reuse the existing control-worker and schedule dispatch; calendar capture never grants external-effect permission.

- New/modified logic needs deterministic tests: unit tests for pure functions; jsdom + fake ACP for UI interactions; fakes/testcontainers for ports; fake LLM/tools for loop event streams. Event-sourcing changes must test crash recovery/torn-tail replay. Test focus/draft preservation and stable history while typing/streaming; inline antd/antd-x ESM in Vitest as configured.
- For code changes, run relevant `pnpm test`, `pnpm lint` and `pnpm typecheck`; report results and material limitations. Backend-only changes may omit frontend unit tests and vice versa; retain relevant end-to-end checks. Documentation-only changes do not require tests.
- On Linux, desktop vsock guard tests compile the small guest-side C proxy with `cc`; desktop image builds additionally require a static C toolchain.
- For repository UI interaction or visual inspection, use [.agents/skills/agent-browser/SKILL.md](.agents/skills/agent-browser/SKILL.md) and load the installed CLI's current core guidance before browser actions.
- Package import directions in ESLint follow design §5.3. Keep the workspace graph current when adding a package. Helm uses the dependency readiness route separately from process liveness.
- Architecture, boundaries, structure, stack or build/test workflow changes must update `docs/design.md` and this file. Register a new module in design §5, define its contracts port, then implement. Keep design rationale in docs and code comments focused on behavior/gotchas.
- Do not commit, push, rebase or otherwise mutate Git state unless explicitly asked. If asked to commit, use English imperative messages matching repository history, one concern per commit, and pass lint/format checks. Never commit secrets, build artifacts or large files other than lockfiles.

## 6. Privileged commands: human authentication

- For an authorized host action needing root, prefer `pkexec /absolute/path/to/program args` over `sudo` so the human can authenticate through the session's polkit agent. Explain the action and expected prompt first; authentication does not replace task authorization or maintenance gates.
- Keep elevation to one explicit command with reviewed arguments; avoid root shells. `pkexec` uses a minimal environment, so use absolute paths and do not assume user `PATH` or environment survives.
- Never request passwords in chat, pass them through tool stdin, or store/log them; avoid `sudo -S` and password piping. The human enters credentials directly in the authentication UI.
- If no reachable polkit agent exists (common over SSH/headless), `pkexec` may fall back to a textual agent. Do not collect credentials through agent tools; provide the exact command for the human to run in their own terminal. Exit 126 indicates dismissal; 127 can indicate authorization/authentication failure or another error. Inspect the result before retrying.

Reference: [polkit pkexec manual](https://www.freedesktop.org/software/polkit/docs/latest/pkexec.1.html).

### Single-host packaging

`./scripts/podman-services.sh start|stop|restart|status` operates existing application
containers without rebuilding, migrating or replacing them; use the same rootless
user as deployment. Start/restart use saved container configuration and verify
runtime readiness. Stop leaves host datastores, Node Agent and guest VMs running.

`./scripts/deploy-podman.sh` builds and starts the rootless single-host Podman
stack with Bifrost Bridge and the browser runtime, reusing host datastores and
ensuring the installed host Node Agent is running without restarting it. Read
`docs/deployment-guide.md` before changing this packaging; preserve configured
runtime drivers, same-path workspace mounts and private credential handling.

### Markdown Persona

For foreground Persona updates, an optional `sourceEventId` must match the current
authenticated committed prompt; field presence alone does not make it historical.
Keep earlier sources and `sourceEpisodeId` restricted to scheduled consolidation,
and retain exact unquoted source checks and all owner/revision/auto-save fences.

Keep personal memory explicitly bounded as background reference data, distinct
from user messages and conversation topics. Apply only relevant facts/preferences;
one requested fact is not a profile-inventory request. Preserve the exact saved
Markdown, source/revision fences and dialogue order; presentation guidance does
not certify semantic relevance or justify discarding arbitrary Markdown preferences.

Personal Persona is owner-scoped Markdown in `user_personas.content` with append-only `persona_events` revisions (design §21.7). Keep saves transactional, bounded, idempotent and revision-checked. Deliver exact Markdown as reference data through memory-selection events; never treat it as execution authority. Preserve team isolation, draft conflict recovery, legacy migration fallback and context-generation fencing. Model-directed `persona` updates may save stable current-user facts when automatic memory is enabled; explicit remember/correct/forget remains available when disabled. Require current-user source provenance, exact patches, current owner/profile/policy fences and an originating call journal; reject team/child writes. The committed profile patch call is its minimal pre-effect plan and does not require or replace a workspace task plan. Refresh only the exact acknowledged own-write generation after committing the tool result, retire earlier active recall pairs using `recallAfterSeq`, and preserve independent destructive-edit suppression floors. See design §21.8.

### Nightly memory review

Nightly reviews use existing durable schedules with `consolidation: review`; bind dates to the occurrence's preceding local calendar day, not worker wall time. Preserve the marker through prompt promotion. Review turns cannot write Persona and must not enter conversation recall indexing as independent evidence. Digests/proposals are source-linked review aids, never task state or authorization. Account History timezone is owner-scoped; schedule timezone remains independently recorded. See design §21.9.

Nightly review catch-up is the exception to ordinary missed-run skips: retain the PG due cursor until a terminal outcome, catch up seven local review dates oldest-first, and never duplicate queued work or retry cancellation/unknown effects. Permit at most three recall-only attempts with durable 5/10-minute backoff. Preserve original date/trigger and old-attempt authorization, current owner/source policy checks, pause boundaries and visible expired gaps. Replace old scheduler writers before rollout; see design §21.9.

Browser extraction metadata describes bounded top-document coverage, independently of navigation success and rendered pixels. Preserve embedded-document privacy checks, inaccessible-frame/shadow-root exclusions and legacy artifact compatibility; heading-only captures and structural counts never certify a complete document or export.

Rendered-document presentation uses closed typed CSS/SVG allowlists before persistence. `aria-hidden` alone does not make visible content ineligible; protected controls still require privacy inspection. Preserve historical HTML hashes for manifests without the presentation version. Inline SVG structure is distinct from captured PNG bytes; unsupported graphics/style values must remain explicit omissions. Deploy matching readers before updated writers; inline-SVG Markdown portability and deployed-guest acceptance remain separate limits.

### Export verification and new-file copies

Use successful export receipts for mechanical publication checks and inspect bounded warning/limitation summaries for material gaps. Exact task checks may name capture/export operations; screenshots do not establish a rendered capture. Do not repeat capture/export/copy to refresh bookkeeping. Simple literal workspace copies use the bounded Linux new-file adapter with exclusive creation and no symlink traversal. Existing destinations require a separate authorized replacement operation; no automatic overwrite or raw shell fallback is permitted. See design's 2026-11-14 export verification note.

Export task diagnostics now include bounded rejection reason/repair codes and event sequences from the shared eligibility projection. CSS grid cells represented by block spans remain inert HTML with `layout-html`; do not infer table semantics or repeat capture to clear representation warnings. See [the acceptance report](docs/export-verification-acceptance-2026-11-14.md).

Human workspace editor revisions use the authenticated Sandbox document capability and private durable workspace snapshots; preserve complete-text bounds, optimistic version checks, no-follow descriptor traversal and fail-closed interrupted locks. Legacy captured/proposed per-path snapshots are not complete workspace revisions. See design “Human workspace preview and editor revisions”.

### Workspace revisions and immutable artifacts

Follow [improve-20261211-workspace.md](docs/improve-20261211-workspace.md) and design §21.15. Professional root turns, interrupted recovery, queue exhaustion and human editor saves commit exactly one complete revision per applicable boundary through the shared fixed Sandbox script. Preserve per-workspace execution/revision locks, operation-ID idempotency, full-snapshot quotas, durable safety before restore, lock-owner liveness checks and append-only events. Never rerun file effects to repair revision/offload bookkeeping. Retain the latest durable recovery point and check all revision/artifact/delivery references before collecting objects.

Workspace `write_file`, `edit_file` and single-file `delete_file` do not use request-text authorization or routine approval under `workspace-write`; explicit `read-only`/`ask`/`denied`, sensitive paths, containment and private `model-context` remain fail-closed. Destructive Bash retains consequence approval. Scratch is per-session, outside workspace, fixed by the operator and excluded structurally from manifests/viewers/archives/artifacts.

Publish immutable artifact revisions only at accepted final-response/message/manual-send checkpoints. Keep outbox/Telegram pins atomic with intents/claims, preserve exact bytes across retries, never repeat uncertain sends, and retain independent revision/lineage tombstones for delete/undelete. Local BlobStore is single-node; only the configured S3/MinIO adapter advertises shared recovery. Guests never receive PG/object-store credentials. Migrations 0049–0051, matching control-plane readers/writers and the updated guest fixed-script payload precede activation; real S3, replacement-VM, guest and channel acceptance remain separate gates.

Workspace artifact links open the originating session drawer. Keep full human previews separate from model read excerpts; CodeMirror renders editor viewports while complete UTF-8 file edits are bounded to 5 MiB. Preserve private Sandbox staging and revision/conflict checks for large saves.

Human folder ZIP downloads use the existing authenticated workspace document/Sandbox path. Preserve no-follow descriptor traversal, private `model-context` exclusion, bounded complete archives, cancellation and post-read authorization; never use host filesystem or shell ZIP fallbacks. See design’s folder download follow-up.

Runtime clock metadata belongs at the end of assistant model input, with a committed `model/clock` snapshot and token accounting. Preserve old active snapshots, completed-turn filtering, explicit timezone/UTC fallback and separate compaction inputs; never place a changing clock in the system prefix or treat it as user/scheduling authority. See design’s runtime clock suffix section.

### Operational memory and nightly consolidation

Normal execution guards are not child identity: originating personal loops retain
Persona write callbacks while authenticated `subagent:` actors cannot write.
`consolidation: review` remains proposals-only. Explicit `consolidation: memory`
may append missing stable facts only from expanded original user evidence under
auto-save, ownership, removal/exclusion/suppression, revision, occurrence and exact
call-journal checks. Recheck these in the PostgreSQL transaction; never permit
historical consolidation to rewrite existing facts or resurrect forgotten sources.
Keep derived runs out of episodic indexing and never retry a run that called Persona.
Single-host Podman deploy includes the configured control worker, retires old writers
before migration, and checks reconciliation health; service-only operations use the
saved scheduling gate and validate missing dependencies before stopping anything.
See design §21 and docs/deployment-guide.md for behavior and deployment details.

Nightly writes preserve a bounded directly declared personal statement verbatim as
one bullet; unsupported forms and behavioral/task-language inferences remain proposals.
Recheck the same admission and exact-patch rule transactionally. Nightly source
expansion omits attached media explicitly; missing old blobs must not block text
review. Ordinary recall retains requested media behavior. Do not contact denied
skill catalogs or allocate guests for memory-only work.

### In-flight Steering

Keep active-task supplements as append-only `steering/accepted` / `steering/applied`
events bound to the original prompt, distinct from ordinary user turns and the
Main follow-up queue. Admission and successful final-answer/completion/end commit
arbitrate under the same PG append lock. Consume only at complete tool boundaries;
preserve budgets, cancellation, source provenance, plan review and dependency-valid
evidence. Pending input must not authorize an old approved effect at a later guard.
Applied content must survive replay/compaction; completed and interrupted context
uses bounded original source excerpts. Do not repurpose phone `PromptDelivery`,
retry uncertain effects, or imply immediate interruption of running tools. See
[Steering specification](docs/in-flight-steering-gap-analysis.md#9-implementation-specification-and-delivered-scope).

### Memory Evolution

`packages/memory` depends only on contracts; assemble its ports in app roots. Keep
`MEMORY_EVOLUTION_ENABLED` consistent across server/agent-worker/control-worker and
default false. Off restores baseline behavior without deleting evolution data.
Embedding is an explicit provider data flow through the existing SDK/credentials,
egress/quota/usage infrastructure; no configured model means lexical recall.
Preserve transactionally rechecked source/occurrence/call provenance, candidate
owner adjudication, active-memory revision fences and append-only journals. Candidate
submission never activates memory or grants permissions. Fact correction is atomic
invalidate+create and does not change episode suppression behavior. Reviewed
playbooks remain reference only. Keep v2/v3 receipt replay and complete tool pairs.
Automatic fact selection is lexical, personal-only and bounded to five snapshots /
8 KiB, committed before dispatch; validate selected facts by ID and all original
sources. Nightly `memory_merge` requires an explicit schedule delegation, current
accepted/recalled inputs and identical same-kind NFC/whitespace-normalized wording.
Preserve all source anchors and atomic retirement/replacement; new prose, paraphrases
and contradictions remain reviewed proposals. Its committed exact call is the
minimal reference-edit plan. Refresh only the acknowledged archival generation after
the complete result, retire old recall pairs and never repeat a successful/uncertain
merge to repair bookkeeping. Existing schedules gain no automatic mutation rights.
Do not claim fake-vector evaluation establishes real-provider quality or enable
automatic injection/merging without their separate semantic/poisoning gates. See
[recorded evaluation](docs/memory-evaluation-results.md).

Account tool opt-outs combine with session policy as additional denials. Preserve
owner/tenant scope, delegated policy inheritance and current-setting checks before
dispatch/effects. Calendar access opt-out does not pause reminder delivery or
scheduled runs. New Persona profiles default to explicit-request writes; preserve
existing saved opt-ins. Keep changing runtime guidance in replayable control
suffixes and retain source invalidation even when it reduces cache reuse.

### Work notification delivery

Use PostgreSQL 18 with pgvector for the migration chain, including clean CI.
Distributed Helm server/worker pods share an RWX workspace. Telegram and WeChat
pilot credentials and verified private-chat enrollment stay with the control
worker. WeChat uses the configured bot and exact private-peer context token.
Treat acceptance and phone delivery separately and preserve deduplication when
refreshing tokens for the same binding.
Reuse committed personal Work notices, recheck account/session ownership and
read/quiet-hour state before dispatch, and keep a durable claim before the
provider request. Unknown outcomes never retry automatically. Keep channel
credentials and chat IDs out of agent requests, session events and logs.
