# Production Release Checklist — Trinity Harness (M5)

> M5 acceptance gate (docs/design.md §18 "生产发布 checklist 通过").
> Walk top to bottom before declaring a release ready; record evidence
> (command output / screenshot) next to each item.

## Workspace revisions and immutable artifacts (2026-12-11)

- [x] Apply `0050` and `0051` locally and verify execution ownership, fence advancement, retryable eviction and delivery pins against PostgreSQL. Render Helm with and without S3 and reject missing credentials.
- [ ] Upgrade all event readers for `turn/finalizing` and storage readers for the new eviction states before deploying writers. Include the workspace lock pools in the PostgreSQL connection budget.
- [x] Generate, review and apply migration `0049` locally. Preserve append-only session events and legacy path/hash-only delivery compatibility. Source suite: 2,292 passed, 122 skipped; typecheck and ESLint passed.
- [x] Exercise Local/Remote fixed scripts with Bash-created files, binary/mode preservation, deletion, hard-link objects, complete restore and symlink failure without a visible partial revision. Exercise durable offload, replacement-directory materialization, safety restore, artifact pins and offline SigV4 immutable conflicts.
- [ ] Deploy matching server, agent-worker, control-worker, Web and guest readers before writers. Drain or explicitly fail legacy active latest-at-dispatch file intents; do not relabel them as pinned. Confirm old and new binaries never run mixed storage writers.
- [ ] Rebuild/deploy the Firecracker guest payload and scratch tmpfs through the maintenance gate with a fresh generation, preserving data/profile disks. Exercise the actual fixed script, turn/interrupted commits, shared-workspace restore/editor conflicts and scratch exclusion in the guest.
- [ ] Configure real S3/MinIO, verify shared topology and credentials isolation, then replace a provisioned empty VM disk and materialize the latest durable tree. Verify dirty source-disk state is preserved and newer local-only loss is reported explicitly. Local fixtures do not establish cross-host placement/migration or production isolation.
- [ ] Exercise final response, explicit `send_message`, manual Send to IM and Telegram reply/rate-limit/explicit-failure retries against the live channel. Edit workspace files after each checkpoint and confirm identical pinned bytes and reply lineage; confirm unknown sends never repeat and active-delivery deletion conflicts are visible.
- [ ] Verify soft delete/lineage delete/undelete, retention-expiry GC, purged `410` behavior, Viewer/tenant/team authorization and object references under concurrent restore/delivery. Run repeated real-model report/edit/delete/restore tasks; deterministic tests do not establish semantic artifact selection or task quality.

## Kimi empty Browser arguments follow-up (2026-12-10)

- [x] Reproduce empty Browser arguments on Kimi CN with the exact retried context
      and full catalog. Plain object schema projection with operation guidance
      produced valid `web_fetch` arguments; 64 focused regressions, core typecheck
      and changed TypeScript lint passed. Diagnostic model calls executed no tools.
- [x] Confirm corrected adapter hashes in deployed server/worker images; all
      Podman services restarted and API/control-worker health returned ok at
      23:06 HKT. Two consecutive exact-context live replays returned valid calls.
- [ ] Confirm a subsequent ordinary Browser source read.

## Kimi tool schema compatibility (2026-12-10)

- [x] Project Kimi wire declarations without changing original Zod validation,
      Browser operation availability, defaults, permissions or event history.
      Focused gateway/registry/schema regressions: 63 passed. Full suite: 2,283
      passed, 122 skipped; workspace typecheck, lint, changed-file formatting
      and diff checks passed.
- [ ] Deploy matching server/agent-worker consumers, then exercise Kimi CN
      `k3.1-pro` with the full tool catalog: require a nonempty, valid Browser
      call and successful source read. Deterministic SDK transport fixtures do
      not establish live Kimi acceptance. No migration or guest image required.

## Account mode and Main header follow-up (2026-12-09)

- [x] Generate, review and apply migration `0048` locally: account profile preference,
      one Main per owner/profile, and companion Main without a workspace. Preserve
      old Main identity and append-only events; keep professional browser anchoring.
- [x] Verify concurrent Main creation, account/tenant preference isolation, persistence
      across server instances, companion Main queued execution, separate drafts,
      failed saves, scroll dates and account-timezone regrouping. Full suite:
      2,267 passed, 122 skipped; typecheck, lint, schema drift and Web build passed.
- [x] Inspect desktop and 390px authenticated fixture UI; verify Main switching and
      logout/login persistence without a provider call. Fix header action overlap
      and keep the visible date readable on mobile.
- [ ] Deploy migration `0048` with matching API, worker and Web builds. Exercise
      both existing professional Main and new companion Main on a deployed account;
      verify account restoration on another device and background task continuity.
      Guest images and Browser Runtime do not change in this increment.

## Unified conversations and companion continuity (2026-12-09)

- [x] Generate/review/apply migration `0047` locally. Preserve historical kinds,
      task-role rows and append-only session events; new sessions use profile and
      immutable workspace mode. No professional memory backfill is performed.
- [x] Validate owner/space isolation, cross-session recall, durable remember/forget
      idempotency, suppression of removed Persona/history, blob-only attachments and
      no companion workspace allocation against PostgreSQL. Registry tests reject
      unsupported direct calls and a second Search/Fetch before provider preparation,
      including a reconstructed registry after restart.
- [x] Run repository regressions: 2,263 passed, 122 skipped; follow-up companion
      forgetting/registry regressions passed. Skips are not production acceptance.
- [x] Pass workspace typecheck, repository lint, changed-file formatting, schema
      drift check and Web production build. Browser fixture verified New profile
      selection, remember, separate settings and forget; the temporary fixture and
      task browser were shut down. Real-model/device behavior remains unverified.
- [ ] Roll matching API, agent-worker and Web builds after migration; exercise
      Main/Side, selected/automatic workspaces, background approvals/notifications and
      separate companion memory settings with authenticated deployed accounts.
- [ ] Accept API-only one-search/one-fetch behavior with the configured real
      provider, including disabled-provider and denied-egress behavior, cancellation,
      cost settlement and zero guest/browser allocation. Fixtures establish limits,
      not provider availability or search quality.
- [ ] Evaluate real-model crisis, abuse, minor sexual/romantic and dependency
      scenarios. The committed safety prompt is implemented; fixture prompt checks
      cannot establish model compliance. Formal family/commercial compliance remains
      deferred as agreed, without relaxing namespace/tool/identity boundaries.
- [ ] Accept real-device companion voice continuity and account-style pinning.
      Profile-specific voice defaults, semantic memory extraction/embeddings and
      independent nightly companion consolidation are later extensions.

## Admin personal-session isolation (2026-11-29)

- [x] Remove tenant-wide Admin personal-session access from listing, REST/ACP, inline execution and LLM routing; enforce worker owner/tenant checks. Focused regressions: 76 passed; lint and workspace typechecks passed, including PostgreSQL listing and team membership behavior.
- [ ] Roll matching API and agent-worker builds; sign in separately as the local Admin and a second Admin, verify private session lists and direct-ID REST/ACP denial in both directions, and retain account management/team membership access. No data migration or ownership changes are needed.
- [ ] Resolve the broader-suite memory consolidation `save` failure (expected Persona missing); this path runs a direct Loop independently of the changed HTTP/worker/routing gates.

## Web Research Provider (2026-11-30)

- [x] Implement contracts, pre-call route/effect admission, DeepSeek Search/Fetch adapter through Vercel AI SDK provider utilities, endpoint-policy and credential revalidation, immutable discovery/page artifacts, exact citation receipts, and provider/cost presentation.
- [x] Keep old accounts on Browser; persist account preference separately from tool opt-outs and session override through an expected-sequence event. Automatic mode has visible Browser fallback for eligible provider failures; explicit API mode and target/security failures remain forced. Paid-retrieval child denial, durable task-budget reservations, retrieval cost summaries and distributed Search/Fetch QPS limits are retained.
- [x] Apply additive migration `0034` to the confirmed local PostgreSQL database `trinity_harness` on `localhost:5432`; schema generation reported no pending changes. Focused provider, Loop, Browser, API, PostgreSQL and UI checks passed (14 files, 306 tests); repository lint and workspace typecheck passed; changed-file formatting and `git diff --check` passed. The repository-wide Prettier check still reports pre-existing formatting issues in unrelated files.
- [x] Follow-up: malformed/oversized provider responses retain unknown charges; turn/session summaries include retrieval usage; saved Fetch reads retain Fetch provenance; stale rate-window rows expire after 120 seconds. Automatic mode falls back after uncertain transport errors while preserving unknown reservations; cancellation remains a stop and does not claim a Browser fallback. Migration `0035` was applied locally. Seven focused test files passed (243 tests); workspace typecheck, lint and changed-file formatting passed.
- [x] Preserve known HTTP status when an error body exceeds its cap. Denials, Fetch 404s, rate limits and stale routes stop Automatic fallback. Explain disclosure and possible charges in Automatic settings and show combined retrieval and model estimates in both compact and expanded usage views.
- [ ] Configure an explicit tenant DeepSeek connection/binding and endpoint policy; validate Admin and account/session preference flows using authenticated deployed API and Web clients.
- [ ] Run opt-in real Search/Fetch acceptance with bounded synthetic public pages; verify current billing terms, zero-result/error billing outcomes, response limits, cancellation and no query/URL/body leakage in logs. Do not infer provider quality from fixtures.
- [ ] Roll out matching server/worker/Web readers before writers. Separately accept configured Browser and deployed guest behavior; no Browser Runtime or guest changes are part of the API transport.

## Returning to personal Work (2026-11-29)

- [x] Apply additive migrations 0029 and 0030 locally and exercise terminal reconciliation, quiet-hour deferral and duplicate ticks with an isolated PostgreSQL schema.
- [x] Exercise a real MiniMax-M3 output-limit recovery using synthetic input and verify the exact requested filename in the committed checkpoint.
- [x] Exercise Markdown export with the configured model against the synthetic document driver and inspect saved Markdown/media from both trials.
- [ ] Roll matching application images and exercise an authenticated Main → Work handoff, a late answer, a fresh approval and artifact retrieval after a service restart.
- [ ] Enroll an owner device with its own notification permission and verify closed-app delivery and return to Updates. Real device delivery requires operator VAPID configuration.
- [ ] Accept profile relevance, correction handling and response length on held-out real-model conversations. The November 29 prompt alternatives failed the missing-fact case and were discarded.

## Compaction output-limit recovery (2026-11-27)

- [x] Deterministic regressions cover smaller-excerpt recovery, complete source
      coverage, rejection of partial checkpoints, bounded exhaustion, cancellation,
      usage accounting and continued Loop completion. Core/compaction tests:
      1,131 passed, 23 opt-in skipped; lint and workspace typechecks passed.
- [x] Matching local images deployed; six containers, API/scheduler health and
      server/worker source hashes passed. Packaged in-memory recovery smoke passed
      without external calls. No active application turns preceded rollout; the
      old API required the script's forced-stop fallback after 60 seconds.
- [x] MiniMax-M3 finished compaction after a forced output limit on synthetic input and preserved the required filename (November 29). The historical failed turn remains intact.

## Memory Evolution (locally enabled 2026-11-24; broader acceptance open)

- [ ] Deploy and measure the short-turn latency changes (2026-11-25): closed
      reference/control boundaries, labeled skill context and direct Persona updates
      from delivered Markdown/revision. Check redundant reads, reasoning tokens,
      model-call counts and user-to-final latency across repeated synthetic turns;
      deterministic regressions do not establish real-provider improvement.

- [ ] Deploy the foreground Persona source-ID fix: omitted or matching-current
      IDs are accepted, historical/foreign IDs remain denied, and failed attempts
      are not replayed. Verify a newly authorized save in the deployed runtime;
      synthetic regressions do not establish live persistence or semantic extraction.

- [x] Source-level personal-reference boundaries preserve exact Persona, receipts,
      dialogue order and source fences. Limited synthetic MiniMax-M3 trials reduced
      narrow-question unrelated disclosure; see [conditions and failures](intent-evaluation-results.md#memory-relevance-presentation-trials-2026-11-25).
- [ ] Establish broader memory-relevance acceptance and deploy the reference-boundary
      candidate. Missing-fact disclosure, quiet-preference failures, unnecessary
      recall/file probes and metadata confusion remain open; no overall semantic
      quality pass or deployment is implied by the source change.

- [x] Independent contracts/module, default-off wiring, v2/v3 receipt readers,
      source-bound candidates, atomic fact corrections and owner adjudication UI.
- [x] Migration 0028 applied in disposable PostgreSQL 16 + pgvector; deterministic
      provenance, exclusion/removal, CAS/idempotency, rollback and SDK transport tests.
- [x] Configured local PostgreSQL 18.6 now has human-installed pgvector 0.8.1 and
      migrations through 0028 (29 records). This does not deploy application code.
- [x] Deploy matching readers before writers on the local Podman node; server,
      agent-worker and control-worker all run `MEMORY_EVOLUTION_ENABLED=true`.
      API, scheduler health and all six service containers passed after rollout.
- [x] Run `scripts/evaluate-memory.sh` with selected local Ollama models on empty
      disposable databases: BGE-M3 17/17, Qwen3-embedding 16/17, lexical 6/17.
      Fixed-clock/category reporting and real-vector source revocation passed.
- [x] Implement bounded personal automatic fact selection and explicit schedule-owner
      delegation for equivalent accepted-fact merging; deterministic source, CAS,
      rollback, unknown-result and complete-pair refresh checks passed. Existing
      schedules gain no merge authority. Multi-source governance/390px fixture passed.
- [x] Narrow local Qwen3.5 9B poisoning response matrix: 6/6 exposed and correct across
      English/Chinese episode/fact/automatic references after guidance repair. Retain
      the earlier 5/6 over-refusal and autonomous-read failures in the evidence report.
- [ ] Measure cross-language/paraphrase/temporal quality, negative recall, candidate
      acceptance and false positives on consenting accounts; check poisoning and
      source revocation against the configured real model.
- [ ] Accept deployed Memory governance and background reconciliation, foreground
      task budgets, usage/pricing and rollback to dormant data. Establish realistic
      latency at scale; current ranking is exact over materialized eligible rows.
- [ ] Complete authenticated owner-route acceptance for automatic selection and
      delegated merging, including pressure fitting, replay, revocation and rollback.
      Expand adversarial evaluation before broader rollout; six synthetic read-only-tool
      cases do not certify exfiltration or unrestricted tool behavior. Semantic
      paraphrase merging/contradiction resolution remains reviewed proposals.

## Text and source attachments

- [x] Local deterministic coverage verifies source/text recognition, normalized composer uploads, exact original/workspace bytes, invalid UTF-8 rejection and ACP text exclusion from provider media.
- [ ] Deploy the compatible server before the expanded Web picker. Verify HTML/JSON/Markdown/CSS/source uploads and previews through the configured guest Sandbox; no schema migration or guest image update is required.

## Personal calendar and Chinese lunar dates

- [ ] Deploy migrations 0025–0027 and matching server/worker/control-worker/Web
      readers and writers; retire older scheduler writers before calendar schedules.
- [ ] Verify owner isolation, original user/call provenance, disabled-capture
      suggestions, lunar annual/leap/day-30 rules, DST, edits/cancellation and
      immutable outcomes through the authenticated deployed owner route.
- [ ] Run configured-model explicit/inferred/ambiguous/correction capture cases in
      English and Chinese; verify statements do not grant task/external-effect rights.
- [ ] Configure operator-owned VAPID credentials and exact provider origins under
      existing egress policy; accept real-device closed-app notification, quiet-hour,
      snooze, disconnect and expired-subscription behavior. Inbox delivery alone
      does not satisfy external delivery acceptance.

## Account roles and LLM configuration (planned)

Mechanisms are implemented in the checkout. The unchecked gates below concern deployment and production acceptance; local mechanism tests do not certify them. Follow [the plan](improvement-plan-2026-11-17.md), [operations runbook](llm-configuration-operations.md) and [recorded implementation evidence](project-progress.md#account-roles-and-llm-configuration--2026-11-17).

- [x] Local implementation validation: 1,853 passing tests (32 opt-in skipped), lint/typecheck, changed-file formatting, production Web build, fresh/seeded-upgrade migration checks and desktop/mobile administration fixtures. Web build has a large-chunk warning; no paid-provider or production acceptance is implied.
- [x] Direct provider/model revision: atomic connection/key saves, independent connection setup, default/explicit selections, legacy-reselection fences and existing no-output fallback have deterministic coverage. The fake-key browser save cleared credentials and fit a 390px viewport. One transient real-LSP timing failure passed separate/full reruns; final focused UI/API checks also passed. No production migration or live-provider request was performed.

- [ ] Deploy compatible role/event/configuration readers across server, worker, scheduler, Node Agent and clients before target writers. Retire old writers; review/apply migrations and verify Developer→Member, Viewer retention, explicit Expert assignment, last-Admin protection and bounded token refresh/current-role checks.
- [ ] Verify tenant/session access and capability matrix through direct API and background execution, including downgraded roles, stale tokens and invalid Expert overrides. No role bypasses tool approvals or grants additional private-data scope implicitly.
- [ ] Configure production envelope encryption/secret manager, rotation/revocation and private backup/retention policy. Verify write-only secrets never appear in responses, browser persistence, events, model artifacts, telemetry, guest environments or raw SDK errors.
- [ ] Enforce operator endpoint policy through validation, DNS/connect and redirects for both inference and synthetic tests; test private/control/metadata rejection and explicitly allowed internal gateways.
- [ ] Exercise atomic metadata/key/settings saves, CAS/idempotency and source activation, durable audit recovery, revoked-reference rollback, missed Redis invalidation and authoritative per-request refresh across multiple workers. Once activated, database/key-service failure must not fall back to `.env`.
- [ ] Reconcile legacy session models and verify default-following versus explicit/pinned semantics and explicit legacy-profile reselection, current availability/revocation and purpose-specific compaction/child routing. Verify manual emergency switching without restart or interruption/repetition of tools.
- [ ] Verify pre-dispatch route receipt, per-attempt deployment/pricing attribution, quota reservations, unknown usage and cost-bounded rejection for missing prices. Synthetic tests are metered separately from conversation totals.
- [ ] Before enabling automatic fallback, pass no-output eligibility, partial-stream/refusal/cancellation exclusions, provider timing, shared retry/fallback budgets, crash/torn-tail replay and no-effect-repetition regressions. Shared circuit/probe and automatic failback acceptance remain separate later gates.
- [ ] Complete jsdom/fake ACP and agent-browser UI acceptance for role controls, advanced limits, revision conflicts, secret fields, mobile layouts and preserved composer/focus/history/streams. Run implementation tests/lint/typecheck; record opt-in provider and controlled multi-worker outage results separately.
- [ ] Rehearse configuration rollback as a new validated revision and application rollback with compatible binaries; record backups and role/token/source transition boundaries. Do not restore revoked credentials or run old binaries after new roles/configuration activation.

## HTML-first Markdown export rollout

- [x] Materialize rendered HTML/media through Sandbox, then read saved HTML and convert with bundled Turndown/GFM. Captured media uses local paths with original URL/hash provenance. Cancellation, source revocation and conversion failures retain HTML without partial Markdown or recapture.
- [x] Cover nested-frame Unicode content, lists/code, GFM and unsupported tables, source links, local images, paged saved input, source suppression and cancellation with the actual JavaScript converter.
- [x] Build the matching guest and patched capture binary; direct guest acceptance verified capture content, saved HTML and Turndown conversion. The candidate is installed on the local development node at the user's explicit direction, with old image and data-volume backups retained. No native normalizer installation is required.
- [ ] Pass the stricter jailer acceptance. It currently fails at the native prompt text-input check (`guest-default` returned instead of `A中🙂`); do not record the full guest release gate as passed.
- [ ] Confirm the owner-route export on matching deployed components and review independent source/media coverage. The current owner-route smoke ended at an unknown guest process allocation before navigation and was not retried.
- [x] Local development rollout 2026-11-14: presentation-aware application stack and desktop-enabled guest installed through the maintenance gate; prior shared image and assigned disk backup retained. Direct two-boot guest acceptance passed.
- [ ] Jailer acceptance still fails at native prompt input (`guest-default` vs `A中🙂`). The image was installed at the user's explicit request after direct acceptance; do not count the jailer release gate as passed.
- [ ] Authenticated owner-route capture/export for the supplied iframe remains unverified: the post-wake smoke returned unknown guest process allocation and was not retried. Container/API/node health passed afterward.

## Rendered-document capture pilot gates

- [ ] Roll out presentation-aware contracts/readers before the writer and verify the original iframe report on the authenticated guest route: text, links, 44 SVGs and their geometry/styles in the saved/composed HTML. Local deterministic copied-file comparison does not satisfy this gate. Preserve historical artifact hashes and explicit unsupported vector/style omissions; Markdown inline-SVG display depends on the viewer.

The [browser tool design](browser-tool-design.md) is implemented in the checkout with automatic availability through the configured runtime or capture-capable driver and private binary capability negotiation. Existing semantic operations remain supported. The candidate is installed on the local development node, but the jailer and authenticated owner-route checks are incomplete; local acceptance does not establish production acceptance. The following gates apply before general writer rollout.

- [x] Implemented versioned contracts/capability negotiation, privacy-safe fixed serialization, chunk/aggregate limits, cancellation, event-authorized immutable graph/HTML publication and compatible semantic readers. Session writer/recovery reservations count interrupted attempts; orphans are retained conservatively. Generated HTML/export limits are explicit. Broader owner/tenant storage acceptance remains below.
- [x] Local pinned-Chrome fixtures verify nested OOPIF parent/owner identity, duplicate URLs, opaque documents, shadow content and decoded image transfer without refetch. Deterministic cases verify mutation/corrupt chunks, privacy, limits, source suppression, orphan/cross-session denial, conversion paging, mappings and no browser allocation for saved operations.
- [ ] Complete the remaining adversarial media/frame/privacy and crash/replay matrix on the actual guest, including takeover mid-transfer and uncertain transport outcomes. Review deployment-wide owner/tenant storage quotas and conservative retention. Preserve unsupported canvas/advanced-SVG/resource-cache/refetch scope; no completeness or privacy-isolation claim follows from local fixtures.
- [x] Install the actual guest TypeScript, patched binary and Chrome image through the node maintenance API after direct fixture acceptance. The previous shared image and a copy of the assigned data disk are retained; all application containers and the Node Agent were restarted.
- [ ] Verify guest capability/build IDs and a rendered-document capture/export through the authenticated owner route on a fresh generation. The first smoke returned unknown process allocation before navigation; the guest was stopped through maintenance afterward. The jailer text-input acceptance also remains open.
- [ ] Compare extraction outcomes and call economy on matched real-model tasks, including the reported iframe page; verify live navigation/forms do not require archives and unknown input is never retried. Record coverage limitations instead of claiming universal complete capture or SOTA performance.

## Explanation scope and research input rollout

- [ ] Deploy matching contracts/server/worker and browser skill snapshots, including the preceding browser metadata/guidance repairs. Confirm effective request schemas and running versions. No migration or guest image change is needed.
- [ ] With the model fixed, compare sufficient-context explanations and explicit source-verification tasks. Review scope, evidence, unnecessary calls, latency and supported final answers. Notes must remain optional; new URLs alone do not establish useful progress. Deterministic tests do not establish semantic improvement.

## Approval strategy rollout

- [ ] Deploy matching server, worker and Browser Runtime preflight/classified-target code; refresh old snapshots. No migration or guest image change is needed. Preserve explicit custom session policies and grants.
- [ ] Verify a real-model long-attachment analysis uses bounded continuation/search without approvals or runtime-cache probes. Deterministic fixtures do not prove optimal call quality.
- [ ] Validate representative real-site search/navigation and payment/send/delete controls: no coordinate prompts, generic effects remain unavailable, approvals show a named site/target, and changed pages invalidate old targets. Record the conservative named-file/consent limits and non-atomic overwrite behavior from [approval strategy](approval-strategy.md).

## 1. Data & migrations

- [ ] Verify the target uses PostgreSQL 18 with pgvector available and test the
      major-version upgrade or restore if replacing an older instance.

- [ ] Apply attachment catalog migration 0018 before matching server/worker readers and writers. Verify cross-tenant pooling, scoped aliases, guest workspace materialization and lost-response recovery in the target deployment. Do not expose raw attachment-pool keys.
- [ ] Record pooled-original/ingestion retention and storage quota policy. Current code retains them conservatively; automatic collection and abandoned staging cleanup are not enabled. Confirm pool boundaries match encryption/residency requirements.

- [ ] `pnpm db:migrate` applied against the production DSN; `migrations/` is at
      the release tag (0000–0004 present, including `model_usage` + `tenants.quota`).
- [ ] `session_events` append-only trigger verified: `UPDATE session_events SET …`
      fails with the trigger error; only the controlled tail-`message/user`
      exception (migration 0003) can delete.
- [ ] PG backup / PITR configured for the cluster hosting the event log.
- [ ] Retention decision recorded for `audit_log` and `model_usage` (prune job
      or partition drop); the event log itself is never pruned.

## 2. Secrets

- [ ] All secrets come from K8s Secrets (Helm `secrets.*`), never from images
      or git: `DATABASE_URL`, `REDIS_URL`, `TOKEN_SECRET` (≥16 chars, rotated),
      `ADMIN_PASSWORD` (rotated after first login), model API keys.
- [ ] Model API keys / `TOKEN_SECRET` never appear in logs or event payloads
      (grep the audit log and a sample of `session_events.payload`).
- [ ] Sandbox env scrubbing on: `SANDBOX_ENV_MODE=minimal` (default) — verify a
      tool child cannot see secrets: ask the agent to run `env | grep -i key`
      in a session and confirm nothing leaks.

## 3. Quotas & metering

- [ ] Tenant quota configured per plan: `PUT /api/admin/quota {"dailyTokens": …}`
      (optionally `hourlyTokens` / `monthlyTokens`); change is audited as
      `tenant/quota`.
- [ ] Over-quota behavior verified: a prompt on an exhausted tenant ends the
      turn with the friendly quota message BEFORE any model call, and
      `GET /api/usage` shows the window usage/limit.
- [ ] `model_usage` rows accumulate per turn (spot-check against the provider
      dashboard for one session).

## 4. Observability

- [ ] `OTEL_EXPORTER_OTLP_ENDPOINT` (or `OTEL_PROMETHEUS_PORT`) set on server,
      agent-worker and audit-consumer; traces arrive: one `trinity.turn` span
      per turn with `trinity.step` / `trinity.tool` / `trinity.approval`
      children (docs/design.md §17).
- [ ] Metrics visible: `trinity.llm.tokens` (input/output by model/tenant),
      `trinity.tools.calls` (ok/error), `trinity.approval.duration_ms`,
      `trinity.turn.duration_ms`, `trinity.turn.steps`, and the worker's
      `trinity.queue.jobs` BullMQ depth gauge.
- [ ] Alert rules at minimum: worker queue depth > N sustained, tool error
      rate spike, approval latency p95, quota-denied turns (turn/end error
      detail match `quota exceeded`).

## 5. Kubernetes

- [ ] Verify server and agent-worker mount the same RWX workspace, including with
      one replica each. Test API upload, worker read, artifact download through a
      different API replica, and reads after a pod restart.

- [ ] `helm lint deploy/helm/trinity-harness` clean; `helm template` reviewed
      for the release values; `helm upgrade --install` succeeds.
- [ ] Workloads run hardened: `runAsNonRoot`, `readOnlyRootFilesystem`,
      drop-ALL capabilities, seccomp `RuntimeDefault` (chart default).
- [ ] NetworkPolicy default-deny active; egress limited to DNS, intra-namespace,
      datastore CIDRs and the explicit allowlist. Outbound internet OFF unless
      `networkPolicy.extraEgressCidrs` deliberately lists it (§12.5).
- [ ] HPA: server 2–20 on CPU; worker scaled (CPU HPA 1–50 by default).
      **Queue-depth scaling**: install KEDA and create a ScaledObject on the
      `agent-turns` BullMQ queue for true 0→N autoscaling (HPA v2 cannot scale
      on queue depth). Suggested trigger: `length` of `waiting`+`delayed` ≥ 1
      → scale up; scale to 0 when idle and cold-start latency is acceptable.
- [ ] Server PDB (minAvailable 1) active; rolling update keeps `/api/health` 200.
- [ ] gVisor (reserved sandbox upgrade, §12.3): cluster provides the `gvisor`
      RuntimeClass ⇒ set `agentWorker.runtimeClassName: gvisor` and re-run the
      smoke suite; tool execution, LSP and bash all pass under runsc.
- [ ] Ingress: SSE buffering disabled (`proxy-buffering: off`,
      `x-accel-buffering: no`), 24h read/send timeouts, TLS terminated at the
      ingress, `proxy-body-size` ≥ 25m (attachment upload).

## 6. Graceful behavior

- [ ] `SIGTERM` drain verified: killing an agent-worker pod lets the in-flight
      turn finish (event log shows a clean `turn/end`) before the process
      exits; server `SIGTERM` closes listeners without dropping committed
      SSE frames.
- [ ] Worker crash recovery: kill -9 a worker mid-turn → next worker replays
      the torn tail and synthesizes the closing event (§7 回放修复).

## 7. Performance (load test)

- [ ] `scripts/load-test.mjs` against the staging deployment passes with the
      release's baseline numbers recorded:
      `bash
BASE_URL=https://staging.example.com ADMIN_EMAIL=… ADMIN_PASSWORD=… \
node scripts/load-test.mjs 50
`
      Gate: error rate ≤ 1% across auth / session+prompt / SSE replay phases.
      Reference single-node numbers (dev box, M5): auth ~3.5k rps, session
      create + prompt ~1.1k rps, 50-way SSE replay wall ~45ms.

## 8. Rollback

- [ ] Rollback plan: previous image tag + `helm rollback <release> <rev>`;
      DB migrations 0000–0004 are backward-compatible for the M5 server/worker
      pair (new columns/tables are additive-only).

## Browser deployment

- [ ] Release the generic behavior follow-up with matching contracts, server, worker, and Browser Runtime readers/writers. Verify discovery metadata across direct and typed search, known redirect comparison, saved-read exclusion, bounded response sizes, and legacy result replay. Verify value-free stale-target reasons and reference-validation scope. No database migration or guest/browser binary rebuild is required. Unknown providers remain unclassified.
- [ ] Validate the follow-up on real guest search pages and dynamic/shared-browser snapshots. Confirm current guidance remains next to the next decision with complete tool pairs and committed phone metadata. Deterministic trace replay measures detection only; it does not establish improved answers, stopping decisions, or public-site access.

- [ ] Complete the [consolidated behavior plan](agent-behavior-improvement-plan-2026-11-10.md), phases A–B, with the current model fixed. Measure harness outcomes alongside repairs. Use common discovery information across equivalent operations and keep provider parsing in adapters. Add bounded stale-target diagnostics. Preserve exact evidence, privacy, replay, and unknown-effect protections. Model comparisons do not block these repairs.
- [ ] Evaluate phases C–E separately before adoption. Check request/delivery continuity, decision briefs, evidence-validation semantics, optional bounded review, and Sources presentation against declared quality, time, and cost thresholds. Add fresh holdout cases. Consider model changes only after applicable harness repairs and evaluation. Do not infer semantic quality from mechanism tests or claim SOTA without independent comparisons.

- [ ] Research behavior recovery: deploy matching server/worker and Browser Runtime application code from the [2026-11-10 plan](agent-behavior-improvement-plan-2026-11-10.md). Verify same-URL citation repair with exact exposure/ownership fences, fresh multilingual native search controls, and real-guest navigation/load deadlines without automatic retries or lost unknown-effect handling. No migration or guest/browser binary rebuild is required.
- [ ] Compare baseline/candidate research outcomes with fixed model/settings and repeated synthetic plus fresh held-out tasks. Review factual support, unresolved nationality/data-location evidence, conflicting dates, Chinese brief-phone language/progress/final delivery, latency and cost. Confirm the shorter page deadline does not materially regress legitimate slow sources. Source implementation and deterministic tests do not establish production quality improvement.

Existing owner-controlled CDP is the supported live-reading mode; see [deployment-guide.md](./deployment-guide.md) for endpoint/owner configuration and the opt-in local fixture check. Managed Chrome provisioning and enforced browser-network/privacy isolation remain deployment TODOs; they are not automatic fallbacks or current guarantees.

- [ ] Remote viewer rollout: build both pinned Zendriver patches into the guest image and Browser Runtime release, drain through the maintenance API, preserve user data volumes, and wake a fresh generation. Verify trusted HTML drag/drop, native slider dragging and immediate human clicks through the authenticated owner route. Record actual input/refresh latency on the deployed VM; command-count reductions and local Chrome fixtures do not establish a remote latency target.
- [ ] Viewer navigation/precision rollout: deploy matching action/frame DTO readers, Web and resident Browser Runtime adapter. Verify history (including empty history), new/switch/close tabs, blank-tab handoff, stale-target rejection after switching, and private tab metadata exclusion for other views/journals. Check Fit/50–400% magnification, local pan versus remote drag, mobile overflow and gesture cancellation. Existing patched MCP binaries suffice; full desktop capture/input remains undelivered.
- [ ] Host-reboot recovery: verify upstream proxy recovery also restores dependent DNS, environment networking reconstruction happens automatically on start without replacing user disks (local owner-route validation passed; the explicit repair script remains for ambiguous failures), Node Agent startup reconciliation converges stale durable state with real unit state, and guest RPC/browser frames work after wake. Remaining production gates: storage-encryption attestation and deployed-isolation validation; automatic reconstruction covers networking and state convergence only.
- [ ] Shared browser rollout: deploy matching contracts/DB record readers and Browser Runtime writer. Verify Main/side/personal Work use one browser/profile, cross-chat control exclusion and handoff, source access revocation before input, per-origin command/evidence authority, and side-close lifetime. Local owner-route Main/two-side handoff and one active browser were verified; production authorization and isolation gates remain separate.
- [ ] Five-minute human inactivity return (2026-11-27): deploy matching record readers/Web and replace older Browser Runtime writers, then restart the runtime. Verify idle return despite frame polling/heartbeats, applied-input reset, no reset for duplicate/no-effect inputs, stale gesture/keyboard rejection, originating-chat events and fresh observations across chats. Accept privacy/native-page handoff, unsettled action, revoked owner/generation, hidden-tab/disconnection and lease-expiry pause behavior through the authenticated owner route. Return must not create a prompt, replay actions or restart ended tasks. No migration, guest image or browser binary update is required.

  Local development evidence (2026-10-26): both disposable guest generations and authenticated owner-route native input checks passed after a drained-node image release. Five frame requests measured 179ms median; clicks with capture measured 225–234ms. Production rollout and its latency/isolation gates remain unchecked.

## Main context rollout gate (opt-in implementation, 2026-11-03)

Applies when enabling [cache-aware context segments](main-chat-context-plan.md),
with `CONTEXT_SEGMENTS_ENABLED=true` (Helm `config.contextSegmentsEnabled`).
The default is false; no deployment was changed by the source implementation.

- [ ] Compatible event readers deployed before writers; restart/torn-tail replay,
      expected-revision concurrency and old-log fallback verified.
- [ ] Stable prefix and deliberate rebuild fixtures pass; completed-turn filtering,
      output reserve, exact private manifests and failed-checkpoint recovery retained.
- [ ] Correction, removal, forgetting, source exclusions and owner/team/child policy
      fences invalidate stale inputs before the next dispatch/effect.
- [ ] Provider trials distinguish reported cache hits from estimated common prefixes;
      compare total task cost including compaction/retrieval and unavailable prices,
      cold/warm/expired caches, latency, recall and topic contamination.
- [ ] Main date separators pass midnight/DST, spanning-turn, timezone, pagination,
      streaming and draft/focus checks plus desktop/mobile agent-browser inspection.
      No midnight model reset or daily-digest dependency is introduced.

### Nightly review rollout

- [ ] Deploy migration 0022 and matching contracts, server, agent worker, control worker and Web.
- [ ] Enable existing scheduling infrastructure and explicitly create a nightly review in Scheduled tasks; verify previous-local-day date, DST behavior, one Updates outcome and missed/overlap skips.
- [ ] Confirm account timezone across browsers; test storage failure feedback and no Main/context reset.
- [ ] Evaluate real-model digest coverage, topic grouping, contradiction proposals and poisoned/excluded/deleted source handling. Deterministic fixtures do not establish memory quality.
- [ ] Confirm nightly Persona writes are rejected and review outputs are not indexed as source conversations. Review proposals manually in Memory settings.

Nightly catch-up rollout additionally requires migration 0023 and replacing old control-worker writers (no mixed-version scheduler writers). Verify restart after a multi-day outage, original review dates, queued-work deduplication, seven-local-day expiry, safe retry backoff/caps, cancellation, changed permissions and pause/resume boundaries. Confirm Updates shows expired gaps, attempts and retry times; ordinary missed schedules must still skip.

Browser extraction coverage recovery: deploy matching optional-metadata readers/writers and refreshed browser skill. Preserve embedded-content privacy exclusions. Frame-aware extraction, authenticated asset export, reproduction of the reported public page and real-model recovery acceptance remain open; advisory guidance is not an enforced ban on shell networking.

2026-11-13 extraction/export follow-up supersedes the preceding undelivered status for readable same-origin frames and saved Markdown export. Fixed extraction recursively reads up to 20 visible frames per document and three levels, applying embedded-document privacy checks and global artifact/block bounds. Cross-origin/inaccessible frames, shadow roots and canvas text remain unsupported. Observed image URLs and bounded already-decoded PNG pixels are retained in immutable blocks. No fetch, CORS override, driver switch or private endpoint access is added. `browser export_markdown` uses an authorized intact observation and ordinary Sandbox workspace mutation to create a generated filename, retaining heading levels, tables, code and images. Coverage remains unverified; unavailable pixels retain explicitly reported remote references. Deploy matching contract/core readers before writers. Public-site reproduction, cross-origin frame support and real-model behavior acceptance remain open; these local fixtures do not establish universal complete export or enforce an unconditional network-command ban.

### Visible embedded-content recovery (2026-11-13)

The semantic extractor and privacy checks now traverse bounded open shadow roots. Managed Zendriver selects visible embedded documents from adapter-owned frame metadata, checks every selected frame for protected controls, evaluates fixed extraction in an isolated context and revalidates the frame tree before returning evidence. Ambiguous duplicate frame URLs, hidden embeds, credential URLs and changed frame identity fail closed or remain unread; frame IDs never become model input targets. Scoped reads do not bypass frame privacy. Captures retain existing artifact/block bounds and saved Markdown export. Closed shadow roots and canvas-only text remain unavailable.

Real Chrome testing exposed an incomplete Zendriver event frame registry: a rendered iframe may be absent even after document load completes. The tracked `zendriver-mcp-frame-read.patch` reads Chrome's authoritative frame tree and supplies isolated frame evaluation when the event registry missed the frame. Build and deploy the matching binary with the updated TypeScript runtime. Firecracker requires a guest-rootfs rebuild and fresh generation through existing maintenance gates, preserving data/profile disks; no production runtime has been upgraded by the implementation task. The patch does not bypass CORS, disable browser security or add an HTTP transport.

Verification: backend suite passes 1,330 tests (27 opt-in tests skipped); workspace typecheck and lint pass. The patched pinned Rust executable builds successfully. The full opt-in real Chrome suite passes all 15 tests, including the reported public page: 253 blocks, 18,134 text characters, one resolved embedded frame and no capture truncation. The extractor detected zero `img` blocks on this page; this does not certify absence of other visual content. No curl or repeated navigation to that page was used by the successful reproduction. This validates browser extraction, not real-model action selection or universal website completeness. Production/guest rollout remains an operator maintenance action; current running services and VMs were not upgraded.

### 2026-11-14 export/copy acceptance

- [ ] Deploy matching readers/writers for optional export diagnostics and operation-specific task checks.
- [x] Configured running guest copy acceptance: Unicode, exclusive creation, existing/raced targets, symlink rejection and cancellation passed. Explicit policy restrictions/no fallback are also covered deterministically. No worker deployment is implied.
- [ ] Run a fixed-model export task with inline SVG, raster media and embedded content; assess readable output, language, approvals and justified call counts.
- [x] Compared the original saved graph, HTML and exact-hash conversion input: CSS grid block spans caused concatenation. Retained inert grid HTML fixes the demonstrated output; viewer compatibility remains qualified.
- [x] Resource-specific read/copy/export eligibility and bounded structured rejection diagnostics implemented and replay-tested. Adapters without known resource metadata retain conservative handling.

Two-repeat synthetic real-model export acceptance passed twice (four trials); this does not close the full live-browser/model/guest export gate. See [acceptance evidence](export-verification-acceptance-2026-11-14.md).

### Operational personal memory and scheduling (2026-11-15)

- [x] Explain source closure/access revocation in Scheduled and support a prefilled
      replacement with an active personal Work source; reject Resume while the
      source/owner remains unavailable. Regression tests preserve disabled state,
      original history and explicit replacement enrollment (2026-11-25).
- [x] Deploy matching local readers/writers/Web and restore the affected daily
      03:00 Asia/Hong_Kong delegation through authenticated API operations with a
      dedicated personal Work and original permissions. One-off recovery completed
      on 25 November; next daily run is 26 November. Closed source/history remain
      intact; paused dates were not replayed.

- [x] Matching local server/worker/control-worker/Web deployed; scheduler included in
      full deployment and saved-container lifecycle operations, with reconciliation health.
- [x] Guarded originating Persona save/refresh and child-write denial regressions.
- [x] Transactional nightly source, owner, setting, revision, removal/exclusion and
      suppression checks; verbatim bounded direct declarations; proposals for unsupported
      wording/contradictions; no automatic retry after Persona calls.
- [x] Explicit text-only nightly reads and denied-skill catalog omission avoid guest
      allocation/missing historical media dependencies; ordinary recall media retained.
- [x] Final configured-model isolated save/recall/correct/forget acceptance passed;
      actual account grouped digest completed, supported profile restored at revision 3,
      daily 03:00 Asia/Hong_Kong schedule enabled; UI versions/sources inspected.
- [ ] Broader multilingual/semantic extraction and grouping-quality evaluation.
      English/Chinese nightly admission is conservative; lexical History labels and
      bounded model-generated digest groups do not establish semantic clustering or
      exhaustive source coverage. This local rollout does not establish production isolation.

### Active-task Steering rollout

- [ ] Deploy readers supporting `steering/accepted`, `steering/applied` and bounded supplemental context receipts before updated server/worker writers and Web.
- [ ] Exercise real-model correction, incidental-question continuation, approval waits and exhausted budgets with an active task.
- [ ] Exercise multi-worker recovery after admission/application and completion races; confirm one final result and no repeated uncertain effects.
- [ ] Verify Main queue vs Steering, side Chat/Work supplements, reconnect/pagination, attachments and Stop on desktop/mobile. No migration or guest image update is required.

See the [Steering specification](in-flight-steering-gap-analysis.md#9-implementation-specification-and-delivered-scope) for source scope and limitations.

- [ ] Deploy the composer model/reasoning picker refinement (2026-11-17) and verify new Chat/Work, Main and reopened conversations with authenticated Member/Expert/Admin accounts. Confirm first-prompt selection, explicit Apply, supported reasoning controls and mobile fit. Local UI fixtures do not establish live-provider acceptance.

- [ ] Verify the simplified model picker has no numeric budgets, output limits or advanced controls; named effort choices appear only on supported integrations. Confirm Apply clears legacy hidden tuning.

- [x] Deploy the 2026-11-18 unbound-conversation routing repair locally with matching server/worker/client. All six Podman services run, API/control-worker health checks pass, and deployed server/worker hashes match. Deterministic tests verify historical usage/default binding, explicit/legacy selections and Apply after chat sequence changes.
- [ ] Confirm an authenticated existing conversation completes a real MiniMax response after the routing repair; local deployment health and fake-provider tests do not establish provider acceptance.

- [x] Diagnose the latest MiniMax HTTP 400 turns, correct invalid prefixed upstream IDs through audited configuration, and pass a real quota-metered constrained-SDK synthetic test (2026-11-18).
- [x] Deploy the MiniMax model-ID write validation/editor hint and safe actionable HTTP 400 message; all six services run and API/control-worker health checks pass (2026-11-18). Tests preserve custom gateway namespaced IDs and historical configuration/event reads.

- [x] Deploy the K3 object-union schema/known model metadata repair (2026-11-18). All six services and API/control-worker health checks pass; deployed server/worker exporter hashes match. Both models passed full 17-tool quota-metered tests during diagnosis; deployed registry output verifies explicit object roots. No-tools tests alone do not establish ordinary chat readiness.
- [ ] Confirm normal post-deployment Chat turn completion for K3 and MiniMax Flash. Immediate repeat probes were blocked before dispatch by the existing ten-probes-per-hour limit; no new user turn had arrived at the final check.

- [x] Apply the Firecracker proxy tunnel ownership fix on the local host. Verified the unmanaged tunnel, restored routes, guest DNS and public HTTPS on the running assignment.
- [x] Correct semantic extraction under `display: contents`. Verified typed Google Search evidence on the assigned guest and the running Browser Runtime's updated source and health.
- [ ] Verify the tunnel remains unmanaged and retains both routes through a host suspend/resume cycle. The immediate browser recreation check after handoff also remains open.

- [x] Specify and implement the glass material UI in product requirements and design §11.5. Pass frontend regressions, lint, frontend typecheck and production build. Inspect desktop/mobile React layouts using local mocked APIs, including retained composer draft and sidebar toggling (2026-11-23).
- [ ] Deploy and accept the glass UI in an authenticated environment. Verify reduced transparency, increased contrast, forced colors, unsupported-filter fallback and scrolling performance on real mobile devices.

- [x] Implement the glass styling revision: neutral canvas, consistent radius roles, unified composer/action grid, compact expandable header and collapsed mobile gutter correction. Pass 334 frontend tests, lint, frontend typecheck/build and inspect mocked desktop/mobile layouts at five viewport widths (2026-11-23).
- [ ] Deploy the styling revision and visually accept populated/streaming conversations, attachments, approvals, settings and voice mode in an authenticated environment. Measure composited contrast and check accessibility fallbacks plus real-phone keyboard/safe areas. The initial glass-pass captures and automated checks do not close these gates.

- [x] Implement the Soft Glass visual strategy across Login/Main, replacing the flat neutral revision: luminous backdrop, frosted inset navigation, raised composer/login, coherent icons/type/radii and 780px reading width. Pass 334 frontend tests, lint, frontend typecheck/build; inspect empty/populated desktop/mobile fixtures and draft preservation across five viewport widths (2026-11-23).
- [ ] Deploy and accept Soft Glass with authenticated sessions. Check Safari, real-phone keyboard/safe areas, composited contrast, accessibility/fallback modes and populated attachments/approvals/voice surfaces. Local Chromium and mocked ACP captures do not establish those results.

- [x] Implement the 2026-11-27 shared sidebar scroll area, searchable All conversations and derived unused-automation-workspace filtering. Pass 390 frontend/API/PostgreSQL tests, lint, workspace typechecks, formatting and Web build; inspect mocked desktop, short-window and mobile layouts.
- [ ] Deploy matching session-summary readers/server and Web. Confirm the actual Nightly memory workspace leaves Recent, ordinary source conversations remain available, Scheduled run access works and scrolling/search/drafts remain usable on authenticated desktop and real phones. No migration or guest rebuild is needed.

- [ ] Named TTS voices: deploy the independent TTS service with Peach and Chuanchuan prompts before matching server/Web; apply migration 0031. Verify account persistence, both voices on playback, and a call retaining its initial voice after settings change on another device. Local smoke checks do not establish physical-device acceptance.

### Admin user management rollout

- [ ] Apply migration 0032 and deploy matching Web, server, agent worker, control worker and Node Agent readers before using the new account controls.
- [ ] In the deployed Admin account menu, use a disposable account to verify creation, email and role changes, password reset, disable and reactivation. Confirm old tokens are rejected and the last active Admin cannot be disabled or demoted.

### Tool preferences and context stability (2026-11-29)

- [x] Source includes owner opt-outs, session restrictions, explicit-write defaults
      for new profiles, stable control suffixes and durable request diagnostics.
- [x] Migration 0033 reviewed and applied to isolated PostgreSQL; owner fences and
      profile persistence checked against that database.
- [x] Deployed matching local account settings readers, migration 0033 and loop writers; authenticated Member settings reads and service health passed.
- [ ] Activate expanded stable segments only after real-provider cache, correctness
      and latency evaluation; deterministic prefix equality does not prove a cache hit.

### Member reasoning and price association (2026-11-29)

- [x] Member effort selection retains bounded provider compatibility and Expert-only
      numeric/pin/fallback controls; deterministic API, UI and runtime tests.
- [x] Exact direct MiniMax routes resolve the fixed catalog before planning and
      request receipts, with separate China/global currency and explicit-rate precedence.
- [x] Matching local containers deployed; health and authenticated Member catalog
      verified, plus deployed MiniMax rate resolution without provider inference.
- [ ] Real-provider billing comparison remains separate; historical unavailable
      rates/tokens stay unavailable and subscription routes have no invented token cost.

- [ ] Accept PCM output-device drain on physical desktop/Android/iOS and Bluetooth
      outputs: the last syllable must finish before manual Play ends or phone
      listening resumes. Chromium device-clock and deterministic tests passed;
      local TTS WAV/stream sample counts matched. These do not replace listening.

## Telegram Work notification pilot

- [ ] Apply migration 0036 and deploy the matching control worker with verified
      owner-only private-chat enrollment and approved Telegram egress.
- [ ] Start personal Work over ACP, disconnect the client, and verify the generic
      status and authenticated Updates link on a real Telegram device. Confirm a
      revoked enrollment, acknowledged notice, and failed or uncertain request
      cannot cause a duplicate delivery.
- [ ] With matching control and agent workers, request a report over a paired
      private Telegram chat and open its Markdown and HTML attachments on a real
      Telegram client. Check that the summary appears with the file, ordinary
      replies stay inline, and an oversized reply retains its full text.
      Verify channel-neutral structured report output on configured providers,
      including an HTML request in Chinese and the same request in Web. Verify
      authored HTML/CSS/SVG bytes survive delivery, Markdown converts to HTML,
      and a provider ignoring required terminal output enters bounded recovery.
- [ ] Apply migration 0044, upgrade the control worker, then deploy the matching
      server and agent worker. Approve a scheduled `send_message` with two
      workspace documents, edit one before delivery, and verify the updated
      document and caption arrive together. Repeat with a missing document
      and confirm there is no partial send.

## Personal WeChat Work notification pilot

- [ ] Deploy the matching control worker and migration 0036. Configure a
      verified, opted-in personal WeChat binding with its matching context token
      and confirm credentials are scoped to the control worker.
- [ ] Complete a personal Work over ACP, disconnect the browser and check actual
      phone delivery. Repeat after several hours of inactivity. Validate context
      refresh, revocation, and a worker restart without duplicate delivery. Record
      iLink acceptance separately from phone display.

## WeChat Work clarification rollout

- [ ] Apply migration 0037 and deploy matching readers before enabling
      `receiveReplies` on a verified private binding. Confirm one poller owns
      the dedicated bot.
- [ ] In an enrolled pilot, start personal Work in ACP, disconnect, answer the
      notice in WeChat and reconnect to the original Work. Record a restart
      between reply admission and cursor advancement and verify one resumed turn.
      Live acceptance is currently deferred.

## Private message outbox rollout

- [ ] Apply migration 0038 and deploy matching server, agent worker and control
      worker revisions. Verify explicit target enrollment and the on-screen
      approval for both immediate and scheduled text.
- [ ] In an enrolled pilot, confirm quiet-hour deferral, revocation before
      dispatch, and provider acceptance separately from display on the phone.
      Live acceptance is currently deferred.

## Work continuation and deferred private approval rollout

- [ ] On matching server, control worker, agent worker and Web builds, schedule
      a continuation of an idle owned Work. Confirm the same session resumes
      after worker restart. A newer request, closure or policy change must
      prevent the scheduled effect.
- [ ] Prepare a private message for later approval, disconnect and confirm the
      agent worker is free. Reopen Work, decide once, and verify expiry and
      revocation prevent delivery. Repeat a decision and verify no second send.

## Durable tool approval rollout

Before replacing server or worker processes, check the current prompt state from
the latest `message/user` and `prompt/queued` records. A prompt is pending only
when it has no matching `turn/end` or `prompt/discarded` event. Count active
turns separately using prompt-scoped start/end state. `session_events` is
append-only, so lifetime counts of `prompt/queued` and `turn/cancel_requested`
are historical totals and do not indicate current work.

- [x] Local Podman/Firecracker rollout on 2026-12-05: backed up
      `trinity_harness`, applied migrations 0036–0039 (including 0039), and
      deployed matching server, agent-worker, control-worker, Browser Runtime,
      audit-consumer and gateway images. PostgreSQL 18.6, gateway health and
      readiness, control-worker health, and all six container states passed.
      A prompt-state check found no active turns or unresolved queued prompts
      before replacement. Lifetime event counts were not used as a backlog
      measure.
- [ ] Exercise an eligible file approval end to end: verify that the worker is
      released while waiting and that the original task resumes after a worker
      restart.
- [ ] Verify expiry, policy revocation, changed file evidence and concurrent
      decisions. Interrupt the worker after its dispatch claim and confirm
      recovery records an unknown result without repeating the operation.

## Architecture review release evidence

| Topology                       | Required revision and components                                                                                                                                 | Evidence still required                                                                                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kubernetes                     | Record the deployed image revision, migration level (at least 0036 for channel pilots), control worker, shared RWX claim and any enabled guest/browser versions. | Verify dependency loss and recovery through the Service. Upload through one replica, produce an artifact in a worker, download through another replica and repeat after restart. Record a backup and restore drill. |
| Single-host Podman/Firecracker | Record the application revision, migration level, Node Agent version, Browser Runtime binary and guest image generation.                                         | Re-run the authenticated export and strict jailer checks on matching components. Record a backup and restore drill.                                                                                                 |
| Local integration              | Disposable PostgreSQL 18 with pgvector and Redis. No deployment revision.                                                                                        | Measure idle SSE reconciliation query volume and Redis connections at representative fan-out.                                                                                                                       |

Record the operator, date, revision and outcome alongside each deployment's evidence. Close the channel gates with a verified enrollment and a physical device.

- [ ] Verify terminal-output route capability enforcement, usage retention during schema recovery, token-limit continuation, exact workspace artifact bytes and long-summary document-group delivery with emoji at caption boundaries on the target Telegram deployment. Real-model tests must verify requested document format selection as well as schema validity.

- [ ] Validate Anthropic thinking with the mandatory terminal contract, complete terminal response recovery after output limits and transport interruptions (including streams that begin with artifact paths), and typed-answer streaming/first-sentence phone playback on deployed real-provider sessions.

- [ ] From Web, open the file button on a Telegram-origin response before and after refresh. Verify the existing isolated Workspace preview, including with an HTML file that references a network asset. Compare it with the file delivered to the original Telegram reply target and exercise separately approved `send_message.artifacts` for the same path.

- [ ] Verify provisional reports retain their requested files and incomplete task status, and preamble-to-terminal transitions remain separate in deployed Web/phone streams.

- Kimi Code terminal output compatibility (2026-12-08): synthetic SDK check
  rejects forced tool choice (HTTP 400) and accepts automatic choice. Gateway
  regression tests pass; verify a fresh Telegram conversation turn after the
  worker loads the updated adapter. Historical failed turns are not replayed.

## Messaging and permission continuity — 2026-12-08

- [ ] Telegram caption formatting (2026-12-10): deploy the updated control worker and verify bold, italic, links and code alongside an HTML attachment, a document group and a long-summary attachment for inbound replies and approved agent messages. Confirm original file bytes, reply targeting and a single dispatch; record provider acceptance separately from device rendering.

- [x] Deterministic regressions, authenticated API boundary checks and rendered Web fixture checks cover Send to IM, scoped permission decisions, immutable reports/uploads, reply lineage, deduplication, current-policy/source revocation and unknown-effect fences. Full suite: 2,228 passed. Isolated PostgreSQL integration: 121 passed, 43 opt-in checks skipped; migration chain through 0046 verified. Typecheck, changed-file ESLint/formatting, Web build and whitespace checks passed.
- [x] Local Podman rollout on 2026-12-08: backed up `trinity_harness`, applied migrations 0045–0046, and deployed matching server, agent-worker, control-worker and Web/gateway images after confirming zero active turns or unresolved queued prompts. All six configured containers run; API and control-worker health checks pass. The server exceeded its 60-second graceful-stop window and was force-stopped before its replacement became healthy. Existing shared workspace/blob storage and the durable prompt dispatcher remain configured. No browser binary or guest rootfs rebuild was needed.
- [x] Local Podman rollout on 2026-12-09: rebuilt and deployed matching application/Web and gateway images with the existing migration chain, after confirming no active turns or unresolved queued prompts. All six containers, API health, control-worker health and gateway HTML response passed. The old server exceeded its 60-second graceful-stop window and was force-stopped; brief gateway 502s occurred during replacement. No guest image or browser binary changed.
- [ ] On an explicitly authorized Telegram test destination, verify inbound report delivery independently of agent-message permission, provider failure → Web retry → one original-destination reply, manual forwarding of a report/upload, and Chat/Work agent sends with exact approvals. Record provider acceptance separately from physical-device receipt.
- [ ] Verify Keep disabled and scoped Enable and continue across refresh, concurrent settings edits (including disable/restore), cancellation and worker restart; original task/date/budget/artifacts must survive without repeated effects. Test revocation/reconnect, rate limits, lost acknowledgements and process loss after dispatch claim on matching deployed services.
- [ ] Verify multiple destinations/default-unavailable behavior and explicit WeChat attachment unavailability; confirm that no content or recipient identifiers enter status diagnostics.

Rollback constraints: retain migration data and append-only history. Replacement reply records have nullable update IDs and a prompt primary key; restoring the previous primary key would discard valid new delivery lineage. Old readers also reject the new events. Use a compatible reader/forward fix, stop incompatible writers, and never replay uncertain outbox records or automatically undo audited policy changes.

## Telegram terminal-output repair — 2026-12-09

- [x] Diagnose the latest failed inbound report turn from its event log and reply journal. Distinguish generation failure, file-tool denial and provider-accepted failure notification.
- [x] Real configured Kimi synthetic acceptance verifies normal finalization and retained prose repair produce a validated terminal response plus `write_file` capability request. Three quota-metered calls; no workspace or channel effects. Preserve explicit channel denials and historical events.
- [x] Full default suite: 2,234 passed / 121 skipped before the final bookkeeping correction; final focused regression set: 106 passed. Typecheck, changed-file lint/formatting and whitespace checks passed. Generated Telegram policy retains internal task bookkeeping, with a verified plan/write/read/verify artifact workflow and explicit conversation-denial preservation. Local rollout at 09:46 HKT uses application image `28e01f0e3e05e5a9086a218730a04c19b52beb9eaa2846d1d6e4a664f6c7afa6`; all six services, API health/readiness, control-worker health and deployed source hashes pass. The server exceeded graceful shutdown and was killed after 60 seconds; transient gateway 502s recovered. No schema or guest-image change.
- [ ] Verify a fresh owner-authorized file capability continuation creates the requested HTML, opens through isolated Web workspace preview and reaches the original Telegram reply target once. A synthetic terminal test does not establish this end-to-end result.
- [x] Output-repair follow-up deployed locally at image `9399e2ee75a5d2eadf5bb81511f99726d5a3eff76377d51fb4809b66551ed615`; all six services and API/control-worker health pass, and the deployed worker source hash matches the checkout.
- [ ] Verify requested HTML source is not streamed as a chat answer, an artifact path without a same-turn successful file receipt is rejected, repair can create the workspace file once, and the original Telegram reply target receives it once. The Dec 9 retries failed the local artifact-claim guard before any Telegram API request.
- [ ] Verify a generated HTML deliverable remains linked and reaches Telegram when replacement terminal output omits `artifacts`; repeat after worker restart and with a qualified incomplete response. Confirm incidental source/draft files are excluded and missing declared files cannot produce a fulfilled outcome. Text-only acceptance and document acceptance/count must be distinguishable in delivery history.

- [x] Durable deliverable regression checks (2026-12-09): 2,252 default tests passed / 122 skipped; isolated PostgreSQL 18 Telegram integration 4 passed. Actual failing-turn replay resolves its existing HTML as a confirmed deliverable without mutating history or sending a message. Typecheck and changed-file lint/formatting pass. Physical-device delivery and refreshed Web preview remain separate acceptance gates.

- [x] Durable deliverable local rollout at 10:43 HKT (2026-12-09), application image `186cec539be199e7d560e0eee358d6900f173ee2bf4f510c2cf6901340b06462`. Zero active turns, unresolved open queued prompts and pending Telegram replies before replacement. All six services, API health/readiness and control-worker health pass; deployed source hashes match. The old server exceeded graceful shutdown and was killed after 60 seconds; brief gateway 502s recovered. No guest or database schema change.

### 2026-12-09 runtime-owned RuntimeFacts and artifact selection

- [x] New execution version with no model task bookkeeping/plan gate; legacy replay retained.
- [x] Existing-file redelivery and missing artifact selection repair for Web/Telegram.
- [x] Complete-file digest binding, changed-byte dispatch rejection and Web change indication.
- [x] Default suite (2,257 passed, 122 skipped), typecheck and changed-file lint.
- [ ] Repeated real-model artifact-selection quality and latency comparison.
- [ ] Live provider document acceptance and physical-device preview/download acceptance.
- [ ] Immutable snapshot storage/version binding for explicit outbox and manual forwarding; current approvals retain latest-at-dispatch behavior.
- [x] Coordinated local deployment verified at 11:33 HKT: six services running, API health/readiness and control-worker health ok; worker code hashes match checkout (application image `0847b240b29be08145999bb66ae611d559313e67ad4e7e96ee7c0667dcf8d517`).
