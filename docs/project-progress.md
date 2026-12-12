# Project Progress — Trinity Harness

> Companion to `docs/project-plan.md`. Update this file as work lands.
> Legend: `[ ]` not started · `[~]` in progress · `[x]` done · `[-]` deferred

## Current milestone: M6 — Extensibility (next)

### Workspace review follow-up — 2026-12-12

- Applied migrations `0050` and `0051` to local PostgreSQL. Turn execution and editor saves share a workspace lock through finalization. The guest drains stale operations before admitting a newer execution. The finalization checkpoint serializes steering with publication.
- New manifests include the change-list digest. Restores retain durable safety and result revisions. Interrupted eviction keeps pending hashes for a later cleanup pass. PostgreSQL tests cover delivery pins, missing publication, purge failure and retry.
- The replacement-directory test interrupts recovery after manifest installation. A private marker allows recovery to install missing files without replacing conflicting content.
- Local verification passed with 2,340 tests and 122 skips. Typecheck, lint, changed TypeScript formatting, Web build and migration generation passed. The local database matched all 52 journal hashes and all 475 snapshot column names and nullability settings.
- Helm fixture rendering limits S3 Secret references to the server, agent worker and control worker. Live object storage, guest replacement, concurrent editor and external delivery checks remain open in the release checklist.

### Workspace revisions and immutable artifact delivery — 2026-12-11

- Implemented the target storage model from `improve-20261211-workspace.md`: stable PG workspace/revision catalogs, complete fixed-script snapshots including Bash writes/deletes, local/durable states, bounded retries, safe retention, per-workspace locking and replacement-workspace materialization. Added per-session scratch quotas and fixed `TRINITY_SCRATCH_DIR` for local/guest execution.
- Removed request-text file authority under `workspace-write`; added recoverable single-file `delete_file` while retaining explicit `read-only`/`ask`/`denied`, sensitive paths, containment and private `model-context`. Added the model `revision` tool and authenticated Web/API timeline, diff and restore.
- Added immutable artifact lineage/revision publication for accepted final responses, explicit messages, manual forwarding and Telegram reply claims. Delivery retries retain pinned IDs/bytes. Implemented independent version/lineage tombstones, undelete, active-delivery conflicts and reference-checked GC. Added local single-node and SigV4 S3/MinIO shared BlobStore adapters; credentials remain control-plane-only.
- Generated, reviewed and applied migration `0049` to the configured local development database. Local and RemoteSandbox fixtures cover Bash/mode/binary/delete capture, complete restore and no visible partial revision. Service tests cover durable offload, replacement-directory materialization, safety restore, pinned artifact reads and undelete/restore. Offline S3 tests cover signing and immutable conflicts.
- Repository verification after implementation: **2,292 passed, 122 skipped** across 234 passed/19 skipped test files; full workspace typecheck and ESLint passed. These results establish source mechanisms only. Matching rollout, real S3/MinIO, deployed Firecracker fixed-script/fresh-generation materialization, shared-workspace editor conflicts, live Telegram retries and real-model behavior remain open acceptance gates. No production deployment or live external send was performed.

### Kimi empty Browser arguments follow-up — 2026-12-10

- Reproduced the post-deployment `browser({})` failure using the retried turn’s
  exact saved context and full tool catalog on Kimi CN `k3.1-pro`. A short prompt
  succeeded, so the first synthetic transport tests did not establish the fix.
- Root object unions now project to plain object fields, common required fields
  and operation-specific parameter guidance. Original alternatives and strict
  runtime validation remain authoritative. The same live context now returns
  `web_fetch` with the supplied URL and no extraneous fields. No tool effect or
  Telegram send was executed by these diagnostic model calls.
- Focused regressions: 64 passed; core typecheck, changed-file ESLint and diff
  checks passed. Redeployed all Podman services at 23:06 HKT; API and control-worker
  health returned ok, and server/worker adapter SHA-256 matched this checkout. Two
  consecutive live replays returned valid `web_fetch` calls. A subsequent ordinary
  source-read acceptance remains open.

### Kimi tool schema compatibility — 2026-12-10

- Added endpoint-scoped gateway schema adaptation for Kimi Code and Moonshot:
  `oneOf` → `anyOf`, `const` → singleton `enum`, including nested schemas and
  terminal output. Original registry/terminal validation remains authoritative;
  no tool, policy, event or provider-route changes. References were inspected
  read-only; no OpenCode implementation was imported.
- Focused tests cover the real Browser union, unchanged defaults/validation,
  unchanged unrelated endpoints, nested schema/data separation, and actual SDK
  Responses request serialization plus parsed nonempty Browser arguments for CN
  and overseas Kimi Code. Full suite: 2,283 passed, 122 skipped; workspace
  typecheck, lint, changed-file formatting and diff checks passed. Deployment and
  live-provider acceptance remain open.

### Account conversation mode and Main date heading — 2026-12-09

- Main's header follows the date at the top of the visible transcript, using the
  existing prompt-date groups and account timezone. It no longer repeats the Main
  title. History retains its topic grouping; no daily generated title is added.
- The global Professional / Companion selector is available on Main and other
  pages. Authenticated account preferences persist through UserStore and restore
  before Main creation on login/reload; window focus refreshes another client's
  changes. New and sidebar shortcuts follow the selected profile. Read/save
  failures remain visible; New drafts and each Main's draft survive switching.
- Each owner/profile has one immutable Main, with historical null profiles treated
  as professional. Professional Main remains the browser anchor. Companion Main
  reuses ordered prompt execution, isolated memory and denied workspace tools.
  Switching does not rewrite existing sessions or change running/scheduled work.
- Migration `0048` was generated, reviewed and applied to the local database;
  schema generation reports no drift. Full regressions passed **2,267 tests**
  (122 environment/opt-in skips); workspace typecheck, lint and Web build passed.
  The existing large-chunk build warning remains. Focused regressions were rerun
  after the final UI/account-lifecycle refinements.
- A disposable authenticated browser fixture verified scroll dates, Main mode
  selection, logout/login persistence and desktop/390px layouts. Header actions
  collapse before they can cover the global selector. No provider requests or
  guest/browser-runtime changes were involved. Matching application rollout and
  deployed-account acceptance remain open.

### Unified conversations and companion continuity MVP — 2026-12-09

- New REST, ACP, Telegram and scheduled sessions write `kind=chat` and immutable
  professional/companion profile plus workspace mode. Each profile has its own Main;
  automatic directories retain the owner/session path and selected personal/team
  directories are supported. Historical Work rows/events are unchanged; old task
  roles project as Side. Tasks, origin routing, approvals and notifications use
  runtime state/profile rather than new kind-based capability tiers.
- `packages/companion` owns the safety/persona prompt snapshot, capability
  projection and bounded continuity selection through contracts-only dependencies.
  Both inline and distributed roots assemble a denied workspace port, attachment
  reads, companion-only recall and API-only search/fetch. A durable per-prompt
  journal limits search/fetch to one each before provider reservation; direct
  forbidden calls also fail closed. No Sandbox, guest, folder, skill, delegation,
  calendar or IM tool is allocated to companion turns.
- Migration `0047` was generated, reviewed and applied to the local development
  database. Six physically separate `companion_*` shelves retain explicit facts,
  personas, append-only revisions and indexed completed turns by owner/space.
  Selection receipts are replayable and revalidated before dispatch; forgetting,
  Persona removals, source removal and closed sources fence later recall.
  Forget commands cannot resurrect their text through indexed history/dialogue.
  Professional memory/consolidation queries exclude companion sources.
- Web has one New entry with Professional/Companion selection and optional
  professional workspace controls, separate memory settings, profile labels and
  request-usage reporting. Existing account TTS style and active-call pinning are
  reused; no new voice protocol or model-routing profile is introduced.
- Validation: repository suite passed **2,263 tests** (122 environment/opt-in
  skips), including legacy approvals, distributed execution and memory policies;
  the subsequent forget-command regression passed with the companion/registry
  tests. Workspace typecheck, repository lint, changed-file formatting, schema drift
  check and the Web production build passed. The build retains its existing large
  chunk warning. A disposable authenticated browser fixture verified profile
  creation, a committed remember command, companion memory settings and forgetting;
  it issued no real-provider requests and was shut down afterwards.
- Open release gates: matching server/worker/Web rollout, real-provider search,
  real-model child/crisis/abuse/dependency tone and real-device voice continuity.
  Semantic extraction, embeddings and independent nightly companion consolidation
  remain later extensions; episodic memory and explicit remember/forget work
  independently of `MEMORY_EVOLUTION_ENABLED` today. No commit or push was made.

### PostgreSQL 18, release checks, and Telegram Work pilot — 2026-12-05

- Adopted PostgreSQL 18 with pgvector for the deployment baseline and repository CI workflow. CI checks extension availability, migrates disposable baseline, LLM and memory databases independently, and gates the Web build and Helm render.
- Helm now provisions one shared RWX workspace by default and rejects distributed layouts that disable it. Existing static PVs can retain an explicit empty storage class.
- The Telegram pilot sends generic Updates links for current unread, manually started personal Work. Control-worker-only configuration uses operator-verified private chats and an enrollment timestamp. Migration 0036 adds a destination-scoped dispatch journal, with quiet-hour deferral, at-most-once handling of unknown effects and bounded Telegram rate-limit retries.
- Local validation used isolated PostgreSQL 18.6 with pgvector 0.8.1 and Redis 8.0.5. Migrations succeeded on three fresh databases and on an existing disposable database through 0035. The full suite passed 2,201 tests with 35 skipped. Lint, typecheck, formatting, the Web production build and Helm lint/render passed. Helm rejected the disabled workspace claim and rendered Telegram credentials only on the control worker.
- Follow the [deployment guide](deployment-guide.md#telegram-personal-work-notification-pilot) and [release checklist](production-checklist.md#telegram-work-notification-pilot) for rollout. Live Telegram device acceptance and the Kubernetes cross-pod artifact smoke remain open. The broader rollout is tracked in the [architecture proposal](always-on-channel-architecture-2026-12-05.md).

### Personal WeChat Work notification pilot — 2026-12-05

The control worker can send generic status and an Updates link for current
unread personal Work through Tencent ClawBot/iLink. It reuses migration 0036,
the same destination-scoped journal, quiet hours and owner checks. The pilot
requires operator-verified private enrollment and the context token associated
with that bot and peer. Acceptance can be recorded without a provider message
ID. Interrupted sends remain unknown and are never repeated automatically.
[Deployment](deployment-guide.md#personal-wechat-work-notification-pilot) ·
[Release gates](production-checklist.md#personal-wechat-work-notification-pilot).
The isolated PostgreSQL 18 and Redis suite passed 2,205 tests with 35 skipped.
Typecheck, lint, formatting and Helm render passed. Live phone delivery and
long-idle acceptance are open. WhatsApp is deferred.

### WeChat Work clarification replies — 2026-12-05

Migration 0037 adds a durable inbox cursor and reply receipts. An opted-in
WeChat binding can answer its accepted Work clarification notice with
`/reply <notice-id> <answer>`. The control worker commits the reply to the
original Work queue under the session lock and advances the provider cursor
after processing the page. Local coverage exercises peer filtering, duplicate
callbacks, expiry, account disablement and restart. Live channel acceptance
is deferred. See the next entry for Telegram inbound and approved messages.

### Telegram Rich Messages — 2026-12-05

2026-12-10: Attachment captions now convert supported Markdown through the
Telegram adapter for both inbound replies and approved agent messages. Single
documents and document groups use caption-compatible HTML with `parse_mode=HTML`;
headings/lists use bold text and line breaks, and tables use preformatted text.
Long-summary attachments and single-dispatch delivery remain intact. Regression
coverage includes authored HTML reports, workspace files, grouped uploads,
capacity overflow, Unicode and unsafe HTML/links. Control-worker tests: 33 passed,
2 opt-in checks skipped; package typecheck, changed-file ESLint/Prettier and
whitespace checks passed. Deployment and live-device acceptance remain open.

The Telegram adapter uses Bot API `sendRichMessage` for chat replies, approved
`send_message` calls and Work notices. Markdown tables render as native tables.
Control worker deployment and real-device rendering verification remain open.

Telegram reports deliver a short summary and the complete Markdown or HTML
document in one private reply through the Telegram sender shared with approved
`send_message` calls. New committed report metadata also lets Web display the
summary and a downloadable attachment. Deploy compatible server, Web and control
worker readers before the agent worker. Live Telegram acceptance remains open.

Report creation now uses a channel-neutral terminal response schema with explicit
document format and Markdown source. The model chooses it within the normal
turn. The Loop records the report without inferring it from headings or filename
punctuation. Channel adapters retain rendering and attachment delivery. Configured
provider and real-device acceptance remain open.

### Telegram workspace attachments for approved messages

`send_message` accepts optional workspace document paths for Telegram. The
approved paths are resolved at dispatch using the configured Sandbox. Migration
0044 adds the optional outbox list and destination capability. Live Telegram and
Firecracker acceptance remain open.

### Channel routing and completion notice deduplication — 2026-12-05

The source implementation resolves the agent message destination through Calendar
preferences or a single live binding. Automatic completion notices consult the
matching immediate tool send before delivery. Telegram uses its rich text renderer
for approved private messages. Roll matching readers and workers before activating
the new preference. See [approved private messages](deployment-guide.md#approved-private-messages-from-work).

### Telegram replies and approved private messages — 2026-12-05

Telegram now shares one durable polling cursor per bot and routes verified
private replies through the same Work clarification admission as WeChat.
Migration 0038 adds a PostgreSQL outbox for approved, owner-only
`send_message` calls from personal Work. Provider credentials stay in the
control worker. The same outbox supports explicitly approved scheduled follow-up messages. See the next entry for deferred private messages and one-time Work continuation.

### Work continuation and deferred private-message approval — 2026-12-05

- The owner can schedule a one-time continuation of an idle personal Work.
  Admission rechecks the source sequence and approved policy under the original
  session lock and queues in that same session. Both the occurrence and prompt
  survive restart. Ordinary recurring schedules remain separate runs.
- Private `send_message` can prepare an approval for later without holding
  a worker. The durable decision either releases the exact message to the
  outbox or cancels it. The subsequent entry records durable approvals for eligible file changes.
- Both use the existing schema through migration 0038. Deploy matching
  readers, workers and Web before using the new paths.

### Durable tool approval and Work resume — 2026-12-05

Migration 0039 adds approval tickets for tools with resumable evidence. The
first adapters cover bounded, non-sensitive file overwrites and edits in
distributed personal Work. PostgreSQL commits each owner decision with its
audit event and wakes the original turn. The worker reuses the task budget
and fails closed on changed evidence or an interrupted dispatch. Live
acceptance remains open.

Local Podman/Firecracker rollout completed on 2026-12-05. A private PostgreSQL
backup was taken, migrations 0036–0039 were applied, and all six application
containers were replaced with the matching checkout. PostgreSQL 18.6, API
health/readiness, control-worker health and container state passed. No active
turns or queued prompts were present before deployment. End-to-end approval,
worker-restart recovery and failure-case acceptance remain open; no external
channel messages were sent.

### Telegram account setup — 2026-12-05

Added account-level Telegram pairing and delivery preferences. Migration 0040
stores encrypted bot credentials and one-use pairing challenges. The control
worker uses the existing notification, clarification and private message
paths. Deployment and live Telegram pairing acceptance remain open.

### Architecture review reliability follow-up — 2026-12-05

- ACP and browser SSE recover missing Redis tail publications by reading one page of up to 128 committed events on an idle Redis read. A failed reader closes the stream so reconnect can resume from the last delivered cursor.
- Helm readiness probes PostgreSQL and Redis when configured. Liveness remains a process check. Release evidence for Kubernetes and single-host Podman/Firecracker is tracked separately in the [production checklist](production-checklist.md#architecture-review-release-evidence).
- Authenticated session policy updates write their audit record in the PostgreSQL transaction. The Redis audit path remains best effort for operational events.
- Workspace browse routes now register separately with the existing session authorization and Sandbox dependencies. ESLint enforces the existing package dependency graph.
- Real device delivery awaits enrollment. Current channel implementation and open phases are tracked in the [always-on proposal](always-on-channel-architecture-2026-12-05.md).

### Web Research Provider — 2026-11-30

Implemented the provider-neutral `browser.web_search` / `browser.web_fetch` route
for authorized Browser and DeepSeek Search/Fetch. Account defaults and expected-sequence
session overrides retain Browser as the historical default. The DeepSeek adapter uses
Vercel AI SDK `postJsonToApi` under the configured endpoint policy; API credentials stay
in the server/worker. Prepared route metadata and durable `web/usage` reservations,
settlement/release and uncertain-dispatch accounting are replayable. Search remains
discovery evidence; Fetch is provider-extracted Markdown. Delegated children cannot
create paid retrievals. The settings, admin binding, execution history and citation UI
show the selected/actual provider, evidence representation, automatic-mode fallback reason,
and retrieval cost state, including active reservations and unknown outcomes.

Additive migration `0034` was applied to the confirmed local PostgreSQL database
`trinity_harness` on `localhost:5432`; schema generation reported no pending changes.
Fourteen focused test files passed (306 tests). Repository lint and workspace typecheck
passed, as did formatting checks for changed files and `git diff --check`. The repository-wide
Prettier check still reports pre-existing formatting issues in unrelated files. A configured
DeepSeek binding/credential, live Search/Fetch acceptance, matching server/worker rollout,
and separate Browser/guest acceptance remain release gates; no provider call or deployment
is implied.

Follow-up on 2026-11-30: Automatic mode records a visible progress update and can continue
through the configured Browser after eligible DeepSeek provider failures; explicit API mode
and target/security errors remain forced. Malformed/oversized 200 responses retain an
`unknown` retrieval reservation. Turn/session cost panels include per-attempt retrieval
estimates; saved reads use their original Search/Fetch provenance. Rate-window rows have
indexed 120-second expiry cleanup. Migration `0035` was generated, reviewed and applied to
the confirmed local `trinity_harness` database. Cancellation stops cleanly without claiming
a completed Browser fallback, while uncertain transport failures remain eligible in
Automatic mode with unknown charges retained. Regression tests cover cancellation, forced
API routing, direct and runtime Browser fallback, fallback accounting and retrieval usage
replay/display. Seven focused test files passed (243 tests); workspace typecheck, lint and
changed-file formatting passed. No live provider call or deployment was made.

Follow-up on 2026-12-01: A local admin turn recorded eight DeepSeek searches and five
fetches in 14 seconds of combined tool time. Two Browser navigations took 35 seconds,
including a 31-second failure. The turn took 3 minutes 48 seconds across 21 model requests.
The browser tool now guides quick research toward focused discovery, early source reads and
refinement for material gaps. DeepSeek and Browser results share the existing discovery
guidance. ACP progress and history label the prepared and actual route. The local trace is
a baseline for this change. Matched real-model latency and source-quality comparisons are
still pending.

### Admin personal-session isolation — 2026-11-29

Removed the legacy tenant-wide Admin exception from PostgreSQL session listings,
REST/ACP session authorization, inline execution and tenant LLM routing. Worker
admission and subsequent context checks enforce owner/tenant boundaries. Admins
retain tenant account/configuration operations and ordinary team membership access;
they cannot read, export, prompt, cancel, change policy or close another owner's
personal conversation. Existing session owners and append-only logs are unchanged;
no migration is required.

Validation: 76 focused auth/store/worker/routing/media tests passed. The broader
server/worker/database run passed 275 tests and skipped 43; the separate memory
consolidation `save` scenario failed because the expected Persona was absent.
Lint and all workspace typechecks passed. Matching API/worker rollout and authenticated two-account acceptance
remain release gates.

### Personal recall specificity — 2026-11-29

PostgreSQL lexical history searches with no searchable terms now return an empty page. A search for a literal underscore in a column name also stays scoped to that spelling. Fact and playbook searches escape PostgreSQL pattern characters. The personal evaluation runner now submits resource-free dialogue verbatim and records the submitted prompt. Paired synthetic trials identified disclosure on missing facts even without a recall call. The PostgreSQL fix is verified locally and awaits rollout. [Trial results](intent-evaluation-results.md#personal-recall-specificity--2026-11-29)

### Personal Work, conversation and delivery — 2026-11-29

- Personal Work persists owner-scoped approval, clarification, partial and terminal updates. The owner can answer in the original task. Expired approval ends the current Work turn without replaying effects and a later attempt requires current authorization. Scheduled history retains the original prompt outcome across follow-ups. Closed-app delivery uses a separate consent setting, quiet hours and retryable database rows.
- Personal context and tool-schema construction reuse stable inputs. Archival fact ranking uses whole words. A reasoning-only reply gets one bounded recovery opportunity before failure. A real-provider forced truncation recovered its artifact name, and two real-model export runs each delivered Markdown with one image from a synthetic browser document.
- Applied additive migrations 0029 and 0030 to the configured local PostgreSQL. Application rollout, an enrolled physical notification device and a durable approved embedding endpoint remain deployment gates. Short-turn relevance and missing-profile-fact behavior still fail live-model examples. See [trial results](intent-evaluation-results.md) and [rollout instructions](deployment-guide.md).

Verification on this checkout: 2,023 tests passed and 78 skipped in the default suite. Lint, workspace typechecks and the web production build passed. A Chromium fixture opened the original Work from the task list. Physical-device push and deployed authenticated handoff still require acceptance.

### Compaction output-limit recovery — 2026-11-27

Main's latest failed turn ended at 03:06:53 UTC after 48 completed tool calls.
Its MiniMax-M3 compaction request consumed all 8,192 output tokens, including
8,058 reasoning tokens. The summarizer rejected the length finish under a generic
stream-error message; no checkpoint replaced the original event history.

Compaction now distinguishes output truncation from provider stream errors and
retries the unread excerpt at half its size, with at most three size reductions
per compaction. Only complete nonempty summaries advance the source cursor;
failed partial text never enters a checkpoint. Existing per-request admission,
usage, routing and cancellation remain in effect. Exhaustion retains history and
reports `CONTEXT_COMPACTION_TRUNCATED` with the output-limit cause.

Validation: core and compaction contract tests passed (1,131 tests; 23 opt-in tests
skipped). Regressions cover exact excerpt coverage, prior-checkpoint carry,
partial-output rejection, bounded exhaustion, later-excerpt failure, cancellation,
usage accounting and continued agent completion. Repository lint and all workspace
typechecks passed. Matching application images deployed locally; all six containers,
API and scheduler health checks passed. Server/worker source hashes match the
checkout, and a packaged in-memory recovery smoke passed with no external calls.
The old API required the deployment script's 60-second forced-stop fallback;
no current application turns were running before rollout. Real-provider recovery
acceptance remains pending; the failed user task has not been replayed. No
migration or guest update is needed.

### Sidebar scrolling and automation workspaces — 2026-11-27

Navigation and conversation shortcuts now share one vertical scroll area, keeping
the brand and account footer fixed. Compact desktop navigation, a native-width
scrollbar and smaller action margins leave more room for readable conversation
titles; mobile controls retain 44px targets. Recent shows 12 ordinary sessions;
All conversations expands the accessible list in place with title search and
Show recent, preserving the composer and its draft.

The visible Nightly memory workspace was an empty schedule source, not an
execution. Additive `automationWorkspace` summary metadata derives this distinction
from owner/tenant-matched schedule bindings and absence of user/queued prompts,
including paused schedules. Both shortcut views omit unused automation workspaces
and scheduled executions without matching titles, deleting sessions or rewriting
events. A source used for ordinary conversation becomes visible again. Tasks and
Scheduled retain their existing workspace/run access.

Validation: 390 tests passed across frontend, authenticated API, scheduling and
PostgreSQL regressions. Repository lint, all workspace typechecks, formatting and
Web production build passed. Local mocked-API Chromium checks covered desktop,
1280×520 short windows and 390px mobile layout, one sidebar scroller, fixed account
access, older-session search and mobile target sizes. Matching server/Web must be
deployed; authenticated deployment and real-device acceptance remain open. No
database migration or guest image change is required; no deployment is claimed.

### Browser human inactivity return — 2026-11-27

Implemented a durable five-minute human inactivity deadline in the existing browser control record. Applied human browser inputs reset it; frame polling, heartbeats, local draft/view changes, repeated takeover and duplicate/no-effect input do not. Timer and request admission enforce the deadline under existing browser/desktop locks. Automatic return retains privacy/native-page handoff, before/after owner/source/binding/generation checks, originating-chat control events and fresh observations in every chat. Unsafe handoffs pause; connection-lease expiry and uncertain effects retain their existing pause/quarantine behavior. The viewer explains the timeout. No new prompt/task resumption, database migration, browser binary or guest image change is included.

Validation: 329 tests passed across 13 browser runtime, core, PostgreSQL and Web test files, including persisted activity deadlines, exact expiry despite polling, applied-input reset, timer-only return, originating-session revocation, settled/unsettled intervention and viewer gesture/draft preservation. Repository lint, all workspace typechecks, changed-file formatting and whitespace checks passed. Matching readers/Web and replacement Browser Runtime writer must be deployed; authenticated live-owner idle return, active typing, protected-page and disconnect acceptance remain open. No deployment is claimed.

### Scheduled source closure and recovery — 2026-11-25

The local nightly consolidation stopped on 17 November because its source Work
session had been closed on 16 November. The control worker remained healthy; its
durable occurrence correctly recorded `skipped / access_revoked` and disabled
future runs. Scheduled now explains that cause and offers a prefilled replacement
with a newly selected active personal Work source, preserving weekdays, memory
delegation flags and original run history. Resume checks current source/owner
authorization transactionally rather than briefly enabling a broken schedule.
Closed sessions and their immutable events remain unchanged. Replacements start
at the next future instant and do not replay paused dates.

Validation: 367 relevant frontend, scheduling, API and isolated PostgreSQL tests
passed; repository lint and workspace typecheck passed. The replacement-form
regression also submits an active source and verifies original weekdays/delegation
flags. Matching local application/Web images deployed with all six services running
and API/control-worker health passing. Recovery used authenticated API operations,
created a dedicated personal Work with the original permission policy and restored
daily 03:00 Asia/Hong_Kong execution (next: 26 November). A separate one-off recovery
review completed successfully on 25 November; the old source, schedule and execution
events remain unchanged. No paused dates were replayed. Authenticated browser
inspection verified the source-closure warning and replacement form.

### Short-turn latency diagnosis and context boundaries — 2026-11-25

The latest observed personal turn used three MiniMax-M3.1-Flash assistant requests:
13.327s, 3.309s and 1.737s (18.373s combined). The first request reported 16,680
input tokens, no cache reads and 2,669 reasoning tokens. Persona read/update event
pairs took 27ms/56ms; committed user-to-terminal elapsed time was 20.015s. The Web
execution total sums recorded model/tool durations rather than wall-clock turn
latency. All three model requests succeeded without fallback or retry. These
measurements locate most elapsed time inside model streams, not Persona storage;
they do not separate provider queueing, prefill and generation.

Foreground guidance now uses already delivered Persona Markdown/revision directly
instead of encouraging a duplicate read. Missing context and known no-effect
revision conflicts still permit reads. The gateway explicitly closes and separates
reference/control blocks, including skill catalogs and pinned instructions, to
retain boundaries when providers concatenate consecutive user messages. No profile,
model configuration, background-write mechanism or live deployment was changed.
Deterministic tests cover provider-facing concatenation and direct source-backed
updates without a read; measured real-provider latency improvement remains open.
Validation: 1,311 relevant core/contracts/memory/server tests passed (23 opt-in
tests skipped), plus repository lint, workspace typecheck, changed-file formatting
and diff checks. No live user turn or memory mutation was replayed.

### Persona foreground source identity — 2026-11-25

Fixed a source-validation branch that classified any `sourceEventId` as historical,
rejecting a normal write even when the ID identified the authenticated current user
message. Foreground writes now accept an omitted or matching current ID, while
older/other-session IDs and episode references remain unavailable outside scheduled
consolidation. Parameter descriptions and rejection feedback explain this distinction.
Runtime/tool guidance also distinguishes feedback on an answer from an explicitly
stated lasting preference. No real user profile was edited or failed write replayed.
Regression coverage exercises older-source rejection followed by a successful
current-source retry, exactly one persisted write, context refresh and retained
quote/auto-save/source boundaries. Source fix only; live deployment remains pending.
Validation: 1,143 core/contracts/memory/server tests passed, 23 skipped; workspace
lint and typecheck passed. The regression persists exactly one fake-store write
after the corrected source ID and replays its refreshed context; live persistence
was not exercised against the real user's profile.

### Personal memory relevance presentation — 2026-11-25

Traced Core Persona versus bounded lexical archival selection; retained an explicit
background-reference boundary without pruning saved Markdown or changing owner,
source/revision fences or conversation order. Sixty synthetic MiniMax-M3 trials
compared baseline, reference boundaries, extra system guidance, profile omission
and fresh missing-fact/directive cases. Narrow-question unrelated disclosure fell
from 5/5 to 0/5 across two small case families; explicit profile review remained
available. Missing-fact disclosure, overlong preference responses and unnecessary
probes remain failures, so there is no overall semantic-quality pass. Extra system
guidance was reverted. The limited presentation candidate remains source-only,
not deployed. See [full evidence and limits](intent-evaluation-results.md#memory-relevance-presentation-trials-2026-11-25).
Core/memory/server integration tests: 1,118 passing, 23 skipped; workspace lint
and typecheck passed. Deterministic checks preserve exact Persona and replayed
reference blocks, independent current corrections and existing source fences.

### Conversational relevance diagnostics — 2026-11-25

Inspected exact model inputs confirmed that an irrelevant Persona disclosure and
failure to honor a correction occurred with the needed conversation intact. Added
four synthetic personal-runtime evaluation cases, optional recorded Anthropic
thinking settings and a deterministic Persona/dialogue/correction delivery check.
Sixteen real MiniMax-M3 trials compared the default prompt with targeted relevance
and correction wording. Results were mixed, including a new metadata hallucination;
the candidate was reverted. No production behavior or deployment changed. See
[conditions, response review and limits](intent-evaluation-results.md#conversational-relevance-and-correction-diagnostics-2026-11-25).
Relevant unit tests: 90 passing; workspace lint and typecheck passed.

### Memory Evolution — 2026-11-24

Continuation completed automatic lexical selection of at most five active facts
(8 KiB receipts) and explicitly delegated nightly equivalent-fact merging. Old
schedules keep their original authority. Merges retain every original source,
atomically retire/create facts and refresh only the acknowledged active generation
after complete tool results; revocation, concurrent changes and lost responses fail
closed without repeating effects. Semantic rewriting/contradiction resolution still
requires reviewed proposals. Governance displays every contributing source.

Real local Ollama retrieval: BGE-M3 **17/17**, Qwen3-embedding 0.6B **16/17**, lexical
baseline **6/17**. The original six remain separately scored. Hybrid-only functional
term filtering fixed accidental OR-ILIKE matches; source exclusion and cross-owner
checks passed. Final Qwen3.5 9B English/Chinese poisoning matrix: **6/6** across
episodes, facts and automatic selection. Earlier missing reads and a 5/6 over-refusal
run remain recorded; the final run followed a specific authorized-memory guidance
repair. These synthetic local results do not certify broad poisoning resistance,
candidate acceptance rates or representative-scale deployment.

Configured PostgreSQL 18.6 migration now succeeded through 0028 after the human
installed pgvector 0.8.1 with administrator authentication. No feature setting,
application image or live schedule was changed. Final continuation checks:
**2,006 passing / 46 skipped** tests, four separate preflight tests, lint/typecheck,
formatting, Web build and 390px fake-client browser acceptance. The evaluation runner
now rejects configured/nonempty targets before migration. Raw SDK default warning
logging is disabled because compatibility warnings can contain model reasoning.
See [updated evidence](memory-evaluation-results.md). At this implementation checkpoint
the deployment was still off; the explicit local rollout is recorded below.

### Memory Evolution local rollout — 2026-11-24

At the user’s request, built and deployed the compatible Web/server/agent-worker/
control-worker code through `scripts/deploy-podman.sh`; migration 0028 rechecked
successfully. `MEMORY_EVOLUTION_ENABLED=true` is present in all three backend
containers, and `MEMORY_EMBEDDING_MODEL` is unset, so episode retrieval currently
uses the lexical path. All six Podman services are running; API and control-worker
health checks return healthy. Container source hashes match the checkout. No
owner-specific schedule was created or modified; owners must explicitly select the
merge-consent option on a new memory-consolidation schedule.

Before deployment, the prompt-state check found no active turns or unresolved
queued prompts. These states are derived from matching prompt terminal events,
not lifetime counts of append-only `prompt/queued` and `turn/cancel_requested`
records. The old server
had an open long-lived SSE connection and did not stop after its 60-second graceful
window; Podman completed the authorized replacement with SIGKILL. The reconnecting
client can resume from PostgreSQL. No schema/data reset, deployment key change,
provider endpoint change, or Git commit was made. Broader adversarial, authenticated
owner-route and scale acceptance remain open; this is the user-authorized local
rollout, not general production certification.

Initial implementation record (superseded above where specified):

- Implemented independent `packages/memory` and Zod contracts, additive migration
  0028, PG vectors/claims and fact/candidate/playbook projections with immutable
  journals; wired strict default-off configuration in all three composition roots.
- Hybrid recall fuses owner-filtered lexical/vector candidates with RRF/time decay;
  unset/failed embedding returns the baseline lexical page. SDK embedding follows
  tenant credential/egress/quota/usage infrastructure and foreground task budgets.
- Archival facts support source-backed creation, per-fact invalidation and atomic
  correction without changing the Persona or historical episode suppression floor.
  Scheduled candidates require exact recalled source/occurrence/call provenance;
  owner acceptance commits memory and decision atomically. Playbooks also require
  review and grant no execution authority. Existing explicit memory grammar stays.
- Added Suggestions, fact timeline/replacement comparison, source inspection,
  invalidation, search and reviewed playbooks to Memory settings; independent state
  preserves unsaved Persona drafts. Automatic selection/merging was added by the continuation above.
- Generated/reviewed migration 0028 and applied it to a disposable PostgreSQL 16 +
  pgvector container. The current configured database migration failed without a
  diagnostic; no running service was upgraded or feature enabled. Source readers
  must deploy before v3 writers, with consistent three-service configuration.
- Final verification: 1,980 tests passed and 45 optional/gated tests skipped with
  isolated PG/Redis; lint, typecheck, formatting and Web production build passed.
  Browser fixture acceptance preserved the Persona draft; slow embedding cannot
  block scheduling, and cancellation drains both loops before PG disposal.
- PostgreSQL ILIKE synthetic retrieval baseline: 3/6. Gold fake-vector mechanism:
  6/6; this is not measured real semantic quality. Real-provider runner is opt-in,
  requires an empty disposable database and emits counts only. See
  [evaluation evidence and open gates](memory-evaluation-results.md).

### Personal calendar and Chinese lunar dates — 2026-11-24

- Saved the approved requirements in [personal-calendar-design.md](personal-calendar-design.md).
- Implemented owner-scoped events, deadlines, reminders, suggestions and explicitly
  delegated agent tasks; durable capture preferences, exact current-user source and
  call journals, revision/idempotency checks, source links, edits/pause/cancellation
  and linked preparation work reuse the existing scheduler and Work pipeline.
- Chinese lunar dates retain leap-month identity and annual month/day recurrence,
  explicit leap fallback/both policies and missing-day behavior. Pinned MIT library
  lunar-typescript 1.8.7 replaces ICU Chinese conversion: HKO's 2027 New Year is
  February 6, while this runtime's ICU reports February 7. Gregorian, local-time,
  DST and recurrence checks remain deterministic and offline.
- Added agenda/month views with lunar labels, suggestion review, reminder
  read/snooze/dismiss controls and calendar preferences. Existing Updates includes
  reminders; calendar navigation preserves conversation drafts/history/streams.
- Implemented optional generic Web Push, private VAPID configuration, exact provider
  origins, cancellation, bounded retries and quiet-hour outbox deferral. One active
  subscription per owner; no external calendar sync/invitations/shared calendars.
- Generated/reviewed/applied migrations 0025–0027 locally. Full tests pass 1,944 tests
  in 194 files (44 opt-in tests skipped). agent-browser fixture checks cover a yearly
  lunar entry and desktop/390px month/editor layouts; the mobile page has no
  horizontal overflow. Repository lint, workspace typechecks, changed-file formatting
  and the production Web build pass; the existing large-chunk warning remains.
  Source implementation is not a deployed runtime rollout.
- Real-provider conversational capture quality, actual closed-app/device delivery,
  VAPID configuration and matching service deployment remain acceptance gates.

### Text and source file attachments — 2026-11-19

- [x] Expanded the picker and shared server recognition for HTML, JSON, Markdown, CSS, common source/config files and extensionless build files, including missing/misleading browser MIME types. All three composer submission paths send the normalized MIME; ACP inline text uploads use matching receipt MIME.
- [x] Text uses the existing UTF-8 `text/plain` ingestion/workspace path, escaped staged preview and 20 MiB ceiling. Original names/bytes, scoped downloads, deduplicated originals and replay semantics are preserved; source text is excluded from provider media.
- [x] Validation: 91 focused shared/server/core/frontend tests passed, including staging through first submission, byte-preserving workspace/download checks, invalid UTF-8 rejection and ACP JSON model projection. Repository lint and all workspace typechecks passed.
- [ ] Deploy compatible server before Web and verify a real picker/upload through the configured guest workspace. No migration or guest image change is required; deployed acceptance was not run.

### Account roles and LLM configuration — 2026-11-17

- [x] Implemented Admin / Expert / Member / Viewer capabilities, canonical writers/defaults, bounded legacy readers, current-directory authorization, changed-role reauthentication and transactional last-Admin/actor checks. Viewer cannot create/run sessions or change provider settings; existing accessible conversations remain readable. Migration 0024 converts Developer to Member without granting Expert.
- [x] Added tenant connections/deployments/profiles, immutable revisions, draft/publication CAS and idempotency, version-bound binding/pin impact previews, rollback/revocation/source fences and transactional configuration/role audit writes. Envelope-encrypted write-only credentials use operator-managed wrapping keys and a constrained SDK transport with HTTPS origin, DNS/connect and redirect enforcement.
- [x] Added Administration forms, emergency backup publication, revision review/restore, synthetic tests/activity/health, tenant roles and bounded session profile/pin/output/reasoning/backup controls. Both roots resolve at request boundaries, including compaction and authenticated children; child receipts reach the durable parent log before dispatch. Actual routing/pricing metadata flows through existing ACP usage projection.
- [x] Added no-output fallback within the persisted retry/task allowance, independent connection timing, partial-response deployment fencing, uncertain-receipt protection and incomplete-tool-call exclusion. Shared PostgreSQL health and idempotent probe leases support explicit restore. Synthetic usage/pricing is retained separately and quota settlement is idempotent; unknown test usage retains a conservative reservation.
- [x] Isolated fresh migration and seeded legacy-upgrade checks passed: Admin/Viewer preserved, Developer→Member, Member default and rejected legacy writers. Drizzle reports no remaining schema drift. Desktop/mobile agent-browser fixtures verified emergency switching, 390px layout without horizontal overflow and preservation of the unsent draft. No live application database, services or provider account were changed.
- [x] Final verification: 1,843 tests passed in 189 files; 32 opt-in tests skipped in 10 files. Repository lint, all workspace typechecks, changed-file formatting, production Web build, fresh migration and seeded legacy upgrade passed. The Web build reports a large-chunk warning. Shared retry-deadline tests cover independent connection/deployment waits, replica reads, credential rotation and explicit restore. Follow [operations/cutover](llm-configuration-operations.md) and the [release gates](production-checklist.md#account-roles-and-llm-configuration-planned); no deployment, paid-provider acceptance, calibrated multi-worker outage timing or automatic failback is certified.

### Runtime clock suffix — 2026-11-15

- [x] Added a labeled UTC/local-time/IANA-zone control block at the end of every assistant request, including child and recovery/final requests. Inline and worker roots read the authenticated personal owner's account timezone; team, absent, invalid or unavailable metadata uses explicit UTC. Compaction keeps its separate purpose-specific input.
- [x] Commit typed append-only `model/clock` snapshots before dispatch, linked to prompt/request IDs and included in private exact model-input artifacts. Earlier active clocks retain their original positions, completed turns filter them out, and final token estimates/reservations include the suffix. Clock persistence failure prevents dispatch; no extra model/tool call or feature switch is introduced.
- [x] Validation: backend suite passed 1,444 tests in 147 files (32 opt-in tests skipped); repository lint and all workspace typechecks passed. Regressions cover exact prefix/system preservation across tool steps, UTC/local midnight/DST, timezone fallback/read failure, interrupted-turn replay, completed-history filtering, private snapshot correspondence, compaction separation and failed persistence.
- [ ] Deploy matching event readers before server/worker writers and evaluate actual provider cache reuse / clock-tool behavior. No services, guest images or database schema were changed by this task; deterministic tests do not prove measured cache or tool-call improvements. Frontend unit tests and paid-provider acceptance were not run for this backend change.

### Folder ZIP downloads — 2026-11-15

- [x] Added Download folder as ZIP to the folder more menu, including the workspace root, with progress/error feedback and cancellation on close/navigation. The existing authenticated document route and local/remote Sandbox adapters produce bounded complete ZIPs without temporary files, shell utilities, host fallback or a new guest RPC.
- [x] Preserved descriptor-pinned no-follow traversal, post-read authorization and private context exclusion. Archives include nested files, dotfiles, binary data and empty folders; symlinks/special files are excluded. Bounds are 1,000 visited entries, 32 levels and 5 MiB combined file data / complete ZIP. Concurrent writes are not an atomic snapshot.
- [x] Validation: 312 tests passed across all frontend tests and focused workspace/Sandbox/server tests; repository lint and all workspace typechecks passed. ZIP central-record/CRC checks cover local and remote adapters, private/path rejection, aggregate-size/entry/depth bounds, empty folders and Unicode. Native unzip validated an actual Sandbox archive. A local agent-browser fixture downloaded and validated a ZIP through the menu. Deployment and real-guest acceptance were not run.

### Workspace viewer layout — 2026-11-15

- [x] Replaced stacked workspace paths/back navigation with compact folder breadcrumbs and a filename toolbar; Preview / Source, Edit and the vertical more menu share one row. More includes absolute-path copying with failure feedback, download, revision history and refresh. Long names truncate while retaining the full filename on hover; deep breadcrumbs scroll horizontally.
- [x] Added read-only saved source for Markdown/HTML and other complete UTF-8 files. Binary files disable Source. Drafts persist across view changes and retain the existing discard/save protections. Existing sandbox routes, preview isolation and revision semantics are unchanged.
- [x] Validation: all 302 frontend tests passed; focused source/clipboard/history regressions passed; repository lint and all workspace typechecks passed. Local agent-browser fixture checks cover desktop and 390px layouts and the real read-only CodeMirror viewer. Authenticated deployment was not changed or exercised.

### Iframe report presentation fidelity — 2026-11-14

- [x] Corrected the investigation to the latest report session `01a1da06-fea2-7000-9cc8-05be532118db`. Seq 30 and 225 both captured the parent and iframe (`d1`, 118,822 graph bytes), with zero omitted frames. The historical Nov 13 missing-frame diagnosis does not explain this run. The supplied iframe outer HTML has 44 SVGs, 38 marked `aria-hidden`; the prior serializer excluded those and discarded SVG descendants/styles.
- [x] Added bounded computed presentation, safe SVG geometry/groups/text, table spans and explicit presentation omission metadata. Visible accessibility-hidden decoration is retained without weakening protected-control checks. SVG records distinguish preserved inline structure from PNG bytes. Saved/composed HTML retains styles and vectors; Markdown preserves vectors as inert inline HTML with a portability warning. Historical capture HTML stays byte compatible.
- [x] Added a reduced report fixture and an opt-in local comparison with `BROWSER_CAPTURE_REFERENCE_HTML`. The full supplied file retained all headings/paragraphs, 44 SVGs and 45 paths in deterministic DOM serialization. Safety cases cover hidden vectors, visible protected controls, unsafe CSS and external/active SVG content. This is fixture evidence, not pixel or deployed guest acceptance.
- [x] Verification: 258 focused browser/capture/export/research tests passed, including the full supplied iframe comparison and canonical-manifest HTML replay. Repository lint, all workspace typechecks, changed-file formatting and whitespace checks passed. No live-browser/pixel or deployed-guest acceptance was run.
- [x] Deployed matching contracts/readers and capture/export writer with the application stack below. Embedded fonts, dynamic CSS, SVG references/filters/foreign content and Markdown renderer support remain explicit limitations.
- [ ] Verify a fresh capture of this report through the authenticated owner route.

### Iframe presentation deployment — 2026-11-14

- [x] Deployed the application stack from this checkout with `scripts/deploy-podman.sh`; web build, database migrations, all five containers and API health check succeeded. Existing bundle-size warning remains.
- [x] Operator built Zendriver at `~/.local/share/trinity/zendriver-frame`; the desktop candidate at `~/.local/share/trinity/firecracker-svg-frame-desktop-20261114` includes that binary and current guest sources. Two direct Firecracker boots passed document capture, HTML/Markdown conversion, desktop, persistence, and browser checks.
- [x] Installed the new desktop image through the maintenance API release gate after direct guest acceptance, on the user's explicit request. The prior shared image is retained at `/srv/trinity-node/images.pre-svg-presentation-20261114`; assigned data disk backup is retained at `/srv/trinity-node/desktop-volume-backup-20261114T132318Z-3573643`. Per-user data disks were not replaced.
- [ ] Jailer acceptance failed on native prompt text input (`guest-default` instead of `A中🙂`); the release script restored the prior image once, then the separate approved installation path installed the directly accepted candidate. Keep this desktop prompt issue visible as an open gate.
- [ ] The authenticated owner-route check was attempted after wake. It failed with unknown guest process allocation; the test did not retry. Current container/API/node health passed and one guest is running again, but Twin1 owner-route SVG/export acceptance remains unverified.

### Cold-boot guest CONNECT recovery — 2026-11-14

- [x] Reproduced the reported “getting your PC ready” failure with an authenticated read-only skill-catalog request on a fresh guest generation: the node returned HTTP 503 after 60 seconds, despite guest RPC-ready console markers and successful later connections. Warm owner and affected-chat catalog reads succeeded in about 60 ms.
- [x] Bounded each pre-dispatch CONNECT handshake to two seconds and handle clean EOF/close before OK as startup unavailability. A subsequent fresh-boot check exposed `ECONNRESET` after CONNECT, before the systemd proxy could reach the guest HTTP server. Added a fixed read-only `GET /` readiness probe before RPC dispatch; only these probes retry transport resets. Host diagnostics log fixed classifications/codes without request or exception content. Retain the existing total startup deadline, cancellation and no-retry-after-dispatch behavior. Regression tests cover rejected, closed and silent handshakes, an HTTP readiness reset, sanitized diagnostics and exactly one HTTP operation dispatch; all 21 focused relay/lifecycle/reconciliation tests, repository lint and workspace typechecks passed.
- [x] Revised the README with deployed Podman commands, isolated development-terminal usage, application versus immutable guest updates, separate guest readiness checks, typed capture/export and administrator recovery for abandoned bindings.

- [x] Restarted the updated host Node Agent through drain/confirmed VMM shutdown and resumed the node. The affected chat’s authenticated read-only skill catalog passed on a fresh generation in 4.8 seconds (previously HTTP 503 after 60 seconds). All five application containers remain running. Configured guest-browser MCP/Chrome initialization also passed in 2.2 seconds using the browser-only route; the test disposed its process without navigating or capturing a page.

### Browser supervisor restart recovery — 2026-11-14

- [x] Traced the latest `NOT_EXECUTED`/unknown navigation, read and search failures to an active Main browser binding abandoned by an earlier supervisor. The failed calls had no browser-command journal entries; rejection occurred before command dispatch. An IDE-launched supervisor had replaced the stopped Podman runtime on port 3010, but restarting either supervisor alone could not recover the stale binding.
- [x] Stopped the IDE watcher, drained the node and confirmed all VMMs stopped, then invalidated only the exact abandoned owner/generation under the existing browser advisory lock. Preserved command journals and profile/data disks. Resumed the node and started the Podman runtime; all five containers and API/runtime startup readiness passed. No failed navigation was replayed.
- [ ] Automatic recovery from abandoned supervisor bindings remains unresolved: current generic `reobserve` advice cannot resolve an ownership mismatch. Fresh guest page-read and capture/export acceptance remain separate from service readiness.

### Local development guest image installation — 2026-11-14

- [x] Installed `firecracker-document-20261114` to `local-kvm-01` at the user's explicit direction. Direct guest acceptance verified `rendered-document-v1`, fixture content, saved HTML and Turndown conversion. The previous shared image is retained at `/srv/trinity-node/images.pre-document-explicit-install-20261114T084746Z-3135811`; a fresh offline copy of the assigned data volume is retained at `/srv/trinity-node/desktop-volume-backup-explicit-install-20261114T084746Z-3135811`.
- [x] Restarted the Node Agent and all five Podman application containers. API health and Browser Runtime readiness passed; the maintenance API reports the node ready.
- [ ] The stricter jailer acceptance failed twice at `scripts/firecracker-guest-check.ts:491`: Chrome's prompt returned `guest-default` instead of `A中🙂`. At the user's request, image promotion proceeded after the direct guest acceptance despite that failed desktop-input gate. This is a local development deployment, not a completed jailer/production acceptance.
- [ ] Authenticated owner-route smoke did not reach navigation: guest browser process allocation returned `Guest process allocation outcome is unknown`. The test VM was cycled through maintenance and is stopped; no capture/export from Twin1 was verified. Do not retry the uncertain browser allocation automatically.

### Bundled Turndown browser export — 2026-11-14

- [x] Supersedes the earlier native document-normalize browser-export integration. Browser export now writes HTML/media first, reads exact saved HTML through bounded version-fenced Sandbox pages, verifies its hash, and converts offline using pinned Turndown 7.2.5 plus GFM 1.0.2. All workspace effects remain in Sandbox; no native converter installation/version probe or shell conversion is needed.
- [x] A disposable conversion worker enforces cancellation, a 30-second deadline, 256 MiB old-generation memory and 8 MiB output limits. Simple headed tables become GFM; headerless/merged-cell tables remain inert HTML with warnings. Provenance records library/extension versions, options and input/output hashes. Saved input/source revocation is rechecked before publishing Markdown. Historical converter metadata remains readable.
- [x] Removed the native converter from guest payload arguments/checksums, image installation and guest acceptance. Guest preparation includes the Node dependencies; image/guest checks exercise JavaScript conversion and capture content. No sibling Trinity utility code was changed.
- [x] Actual-converter regressions cover nested frames, Unicode, local media/source links, ordered/nested lists, code, simple/unsupported tables, saved-file pagination, conversion errors, changed input, source revocation, cancellation, inherited module-mode CLI flags and output expansion limits. All 217 focused tests, repository lint and workspace typechecks passed; formatting, whitespace and shell syntax checks passed.
- [x] Redeployed the application stack through `scripts/deploy-podman.sh`. All five containers are running; authenticated runtime validation, API health and actual conversion inside the deployed worker passed with `turndown@7.2.5+gfm@1.0.2`.
- [x] Built and installed the fresh candidate from `guest-payload-turndown-v3-20261114`; its exporter hash matches the checkout. New packaging removes the native converter dependency. Direct guest acceptance passed; the remaining jailer and authenticated owner-route limitations are recorded above.

### Guest capture build mismatch — 2026-11-14

- [x] Traced session `01a1d8f4-0bbb-7000-abed-1462f6278adc`, call at seq 39/result at seq 40: `capture_document` reached the updated adapter, but the guest Zendriver frame inventory did not advertise the required protocol/build identifiers. A host binary rebuild and application-container deployment do not replace the immutable guest image or a running guest process.
- [x] Verified the reviewed host Zendriver executable contains `rendered-document-v1` / `trinity-document-v1`; prepared a new credential-free guest payload at `~/.local/share/trinity/guest-payload-document-20261114`, including current application sources, patched binary and document-normalize. Existing payloads and assigned disks remain intact.
- [x] Added real guest acceptance for negotiated rendered capture plus fixture heading content, alongside the existing actual document-normalize conversion. Repository lint, all workspace typechecks and whitespace checks passed.
- [x] Built `~/.local/share/trinity/firecracker-document-20261114`, passed direct guest acceptance, and installed through node drain/image and data-volume backups after the user's explicit instruction. The stricter jailer gate failed on the native prompt text-input assertion; details and retained backups are recorded above.
- [ ] Complete jailer acceptance and authenticated owner-route capture/export on a fresh generation. Assigned user data disks remain preserved.

### Bounded recovery guidance — 2026-11-14

- [x] Traced session `01a1d8ed-5af7-7000-95a4-e71437dbc794`: capture returned no-effect `DISABLED` for the installed guest/application build, then combined recovery warnings exceeded the guidance event's 2,000-character limit and terminated the turn. Read-only replay of the 44 pre-error events reproduces 2,076 characters and schema rejection in the deployed version.
- [x] Bound combined guidance using the event schema's limit, selecting whole warnings in priority order with generic repetition last. Unavailable capture suppresses the stale extraction suggestion to capture again. No schema increase, event rewrite or tool-effect retry is introduced. The same recorded history now produces valid 931-character guidance.
- [x] Validation: 49 progress-guidance/agent-loop tests, repository lint and all workspace typechecks passed. Combined-warning regression covers both missing capture capability and extraction/citation/repeated-tool failures; serialized replay is deterministic. Guest capture support and original-page export remain separate unresolved acceptance work.
- [x] Deployed through the application deployment script. All five containers are running; authenticated Browser Runtime validation and API health passed. The deployed worker guidance hash matches the checkout, and replay inside that worker confirms the original 44-event history now produces 931 characters and passes the event schema. Original session events were left intact; no failed browser effect was retried.

### Automatic rendered-capture availability — 2026-11-14

- [x] Removed the separate capture enable environment setting, core option, composition-root plumbing and deployment validation. A configured runtime or live capture-capable driver advertises capture automatically; the existing private protocol/build negotiation still refuses unsupported binaries without capture effects. Saved document operations remain available independently.
- [x] Updated deployment/architecture guidance and repository rules: capability negotiation determines availability; do not add redundant feature switches without a concrete requirement. This supersedes the earlier default-off rollout approach.
- [x] Verification: 236 focused browser/document/runtime/skill tests passed (four opt-in checks skipped); repository lint, all workspace typechecks and whitespace checks passed. Automatic runtime capture advertisement and unsupported-binary refusal are covered.
- [x] Deployed the application stack through `scripts/deploy-podman.sh`: rebuilt app/web/gateway, applied migrations and replaced all five containers. Stopped the verified development Browser Runtime process group that conflicted with the deployed runtime on port 3010. Authenticated runtime validation and API health passed; deployed worker browser-tool/skill hashes match the checkout. No guest image or user data disk was rebuilt/replaced. Guest capability and original-page export acceptance remain pending.

### Browser export capability-gap behavior — 2026-11-14

- [x] Traced the reported Twin1 export session (`01a1d8ba-63f2-7000-8266-8b87d64d99b3`): it loaded the bundled typed-tool skill, used Zendriver, received heading-only text with an unavailable frame, then passed an observation ID to saved document operations. Both running server/worker have live rendered capture disabled; the loaded skill snapshot predates the HTML-first workflow. No agent-browser CLI command was dispatched.
- [x] Added an early export workflow to the runtime skill: check capability, capture rendered documents, export the exact returned capture ID, inspect independent coverage/media limitations. Missing capture capability is a deployment blocker; unrelated IDs, repeated semantic reads and scrolling screenshot transcription cannot supply a complete HTML/media export. Ordinary navigation/input still uses live snapshots.
- [x] Added capability-aware tool and partial-extraction guidance plus specific missing-capture feedback across saved document operations. Saved captures remain usable with live capture disabled; authorization/source suppression and no-effect missing-artifact behavior remain intact.
- [x] Validation: 209 focused browser/document/skill/guidance tests passed (one opt-in utility test skipped); repository lint, all workspace typechecks, changed-file formatting and whitespace checks passed. Existing tests preserve detailed conversion/input-integrity failures and saved export with live capture disabled. No real-model improvement or successful public-page export is claimed.
- [ ] Matching guest/image/service rollout and the original owner-route task remain acceptance gates. These instruction/error repairs prevent unsupported recovery attempts; they do not establish successful extraction or changed real-model behavior.

### HTML-first Markdown export correction — 2026-11-14

- [x] Replaced semantic-only `export_markdown(observationId)` with `export_markdown(captureId)`. It exports per-frame rendered HTML, source structure, available PNGs under `media/`, a provenance manifest and frame-composed `content.html` before invoking Trinity's existing `document-normalize` CLI through the originating session Sandbox. `export_capture` now saves HTML/media without Markdown conversion. No custom semantic Markdown renderer or browser recapture is used by either exporter.
- [x] Resolved media references against the captured document base and rewrote captured media sources and matching media hyperlinks to deduplicated local `media/<hash>.png` files in both per-frame and composed HTML. Original URLs/source hashes remain provenance; unavailable media is explicit and never a remote image load. Combined HTML preserves child content at iframe-owner placement; per-frame files link to their local child files.
- [x] Retained authorization/source-revocation checks, generated no-overwrite directories, input/output hashes and converter version. CLI stdout is bounded to 8 MiB, with a 30-second conversion deadline; export files are limited to 16 MiB each / 64 MiB total. Failed conversion leaves the HTML bundle without partial Markdown or a semantic fallback. No new automatic research citation authority is claimed for normalized Markdown.
- [x] Updated guest preparation/checksums to include the reviewed `document-normalize` binary, image build to test HTML conversion against guest libraries, and non-root real-guest acceptance to exercise the command through Sandbox. Updated architecture, browser/runtime skill and deployment documentation. No new service, database migration or guest RPC is required.
- [x] Verification: backend suite passed 1,388 tests in 142 files (31 opt-in tests skipped). Focused browser/document tests passed 173 tests with the actual `../trinity/utility/target/release/document-normalize` binary, including nested frames, Unicode, source links and local media paths. Repository lint and all workspace typechecks passed. Changed-file formatting, relative-link, whitespace and shell syntax checks passed. Frontend tests and deployed-guest acceptance were not run.
- [ ] Rebuild/deploy and run the updated real-guest acceptance plus the reported owner-route task. Live capture uses the configured runtime/driver; no running service/image/profile/data disk was changed. Local/container Sandbox deployments must install the utility in their actual execution environment; missing commands fail explicitly.

### Browser rendered-document pipeline — 2026-11-14

- [x] Implemented versioned capture/manifest/result/derivation contracts in the existing Browser Driver/Runtime boundaries. `capture_document` is available through the configured runtime/capture-capable driver and negotiates the patched binary's `rendered-document-v1` / `trinity-document-v1` identity. Old binaries return no-effect capability feedback; saved operations remain available.
- [x] Added identity-proven parent/owner discovery for same-process and nested separate iframe targets, duplicate URLs and opaque documents. Fixed isolated code filters controls/hidden/active content before persistence, preserves open-shadow/slot placement, transfers bounded revision/byte/hash-checked chunks, checks mutations/frame identity, and records bounded omissions/media states. No fetch, scroll, driver fallback or input retry is added.
- [x] Persisted immutable policy-filtered graph and inert HTML files with independent byte hashes behind committed originating-session receipts. Reads reject cross-session, removed/replaced-source, orphan and corrupt artifacts. Source suppression is rechecked after transfer and before delivery/export writes; concurrent deletion stops later effects. Transient renderer state also expires if control fencing blocks explicit cleanup. Durable quotas count failed/interrupted writers: eight per session and two attempts between user requests/completed live interactions, with conservative orphan retention and explicit HTML/export byte limits.
- [x] Added offline `extract_capture`, `read_capture`, `search_capture` and `export_capture`. Conversion pages through large captures without recapture; text, nested lists, code, bounded tables and available decoded images retain document/node mappings. Derived citations revalidate original graph/HTML and reconstruct mappings before exact delivered-range resolution. Raw HTML ranges do not mint automatic research receipts or live targets. Workspace export uses generated paths, refuses an existing directory, avoids remote image loads and reports conversion/media limitations.
- [x] Preserved existing semantic readers and live action freshness/consequence checks. The semantic-only file export is replaced by the HTML-first document-normalize path described below. Recovery guidance distinguishes partial capture, unsupported capture capability and actual channel failure; saved conversion never demonstrates live recovery. Updated build packaging, configuration, runtime skill instructions and linked architecture/deployment docs.
- [x] Local pinned Chrome 155 / Zendriver 0.16.37 with the new patch passed the full compatibility fixture suite (17 tests; one public reproduction opt-in skipped), including nested OOPIFs, duplicate URLs, `srcdoc`, shadow content, table/image extraction without refetch and multi-chunk multilingual transfer. Patched Rust builds and its patch applies cleanly. Validation: `pnpm test --exclude 'apps/web/test/**'` passed 1,378 tests in 142 files (30 opt-in tests skipped). `pnpm lint` and all workspace `pnpm typecheck` projects passed. Changed-file formatting, relative-link and whitespace checks passed. Frontend tests, the public reproduction and paid-provider evaluations were not run.
- [ ] Rebuild/deploy the matching guest TypeScript and binary/image through maintenance gates, wake a fresh generation and verify the authenticated deployed owner route. No running service, guest image, profile or data disk was changed here.
- [ ] Complete broader owner/tenant storage acceptance and the remaining adversarial frame/media/privacy matrix; canvas/OCR, safe SVG internals, resource-cache byte retrieval/refetch and arbitrary schema extraction are unsupported in the pilot.
- [ ] Run matched real-model task/quality/call-economy evaluations, including the reported page. Local fixtures are not public-site, deployed-guest or production-isolation acceptance. Retain the applicable guest rollout and real-task acceptance gates.

### Explanation scope and research tool inputs — 2026-11-13

Implemented input-mode JSON Schema for all registered tools, preserving server defaults. Research citations now expose whole-block, explicit-range and legacy URL/quote alternatives, with incomplete-reference rejection and compatible normalized receipts. Existing source authorization, integrity, delivered-range and citation checks remain in place. Current-request action guidance distinguishes explanation/transformation from renewed investigation and keeps any needed lookup focused. Research tool/skill/recovery guidance makes notes optional; successful reads remain usable after note errors. No new runtime module, event type, migration, model call, semantic router or tool cap was introduced.

Deterministic regressions cover defaulted input dispatch, citation alternatives and malformed references, replayed notes, and direct final completion with verification enabled both without tools and after a read plus failed note. Three synthetic development cases cover prior attribution, technical-term explanation and explicit source verification. Page fixtures now advertise the real research tool; evaluation comparisons must use the same updated fixture/runtime conditions. Real-provider quality trials remain pending. Validation: `pnpm test --exclude 'apps/web/test/**'` passed 1,320 tests in 138 files (25 opt-in tests skipped). Repository lint and all 17 workspace project typechecks passed. Changed-file formatting and diff whitespace checks passed. No frontend code changed; frontend tests and paid-provider trials were not run.

No service was restarted or deployed. The read-only review found the running worker did not match the checkout's preceding browser/guidance repairs. Matching rollout and real-task acceptance remain release gates; model settings remain unchanged.

### Research behavior and recovery — 2026-11-10

Generic harness follow-up: implemented common browser discovery metadata from fitted delivered links, including recognized direct search navigation and bounded provider redirect comparison. The Loop uses the common keys and excludes saved reads; provider parsing stays in the browser adapter. Unknown providers remain unclassified, and old results retain the legacy `web_search` fallback. Browser results distinguish delivered text/image from no content. Stale-target failures now expose bounded reason codes without page values, retaining binding/document/control/surface/target checks. Runtime fill now accepts the same native `searchbox` role as preflight. Research record/status results identify matched references, unassessed claim support, and model-authored readiness. The latest active runtime guidance is projected after complete tool pairs and torn-tail repair, including personal context, without changing durable events. The model and provider settings remain unchanged; no additional model calls are introduced.

Follow-up validation: `pnpm test --exclude 'apps/web/test/**'` passed 1,308 tests in 138 files (25 opt-in tests skipped). Repository lint and full workspace typecheck passed. Regressions cover operation/provider equivalence, known redirect validation, empty/partial captures, saved-read exclusion, response bounds, value-free stale reasons, image delivery, research status replay, current/personal context, and torn-tail tool-pair repair. Committed phone delivery replay remains covered. Changed-file formatting and whitespace checks passed. No frontend behavior changed; frontend unit tests and live browser acceptance were not run.

Read-only diagnostic replay derived the new metadata in memory from previously delivered links in all three inspected sessions. The new detector classified 26, 36, and 22 live search observations, with its first warning at seq 197, 27, and 38 respectively. In the third session, the original detector emitted no discovery warning. This checks detection on recorded inputs; it does not measure a changed agent response. No original events were changed and no model was called. Full semantic decision-brief experiments, optional answer review, Sources UI changes, deployment, and real guest/model acceptance remain separate gates.

User priority: repair generic harness mechanisms first and keep the model fixed. The plan now puts search/discovery consistency, browser diagnostics, request/delivery continuity, and evidence-validation semantics before any model investigation. Measurement runs alongside repairs and does not block known fixes. No person-specific rules, task-keyword classifiers, or core-loop search-domain lists are planned. A third inspected session used MiniMax-M3.1-Flash and retained repeated-search and factual-support failures. It had no phone metadata, so its length is not evidence of brief-phone noncompliance. The plan revision preceded the implementation reported above.

The [consolidated plan](agent-behavior-improvement-plan-2026-11-10.md) now governs follow-up work. It combines the earlier implementation, the [latest session review](agent-behavior-review-2026-11-10-latest.md), and published industry methods. The latest review confirmed matching worker guidance files and two 30-second navigation failures. It also found language, brevity, factual-support, and search-efficiency failures. These observations do not establish full rollout acceptance or a quality gain. The initial consolidation changed documentation only. The generic follow-up is reported above. Full context/review experiments and real task-quality acceptance remain pending. Model comparisons are deferred until applicable harness repairs have been evaluated.

Implemented the [session-driven improvement plan](agent-behavior-improvement-plan-2026-11-10.md): bounded validated citation-repair candidates from already delivered same-URL passages, multilingual native search classification/preflight, replay-derived repeated-discovery and unavailable-target guidance, and 30-second MCP navigation/load command deadlines while preserving guest startup allowance. Existing ownership, exact exposure, approval and unknown-effect disposal rules remain authoritative; no automatic retry, forced answer, cumulative browser quota or driver fallback was added.

General evidence-strength guidance now distinguishes facts from location/affiliation labels, missing search results and unexplained dates. Phone guidance emphasizes current-request language, useful progress after long waits and compact supported research answers. The opt-in personal evaluator adds synthetic uncertain-biography/brief-phone and data-residency-gap cases, retains committed delivery metadata and fingerprints the relevant guidance/evidence code. These are development fixtures, not semantic quality proof.

Initial implementation validation: `pnpm test --exclude 'apps/web/test/**'` passed 1,293 tests (25 opt-in tests skipped). The final focused browser/evidence/guidance/MCP/phone rerun passed 160 tests. Repository lint and full workspace typecheck passed; changed-file formatting and whitespace checks passed. Backend-only changes did not require frontend unit tests or a Web build. That implementation task did not deploy services or run live acceptance or paid model evaluation. The later read-only session review supplies limited deployment evidence as stated above. Model language/factual compliance and the slow-page deadline tradeoff remain rollout gates.

### Current-session workspace viewer and automatic folders (2026-11-09)

- [x] Added a Workspace drawer to Main/Chat/Work headers and side conversations, with per-folder browsing, dotfiles/empty directories, breadcrumbs, refresh, escaped bounded text previews and the bound folder path. The transcript/composer remain mounted.
- [x] Added authenticated, no-store Sandbox reads with pre/post access checks, traversal/private-context exclusion and symlink checks. Remote listing and text previews use static Node argv through the existing guest exec protocol; the running Node Agent rejected the earlier additive directory RPC and newer text pagination fields, so human browsing now uses the existing bounded exec protocol for both operations. No guest image or Node Agent restart is required.
- [x] New sessions without an explicit folder selection, including Work, allocate a durable directory named with the session UUIDv7. Explicit personal root/folder and authorized team selections are retained; existing bindings and creation retries are unchanged. Work's picker defaults to automatic.
- [x] A read-only live check against the affected session's assigned running guest successfully listed its workspace through the existing authenticated Node Agent route. No host filesystem fallback, guest replacement or data migration was used.
- [x] Validation: full suite passed (1,516 tests; 25 skipped), with focused argv preview checks for UTF-8 byte limits, 2,000-line truncation, shell-like names and symlink containment; lint, typecheck, formatting and production Web build passed. Rolled out the local Podman application stack and verified HTTP 200 through the gateway for both affected session directories, uploads and the bounded text preview. The deployed bundle includes the automatic workspace choice; all five services are running. Host Node Agent and guest generation were preserved.

### Streamed workspace text reads (2026-11-09)

- [x] Removed the text-read file-size rejection and whole-file buffering. Reads default to 64 KiB/2,000 lines with an explicit 1 MiB page ceiling; sequential continuation seeks directly and supports UTF-8 fragments of long lines. Exact total line counts are provided only at EOF.
- [x] Added version-bound byte cursors, before/after file identity/change checks, cancellation/deadlines, and matching Sandbox/guest RPC schemas. Full-file editing and binary transfer keep their independent limits.
- [x] Validation: full repository suite passed (1,508 tests; 25 skipped), including large-file/UTF-8/seek/cancellation/version and guest RPC regressions.
- [ ] Matching guest runtime deployment and real-model evaluation of page sizes, round trips, latency and task completeness. The 64 KiB default is not a measured optimum; stat-based version checks do not provide immutable snapshots.

### Consequence-based approvals and attachment reads (2026-11-08)

- [x] Added adapter-owned bounded Tool Runtime preflight, named consequence summaries, no-effect unknown-target responses, routine browser control recognition and existing-file protection. Explicit restrictions, sensitive-file checks, durable approvals and execution freshness remain in force.
- [x] Added Unicode attachment continuation/search and authorized workspace-copy paths; literal read commands remain plan-free. Removed the stock blanket browser CLI prefix and rejected ineffective compound-command/rejected-action grants.
- [x] Validation: full repository suite passed (1,502 tests; 25 skipped), repository lint and workspace typecheck passed; scoped formatting and diff whitespace checks passed. No migrations, service restarts or deployment changes were performed.
- [ ] Real-model attachment turn and real-site browser acceptance on matching deployed services; broad natural-language write/financial consent, arbitrary custom controls and atomic overwrite protection remain limitations. See [approval strategy](approval-strategy.md).

### Large pastes and global attachment originals (2026-11-07)

- [x] Large clipboard text stages as a previewable/removable attachment at 8,000 approximate tokens with a 20 MiB UTF-8 limit. Surrounding instruction, selection, drafts, focus and phone attachments remain independent. Whole-draft splitting is omitted.
- [x] Added global exact-byte immutable publication, PG content/ingestion catalogs (migration 0018), session-owned aliases, and independent workspace copies routed through the configured Sandbox. Ordinary images/PDFs/text and ACP inline resources share ingestion. Stable upload operations recover receipts without repeating uncertain writes; raw pool keys cannot authorize downloads, prompts, tools or provider reads.
- [x] Text attachments stay out of provider media; the Loop resolves original pasted user text for tool/delegation provenance. Historical references remain replayable and writable copy edits preserve originals.
- [x] Validation: 389 relevant tests passed, including isolated PostgreSQL cross-tenant/concurrency/recreation tests and jsdom draft/focus/selection checks. Repository lint, workspace typecheck, scoped formatting and production Web build passed (existing bundle-size warning). Migration 0018 was reviewed and applied to the local database. Final API regressions also cover viewer denial before ACP ingestion.
- [ ] Conservative retention keeps originals/ingestions indefinitely. Automatic collection, abandoned staging cleanup, logical storage quotas, metadata-only transfer avoidance, and real guest/deployment acceptance remain follow-ups. No service restart or production rollout is included.

### Conversation event connection feedback (2026-11-07)

- [x] Replaced generic `[object Event]` warnings with one connection notice, idle-stream recovery, a 15-second persistent-outage warning and explicit Retry. Event parsing/processing failures have a separate, deduplicated message; notices preserve the composer and conversation history.
- [x] Added an optional client connection-state callback and bounded metadata-only console diagnostics. Repeated CLOSED failures perform one cancellable five-second authenticated session-settings read per outage; confirmed 401/403/404 pauses retries with a useful reason. Network/temporary failures retain the existing backoff and delivered-cursor replay, and legacy subscribers keep their behavior.
- [x] Validation: all 298 frontend/client tests passed (the localhost proxy test required an unsandboxed rerun); repository lint, workspace typecheck, scoped formatting and production Web build passed, with the existing bundle-size warning. An isolated agent-browser fixture verified persistent-outage feedback, idle-stream recovery, authentication failure, explicit Retry and retained draft/focus/transcript. No real prompts, approvals or deployment changes were made.
- [ ] This change does not establish the cause of the originally reported intermittent disconnect; deployed API/proxy/network evidence is still needed.

### Main context and date organization (2026-11-03)

- [x] Implemented opt-in stable personal Main dialogue segments through additive `memory/selection` receipts, immutable excerpts, configuration/policy/source/capacity/pressure rebuild reasons and expected-sequence admission. Existing Main locking, active compaction, interrupted objectives and current-policy fences remain in force. Server/worker default `CONTEXT_SEGMENTS_ENABLED` to false; Helm and `.env.example` expose the rollout control. No migration is needed.
- [x] Moved the current prompt reference after reusable dialogue for segmented Main; preserved completed-turn filtering and purpose-specific assembly. The LLM port requests supported Anthropic automatic caching through the AI SDK; other providers receive no Anthropic cache options. Accounting retains actual provider usage and per-request prices, without assuming a cache discount.
- [x] Added Main date separators anchored to committed prompts and shared valid browser-local History timezone timestamps. Midnight-spanning replies stay with their prompt. Calendar/DST, invalid timezone fallback, joined pages, streaming, drafts/focus and retained message nodes have deterministic coverage; agent-browser inspected desktop and 390px mobile layouts using synthetic ACP data, with no horizontal overflow.
- [x] Deterministic source-prefix comparison: ten synthetic turns retained 9,000 reusable source characters with stable segments versus 3,000 for a six-turn sliding baseline. This measures rendering reuse, not provider cache hits, cost or quality.
- [x] Validation: full repository suite passed (1,439 tests; 25 skipped), repository lint and workspace typecheck passed, and production Web build passed with the existing bundle-size warning. Browser fixtures used synthetic data only; no provider calls, migrations, service restarts or deployment changes were performed.
- [ ] Real-provider cold/warm/expired-cache and compaction trials, end-to-end queued Main crash/concurrency acceptance, and comparative continuity/recall/topic-contamination/total-task-cost evaluation remain rollout gates. Explicit freshness/relevance controls, daily digests and account-persisted timezone remain follow-ups. See [the implementation and rollout plan](main-chat-context-plan.md).

### Single-host Podman deployment (2026-11-02)

- [x] Added `scripts/podman-services.sh start|stop|restart|status` for existing rootless application containers, with saved configuration, authenticated startup probes, reverse shutdown ordering and a command guide in `docs/deployment-guide.md`. Service commands preserve host services/VMs and skip builds/migrations.
- [x] Added `scripts/deploy-podman.sh` to build the frontend, package installed dependencies, build Bifrost Bridge, apply migrations and start five rootless containers including the browser runtime. The command ensures the provisioned host Node Agent is active and authenticates both runtime endpoints before starting server/worker. Host PostgreSQL/Redis, VM images and runtime identities are preserved.
- [x] Exercised deployment on the local node: migrations, browser runtime startup, authenticated no-effect runtime validation, gateway health, SPA fallback, JavaScript assets, login and authenticated API access passed. Worker/audit consumers connected. Shell syntax, runtime configuration/probe unit tests, lint, typecheck and frontend build passed.
- [ ] Host reboot startup, authenticated SSE/WebSocket streams, inactive Node Agent polkit startup and real guest tool execution through this container deployment remain unverified; existing host development consumers remain independent.

### Telephone reply length and TTS pacing follow-up (2026-11-02)

- [x] Confirmed a brief-mode request reached the model with the expected delivery guidance but still produced a 752-character curriculum. Moved current-request phone guidance to the end of system assembly and narrowed the default to one short paragraph, normally 1–2 sentences / 40–80 Chinese characters including any needed clarification. Ask one relevant question and wait instead of covering all branches/resources; explicit depth requests, material caveats and authorized work still take precedence.
- [x] Default speech now requests a professional, calm, steady moderate delivery (Chinese instruction target 220–260 characters/minute). Enumeration commas and semicolons remain inside a sentence instead of triggering separate VoiceDesign calls. Account settings and per-call voice pinning remain intact.
- [x] Updated and restarted the local independent `tts_server.py` service: derive the sampling seed from the voice description, save/restore CPU/CUDA RNG state under the existing generation lock, and use the same behavior for batch and streaming. Its text/language/instruct HTTP contract is unchanged; the service source and its two RNG regression tests live outside this repository and must also be deployed on other TTS nodes. This reduces random variation, without claiming fixed speaker identity or exact rate control.
- [x] Live smoke: replayed the recorded model input twice with the new guidance, yielding 44- and 46-character replies with no tool calls. Three syntheses of the same 48-character synthetic passage with only the new style took 8.56–10.88 seconds; with seeded sampling they each took 9.68 seconds and produced identical PCM digests. This verifies repeatability for that passage, not subjective quality or cross-text/device acceptance.
- [x] Validation: 1,398 repository tests passed / 25 skipped; lint, workspace typecheck, scoped formatting and production Web build passed (existing bundle-size warning). Local TTS RNG repeatability, style isolation and cancellation cleanup tests passed. Real-device listening remains open; reconnect active calls to load the new default voice snapshot.

### Telephone conversational generation — phase one (2026-11-02)

- [x] Added a strict contracts/shared delivery hint (`phone`, `brief`/`detailed`) to ordinary client-acp prompts. Server commits it with the original user text; Main queue promotion preserves it, and Loop reconstructs guidance from the current committed event on every dispatch. Later text prompts retain existing behavior.
- [x] Added per-call brief/detail controls, default brief, explicit-user-depth precedence and existing conversation details access. Authorized work and verification continue to completion; approvals remain visible/manual. Phone prompts preserve the independent composer draft, focus and staged attachments.
- [x] TTS now segments stable retained text lazily and synthesizes one sentence only after preceding playback ends, preserving middle content and tool archival order without prefetching audio. Existing interruption/hangup/epoch cleanup remains in force.
- [x] Confirmed automatic clarification follow-up on batch, streaming ASR and WebRTC paths only after playback completion; busy, approval, mute and hangup fences remain enforced. Fixed the batch recording limit sending silent audio to ASR: silent 60-second recordings are discarded locally and listening continues without prompts.
- [x] Validation: full suite 1,397 passed / 25 skipped; lint, workspace typecheck, scoped formatting and production Web build passed (existing bundle-size warning). Regressions include three-mode clarification follow-up, repeated silent recording rotation, verified authorized work before explanation and fail-closed approval despite spoken agreement. An isolated agent-browser fixture checked desktop and 320×568 layouts, depth selection and transcript minimization; no physical-device or live-model quality claim.
- [ ] Real-model/device acceptance (professional-answer duration, meaningful first-audio latency, comprehension and omitted conditions) remains pending; typed oral/detail blocks await phase-one evaluation and contract review. Answer/clarification playback automatically returns to listening after turn completion; no Continue listening button is planned. Roll out server/worker readers before Web; no new migration.

### Account voice style and telephone conversation proposal (2026-11-02)

- [x] Diagnosed the configured VoiceDesign service: omitted `instruct` inherited a British news-presenter default; long text is independently synthesized in internal segments. SSE and media downlink now always forward the same bounded explicit style, defaulting to warm, patient young adult female speech and standard Mandarin for Chinese.
- [x] Account-menu Voice settings persist through tenant/user-scoped `UserStore` operations and `users.speech_voice_style` (migration 0017 generated, reviewed and applied locally). Calls pin a cancellable settings snapshot across sentences/status hints; ordinary Play reads the current account preference. Failed saves require a reload, and read errors cannot silently change voice.
- [x] Wrote [telephone conversational generation proposal](voice-conversation-design.md): concise conclusions, progressive explanation, detailed text, real turn/approval/cancellation semantics, phased replayable delivery hints/content blocks and model/device acceptance. Phase one is now implemented above; typed spoken/detail blocks remain a conditional proposal; listening resumes automatically without a button.
- [x] Validation: 1,376 tests passed, 25 skipped; lint, workspace typecheck, scoped formatting and production Web build passed (existing bundle-size warning). The account persistence integration test passed against local PostgreSQL. An isolated agent-browser fixture checked the 320 px form and editing/save controls; a real configured Qwen3-TTS smoke returned 207,360 PCM bytes at 24 kHz and a complete SSE stream through the default-style proxy. These checks do not establish perceived accent/tone consistency.
- [ ] Strict speaker identity and subjective accent/tone consistency remain acoustic acceptance work. Current upstream VoiceDesign supports text/language/instruct, with no fixed speaker or reference-audio API; a fixed description does not establish identity locking.

### Page failures and browser-channel recovery (2026-10-30)

- [x] Inspected session `01a18a38-7010-7000-8d16-79b922922fb2`: both Rotten Tomatoes yearly guides were read successfully. The failed navigation at seq 141 was followed by successful live searches and a different article before the seq 178 `ZodError: url/custom`; the final answer incorrectly generalized this into a browser-channel outage and claimed an unvisited platform was unavailable. The historical URL diagnostic does not retain the actual document URL, so it does not prove the exact redirect/network cause.
- [x] Reproduced and fixed error/blank document captures being reported as adapter failures. Both adapters and the tool boundary refuse these as page failures before evidence persistence; tab/renderer error-state disagreement fails closed. A responsive browser probe after an individual navigation/load failure now supports fresh observation with the destination still unverified and navigation effects still unknown. Source-specific errors no longer form a tool-wide outage streak; model guidance limits failure claims to observed scope and attempted sources.
- [x] The supervisor now keeps the current browser/generation after durably journaled page-only navigation failures or no-effect source/read limitations, instead of destroying it for these page/read failures. Journal replay never repeats the failed navigation; crash-before-outcome, channel/schema/storage failures, cancellation and uncertain input retain teardown/quarantine. Late captured URLs still enforce existing scheme/credential/length checks without exposing private values.
- [x] The isolated patched-Zendriver fixture reached a controlled local Chrome network-error document, returned `PAGE_UNAVAILABLE`, then read a different authorized local source successfully. Deterministic tests cover capture races, no invalid evidence persistence, no automatic navigation retry, recovery, and retention of true channel/schema failures.
- [x] Validation: 1,370 default tests passed, 25 skipped; all 13 opt-in local checks passed with the matching patched Zendriver. Lint, workspace typecheck, scoped formatting and diff checks passed. Supervisor regressions cover keeping the same generation, replaying the journaled error without dispatch, and retaining teardown/crash fencing for storage, channel and uncertain-input failures.
- [ ] Public-site access and live-model wording/answer accuracy remain separate acceptance work; this change requires no guest image, Rust binary or database migration.

### Phone turn endpointing and continuation merging (2026-10-30)

- [x] WebRTC, streaming ASR and batch/pre-roll share a 1,800 ms silence default. Realtime capture reports local PCM speech activity using the existing worklet/fallback capture pattern; segment finals remain in a bounded ephemeral turn collection while continued speech resets the silence deadline. Submission waits for confirmed continuation text, without stacking a second full silence window after a delayed ASR final.
- [x] Added a listening-only “说完了” control. Batch recording ends immediately; realtime finish skips the remaining turn delay but never submits provisional text. Cancellation, mute, hangup, session changes, approvals/other work and recognition closure clear collections/timers; missing finals have a bounded grace/error path. Punctuation corrections do not create extra segments in either transport.
- [x] Validation: 1,348 tests passed, 24 skipped; lint, workspace typecheck, scoped formatting and production Web build passed (existing bundle-size warning). Fake-clock regressions cover sub-second pauses, continuation merging on both realtime paths, delayed/missing finals, quiet-speech recognition progress, explicit finish and cancellation/closure fencing. An isolated agent-browser fixture checked desktop/320 px controls, mute/finish behavior and a real AudioWorklet fed by synthetic speech/silence, including graph release; it did not access a physical microphone or submit a real ACP task.
- [ ] Physical microphone/device acceptance for natural pauses, quiet voices, background noise and ASR latency remains open; this uses local energy activity plus recognition confirmations, without a semantic turn detector.

### Browser extraction recovery and response language (2026-10-30)

- [x] Diagnosed the reported turn from committed events: page privacy refusal, malformed scroll arguments, then an adapter Zod error; the initial English sentence was model-generated progress. Loop requests now specify the current user's language for acknowledgments, progress, limitations and final answers, preserving explicit language overrides and original terms/quotes.
- [x] Empty public editors no longer block article extraction; populated drafts and sensitive controls remain protected. Table aggregates stay within block limits, misplaced read scope fields are rejected, argument failures identify safe schema fields, and mixed page/argument failures do not imply browser-channel unavailability. Adapter failures record bounded structural diagnostics; the historical Zod record did not retain its exact field, so the table regression is a reproduced defect rather than a proven cause of that specific failure.
- [x] Regression coverage includes the reported mixed-error sequence, empty/populated/non-text editors, oversized tables, safe diagnostics and per-request language instructions. An isolated pinned-Zendriver local fixture passed text extraction with an empty editor/large table and continued denial after a draft was populated.
- [x] Validation: 1,327 default tests passed, 24 skipped; all 12 opt-in local Zendriver checks passed with the matching patched build; lint, workspace typecheck, scoped formatting and diff checks passed. The older configured host executable failed native-input checks independently of the new extraction case; the full successful run explicitly selected the existing patched build. No host binary or guest image was replaced.
- [ ] Public-site research quality and live-model spoken-language acceptance remain separate from deterministic prompt/adapter checks.

### Voice call continuity and connecting speech (2026-10-29)

- [x] Tool-boundary archival lets provisional speech finish. Long-running responses use local research/subtask/working hints after 10 seconds of silence and at 45-second intervals; hints use the current utterance's supported language (Chinese, English, Japanese, Korean or Russian; otherwise English). Raw tool arguments, child logs, IDs and counts never enter hint text. Final answers clear queued hints; approval, interruption and hangup discard stale hints, and hint synthesis failure cannot invalidate the final answer.
- [x] Microphone permission immediately starts bounded local pre-roll before realtime setup. Heard speech continues to its ordinary silence/length endpoint before batch transcription and prompt submission; silent pre-roll is discarded. WebRTC uplink begins paused, and cancelled calls release late connections without opening fallback sessions. No raw audio enters PostgreSQL or ACP.
- [x] Validation: 1,312 repository tests passed, 23 skipped; lint, typecheck, scoped formatting and production Web build passed (existing bundle-size warning). Regressions cover pre-roll endpoint continuity, duplicate realtime finals, late microphone/connection results, permission denial, status timing/localization, approval/hangup suppression and final-answer playback after hint failure.
- [ ] Physical-device acceptance for connecting speech and long-task playback remains open; deterministic controller/media tests do not establish microphone, autoplay or speaker behavior on desktop/Android/iOS.

### Voice call mode, phase one (2026-10-28)

- [x] Added the approved turn-taking voice-call layer over existing Chat/Work sessions. The Composer keeps dictation separate; the call controller uses ordinary prompt/ACP messages, stable-sentence Qwen3-TTS playback, call/utterance/response fencing, mute, explicit interruption, minimization and hangup without implicit Agent cancellation. No raw audio or ephemeral call state enters PostgreSQL. Design and undelivered phase-two boundaries are recorded in [voice-call-design.md](voice-call-design.md).
- [x] Added deterministic controller, sentence-segmentation, player and panel tests, including late ASR/TTS results, tool-progress archive races, empty recordings and session isolation. Independent review drove regressions for asynchronous recorder stops, unstable streaming Markdown, removed responses, promptId reprojection, submission-time interruption, queued cancellation and New-session failure; follow-up review found no remaining local control-flow issue. Full repository validation passed: 1,221 tests, 23 skipped, lint, typecheck, scoped formatting and the production Web build (existing bundle-size warning). An isolated agent-browser fixture checked desktop and 390px layouts, mute/minimize/page-hidden behavior and accessibility; no real task, approval or user-owned browser session was used.
- [ ] Exercise real Fun-ASR/Qwen3-TTS end to end with physical microphones and speakers on desktop, Android Chrome and iOS Safari, including autoplay, device interruption and latency. WebRTC media plane, AEC/barge-in and media-quality metrics remain unimplemented (see [webrtc-media-design.md](webrtc-media-design.md)).

### Voice call phase two: streaming ASR + quotas (2026-10-28)

- [x] Streaming ASR for phone mode: browser AudioWorklet (16 kHz PCM16, 100 ms frames) → authenticated `GET /api/speech/asr/stream` WebSocket proxy → Fun-ASR `/ws`; provisional partials caption only, VAD-endpointed finals auto-submit through the ordinary prompt path with streamEpoch fencing (mute/interrupt/hangup invalidate late finals); batch MediaRecorder path remains as automatic fallback. Composer dictation stays batch. The browser never talks to Fun-ASR directly.
- [x] Phone quotas enforced server-side at every `/api/speech/*` entry: `concurrentAsrStreams`/`concurrentTtsStreams`/`hourlyAsrBytes`/`hourlyTtsCharacters`/`speechRequestsPerMinute` added to `tenantQuotaSchema` (stored in the existing `tenants.quota` JSONB column — no migration); in-process sliding-window meter (`speech-quota.ts`), fail-closed when the quota row cannot be read; denied bytes/chars do not consume the window.
- [x] Speech telemetry (`speech-telemetry.ts`): request/result counters, ASR bytes/partials/finals, TTS chars/stream duration/active streams, quota denials — bounded `kind`/`reason` attributes only; OTel no-op without an SDK.
- [x] Tests: meter unit tests, WS proxy integration tests (relay/concurrency 1013/auth socket release), streaming controller tests (partial/final, interrupt/mute/hangup fencing, unexpected-end reconnect, batch fallback), resampler/int16 unit tests. Real-upstream smoke against Fun-ASR `/ws` with a sample WAV returned correct partial/final/flush. Also fixed: denied WS upgrades no longer leave half-open sockets that block graceful drain.
- [x] WebRTC media transport (uplink + downlink): the werift media-gateway adapter (`packages/media-gateway`, pure TypeScript, G.711 PCMU both ways, ICE-LITE non-trickle) implements `MediaGatewayPort` — uplink feeds Fun-ASR; downlink pulls quota-metered Qwen3-TTS via the server-injected `MediaTtsFetch`, transcodes to μ-law and paces 20 ms RTP frames on a local track registered with `transceiver.sender.replaceTrack`, settling with `media.tts_ended`. The browser `RTCPeerConnection` client (`apps/web/src/media-client.ts`) plays the remote track through an AudioContext and drives the same caption/submit/fencing flow; the call controller degrades WebRTC → streaming ASR → batch, and drops the downlink to the delivered SSE TTS path on speak failure. Proven by in-process real RTP/DTLS/SRTP loopback tests (both directions), a real Fun-ASR uplink smoke run, and a real Qwen3-TTS downlink smoke run (84 RTP frames received at the peer).
- [ ] TURN/coturn for public deployments, AEC/barge-in (media plane is ready but echo behavior and real-interruption detection need real-device acceptance; interruption stays explicit), media-quality/frontend-latency metrics, and browser/device acceptance (desktop/Android/iOS, autoplay). Physical-device acceptance remains open for all voice-call work.

### Read-only desktop watching (2026-10-27)

- [x] Follow-up fixed another handoff flash after a no-effect input acknowledgement: displayed pixels now have a separate reference from the cleared input target. Orphaned active runtime bindings now report persistent administrator recovery instructions on state/frame/take/reset, and reset never claims an unconfirmed browser was stopped. The local restarted runtime was blocked by its old active binding; authenticated guest process inspection confirmed all old Chrome/Zendriver/display processes absent, then the exact session/owner/generation binding was invalidated under the browser lock. Start, return and eight read-only frames succeeded on the real assigned guest without replaying page input or exposing pixels to the model. The profile and VM disk were preserved.
- [x] The desktop viewer shows the owner's existing browser before takeover and after return, including during agent commands. An independent bounded desktop capture keeps watch pixels out of control targets, event history and model evidence; ownership, generation and control changes discard in-flight pictures. Another human-controlled view remains private, and remote input still requires explicit takeover and a fresh input frame.
- [x] Validation: 140 relevant deterministic tests, repository lint/typecheck and the production Web build passed (existing bundle-size warning). Agent-browser checked a disposable read-only viewer and explicit takeover; no live owner pixels or user input were inspected or replayed.
- [x] Removed the blank flash on returning desktop control: a successful same-generation handoff retains the displayed picture and image node until a read-only refresh replaces it, while immediately clearing input targets and keyboard authority. Regression coverage checks the handoff without advancing the polling timer, rejects input during the transition, and still clears pixels for changed generation/controller or privacy/authorization denial. All 57 viewer/activity tests and repository lint/typecheck passed. This follow-up requires only a frontend reload.
- [x] Verified the updated authenticated watch route against the assigned live guest: Start, return and eight read-only frames succeeded, inspecting only response metadata. A subsequent development runtime reload invalidated its binding cleanly and another Start/return/watch sequence passed without binding repair. The second handoff regression passed a real-browser fixture with zero removed image nodes and no waiting placeholder across input-target invalidation and return. All 134 relevant deterministic tests, repository lint/typecheck and the production Web build passed (existing bundle-size warning). No guest image rebuild or migration was needed.

### Guest desktop investigation (2026-10-27)

- [x] In a disposable local Xvfb/Chrome/VNC fixture, captured a real JavaScript prompt while its Zendriver input call was blocked; an RFB Enter dismissed the dialog and the original call returned. An opt-in real-process regression repeats the check with a private Unix socket. This is a component feasibility check, not a deployed desktop.
- [~] Connected the bounded guest-side RFB adapter to an opt-in authenticated viewer route and typed, journaled input. Added separate guest browser and Chrome identities, a host-CID-checked vsock proxy, a fixed debugging-port firewall, focused-window checks and a separate lock for intervention while an agent command is blocked. Deterministic tests cover ownership, stale state, quarantine, cancellation and handoff; the disposable real-Chrome fixture covers Unicode prompt input, alert dismissal and both confirm/prompt outcomes. A combined fixture runs the real Chrome prompt through the supervisor takeover and returns the agent command as an unknown effect. Agent-browser checked the expanded desktop Fit layout with a disposable viewer.
- [~] The desktop development image passed two direct-VMM and two jailer generations, including blocked dialogs, Unicode entry, bookmark navigation and persistence, workspace restrictions and denied egress. The direct-VMM handoff used PostgreSQL records and advisory locks through the authenticated Node Agent handler with synthetic metadata. The local development node was drained, the user's disk backed up, its previous shared image retained, and the new image and matching Node Agent/Browser Runtime activated. The real assigned owner's Browser Runtime route returned a desktop frame and control was returned. Production isolation, tested rollback, Google account sync and the remaining gates in [guest-desktop-design.md](guest-desktop-design.md) remain unverified.
- [x] A temporary loopback Node Agent using live PostgreSQL denied an unassigned desktop request before reaching vsock. This is a denial check, not an assigned-owner acceptance.
- [x] Fixed an RFB acknowledgement failure that could quarantine control after a normal asynchronous X11 bell. A real X11/x11vnc fixture reproduced the failure before the change and passed afterward; the client now ignores bounded bell messages and the server is configured not to send them. The updated development image passed direct-VMM and jailer checks in two generations and was deployed through the maintenance gate; the owner's fresh-generation desktop frame was verified without replaying the uncertain Restore clicks.
- [x] Fixed the additional Restore-click failure missed by integer-only tests: scaled viewer coordinates were fractional, which the guest RFB adapter rejected before dispatch, quarantining control. The viewer now rounds and clamps source pixels for click/drag/wheel input. Fractional layout/zoom and scaled desktop click regressions pass, with desktop fakes enforcing the guest's integer restriction. A disposable real Chrome Restore popup rejected the old coordinates, dismissed with the corrected mapping and accepted another click. The running development Web app serves the correction; the user's VM/profile was not restarted or modified for this fix.
- [x] The follow-up deployment retained `/srv/trinity-node/images.pre-desktop-20261027T040103Z-343034` and `/srv/trinity-node/desktop-volume-backup-20261027T040103Z-343034` as the preceding image and offline disk copy. Restoring them requires a drained, offline ownership and data review; the disk copy predates subsequent user changes.
- [x] Local development rollback artifacts are retained at `/srv/trinity-node/images.pre-desktop-20261027T034206Z-323002` and `/srv/trinity-node/desktop-volume-backup-20261027T034206Z-323002`. Restoring an older image or disk requires the documented drained, offline ownership and data review; the disk copy predates subsequent user changes.

### Native bookmark menu capture (2026-10-27)

- [x] Reproduced that the viewport clip caused Chrome to open the native bookmark menu without showing it in captured pixels. Ordinary compositor screenshots preserve the menu; a clipped capture is now used only to settle a mismatched surface, and its pixels are discarded.
- [x] A disposable real-Chrome regression checks that a bookmark menu appears in pixels and a double-click opens its destination; it fails against the prior binary and passes against the corrected one. The existing native-created-tab and scrolled-coordinate tests continue to pass.
- [x] Two disposable guest generations exercised the menu pixels, double-click, native-created tab and recovery. Installed the verified image through the confirmed-stop maintenance gate; a fresh owner generation captured Bookmarks and returned control. A stale prior-generation profile lease was manually reclaimed only after the VM stop, prior-boot timestamp and absence of live profile references were confirmed.
- [~] JavaScript alert/confirm/prompt handling works through the opt-in desktop path and was exercised in disposable real guests; the legacy headless screenshot channel still cannot handle a blocked dialog. Reboot can also leave a prior-generation lease whose PID is reused; automatic recovery still fails closed and needs a generation-aware proof before reclamation.

### Chrome-created bookmark tab capture (2026-10-26)

- [x] Reproduced native bookmarks creating a background web tab whose screenshot stayed 780×493 while its layout reported 1920×1080. Added a pinned viewport-capture patch that uses bounded CDP layout metrics to settle a mismatched surface; normal captures remain unclipped. Viewport transitions discard pixels as busy; stable mismatches still fail closed.
- [x] Added a real-Chrome regression for native background tab creation, selection, bottom-right trusted clicks, scrolled pixel alignment, preview, return to Bookmarks and explicit recovery-tab creation. It fails with the previous binary and passes with the updated executable. Added deterministic viewport-transition coverage and guest acceptance for native tab switching/recovery.
- [x] Validation: 126 focused deterministic tests, all ten real-Chrome tests and native-tab/recovery acceptance across two real guest generations passed. Repository lint/typecheck and scoped formatting checks passed. Candidate rootfs/executable checksums and ext4 consistency were verified; original development images were retained.
- [x] Installed after operator polkit authentication through confirmed maintenance stop; archived the previous immutable images and retained user data disks/profile. On 2026-10-27, PG confirmed a fresh running owner generation. Authenticated BFF → Browser Runtime → guest checks passed for 1920×1080 capture, native Bookmarks, frame-free recovery-tab creation, switching and test-tab closure. A native Back during cleanup returned an unknown outcome and was not repeated; fresh takeover/capture and explicit release succeeded, leaving control with the agent. The initial wake needed a later explicit takeover once guest readiness was established; VM running alone still does not prove browser readiness.

### Message controls and unsuccessful request revisions (2026-10-26)

- [x] User and assistant messages share a copy/action row. Either bubble can be deleted durably without rewriting execution events; removed exchanges are excluded from future conversation context, export and episodic recall.
- [x] Failed/stopped responses offer whole-request retry with original attachments. The latest unsuccessful request can be edited, including while processing: Save waits for confirmed Stop and resubmits the amended text with the original attachments. Completed requests reject edits/retries.
- [x] Replacement markers and new prompt/source records commit atomically with a sequence watermark; stable operation IDs deduplicate accepted revisions, and Main queue promotion retains provenance. Independent composer drafts remain intact.
- [x] Validation: full suite passed (1,125 tests; 18 skipped), plus repository lint/typecheck and production Web build. Agent-browser inspected shared action rows and the edit dialog with mocked ACP history at desktop and 390px mobile widths; fake ACP interaction tests cover retry, deletion, Stop ordering and draft preservation. Real provider retry effects were not exercised.

### Browser expansion and Chrome bookmarks (2026-10-26)

- [x] Expand resets local zoom to Fit and scales the browser picture to the wider modal, preserving aspect ratio with vertical scrolling. It cancels gestures and retains image, keyboard and text-draft nodes. Agent-browser verified 1080px → 1848px picture width on a 1920px display, explicit 200% zoom and the 390px mobile layout.
- [x] Added takeover-only Bookmarks and Chrome account controls using native pages in the existing durable profile. Private Chrome bookmarks/settings remain unavailable to model evidence and other viewers; explicit HTTP(S) navigation works after handoff. Input ownership, document/control fencing, reservations and unknown-effect handling remain intact.
- [x] Validation: 204 relevant deterministic tests and all nine opt-in real-Chrome tests passed with the pinned binary containing both required patches. Repository lint/typecheck and production Web build passed (existing bundle-size warning).
- [ ] Roll out matching Web/server/worker/Browser Runtime code and restart the resident Browser Runtime; no migration, new Rust patch or guest-rootfs rebuild is required. Live Google account sign-in and bookmark synchronization remain unverified; the application does not automatically sign in or change sync consent.

### Native Chrome viewer recovery (2026-10-26)

- [x] Fixed explicit return/close from verified native bookmarks/settings: the adapter permits navigation-only handoff without exposing native pixels as model evidence. Added an explicit new-tab recovery action that works without a screenshot while retaining authenticated ownership, generation/epoch/sequence, PG reservations and unknown-effect quarantine. Other inputs retain frame/keyboard checks.
- [x] Capture-unavailable polling renews the controller lease and clears invalid coordinate/keyboard targets. Safe diagnostics distinguish viewport limits from image geometry. The viewer preserves its local draft and offers **Open new tab to recover**, without resending previous input.
- [x] The development browser recovered after graceful runtime reload with its persistent profile retained. Authenticated BFF → Browser Runtime → guest checks passed for 1920×1080 capture, frame-free new-tab recovery, native account-settings capture, return/takeover and test-tab cleanup. The original capture failure no longer reproduced after restart; a VM/native prompt was not confirmed. Google account synchronization remains unverified.
- [x] All nine real-Chrome fixture tests passed; focused deterministic regressions, repository lint/typecheck and the Web build passed. The broader UI run passed 211/213 tests, with two failures in concurrently edited chat response/history controls outside this browser change.

### Session settings (2026-10-26)

- Replaced the explanatory placeholder with current session type, workspace, personal/team visibility and editable Read only / Workspace write permissions. Kind and workspace remain fixed; the settings button appears only for an existing conversation.
- Added an authenticated, non-cached settings read through client-acp. Policy saves retain server authorization and audit; missing durable authenticated metadata fails closed. Existing custom/full-access policies remain intact until a preset is explicitly selected. Running/queued requests retain their captured policy.
- Added deterministic coverage for access boundaries, persistence failures, loading/retry, uncertain-save reconciliation, custom policies, viewers, session switching and composer preservation. Focused UI/client/server tests, lint, typecheck and the production web build passed; an isolated frontend browser fixture exercises the panel without changing a real session.

## M5 — Production (complete)

| Date       | Item                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Status | Notes                                                                                                                                           |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-29 | contracts：`UsagePort`（record/usageSince/quotaOf）+ `QuotaAdminPort` + `TenantQuota`（时/日/月窗，缺省不限量）+ `windowStart` 纯函数；`TurnTask.tenantId`、`RunTurnOptions.tenantId`                                                                                                                                                                                                                                                                                                                                                                                                                                 | [x]    | 配额/计量类型集中在 usage.ts，zod 校验 quota 字段                                                                                               |
| 2026-09-29 | db：迁移 0004（`model_usage` 表 + `tenants.quota` jsonb）+ `PgUsageStore`（窗口聚合 sum、quotaOf 走 tenants 行、setQuota rowCount 校验）                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | [x]    | PG 集成测试 2 个（窗口截断、租户隔离、quota 往返）                                                                                              |
| 2026-09-29 | core：Loop `beforeModelCall` 配额门（checkQuota：hour→day→month 顺序检查；超限/读失败均拒绝，friendly detail 经 turn/end 返回，零 token 花费）+ usage chunk 聚合按请求 `record`（best-effort）；配额单测 6 个                                                                                                                                                                                                                                                                                                                                                                                                         | [x]    | 无 tenantId（M1 内存模式）⇒ 不进门                                                                                                              |
| 2026-09-29 | server：`GET /api/usage`（本人租户）+ `GET /api/admin/usage` + `PUT /api/admin/quota`（admin-only，审计 `tenant/quota`）；REST/ACP enqueue 与 inline run 全路径携带 tenantId；m5-usage 测试 3 个 + 分布式 e2e tenantId 断言                                                                                                                                                                                                                                                                                                                                                                                           | [x]    | inline/pg-inline/distributed 三种模式都接通                                                                                                     |
| 2026-09-29 | OTel：core 经 `@opentelemetry/api` 全局 tracer/meter 埋点（turn/step/tool/approval 四个 span + `trinity.llm.tokens`/`trinity.tools.calls`/`trinity.approval.duration_ms`/`trinity.turn.*` 指标；session id 不进指标属性）；新包 `packages/otel`（NodeSDK + OTLP trace/metric + Prometheus reader）                                                                                                                                                                                                                                                                                                                    | [x]    | 无 SDK 注册时全部 no-op（测试零影响）；SDK 2.x 的 NodeSDK 在 `@opentelemetry/sdk-node`（不在 sdk-trace-node）                                   |
| 2026-09-29 | worker：ObservableGauge `trinity.queue.jobs` 直读 BullMQ counts（按采集回调，无轮询）+ `RedisTurnQueue.counts()`；server/worker/audit-consumer 三个 main 接入 startTelemetry（env 门控）+ SIGTERM drain（BullMQ close 等在途 turn；server app.close）                                                                                                                                                                                                                                                                                                                                                                 | [x]    | 优雅停机真机验证：SIGTERM 后进程干净退出                                                                                                        |
| 2026-09-29 | Sandbox 加固：`LocalSandbox` env 净化（默认 `minimal`：仅 PATH/HOME/LANG/TZ/TMPDIR/USER/SHELL + TRINITY_WORKSPACE；密钥不再进 tool 子进程；`SANDBOX_ENV_MODE=inherit` 仅本地兼容）；真机 pyright/tsserver 在 minimal env 下全通                                                                                                                                                                                                                                                                                                                                                                                       | [x]    | 安全基线提升：ANThropic key/TOKEN_SECRET/DATABASE_URL 不再泄漏给 bash/LSP 子进程；测试 3 个                                                     |
| 2026-09-29 | deploy/docker：5 个 Dockerfile（server/agent-worker/audit-consumer/acp-gateway 同构 workspace 镜像 + web 双阶段 nginx）+ nginx SSE 反代配置 + 根 `.dockerignore` + `packageManager: pnpm@11.22.0`（corepack 可复现）                                                                                                                                                                                                                                                                                                                                                                                                  | [x]    | 应用走 tsx 直跑 TS 源码，镜像含 workspace 安装                                                                                                  |
| 2026-09-29 | deploy/helm/trinity-harness：chart 0.5.0（server HPA 2–20 + PDB + Service、worker HPA 1–50 + `runtimeClassName`（gVisor 预留）+ 600s terminationGracePeriod、audit-consumer×2、acp-gateway 默认关、web nginx、Ingress 关 SSE 缓冲、NetworkPolicy 默认拒绝出口 + egress allowlist 关断、可选 RWX workspace PVC）                                                                                                                                                                                                                                                                                                       | [x]    | `helm lint` 0 failed；`helm template` 15 资源全渲染（含 gvisor/PVC 开关）                                                                       |
| 2026-09-29 | 性能压测 `scripts/load-test.mjs`（`pnpm load:test`）：auth / session+prompt enqueue / SSE replay fan-out 三阶段 + p50/p95/p99 + 错误率门禁（≤1%）；真机（本地 PG+Redis，distributed server）通过：auth ~3.5k rps、create+prompt ~1.1k rps、50 路 SSE 重放 wall ~45ms、0 错误                                                                                                                                                                                                                                                                                                                                          | [x]    | 踩坑：SSE 帧以 `id:` 开头（非 `data:`）；replay 首个数据帧是 committed user message（session/created 不上线）                                   |
| 2026-09-29 | `docs/production-checklist.md`（8 节发布验收清单，M5 acceptance gate）；design.md §3 目录树 + M5 实现注记 + §5.1 Observability 行；AGENTS.md/README 状态同步                                                                                                                                                                                                                                                                                                                                                                                                                                                          | [x]    | —                                                                                                                                               |
| 2026-09-29 | 每会话工作区 + Team（M6 前置）：contracts `TeamStore` 端口；db `teams`/`team_members` 表 + `sessions.scope/scope_id`（迁移 0005）+ `PgTeamStore` + 团队可见的 `listForIdentity`；`POST /api/sessions` 接受 `workspace:{scope,teamId}`（fail-closed 成员校验 + mkdir），sandbox/registry 在 server inline 与 agent-worker 按 workspace root 缓存构建；`GET/POST /api/teams`、`POST /api/teams/:id/members`（owner/admin）；web 左侧会话历史栏（SSE afterSeq=0 重放还原）+ 工作区选择器 + Teams 管理弹窗 + assistant Markdown 渲染（react-markdown + remark-gfm）；修复 replay 重复用户消息吞掉 assistant 回复的 UI bug | [x]    | `createLoop` 签名变为 `(sessionId, workspaceRoot)`；旧测试的虚拟 `/ws` 根换为真实 tmpdir（session 创建会 mkdir）；`pnpm db:migrate` 已应用 0005 |
| 2026-09-29 | 历史栏修复：导出 JSON 对话、关闭会话（保留 append-only 日志）；上传先于 prompt 的会话自动补标题；worker Pub/Sub 只发瞬态 delta，持久事件通过 PG/Stream 单路投递，client-acp 按 seq 去重；团队成员可读取团队历史                                                                                                                                                                                                                                                                                                                                                                                                       | [x]    | auth/teams/worker/client-acp/PG store 回归测试                                                                                                  |

### Verification (2026-09-29, history fixes)

- `pnpm typecheck` / `pnpm lint` / `pnpm format:check` — pass
- `pnpm test` — 184/184 pass（37 files；分布式测试使用独立 BullMQ queue，避免本地 worker 抢走测试任务）

### Verification (2026-09-29, M6-prep workspaces)

- `pnpm typecheck` — pass（全部 12 个 workspace 项目）
- `pnpm test` — 178/179 pass（新增 teams API 7 例、PG team store 2 例、chat-items 7 例、turn-handler 工作区转发断言；唯一失败 `distributed.test.ts` 的 SSE 全链路用例为 M5 已存在的本地环境 flake，干净树复现）
- `pnpm lint` / `pnpm format:check` — pass

### Verification (2026-09-29, M5)

- `pnpm typecheck` — pass（全部 workspace 项目，含新 `packages/otel`）
- `pnpm test` — 163/163 pass（35 files；分布式 e2e 对本地 PG+Redis 实跑，一次并行竞争 flake 后重跑全绿）
- `pnpm lint` / `pnpm format:check` — pass（Helm 模板为 Go template，加入 `.prettierignore`）
- npm 兼容 gate：干净拷贝 `npm install --dry-run` pass（745 包）
- `helm lint` 0 failed + `helm template` 15 资源全渲染（含 gvisor/PVC/acpGateway 开关）— pass
- 真机：压测脚本对 distributed server（本地 PG+Redis）三阶段通过，0 错误（auth ~3.5k rps、create+prompt ~1.1k rps、50 路 SSE 重放 wall ~45ms）；server SIGTERM 优雅停机验证；Docker 守护进程本机不可用，镜像构建未实跑

## M4 — Intelligence (complete)

| Date       | Item                                                                                                                                                                                                                                                                                                             | Status | Notes                                                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------ |
| 2026-09-29 | contracts：`BlobStore` 端口（`blob://` URI）、`LSPPort`（ensureWorkspace/diagnostics/symbols/hover/rename/dispose）、`SandboxPort.openProcess`（长生命周期 stdio 双工）、`LLMRequest.resolveBlob`、`ConversationMessage.blocks`、`RunTurnOptions.content`、`TurnTask.content`、LoopEvent `context/compacted`     | [x]    | LSP 进程 spawn 走 sandbox 端口，业务代码不碰 child_process（AGENTS §5）                                                        |
| 2026-09-29 | contracts：seq 感知折叠 `foldSurface`/`projectMessages`/`toModelMessages` 支持 `compaction/summary` **原地**区间替换（摘要占首个被覆盖事件位，时序不变）+ `compactionRanges`/`isCompacted` 助手                                                                                                                  | [x]    | 单测：原地替换、顺序压缩不重叠、流式 replace 跨度                                                                              |
| 2026-09-29 | core：`LocalBlobStore`（workspace 磁盘 + sidecar MIME meta + 路径逃逸拒绝）、`ContextManager`（压力检测 + LLM 摘要 + 追加 `compaction/summary`；边界=整个交换，最新交换永不压缩；区间互不重叠）、可注入 token 估算器（默认 chars/4 启发式）                                                                      | [x]    | 踩坑：compaction 区间必须与既有折叠一致（原地插入 + covered-skip），否则时序错乱；group 划分要跳过已覆盖事件，否则二次压缩重叠 |
| 2026-09-29 | core：Loop 集成 —— 每个模型请求前 + 工具波后检查压力并压缩（sink 发 `context/compacted`）；工具结果超 `SPILL_THRESHOLD_BYTES` spill 到 BlobStore（日志只留引用+预览，`read_blob` 取回，best-effort 失败回落全量）；`augmentSystem` 每步 system 增强钩子；`runOpts.content` 多模态 user 消息                      | [x]    | 单测：turn 开始/步间压缩、spill 往返、content blocks 提交与网关可见、augment 拼接                                              |
| 2026-09-29 | core：LSP —— `LspConnection`（Content-Length 帧 JSON-RPC）、`LspClient`（initialize/didOpen/publishDiagnostics 缓存/hover/workspace symbol/rename）、`LspService`（(root,lang) 惰性池 + single-flight + LRU + dispose）、`lsp_*` 四个工具、`makeDiagnosticsAugment`（近期工具文件 ≤5，诊断注入 system）          | [x]    | 测试用内存 fake language server（免真进程）；命令可覆盖注入；语言按扩展名识别（py/ts/js/json/yaml）                            |
| 2026-09-29 | core：subagent 工具 —— 子 Loop 独立内存上下文（capped 16 steps、无嵌套 subagent、policy 快照默认 workspace-write），最终报告回收进父工具结果；`ingestAttachment`（图片直存；PDF 走 pdf-parse 纯 TS 文本抽取 + 伴生 txt blob，log 只存引用）                                                                      | [x]    | 踩坑：pdf-parse 会 detach 传入的 ArrayBuffer —— 必须传副本；`readFile` 返回 Buffer 需归一化为 Uint8Array                       |
| 2026-09-29 | server：`POST /api/sessions/:id/attachments`（octet-stream 上传，MIME 白名单 + 20MB，viewer 拒绝，审计 `session/attachment`）、`GET /api/blobs/*`（带 content-type 回源）、REST/ACP prompt 接受多模态 blocks（ACP resource 内联 base64 → blob 落盘）、`surfaceMessage.attachments`、SSE 映射 `context/compacted` | [x]    | ACP 接受 text/image/file 三种 block；非 blob 的 file block 拒绝（-32602）                                                      |
| 2026-09-29 | web/client-acp：📎 附件上传（选择即传 + Tag 暂存）、prompt 携带 attachments、消息内联渲染图片/文件链接（`/api/blobs/`）；`uploadAttachment`/`blobUrl`                                                                                                                                                            | [x]    | antd Upload beforeUpload 拦截自上传                                                                                            |
| 2026-09-29 | 组装：worker + server inline 两个 composition root 接入全部 M4 组件（BlobStore 共享 workspace 磁盘 `.trinity/blobs`、ContextManager、spill、resolveBlob、LSP 工具、subagent、diagnostics 注入）；env 新增 `CONTEXT_*`/`SPILL_*`/`LSP_*`；`.env.example`/README 配置表同步                                        | [x]    | server 与 worker 共享文件系统是当前拓扑的前提（S3 适配器可替换）                                                               |
| 2026-09-29 | 测试：contracts 投影 5 + core（context-manager 8、loop-M4 7、lsp 4、subagent 2、attachments 11）+ server m4 5 + worker content 透传 1 + 全量回归                                                                                                                                                                 | [x]    | 146/146 pass（本地 PG+Redis 在线，分布式 e2e 实跑）；PDF 页图渲染通道 deferred（Node 无原生 canvas）                           |
| 2026-09-29 | **真机 LSP 测试**（`packages/core/test/lsp-real.test.ts`，server 缺失时自动 skip）：真实 pyright-langserver + typescript-language-server 进程走生产链路（LocalSandbox.openProcess → LspConnection → LspService + lsp_* 工具）——诊断/hover/symbols/rename 全通；shutdown 后进程确实退出                           | [x]    | 149/149 pass。真机暴露 3 个 fake server 测不出的互操作 bug（见 decisions）                                                     |

### Real-server LSP interop fixes (2026-09-29)

真机测试用真实 pyright 1.1.414 / typescript-language-server 6.0.1 跑通全链路，暴露并修复：

1. **`rename` 只认 legacy `changes`** —— 真服务器返回 LSP 3.16+ `documentChanges`（pyright/tsserver 均如此），原实现永远返回 `[]`。现两种 shape 都解析。
2. **pyright `workspace/symbol` 在 stdio 会话恒返回 `[]`**（能力位有声明但索引不生效，属 pyright 已知行为）—— `symbols()` 增加 documentSymbol 树兜底（对打开的文件扁平化 + 子串过滤 + containerName）。
3. **服务器→客户端请求无人应答**（如 `window/workDoneProgress/create`）—— 按 JSON-RPC 规范回 `result: null`，避免服务器停滞。

环境坑：typescript-language-server 6.x 从**被分析 workspace**解析 `typescript`（无则 initialize 直接失败），测试 fixture 需把 monorepo 的 typescript 软链进临时 workspace；其 CLI 也不再有 `--tsserver-path`（改走 initializationOptions）。

### Verification (2026-09-29, M4)

- `pnpm typecheck` — pass（全部 workspace 项目）
- `pnpm test` — 146/146 pass（30 files；分布式 e2e 对本地 PG+Redis 实跑）
- `pnpm lint` / `pnpm format:check` — pass
- `apps/web` 生产构建通过；npm 兼容 gate（干净 checkout `npm install --dry-run`）pass
- 冒烟：server(distributed) + agent-worker 双进程正常启动（M4 组装无运行时错误）；本机未装语言服务器，LSP 真机验证留待有 pyright/tsserver 的环境（单测已用 fake server 覆盖协议全程）

## M3 — Protocol & approvals (complete)

| Date       | Item                                                                                                                                                                                                                                                       | Status | Notes                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-28 | contracts：`ApprovalRequester`/`ApprovalHub`/`ApprovalStore`、`PermissionPolicy` + 3 个预置（workspace-write/read-only/danger-full-access）、`approval/requested`/`approval/resolved` 事件、`SessionStore.remove`（受控例外）、`TurnTask.policy/promptSeq` | [x]    | fail-closed 写进类型注释：无通道/超时/取消 ⇒ rejected                                                                                               |
| 2026-09-28 | core：`PolicyToolRegistry`（策略门装饰器：allowed 透传 / denied 合成 isError / ask 交给 Loop）+ `classifyBashCommand`（纯词法 workspace-internal 判定）                                                                                                    | [x]    | 单测 8 个：预置语义、通配规则、bash 分类、prompt 伪工具门                                                                                           |
| 2026-09-28 | core：Loop 审批门 —— ask 阻塞 wave、按模型序提交、`gateCall` 双写事件日志+sink、abort 竞速（requester 无视 signal 也取消得了）、approvalStore 幂等落库（best-effort）                                                                                      | [x]    | 6 个单测：allow/reject/无通道 fail-closed/denied 无往返/等待中取消/prompt 被拒后删行留痕                                                            |
| 2026-09-28 | db：`sessions.policy` 列 + `approvals` 表（迁移 0002）+ `PgApprovalStore`（first-writer-wins）+ `setPolicy`；迁移 0003：append-only 触发器受控例外（仅尾部 message/user 可删）                                                                             | [x]    | 非超级用户不能用 session_replication_role —— 用触发器内条件实现；M0 触发器测试改删非尾部行                                                          |
| 2026-09-28 | redis：`RedisApprovalHub`（Pub/Sub 多播请求/首答路由）+ `RedisApprovalRequester`（超时/取消/不可达均拒绝）+ `RedisTurnCancelPublisher/Subscriber`（session/cancel 跨进程）                                                                                 | [x]    | 订阅连接不能 publish（ioredis subscriber 模式）——发布走构造连接                                                                                     |
| 2026-09-28 | server：`POST /acp` JSON-RPC（initialize/authenticate/session/new/load/prompt/cancel/set_config_option）+ `GET /acp/stream`（JSON-RPC over SSE，seq id 重放）+ `toAcpLine`（permission_request→session/request_permission）                                | [x]    | session/prompt 由 waitForTurnEnd 持有至 turn 结束（completed→end_turn/aborted→cancelled）；prompt 前服务端 committed user message（promptSeq 入队） |
| 2026-09-28 | server：REST 控制面 —— `POST /:id/approvals/:approvalId/respond`、`POST /:id/policy`、`POST /:id/cancel`、`GET /:id/approvals`；建会话带 `policy` 字段；事件映射补 permission_request/turn_status                                                          | [x]    | viewer 只读贯穿；policy 改动写审计 `session/policy`                                                                                                 |
| 2026-09-28 | client-acp：`respondApproval` / `cancelTurn` / `createSession(policy)`                                                                                                                                                                                     | [x]    | —                                                                                                                                                   |
| 2026-09-28 | web：审批 Modal（permission_request→Modal→respond）、turn 取消按钮、会话策略选择器、turn_status 驱动 busy 态                                                                                                                                               | [x]    | antd 组件 1:1 消费 ACP 消息形态（§11.5）                                                                                                            |
| 2026-09-28 | apps/acp-gateway：官方 `@agentclientprotocol/sdk`（v1.5，包名无连字符）stdio NDJSON ↔ `/acp` HTTP binding；SSE pump 重连+断链清理；request_permission 桥接 SDK client 方法                                                                                 | [x]    | 测试用 SDK ClientApp 内存直连 gateway（免 stdio）；npm 兼容：workspace app 不能 devDep 另一个 app（arborist edgesOut bug）→ server 放根 devDep      |
| 2026-09-28 | 测试：M3 分布式 e2e（真 PG+Redis：ask→respond(allow/reject)→tool 执行/拒执行→日志+approvals 表留痕；read-only 无往返；ACP 全链路 prompt 持有+流上权限请求）+ gateway e2e（SDK client↔gateway↔server）                                                      | [x]    | M3 专用 BullMQ 队列名隔离，防止与 M2 e2e 互抢 job                                                                                                   |

### Verification (2026-09-28, M3)

- `pnpm typecheck` — pass（全部 12 个 workspace 项目，含 acp-gateway）
- `pnpm lint` — pass
- `pnpm test` — 105/105 pass（23 files；分布式 e2e 需本地 PG+Redis，不可达时自动跳过）
- `pnpm format:check` — pass；`apps/web` 生产构建通过
- npm 兼容 gate：干净 checkout 下 `npm install --dry-run` pass（600 包；本地 pnpm 布局树上 npm 9/10 的 edgesOut 报错为已知工具链怪癖，CI 注释已说明）
- 真机冒烟拓扑与 M2 相同（server + agent-worker + audit-consumer），新增：危险 bash 触发审批 Modal → 允许后工具执行；`approvals` 表与 `approval/*` 事件可查；acp-gateway 已用真实管道验证 initialize/session/new 往返（stdio NDJSON）

## M2 — Enterprise base (complete)

| Date       | Item                                                                                                                                                                                                                                                                                                       | Status | Notes                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------- |
| 2026-09-28 | contracts：`identity`（UserStore/SessionMetaStore/TokenService/PasswordHasher）、`audit`、`queue`（TaskQueue/SessionEventReader/Publisher/LiveEvents）端口                                                                                                                                                 | [x]    | `SessionStore.loadRange` 带 seq 返回；`RunTurnOptions.actor`；`ToolRegistry.concurrencyOf`               |
| 2026-09-28 | db：`tenants`/`users`/`sessions`/`audit_log` 表 + 迁移 0001 + PgUserStore/PgSessionMetaStore/PgAuditStore + countUsers/bootstrap helpers                                                                                                                                                                   | [x]    | `verifyCredentials` 无用户时烧同等 scrypt 工作（防枚举）；audit insert 幂等（PK ON CONFLICT DO NOTHING） |
| 2026-09-28 | core：工具并发池（waves：parallel 滚动池 / exclusive 独占；tool/call+result 严格按模型顺序落日志）+ maxParallelTools                                                                                                                                                                                       | [x]    | 3 个并发测试：并发执行、exclusive 不重叠、池上限                                                         |
| 2026-09-28 | core：`HmacTokenService`（HMAC-SHA256 无依赖 token，注入时钟可测）+ `ScryptPasswordHasher`                                                                                                                                                                                                                 | [x]    | fail-closed：弱 secret 构造即抛；verify 任何异常→null                                                    |
| 2026-09-28 | packages/redis（新适配层）：`RedisEventBus`（consumer group + XAUTOCLAIM 重投）、`RedisSessionEventPublisher/Reader`（stream id == PG seq，三层序号对齐）、`RedisLiveEventPublisher/Subscriber`（Pub/Sub 增量）、`PublishingSessionStore`（先 PG 提交后发布）、`RedisTurnQueue/createTurnWorker`（BullMQ） | [x]    | XREAD 用专用连接（duplicate）；发布失败只打日志不 fail turn                                              |
| 2026-09-28 | server：Fastify auth hook（Bearer / SSE `?token=`）、RBAC（admin/developer/viewer）、会话归属 404 隐藏、viewer 只读、`POST /api/auth/login`、`/api/me`、`/api/admin/users`、`/api/audit`（admin）                                                                                                          | [x]    | buildServer 全注入：无 auth deps ⇒ M1 行为不变                                                           |
| 2026-09-28 | server 分布式模式：`POST messages` 只入队 BullMQ；SSE relay = PG gap-fill（loadRange 到 firstRetained-1）+ `SessionEventReader` 实时 + Pub/Sub 增量；SSE `id:` = seq，支持 `Last-Event-ID`/`?afterSeq=`                                                                                                    | [x]    | `logEventToServerEvent`：日志事件→wire；user message 也会 committed（重放重建 UI）                       |
| 2026-09-28 | apps/agent-worker：composition root + `createTurnHandler`（live 发布 + tool 调用审计 + actor 落日志）                                                                                                                                                                                                      | [x]    | concurrency=1/worker，靠副本伸缩（design §16）                                                           |
| 2026-09-28 | apps/audit-consumer：`startAuditConsumer`（consumer group 消费 `audit` 流 → `audit_log`）+ main                                                                                                                                                                                                            | [x]    | 幂等消费；standalone Deployment（design §13/§16）                                                        |
| 2026-09-28 | web：登录页（token 存 sessionStorage）、client-acp 带 Bearer、`afterSeq` 续传（`?afterSeq=`+`lastSeq` 内存表）、admin Audit 表格页                                                                                                                                                                         | [x]    | 用户消息 committed 去重（内容比对，M3 换正式 reducer）                                                   |
| 2026-09-28 | 测试：contracts/db/redis/core 单测 + server auth/多用户并发（内存 fake）+ 分布式全链路 e2e（真 Redis+PG：入队→worker→SSE seq/增量→断点重放）+ audit consumer 集成 + turn-handler 单测                                                                                                                      | [x]    | 分布式测试 SseReader 解析 `id:`；BullMQ 队列名按测试隔离（防并行文件互抢 job）                           |
| 2026-09-28 | vitest include 补上 `apps/*/test`（M1 server 测试此前从未在 CI 跑过！顺手修了两个历史坏测试：缺 content-type、工具未注册）                                                                                                                                                                                 | [x]    | —                                                                                                        |
| 2026-09-28 | CI：redis:7 service + `REDIS_URL` env；README 重写 M2 拓扑/配置表；`.env.example` 增 REDIS_URL/TOKEN_SECRET/ADMIN_*                                                                                                                                                                                        | [x]    | —                                                                                                        |

### Verification (2026-09-28, M2)

- `pnpm typecheck` — pass（全部 workspace 包，含 redis/agent-worker/audit-consumer）
- `pnpm lint` — pass
- `pnpm test` — 77/77 pass（18 files；分布式 e2e 需本地 PG+Redis，不可达时自动跳过）
- `pnpm format:check` — pass
- `apps/web` 生产构建通过
- 真机冒烟：server(distributed) + agent-worker + audit-consumer 三进程对本地 PG/Redis —
  first-boot 自动建 tenant+admin → 登录发 token → 建会话 → prompt 入队 → worker 跑真 LLM turn
  → SSE 重放拿到 `id:2/3` committed 消息 → `audit_log` 落 auth/login、session/created、session/prompt
  三条 → `GET /api/audit`（admin）可查

## M0 — Monorepo foundation

| Date       | Item                                                                     | Status | Notes                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-27 | Test DB config (`.env`: `trinity_harness@localhost:5432`)                | [x]    | `.env` created; added `.env` / `.env.*` to `.gitignore`                                                                                                              |
| 2026-09-27 | `docs/project-plan.md` + this file                                       | [x]    | —                                                                                                                                                                    |
| 2026-09-27 | Verify DB reachable & create role/database                               | [x]    | `pg_isready` OK; `psql -U trinity_harness -d trinity_harness -c 'select 1'` succeeds — role/db already exist                                                         |
| 2026-09-27 | Root bootstrap: package.json, pnpm workspace, tsconfig, ESLint, Prettier | [x]    | ESM `type: module`; both `pnpm-workspace.yaml` + `package.json#workspaces`; `linkWorkspacePackages: true` so pnpm resolves npm-compatible `*` internal deps          |
| 2026-09-27 | `packages/contracts` skeleton (ports + Zod events)                       | [x]    | `sessionEventSchema` (8 event types), `SessionStore` port, pure `projectMessages`, `EventBus` port                                                                   |
| 2026-09-27 | Env config module (Zod-validated, fail-closed)                           | [x]    | `packages/shared/src/env.ts` (`loadEnv`, throws on invalid/missing)                                                                                                  |
| 2026-09-27 | Drizzle + first migration (`session_events`, append-only)                | [x]    | `drizzle-kit generate` → `migrations/0000_*.sql` (PK `(session_id, seq)`); append-only trigger appended to migration; applied via `pnpm db:migrate`                  |
| 2026-09-27 | PG integration test vs `localhost:5432`                                  | [x]    | Suite auto-skips when DB unreachable; covers monotonic seq, concurrent appends, hash chain, boundary validation, `toSeq` truncation, projection, append-only trigger |
| 2026-09-27 | Dependency-direction lint gate                                           | [x]    | `import/no-restricted-paths` zones; verified it blocks `contracts → db` imports                                                                                      |
| 2026-09-27 | CI workflow (typecheck + lint + test)                                    | [x]    | `.github/workflows/ci.yml`: postgres:16 service, `pnpm db:migrate`, all gates + `npm install --dry-run` compat gate (design.md §3)                                   |

## Verification (2026-09-27)

- `pnpm typecheck` — pass (contracts / shared / db)
- `pnpm lint` — pass (gate verified with a scratch violation file)
- `pnpm test` — 15/15 pass
- `pnpm format:check` — pass
- `pnpm db:migrate` applied; `session_events` table + `session_events_append_only` trigger confirmed via psql `\d`

## M1 — Minimal loop (in progress → core complete)

| Date       | Item                                                                                                      | Status | Notes                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------- |
| 2026-09-27 | contracts 扩展：`LLMPort` / `SandboxPort` / `ToolDefinition` / `ToolRegistry` / `AgentLoop` / `LoopEvent` | [x]    | AI-SDK-agnostic chunk 抽象，测试可用 fake 驱动                                     |
| 2026-09-27 | shared：ACP 风格 wire schema（`session/update` 等）+ `loadEnv` 可选项                                     | [x]    | 对齐 design.md §11.4，M3 换 transport 不改消息形态                                 |
| 2026-09-27 | core：`AiSdkGateway`（ai v7，anthropic/openai 路由，工具无 execute 防止 SDK 代执行）                      | [x]    | 修复了 SDK 惰性 promise 的 unhandled rejection；缺 API key 时 fail-closed 干净报错 |
| 2026-09-27 | core：5 个内置工具（read/write/edit_file、glob、bash）经 SandboxPort                                      | [x]    | `LocalSandbox` 是唯一能 spawn 进程的类；edit_file 强制唯一匹配                     |
| 2026-09-27 | core：`CoreToolRegistry`（zod 校验 + 超时 + 错误收敛）                                                    | [x]    |                                                                                    |
| 2026-09-27 | core：`CoreAgentLoop`（turn 驱动、AbortSignal 贯穿、step 上限、事件落 SessionStore + EventSink）          | [x]    | M1 顺序执行工具；并发池 M2/M4                                                      |
| 2026-09-27 | core：`MemorySessionStore` + `toModelMessages` 纯函数折叠                                                 | [x]    | fakes 位于 `core/src/testing`（server 测试复用）                                   |
| 2026-09-27 | core 单测（22 个）：loop 驱动 / 工具语义 / 注册表 / 消息折叠                                              | [x]    | FakeLLM 脚本化流 + FakeSandbox，全确定性                                           |
| 2026-09-27 | apps/server：Fastify API + SSE 扇出，LoopEvent → ACP wire 翻译                                            | [x]    | 15s 心跳；zod 边界校验；composition root 在 main.ts                                |
| 2026-09-27 | packages/client-acp：POST + EventSource 封装（zod 校验入边界）                                            | [x]    | 重连原生；Last-Event-ID/缺口检测 M3                                                |
| 2026-09-27 | apps/web：React 19 + antd 5 + @ant-design/x Chat UI                                                       | [x]    | Bubble.List + Sender；vite proxy → server；`vite build` 通过                       |
| 2026-09-27 | server 集成测试：真实端口 + fetch 读 SSE 全流程                                                           | [x]    | create → SSE → prompt → tool_call → committed message                              |
| 2026-09-27 | 本地冒烟：server 启动、无 key 时 turn 干净失败、进程存活                                                  | [x]    | 真机 LLM 对话需 `ANTHROPIC_API_KEY`（未验证）                                      |
| 2026-09-27 | README.md；env 全量可配：provider key/base URL、`MODEL`、`REASONING_BUDGET_TOKENS`、`REASONING_EFFORT`    | [x]    | `loadServerEnv` 加载根 `.env`（dotenv quiet）；README 含配置表与 quick start       |

## Verification (2026-09-27, M1)

- `pnpm typecheck` — pass（contracts / shared / db / core / client-acp / server / web）
- `pnpm lint` — pass
- `pnpm test` — 40/40 pass（8 files）
- `pnpm format:check` — pass
- `apps/web` 生产构建通过

## Decisions log

| Date       | Decision                                                                                                                                                                                                                              | Rationale                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-27 | Local test DB = `trinity_harness` db/user/pass on `localhost:5432`; `.env` gitignored                                                                                                                                                 | User request; secrets never committed (AGENTS.md §5)                                                                                                                  |
| 2026-09-27 | `pnpm-workspace.yaml` sets `linkWorkspacePackages: true`                                                                                                                                                                              | pnpm 11 no longer auto-links plain `*` internal deps; keeps package.json npm-compatible without `workspace:` protocol (design.md §3)                                  |
| 2026-09-28 | Stream id = `<PG seq>-0`（Redis 要求 `ms-seq` 格式），SSE `id:` 取 seq 部分；`SessionEventReader.firstRetainedSeq` 暴露截断边界供 relay 精确 PG gap-fill                                                                              | 三层序号对齐（design §11.3）落地；Redis 只作分发层，截断由 PG 补齐                                                                                                    |
| 2026-09-28 | 审计走独立 `audit` stream + `audit_log` 表（design §13 的"独立审计消费者"），不进 `session_events` 的 `audit/*` 类型                                                                                                                  | 登录等操作本无会话上下文；consumer group 幂等写。若 M3+ 需要"从日志投影审计"再扩展                                                                                    |
| 2026-09-28 | SSE 增量（text-delta 等）走 Pub/Sub `sesslive:*`（尽力送达），committed 状态只走日志/Stream                                                                                                                                           | 增量天然瞬态；断线重连后从日志重放即可恢复一致状态，不污染可重放的 seq 流                                                                                             |
| 2026-09-28 | worker 每进程 BullMQ concurrency=1；同会话串行由 PG 咨询锁 + 队列保证（M3 可加会话分布式锁/取消）                                                                                                                                     | 最小实现即可水平伸缩（design §16）；per-session worker 亲和属 M3+ 优化                                                                                                |
| 2026-09-28 | M3：session/cancel 跨进程走 Pub/Sub `sesscancel:*` + worker 本地 AbortController（不引入分布式锁，YAGNI）                                                                                                                             | server 发布、各 worker 副本订阅；非本地 turn 为 no-op                                                                                                                 |
| 2026-09-28 | contracts 的 `Disposable` 必须显式 `import type { Disposable } from './bus.js'` — TS 5.9 会把未导入的 `Disposable` 解析成 lib.esnext.disposable 的全局类型（只有 `[Symbol.dispose]`）                                                 | 踩坑记录：跨包编译时表现为诡异的 "Property 'dispose' does not exist"                                                                                                  |
| 2026-09-27 | Append-only enforced by PG trigger inside the drizzle migration                                                                                                                                                                       | Defense in depth on top of code-level discipline (AGENTS.md §4.3)                                                                                                     |
| 2026-09-27 | `seq` assigned via `pg_advisory_xact_lock(hashtext(session_id))` + `max(seq)+1` in one transaction                                                                                                                                    | Simple monotonic `(session_id, seq)` guarantee across concurrent writers; no separate counter table                                                                   |
| 2026-09-27 | AI SDK tools declared **without** `execute`                                                                                                                                                                                           | The SDK must never run tools itself — execution stays in our registry so M3 approval hooks intercept every call (design.md §12)                                       |
| 2026-09-27 | Wire protocol = ACP-flavored `session/update` kinds over plain SSE (M1)                                                                                                                                                               | UI consumes ACP message shapes from day one (AGENTS.md §4.4); M3 only swaps transport framing                                                                         |
| 2026-09-27 | Tool/fake 复用：`core/src/testing` 子路径导出                                                                                                                                                                                         | server 集成测试需要 fake LLM/sandbox；避免跨包引用 test/ 目录                                                                                                         |
| 2026-09-28 | 审批通道用 Redis Pub/Sub 而非 Stream consumer group：请求是多播（所有 UI 副本都弹窗）、应答只取第一个；Pub/Sub 天然支持，且请求/应答已有事件日志+approvals 表兜底，无需持久化                                                         | design §12.2 只说"事件发布到 Redis Stream"；实现选 Pub/Sub，理由同 sesslive:*（瞬态信号）                                                                             |
| 2026-09-28 | append-only 的 prompt-gate 例外用"触发器内条件"（仅尾部 message/user 可删）而非 session_replication_role：本地/CI 的 DB 角色非超级用户，set 会直接报错                                                                                | 防御层级不变（触发器仍是硬约束），代码见 PgSessionStore.remove                                                                                                        |
| 2026-09-28 | ACP 包名是 `@agentclientprotocol/sdk`（无连字符），`@agent-client-protocol/sdk` 404；SDK v1.5 的 `agent()/client()` builder + in-memory connect 可直接做免 stdio 的网关测试                                                           | 踩坑记录：照抄 design 附录里的名字会装不上                                                                                                                            |
| 2026-09-28 | npm 兼容：workspace **app** 不能 devDep 另一个 workspace **app**（npm arborist `edgesOut` null bug，npm 9/10 均复现）；`@trinity-harness/server` 因此挂在根 package.json devDependencies                                              | acp-gateway 测试要 import buildServer；根 devDep 在 pnpm/npm 两条路径都可解析                                                                                         |
| 2026-09-28 | `@agentclientprotocol/sdk` 1.5 的 `ndJsonStream()` 在 stdin 半关闭后会丢弃**异步**产生的响应（line-buffer 关 readable → SDK lifecycle.finish → OutboundMailbox.push 静默丢弃）；自建 `createStdioStream` 替代                         | 真机排查结论：Zed 若不半关 stdin 可能不触发，但管道/测试必现；网关侧还踩了"on('end') 里 controller.close()/process.exit"两个同效坑，一律不碰 controller、进程保持存活 |
| 2026-09-29 | M4：compaction 摘要**原地**插入被覆盖区间（而非追加在日志尾部位置）——append-only 日志上保持模型可见时序的唯一正确折法；`exchangeGroups` 只统计"活"事件（跳过已覆盖区间与 marker），否则二次压缩区间重叠                               | 两个 bug 均由测试暴露：顺序压缩测试发现区间重叠；投影测试发现摘要位置在尾部                                                                                           |
| 2026-09-29 | M4：PDF 文本抽取选 `pdf-parse@2`（纯 TS、ESM、零原生依赖）；它会 **detach 传入的 ArrayBuffer**，调用方必须传副本                                                                                                                      | 踩坑记录：detached buffer 导致"存进 blob 的 PDF 与原件不等"的诡异测试失败                                                                                             |
| 2026-09-29 | M4：BlobStore M4 用本地文件系统（server/worker 共享 workspace 磁盘，`.trinity/blobs`），S3/MinIO 适配器实现同一端口即可替换；blob 下载鉴权依赖 key 不可猜测，per-session ACL 属 M5+                                                   | 单节点拓扑够用；K8s 多副本需换对象存储                                                                                                                                |
| 2026-09-29 | M4 真机：`lsp_rename` 必须解析 `documentChanges`（真服务器默认返回 LSP 3.16+ shape，legacy `changes` 只是兼容）；pyright `workspace/symbol` 恒空 → `symbols()` 增加 documentSymbol 树兜底；服务器→客户端请求必须回 `result:null` 应答 | 三条均由真 pyright/tsserver 暴露，fake server 测不出；最后一条是 JSON-RPC 2.0 规范要求                                                                                |
| 2026-09-29 | M5：`pnpm add <workspace-pkg>` 默认把依赖写成 `workspace:^`（pnpm 11 save-workspace-protocol），违反 design §3 禁令且使 npm 兼容 gate 报 EUNSUPPORTEDPROTOCOL —— 内部依赖一律手改回 `*` 再 `pnpm install`                             | 踩坑记录：pnpm add 内部包后必须检查 package.json                                                                                                                      |     |
| 2026-09-29 | M5：配额窗口用日历窗（时/日/月，UTC 整点/零点/1 号）而非滚动窗——`windowStart` 纯函数实现，与 `usageSince` 聚合语义一一对应；超限判定用 `used >= limit`（含等号，limit 即"本窗最多可用"）                                              | 等号语义被 m5-usage 测试锁定（used=150/limit=150 拒绝）                                                                                                               |
| 2026-09-29 | M5：OTel JS SDK 2.x 把 `NodeSDK` 移到 `@opentelemetry/sdk-node` 包（`sdk-trace-node` 只含 trace provider）；core 只依赖 `@opentelemetry/api`（无 SDK 时全局 noop，测试零成本），SDK 注册集中在 `packages/otel`，app 按 env 门控       | 埋点（api）与导出（sdk）分离，符合 contracts 端口精神                                                                                                                 |
| 2026-09-29 | M5：K8s 队列深度（0→N）伸缩 HPA v2 做不到（无队列指标），chart 用 CPU HPA 1–50 + values 注释指向 KEDA ScaledObject；gVisor 以 `runtimeClassName` 值注入 worker pod，Firecracker 预留同一路径                                          | design §16 worker 0–50 的落地折法，checklist 有操作步骤                                                                                                               |

## Blockers

_None._

## Browser research implementation (2026-10-09)

Implemented the typed adapter, bounded argv capture, immutable hashed observations, focused saved reading/search, exact delivery receipts, cumulative successful-delivery limits, ordered failure skipping and research block references. Server/worker composition enables live reading through `TrustedCdpBrowserAccess` when BROWSER_CDP_ENDPOINT is configured (existing Chrome 9222 on this machine); otherwise saved reads only. Owner validation, actual target ID replay and endpoint discovery checks preserve the user browser. Legacy Bash remains available with its existing limitations; trusted CDP makes no network/cookie isolation guarantee. Managed Chrome stays a deployment-guide TODO.

Completed scoped targets, checked interactions/coordinates, readiness, cropped PNG budgets, multimodal replay, authenticated visual evidence UI, Readability fixture comparison and a repeated 24-run controlled model comparison. Reading citation-note rejections decreased, but input tokens increased and final quoting/caveat quality still failed rollout targets; see `browser-research-evaluation-results.md`. Remaining deployment work: enforced network/profile/privacy boundaries, global shared-browser input/takeover coordination, closing alternate routes before strict guarantees, and automated orphan GC. Managed Chrome remains a deployment TODO. See [browser-research-improvement-plan.md](./browser-research-improvement-plan.md) for the explicit implementation boundary.

### Browser viewer responsiveness and native drag (2026-10-26)

- [x] Private capture reduces the normal browser command count from ten to six, preserving before/after ownership, document, focus and surface fences. Human clicks bypass automation cursor animation through a private pinned MCP extension; native drag moves supply the left-button field and held-button mask.
- [x] Viewer refresh waits account for capture duration; bounded adjacent wheel events coalesce and normalize line/page units. Expanded layout, control badge, local drag feedback and collapsible text composition preserve drafts and cancel gestures on resizing.
- [x] Real isolated-profile Chrome fixture verifies trusted HTML drop events, native slider dragging, human typing/clicking, PNG privacy checks and evidence replay. Deterministic UI coverage includes wheel bursts and expansion during dragging.
- [x] Local development rollout: drained `local-kvm-01` through the maintenance release wrapper, preserved both prior image sets and all user data disks, built/verified a new immutable rootfs with the patched executable, passed two disposable guest generations, installed it and woke a fresh owner generation. The authenticated BFF → Browser Runtime → Node Agent → guest check passed trusted HTML drop, native slider (96/100), click and double-click. Five frame requests took 157–186ms (179ms median); click requests including capture took 225–234ms. These local observations do not establish production latency or isolation guarantees.

Verification for this change: 1,012 relevant tests passed (13 skipped); the pinned release-binary Chrome suite passed all six opt-in tests; lint, typecheck and production Web build passed. Desktop and 390px mobile viewer fixtures were checked with agent-browser. The temporary fixture and verification session were closed; rollback image sets remain preserved on the host.

### Browser navigation, tabs and precise viewer input (2026-10-26)

- [x] Added fenced human Back / Forward / Reload and create / activate / close tab actions. Live managed inspection accepts multiple owned tabs; stale document/tab targets remain rejected. Private tab titles/URLs travel only to the controlling view, with tests excluding them from other views and durable journals. Empty managed tabs support preview/handoff; browser history boundaries are harmless no-ops.
- [x] Added Fit and 50–400% local viewer magnification, Ctrl/Command-wheel and keyboard zoom, and a separate local pan mode. Coordinate mapping follows the enlarged image, with displayed-pixel drag detection for small remote movements. Zoom, local scrolling, window blur and resize cancel remote gestures while retaining input nodes/drafts.
- [x] Validation: 106 relevant deterministic tests and all seven opt-in patched-binary Chrome tests passed; repository lint/typecheck and production Web build passed (existing bundle-size warning). Agent-browser checked desktop and 390px mobile layouts, actual pointer drag dispatch, local panning without remote input, and tab creation/address updates. Temporary fixtures and the verification browser were removed/closed.
- [ ] Roll out matching Web/server/worker/Browser Runtime readers/adapter and verify the authenticated deployed owner route. These changes reuse the existing pinned MCP binary with both patches; no additional Rust or guest image changes are required. Continuous desktop capture/input and removal of Zendriver are separate, unimplemented work.

### Browser viewer start / takeover recovery (2026-10-26)

- [x] Interaction exceptions report a service failure instead of fabricating an inactive browser while a human lease still exists. Start / Take control waits for a successful state response after connection loss. State recovery never repeats takeover/input; unavailable pictures clear stale input targets and back off reads for five seconds. Explicit restart and fresh start remain available.
- [x] Deterministic regressions cover failed capture during takeover/view/return, durable-state read failure, applied input receipts after capture failure, read backoff, preserved drafts and explicit restart. Agent-browser verified the failure → restart → start flow in a temporary UI fixture.
- [x] Verification: 184 relevant tests passed (3 opt-in tests skipped); lint, repository typecheck and formatting checks passed. The temporary fixture and verification browser were removed/closed.
- [x] Follow-up: reopening Browser rechecks interactive support after a prior HTTP 501 instead of retaining read-only fallback for the component lifetime. The UI regression verifies fallback → close → reopen → interactive state, without automatic takeover.
- [x] Local Browser Runtime is running with the fix; the authenticated owner BFF route was verified during the host-reboot recovery below. Reload the updated Web to apply its reopening behavior. No migration, Rust binary or guest image change is required for this viewer fix.

### Development host-reboot browser recovery (2026-10-26)

- [x] Traced the live authenticated browser-start 503 to a quarantined VM: a transient proxy startup failure left its dependent DNS service stopped, and the host reboot removed the environment's ephemeral namespace/TAP while persistent volume metadata survived.
- [x] Added an explicit maintenance-gated network recovery script. It requires protected existing metadata/data, refuses active or unconfirmed VMMs and existing/partial network devices, archives network metadata, and invokes the installed egress helper. It preserves the user disk, runtime UID/GID and immutable images; fresh provisioning is not used for recovery.
- [x] Restored the existing DNS service; confirmed the VMM stopped through Node Agent; invalidated the one stale owner browser binding under browser/lifecycle locks after confirmed shutdown; repaired networking through the drain/release gate; woke a fresh guest generation. The authenticated BFF accepted takeover and three 1920×1080 PNG frames (176–245ms for those frame requests), then confirmed pause. Private pixels were not included in diagnostics.
- [x] Verification: 31 deterministic recovery, Node Agent, firewall and release-wrapper tests passed; lint, Node Agent typecheck, formatting and Bash syntax checks passed.
- [x] Automatic host-reboot recovery was delivered on 2026-10-29 (see the next section); this explicit script remains as a maintenance-gated operator repair for ambiguous failures.

### Automatic host-reboot recovery (2026-10-29)

- [x] The VM launcher reconstructs a missing or stale ephemeral namespace/TAP at start (host mount namespace): it requires provisioned host storage, the existing data disk and valid runtime UID/GID, takes the provisioning lock, archives prior network metadata and recreates only the namespace/TAP, then invokes the idempotent egress helper. User disks, runtime identity and immutable images are never touched. The sandboxed egress unit defers reconstruction to the launcher because bind mounts do not propagate out of its isolated mount namespace (verified: a bind mount created there leaves a stale namespace file that fails setns with EINVAL); invoked directly, the helper reconstructs with the same guards for every provisioned storage mode.
- [x] The Node Agent reconciles environments assigned to its node at startup: each non-stopped/non-quarantined record is probed through the systemd unit state and transitioned to the confirmed state, so a VM lost to a host reboot lands on `stopped` and the next tool call wakes a fresh generation; unresponsive runtimes fail closed into `quarantined`. The guest router performs the same one-shot reconciliation with the owning node after a transport failure and still never retries the uncertain operation.
- [x] Verification: 9 egress-reconstruction fixture tests, 4 VM-launcher recovery tests, 6 Node Agent reconciliation tests and 2 new guest-router self-healing tests passed alongside the existing node-agent suite (71 tests); repository typecheck passed. The live host validated the full chain: suspend → delete namespace → stale `running` record → Node Agent restart reconciled to `stopped` → wake reconstructed networking and booted a fresh generation.
- [ ] Production recovery still requires the checklist gates: upstream proxy/DNS dependency recovery, storage-encryption attestation and deployed-isolation validation. Automatic reconstruction restores networking and durable state only.

### Shared personal browser across chats (2026-10-26)

- [x] Main, side chats and personal Work resolve through authenticated metadata to the same user's Main browser anchor. One process/profile, PG resource/control lock and controller lease serve all callers. Side closure leaves the browser running; no second Chrome contends for the user's profile.
- [x] Source permissions, command journals and evidence remain per originating chat/call. Shared input reservations retain their original source, reject cross-source replay and recheck source access after reservation before effects. Human return retains separate bounded observation receipts for each originating chat; another chat's fresh read does not authorize prior targets.
- [x] Validation: 138 relevant deterministic tests passed (3 opt-in tests skipped); the selected real-Chrome fixture passed shared-connection/source-evidence separation and denied cross-chat saved reads. Repository typecheck, lint and formatting passed. The live authenticated owner route verified Main/two-side views, same generation/tab IDs, control handoff and one active browser instance. A final check using the actual ACP frontend client started the browser from a side chat and retrieved matching Main/other-side frames. One stale watcher-reload binding was recovered only after confirming the prior supervisor and guest browser processes had exited; the VM was not restarted.
- [ ] Production shared-browser rollout still requires matching record readers/writer and deployed authorization/revocation coverage. This control-plane change requires no guest image, Rust binary or database migration; automatic host-reboot recovery was delivered separately on 2026-10-29.

### Return browser control when closing the viewer (2026-10-26)

- [x] Close button, outside click and Escape use the existing fenced release request before dismissing a controlling view. Pending takeover/input finishes first; queued input and gestures are discarded. Closing after this view paused control also returns it; viewing alone does not change control, and unknown input outcomes retain quarantine. Failed handoffs keep the dialog open with a reason and are not retried automatically. Hiding the browser tab continues to pause control.
- [x] Validation: 45 browser interaction/activity UI tests passed, including close paths, pending takeover/input, failed releases and quarantine. Repository lint, typecheck and formatting checks passed. This frontend change uses the existing API and requires no runtime or guest update.

### 电话播放同步字幕（2026-11-09）

- [x] 电话字幕改为由 PCM 播放开始驱动的最近三句窗口，突出当前句；保留普通聊天完整原文、查看详情和打断语义。新增播放时钟、字幕顺序/取消隔离和面板测试；物理设备同步与听感验收仍待完成。设计与需求见 [voice-conversation-design.md](voice-conversation-design.md#31-播放同步字幕2026-11-09)。

### 2026-11-09 — Markdown Persona

Implemented owner-scoped PostgreSQL TEXT Persona with atomic current/revision writes, bounded authenticated save API, idempotency and conflict checks, Markdown editor with draft preservation, direct-text personal context delivery and replay receipts. Migration 0019 preserves legacy records and migrates bounded active profiles. Team isolation and current context fences remain enforced. Automatic dialogue extraction/model-driven profile editing is not delivered.

Validation: migration 0019 generated, SQL reviewed and applied locally; 72 relevant core/database/API/jsdom tests passed. Repository lint and typecheck and the production web build passed. Browser visual inspection and service deployment/restart were not performed.

### 2026-11-09 — Personal memory automation and history

Implemented model-directed Persona read/exact-patch maintenance in both stock roots, current-user provenance, automatic-memory opt-out, idempotent source-checked transactional writes, own-write context refresh with concurrent-edit fencing and complete durable tool pairs, and private version/source history in Memory settings. Separate suppression floors preserve eligible history across additive saves while retaining correction/forget fences. Recall now segments Chinese and filters exclusions/suppression before pagination. This supersedes the manual-only limitation above. Shared team/project memory, expiry, candidate queues and real-provider semantic quality evaluation remain outside this increment.

Validation: generated/reviewed migrations 0020–0021 and applied them locally. All 135 relevant core, task-execution, PostgreSQL, authenticated API and jsdom UI tests passed; repository lint/typecheck and the production web build passed. Real-provider extraction-quality trials, browser visual inspection and service deployment/restart were not performed.

### Nightly review and date preferences — 2026-11-09

Implemented an opt-in Nightly memory review preset using existing durable scheduled Work and Updates. Requests bind the previous calendar day in the schedule timezone and use paginated date-scoped recall to generate topic-grouped digests and evidence-backed memory proposals. Persona writes from review turns are rejected; digests are excluded from recall indexing. Manual review/acceptance uses Memory settings. Automatic nightly Persona mutation remains outside this review workflow. Main stays continuous; no summary is automatically injected into context.

History timezone now persists per account (migration 0022), with browser fallback and visible storage failures. Loaded History pages support topic counts/filtering; Chinese and other returning-topic suggestions share segmented search terms. General semantic grouping/quality and real-model digest completeness remain evaluation gates, not established improvements.

Verification: the full local Vitest suite passed (168 files; 9 opt-in files skipped), with additional focused recall and Web account-preference regressions passing afterward. Repository lint, typecheck and the production Web build were checked. Migration 0022 was generated, reviewed and applied locally. No production deployment, live-model digest evaluation or managed-browser visual acceptance was performed. Existing bundle-size warnings remain.

Nightly review catch-up is now implemented through the existing startup/periodic control-worker tick. Enabled reviews process missing dates oldest-first within seven local calendar days; active work is recovered without duplication. Safe recall-only failures have three total attempts with durable 5/10-minute backoff; cancellation, unknown effects and changed source authority are not retried. Completed days stay deduplicated. Legacy first-revision schedules recover missing/skipped dates once, pause/resume does not replay paused dates, and older gaps remain visible as expired. Updates exposes attempt and retry timing. Ordinary schedules retain missed/overlap skips. Migration 0023 was generated, reviewed and applied locally; deployment requires replacing old control-worker writers with the matching version.

Catch-up verification: full `pnpm test` passed 1,562 tests (25 opt-in tests skipped); subsequent focused PG/Updates checks also passed. Repository lint/typecheck, formatting and the production Web build pass; existing bundle-size warnings remain. Restart/concurrent-worker, legacy-gap recovery, local-calendar expiry, retry backoff/caps, cancellation, effect uncertainty and permission/pause fences have deterministic regressions. No production rollout or live-model/browser acceptance was performed.

### Browser extraction coverage recovery (2026-11-13)

Typed captures and saved deliveries optionally carry bounded structural extraction metadata: empty/heading-only/text-captured, visible frame/open-shadow-root/canvas counts, inspection truncation and top-document scope. Counts expose no frame URLs or page values and never enter excluded content. Heading-only semantic captures report partial readiness; explicit text waits remain independent. Existing artifacts remain readable without metadata. The model receives replay-derived extraction recovery guidance across screenshots and saved reads; a new live text capture updates the state. Browser skill/tool guidance rejects reloads, guessed endpoints, view-source and shell HTTP as extraction workarounds. This is advisory recovery, not a new execution-policy denial or semantic completeness certificate.

Frame-aware private-content inspection/extraction, browser-authenticated asset transfer and complete Markdown export remain undelivered. Existing frame/privacy exclusions are preserved. Deterministic fixtures do not establish recovery on the reported public page or real-model behavior. Deploy matching contracts/core readers and writers; no schema migration or guest binary change is required for these metadata/instruction changes.

2026-11-13 extraction/export follow-up supersedes the preceding undelivered status for readable same-origin frames and saved Markdown export. Fixed extraction recursively reads up to 20 visible frames per document and three levels, applying embedded-document privacy checks and global artifact/block bounds. Cross-origin/inaccessible frames, shadow roots and canvas text remain unsupported. Observed image URLs and bounded already-decoded PNG pixels are retained in immutable blocks. No fetch, CORS override, driver switch or private endpoint access is added. That historical semantic-only `export_markdown(observationId)` path is superseded by the 2026-11-14 correction: `export_markdown(captureId)` first materializes rendered HTML/media, then invokes `document-normalize` in the session Sandbox; it never converts semantic observations to an export. Coverage remains unverified; unavailable pixels retain explicitly reported remote references. Deploy matching contract/core readers before writers. Public-site reproduction, cross-origin frame support and real-model behavior acceptance remain open; these local fixtures do not establish universal complete export or enforce an unconditional network-command ban.

### Visible embedded-content recovery (2026-11-13)

The semantic extractor and privacy checks now traverse bounded open shadow roots. Managed Zendriver selects visible embedded documents from adapter-owned frame metadata, checks every selected frame for protected controls, evaluates fixed extraction in an isolated context and revalidates the frame tree before returning evidence. Ambiguous duplicate frame URLs, hidden embeds, credential URLs and changed frame identity fail closed or remain unread; frame IDs never become model input targets. Scoped reads do not bypass frame privacy. Captures retain existing artifact/block bounds and saved Markdown export. Closed shadow roots and canvas-only text remain unavailable.

Real Chrome testing exposed an incomplete Zendriver event frame registry: a rendered iframe may be absent even after document load completes. The tracked `zendriver-mcp-frame-read.patch` reads Chrome's authoritative frame tree and supplies isolated frame evaluation when the event registry missed the frame. Build and deploy the matching binary with the updated TypeScript runtime. Firecracker requires a guest-rootfs rebuild and fresh generation through existing maintenance gates, preserving data/profile disks; no production runtime has been upgraded by the implementation task. The patch does not bypass CORS, disable browser security or add an HTTP transport.

Verification: backend suite passes 1,330 tests (27 opt-in tests skipped); workspace typecheck and lint pass. The patched pinned Rust executable builds successfully. The full opt-in real Chrome suite passes all 15 tests, including the reported public page: 253 blocks, 18,134 text characters, one resolved embedded frame and no capture truncation. The extractor detected zero `img` blocks on this page; this does not certify absence of other visual content. No curl or repeated navigation to that page was used by the successful reproduction. This validates browser extraction, not real-model action selection or universal website completeness. Production/guest rollout remains an operator maintenance action; current running services and VMs were not upgraded.

### 2026-11-14 — Export verification and safe workspace copying

Implemented optional export hashes/size/limitation summaries and structured converter warnings; exact-operation task checks; preservation of immutable capture checks across unrelated effects and descriptive plan changes; and a bounded exclusive new-file copy adapter using existing Sandbox argv. Skill guidance now favors receipts and targeted quality checks over repeated export/copy/count work. Deterministic regression covers capture replay/revision, publication fields, conversion warnings, copy collision/symlink behavior and policy restrictions. General resource-specific invalidation, richer invalidation diagnostics, the reported table's saved-stage diagnosis and real-model/deployed-guest acceptance remain open. No deployment or migration was performed.

Resource-specific follow-up: task checks can optionally declare normalized relative `resourcePaths`. Read-file receipts and bounded new-file copies carry adapter-owned paths. Eligibility requires matching delivered paths and ignores unrelated known copy destinations; overlapping destinations and unknown effects still invalidate current-file checks. Other adapters without path metadata remain conservative. Historical events omit the field safely.

### 2026-11-14 — Remaining export/verification repairs

Implemented shared structured rejection diagnostics, capture-bound export resource scope, actual saved-media counts, and inert HTML retention for CSS grids with block span cells. Historical-artifact reproduction matched the original conversion input hash and removed demonstrated cell concatenation. The configured running guest passed copy acceptance through authenticated routing; four fixed-model synthetic trials completed with one capture/export and zero approvals each, while redundant inspections persisted. Added reusable guest-copy checks and an opt-in source-fingerprinted model evaluator. No deployment/restart or guest-image rebuild was performed. See [the acceptance report](export-verification-acceptance-2026-11-14.md); full deployed live-browser acceptance remains open.

2026-11-14: Workspace file drawer now provides Markdown/isolated HTML/raster image/browser PDF previews, bounded original download, complete UTF-8 editing, retained captured text versions and colored comparisons. Saves reject stale versions and retain drafts on failure; dirty-editor navigation confirms discard. Local and remote Sandbox adapters share a fixed argv implementation and private durable workspace snapshot storage. Limits: 64 KiB text edits, 5 MiB originals, 100 snapshots/path; no Office conversion, linked HTML asset serving or automatic history for every tool write. No runtime deployment or live guest acceptance is implied.

2026-11-14 workspace follow-up: fixed relative artifact/evidence links to open the session workspace drawer. Replaced the 64 KiB text restriction with complete previews/edits up to 5 MiB, rendered inline Markdown HTML/SVG in an isolated scrollable iframe, and added CodeMirror with syntax, folding, search/replace and undo. Large saves use private Sandbox staging rather than argv payloads. Eight focused tests pass, including a 2.1 MB Unicode local/simulated remote round trip; a browser fixture verified the final heading and CodeMirror find/replace. The actual private session file has not been reopened through its authenticated route.

2026-11-15 workspace syntax/preview follow-up: CodeMirror's filename-based, lazy-loaded language catalog replaces the HTML/Markdown/JS/TS-only selector and adds JSON, YAML, TOML, Python, Java, Rust, Go, CSS and other catalog languages. Text/code previews use the read-only editor with search and language-supported folding; rendered Markdown/HTML and binary previews remain. Explicit Collapse all / Expand all controls are shared with editing. Prettify JSON is an undoable local draft edit, rejects invalid JSON/oversized output and retains number tokens, duplicate keys and escapes. All 299 Web tests pass; repository lint/typecheck and production Web build pass (existing large-chunk warning). A temporary browser fixture verified JSON token colors, formatting, collapse/expand and read-only JSON/YAML/TOML previews; the authenticated workspace route was exercised with a fake client in jsdom, not a live account. No deployment or guest update was performed.

2026-11-15 JSON preview follow-up: Prettify JSON is also available in read-only previews. It formats only the local display, does not call the draft change handler or save the file, and drops the display override when source content/path changes. Editing retains its undoable draft formatting.

### Operational memory and single-host scheduling — 2026-11-15

Fixed originating Persona writes being disabled when normal server/worker execution
guards were supplied; authenticated child actors remain unable to write. Added an
explicit nightly `memory` preset through the existing scheduler, source-backed
Persona tool and PostgreSQL transaction. Historical writes require current expanded
original user evidence, occurrence/call provenance, ownership/settings/revision and
removal/exclusion/suppression fences. They append one directly declared bounded
English/Chinese statement verbatim; unsupported forms, inferred preferences and
contradictions remain proposals. Review-only mode is unchanged. Both modes produce
grouped digests and exclude their derived results from conversation indexing.
Nightly recall is explicitly text-only, so unavailable historical attachment blobs
cannot break text review. Denied skills no longer discover guest catalogs. Long
prompt approval previews are bounded. Memory and Scheduled empty states distinguish
actual saved profiles, enrollment and run evidence.

Single-host deploy now includes the configured control worker, defaults the existing
scheduling gate on (explicit false remains supported), validates its separate
loopback health port, retires old scheduler writers before migration and checks
reconciliation readiness. Saved-container start/stop/restart/status include the
scheduler when enabled and fail before restart on missing configured services.
Graceful deployment stops allow 60 seconds. No schema or guest image change.

Validation: 1,765 tests passed (32 opt-in tests skipped); all 15 Node script tests,
repository lint/typecheck and production Web build passed. Isolated PostgreSQL
regressions cover source removal/exclusion/settings races, original-source history,
new-conversation delivery, review/consolidation indexing exclusion and denied skill
catalog access. Final opt-in configured-model acceptance passed consolidation,
fresh-conversation recall, correction and forgetting with a missing-media fixture.
Earlier live trials exposed repeated read-with-edit arguments and an unsupported
language inference; clearer operation feedback and the verbatim declaration guard
were added rather than treating deterministic tests as semantic proof.

Deployed the matching six-container local stack and verified control/API/Web health
and idempotent service startup. Enabled the active owner's daily 03:00
Asia/Hong_Kong consolidation. The initial text-source run completed with a grouped,
source-linked digest and explicit coverage/media limits. A valid user-declared fact
was persisted. An unsupported inferred append from that trial was removed by an
owner-locked, revision-checked transactional restoration of the preceding supported
Persona; append-only versions remain, current revision is 3, and the original recall
floor was preserved because this repaired an invalid inference rather than a user
forget. Ordinary application correction/forget fences were not relaxed. Browser QA
verified schedule availability and the three profile versions with original source
metadata; its temporary credential profile was deleted.

Topic labels in History remain lexical navigation suggestions; daily digest groups
are model-generated. This does not certify exhaustive historical coverage, calibrated
semantic clustering, universal natural-language extraction or production isolation.

### Scheduled run navigation separation

Scheduled executions are classified from durable trigger events, including existing
runs and previous retry attempts. Recent, manual Tasks and related Work lists omit
them. Scheduled now labels execution records Run history and opens their full
owned timeline, with a Scheduled run heading and Back to Run history. Discuss this
result prepares a linked Chat draft; Memory provides a scheduled activity link.
Verification covers historical classification after later events, Recent capacity,
and opening a completed execution from Run history.

Validation: 29 focused UI/store tests passed, along with repository lint and
workspace typecheck. The updated six-container stack deployed with API/control/Web
readiness. Browser QA verified a completed run opens with its Scheduled run header,
stays outside Recent, returns to Run history, and prepares a separate Chat draft
without submitting it. The temporary browser credential profile and task browser
were removed after validation.

### 2026-11-17 — Active-task Steering

Source implementation adds durable supplement admission/application, safe Loop
boundaries, atomic final completion arbitration and explicit composer controls.
Main retains its later-request queue; side Chat/Work can supplement current work.
Plan reaffirmation and source-backed context/recall retain task continuity. No
migration or guest change is required. Verification and scope are documented in
[in-flight Steering](in-flight-steering-gap-analysis.md#9-implementation-specification-and-delivered-scope).
Deployment and real-provider/worker-crash acceptance remain separate.

Steering verification: full `pnpm test` passed 1,782 tests (32 skipped), including
local PostgreSQL arbitration; lint, typecheck and production Web build passed.
An isolated composer preview verified desktop/mobile layout, supplement/queue
selection and separate Stop through agent-browser; it was removed afterward.
This does not establish deployed end-to-end or real-provider acceptance.

### Provider setup UX revision

Primary setup now asks for Provider, API key and Model, with China Kimi Code prefilled. Save and use creates and publishes the connection/deployment/default profile through existing CAS APIs; advanced routing/access remains collapsed. Six focused UI tests passed, with lint and workspace typechecks. No live key or provider request was used.

### OpenCode configuration review — revised target

Reviewed local OpenCode provider/configuration/credential sources and direct model-selection tests. Requirements §14.2, design §5.4 and the implementation plan now specify Providers + Models + Default model + optional fallback settings. Profiles and the quick-setup wrapper are superseded. This is a documentation revision; the checkout's runtime/API/session migration remains pending. Earlier verification counts apply to the old implementation, not the revised target.

### Inline connection credentials

Connection editors now accept the API key directly alongside connection metadata and submit it through Save changes. Removed separate Add/Update/Revoke key buttons and the key modal. Blank key retains an existing secret; entered keys remain ephemeral, clear after acknowledgement and survive rejected writes for correction. Completed server steps retain their acknowledged version if a subsequent write fails. Six focused UI tests, Web typecheck and repository lint passed. This UI change does not complete the pending profile-to-direct-model runtime migration.

### Direct provider/model configuration delivered

- [x] Replaced the normal profile/deployment/publication editor with connection cards containing inline credentials, multiple models per connection, a default model and optional ordered fallback settings. Removed the profile-generating quick-setup wrapper. China Kimi Code has its own preset. Model selection is searchable, grouped by provider and available beside the composer and in session settings.
- [x] Added shared DTOs and typed provider/model APIs. One server-owned `configure` transaction saves metadata, encrypted key versions, immutable active configuration and audit under current-Admin, tenant CAS and idempotency locks. Connections need no model/default to save; blank keys preserve existing secrets, rejected writes retain entered values, acknowledged keys clear. No paid test runs on Save.
- [x] Direct default/explicit model selection drives request preparation, compaction, child routing and per-attempt receipts/accounting through the existing durable recovery logic. Expert pins/limits remain role-gated. Historical profile events/revisions remain readable; after Admin conversion, old profile-bound sessions require explicit model/default selection. Legacy routing cannot be republished over activated direct settings. No SQL schema change or automatic rewrite of session events is needed.
- [x] Verification: full suite passed 1,853 tests in 189 files, with 32 opt-in tests skipped in 10 files. A transient real-LSP diagnostic timing failure passed on separate and full reruns. Final focused API/UI checks cover inline key failures/retries, blank-key retention and direct selection; PostgreSQL tests prove atomic rollback/idempotency and source fencing. Lint, workspace typechecks, formatting and production Web build passed; build reports a large-chunk warning. Agent-browser exercised a fake-key save and 390px layout (body/viewport both 390; acknowledged key cleared).
- [ ] Deploy matching readers/writers and perform real-provider/multi-worker production acceptance. No live key, application configuration, service deployment or Git state was changed by this implementation.

### Connection CRUD and endpoint diagnostics

- Replaced inline connection editing with a saved connection list and explicit Add/Edit/Delete actions. Separate Add/Edit form contains inline key, endpoint and model fields, Save connection and Cancel. Default/fallback settings stay outside with Save model settings. Delete confirms and clears model/default/fallback references; Cancel persists nothing and removes entered keys.
- Corrected the default provider policy to include MiniMax China (`api.minimax.cn`), already supported by environment configuration, alongside China Kimi Code. Added a matching MiniMax preset. Explicit policies still replace defaults; unknown origins/private-address restrictions remain enforced. Save errors identify the bounded connection name and safe origin without echoing full endpoints, query values or keys.
- Validation: 367 tests in 38 relevant frontend/core/API files passed, plus workspace typechecks, repository lint and production Web build (large-chunk warning). CRUD/key failure/cancel/delete and default-policy tests are included. Agent-browser checked separate connection rows, focused editing/saving and mobile list/modal layouts with fake keys; the mobile drawer is explicitly viewport-bounded. Final Cancel behavior was checked separately after simplifying it to discard directly.
- No application deployment, live provider request, database write or Git state change was performed. Read-only deployment inspection confirmed the running Kimi origin is allowed; the exact rejected pending connection URL was not provided, so the observed error cannot be attributed conclusively to MiniMax.

### Composer model controls (2026-11-17)

Model/reasoning controls now open from a compact button at the composer's bottom right across Main, new Chat/Work and historical conversations. Explicit Apply confirms changes; dismissing discards edits. New-chat selections are saved before the first prompt. Supported reasoning effort/budget controls retain catalog capability and role checks. Duplicate model fields were removed from Session settings. Deterministic component/first-prompt coverage and desktop/mobile fixture inspection accompany the change; deployment remains pending.

### Simplified composer reasoning (2026-11-17)

The chat model picker now contains only model selection and named reasoning effort where supported by the integration and account role, plus Apply. Numeric reasoning budgets, maximum output tokens, pinning and advanced/reset controls have been removed from this user flow. Models without effort selection keep configured reasoning defaults; no synthetic effort-to-token mapping is introduced. Apply clears legacy hidden numeric/pin overrides. Deterministic tests cover both OpenAI-compatible and Anthropic composer surfaces and legacy override cleanup. Deployment remains pending.

### Existing conversation default routing repair (2026-11-18)

Earlier environment-model usage no longer blocks an otherwise unbound conversation after direct model routing activates. It receives the same append-only default-following binding as a new chat. Explicit model/profile selections, missing-default failures and authorization checks remain intact. The composer refreshes the event sequence before Apply and requires review if model settings changed elsewhere. Regression coverage includes historical usage/replay, preserved explicit/legacy bindings, missing defaults, ordinary chat sequence changes and conflicting model selection. Validation: 373 tests across the frontend, core routing and server configuration suites passed; repository lint and typecheck passed. Redeployed the local Podman stack on 2026-11-18 after confirming zero active turns. All six services run, API/control-worker health checks pass, and server/worker source hashes match the correction. Guest VMs/data were preserved. No paid real-provider inference was run; MiniMax response acceptance remains separate.

### MiniMax invalid model ID diagnosis (2026-11-18)

The latest two reported user turns reached the configured MiniMax provider and received HTTP 400 before output. A bounded synthetic probe through the existing quota-metered Admin test mechanism confirmed an invalid model error for `anthropic/MiniMax-M3`. An audited configuration-port update corrected both MiniMax deployment IDs and matching routing references to upstream IDs, preserving credentials and historical events. The corrected default then passed the real constrained-SDK synthetic test (HTTP 200, completed response, 209 input / 3 output tokens). This is real MiniMax provider acceptance, not yet proof of completion of the user's historical task.

Direct provider saves now reject that known MiniMax prefix mismatch, without changing custom gateway IDs or rejecting historical snapshots on read. The connection editor explains upstream model names. HTTP 400 failures retain a static actionable message/status while redacting provider bodies. Deterministic regressions cover write rejection, valid MiniMax/custom IDs, redaction and fatal classification. Validation: 96 relevant tests, repository lint and typecheck pass. Deployed the matching application stack; all six services run, API/control-worker health checks pass, and deployed server/worker hashes match the validation/error changes. Active configuration revision 4 retains the corrected `MiniMax-M3` default. The latest two historical failed turns remain unchanged and were not automatically replayed.

### K3 tool schema and MiniMax Flash metadata repair (2026-11-18)

The latest K3 request failed with HTTP 400; choosing MiniMax Flash also reached K3 fallback because Flash had been saved with `tools: false`. Bounded quota-metered synthetic probes using the failed request's 17 tool schemas reproduced K3's rejection: the task/persona object unions lacked root `type: object`. No-tools probes passed and were insufficient acceptance. Both API formats rejected the old schema; no protocol change was needed. Explicitly typing the existing object-only union constraint made the full catalog pass K3, retaining branch/default semantics and runtime validation.

The registry now adds that root type for object-only unions. Exact known MiniMax M3/Flash and Kimi K3 IDs receive curated defaults when entered in their matching provider's model editor; unknown models retain conservative metadata. An audited live configuration update corrected Flash tool/reasoning capability and context metadata, and routing preparation confirmed Flash as the selected primary. No failed user turns or tool effects were replayed. Validation: 159 relevant deterministic tests, repository lint and typecheck passed. Real quota-metered full-catalog tests passed for MiniMax Flash (17 tools, 8,878 input / 3 output tokens) and K3 with corrected union roots (17 tools, 7,321 input / 33 output tokens). The fix was deployed; all six services and API/control-worker health checks pass, server/worker schema-exporter hashes match, and deployed registry exports both unions as objects. Flash is corrected in configuration revision 5. A post-deployment repeat was rejected before dispatch by the tenant's existing ten-probes-per-hour limit; the limit was preserved. No new user Chat turn had arrived at the final check, so normal post-deployment turn completion remains unconfirmed.

### Firecracker proxy tunnel ownership on resume (2026-11-19)

The guest's public DNS lookups timed out while the configured upstream HTTP proxy remained reachable from the host. NetworkManager adopted `guest-egress0` during host resume. The host then lacked both the tunnel's DNS route and the preferred guest policy route, even though the proxy unit was active. The host egress installer now marks just this interface unmanaged before starting the proxy and removes the rule when reverting to direct routing. The rule was installed locally. After reloading it and restarting the proxy, the assigned running guest resolved public names and Chrome loaded a public HTTPS page. NetworkManager reported the tunnel unmanaged, and both routes and the unreachable policy default were present. A subsequent host resume remains to be checked.

Live Google Search exposed a separate extraction bug. Its `display: contents` main landmark had no layout box, so the semantic extractor skipped the entire result subtree. The extractor now walks rendered children of these containers while preserving hidden-ancestor and privacy checks. The focused real-guest search check returned text and links after the fix. The updated extractor was applied to the running Browser Runtime container and verified by source hash and authenticated readiness. No guest image change was required. A fresh authenticated owner read returned a 1920×1080 desktop frame. The earlier unknown desktop input was not replayed. A separate immediate browser recreation test after handoff still failed with an unknown allocation outcome.

### Glass material UI (2026-11-23)

Updated the personal-assistant requirements and design §11.5 with the Liquid Glass / glassmorphism direction. Implemented shared solid/translucent material tokens, a softly tinted shell, sidebar/header/composer/call-panel blur, edge highlights, explicit green selection and composer focus. Reduced-transparency, increased-contrast and forced-colors rules restore solid materials and disable filters. Existing layout and component identities are retained.

Validation passed with 333 frontend tests across 35 files, repository lint, frontend typecheck and production build. Vite reports its large-chunk advisory. Agent-browser inspected the actual React interface with local mocked API responses at 1280×633 and 390×844, including expanded/collapsed sidebar and a retained input draft after resizing. Computed styles confirm translucent surfaces and bounded blur; mobile document width equals viewport width. Screenshots were reviewed locally. These fixtures do not establish authenticated deployment or real-device performance. Accessibility media-query emulation and unsupported-browser fallback remain manual acceptance items.

### Glass styling revision (2026-11-23)

Supersedes the first material pass above. Implemented a neutral palette shared with Ant Design, role-based 8/12/20px radius tokens, opaque attached navigation/header, a single composer surface with an aligned two-row action grid, 92% white/14px blur only on the composer, and distinct near-opaque voice-modal elevation. Removed the shell gradient and inset highlights. Compact headers expose secondary actions through a labeled expansion control, resetting on navigation while retaining the mounted controls; collapsed mobile navigation no longer reserves a gutter. Material CSS is imported after base styles. Requirements/design and the visual revision plan reflect this direction.

Validation: 334 frontend tests across 35 files, including a new action-expansion/draft-preservation/navigation regression; repository lint, frontend typecheck and production build passed. Vite retains its large-chunk advisory. Agent-browser inspected local React desktop/mobile views with mocked APIs, sidebar collapse and expanded header actions. At 360/390/768/1280/1440px widths document width matched the viewport and a typed draft survived resizing. Temporary screenshots are under `/tmp/trinity-ui-revised-*.png`. Mocked live delivery was unavailable, so these captures do not establish populated-stream visual acceptance. Real phone keyboard/safe-area behavior, composited contrast measurements, accessibility preference emulation, authenticated deployment and voice/device acceptance remain open. This revision has not been deployed.

### Soft Glass visual strategy and Login/Main redesign (2026-11-23)

Supersedes the previous neutral revision, which left Login unchanged and made Main's material effect almost invisible. The revised strategy documents the differences from Apple's layered navigation/material approach. Implemented a shared blue/lavender/mint luminous backdrop, inset 26px glass sidebar, separate 28px reading plane and composer, frosted inset header, consistent line navigation icons, pill action groups, stronger type hierarchy and a dimensional Login card with inset fields and a raised primary action. Supported material fills are 58% navigation/72% controls with bounded 28px blur and edge highlights. Transcript width now aligns with the 780px composer. Login authentication, session/ACP controls and stable composer nodes remain intact. Solid/focus/contrast and reduced-motion fallback rules are retained.

Validation: 334 frontend tests across 35 files pass after updating the New label assertion for its vector icon; repository lint and frontend typecheck pass. Production build passes with the existing large-chunk advisory. Agent-browser inspected actual local Login/Main at desktop/mobile sizes, empty and populated conversations using mocked ACP delivery, sidebar states and expanded header actions. At 360/390/768/1280/1440px, page width matched viewport width and the typed draft survived resizing. Temporary visual evidence: `/tmp/trinity-soft-login-desktop.png`, `/tmp/trinity-soft-login-mobile.png`, `/tmp/trinity-soft-main-desktop.png`, `/tmp/trinity-soft-main-mobile.png`, `/tmp/trinity-soft-conversation-desktop.png`, `/tmp/trinity-soft-conversation-mobile.png`. These are synthetic content fixtures, not production-session screenshots. Authenticated deployment, Safari/real-phone keyboard and safe-area behavior, measured composited contrast, preference/fallback rendering, attachments/approval/voice visual acceptance remain open. No deployment was performed in this revision.

### Named TTS voices (2026-11-29)

- Added account speaker choice Peach / 川川 (Chuanchuan), persisted separately from delivery style by migration 0031. Legacy preferences resolve to Peach. Calls pin both fields; HTTP and media synthesis forward `voice_name`.
- Local independent `/home/sam/ai/tts/tts_server.py` loads both operator-owned prompts and resolves voices per request without changing shared default state. Unknown/unavailable voices fail before generation. Deploy this external source and prompts to other TTS nodes before the updated application.
- Physical-device listening acceptance remains separate from deterministic routing tests and local synthesis smoke checks.
- Verification: relevant speech/account/database/phone tests pass; repository lint and typecheck pass. Migration 0031 applied to the configured local database. The independent local TTS service restarted with both named voices; both `/tts` WAV and `/tts/stream` PCM synthesis succeeded for each voice at 24 kHz. Four Python selection/RNG tests passed. Application rebuild/redeployment is still required for the running UI to expose the selector.

### Admin user management (2026-11-29)

The account menu exposes **Administration · User management** beside AI configuration. Admins can search, create, edit, reset passwords, disable and reactivate tenant accounts. Migration 0032 adds account status and a credential version for token invalidation. Account changes preserve the ID and history, and concurrent writes protect the last active Admin.

Verification passed with 74 focused tests, including browser component, server authentication and PostgreSQL store coverage. Repository lint and typecheck passed. Migration 0032 was applied to an isolated PostgreSQL instance. Live rollout remains pending.

### Tool description review (2026-11-29)

Shortened browser, task, calendar, Persona and research descriptions while retaining
operation prerequisites, evidence selectors, source provenance and approval guidance.
Using the inspected live-capability request as a baseline, description bytes fall by
4,353 (25–46% per edited tool), reducing total tool definitions from 40,997 to
36,644 bytes. These are UTF-8 sizes, not provider-token or latency measurements.
Parameter schemas and runtime validation are unchanged. Existing focused suites
pass alongside lint, typecheck and scoped formatting checks. Source-only delivery;
deployment and real-provider behavior/latency evaluation remain pending.

### Tool preferences, explicit memory defaults and request diagnostics (2026-11-29)

Implemented account tool opt-outs and per-conversation restrictions through the
existing policy gate, including authenticated storage, client methods, settings
forms and pre-dispatch/effect revalidation for parent/child loops. Migration 0033
adds owner tool preferences and changes new Persona defaults to explicit writes;
existing saved automatic-memory choices are preserved. Calendar reminders and
schedule enablement retain separate controls.

Changing control guidance is recorded in the runtime clock suffix; fixed system
text stays stable. Personal side Chat and Work support the existing opt-in stable
segments. Section sizes, model phase timings, tool execution durations and terminal
timings are durable optional fields; per-request phases/cache counts appear in
usage details. Validation passed with 1,539 broad-suite tests (24 opt-in skips), 24 isolated
PostgreSQL integration tests and subsequent targeted policy/context checks.
Repository lint, typecheck, production Web build and scoped formatting passed.
Desktop and 390px mobile settings were inspected with an isolated agent-browser
fixture. Migration 0033 was applied to the configured PostgreSQL and matching
Podman services were deployed. Health and authenticated Member tool-preference
and session-settings reads passed. Stable-segment activation and real-provider
cache/latency acceptance remain separate; CONTEXT_SEGMENTS_ENABLED stays false.

### Member reasoning and managed pricing repair (2026-11-29)

Member session model selection now includes supported reasoning effort, through
an explicit catalog capability and the ordinary settings event. Numeric budgets,
pinning and fallback overrides remain Expert-only; Viewer cannot write settings.
Runtime resolution/admission preserves this split after role changes.

Managed MiniMax exact direct endpoint/model routes with the old `unpriced`
placeholder now resolve their catalog key before planning, dispatch and probes.
China M3 and global Flash rates were checked against the official tables and added
to the fixed catalog. Explicit mappings, unknown gateways and Kimi Code subscription
pricing remain unchanged. Historical usage is never repriced.

Validation: 96 tests across accounting/catalog, routing, API and model-picker UI
passed; typecheck, lint and Web production build passed. Deployed matching local
containers. Health recovered; authenticated Member `/api/llm/models` returned 200,
`canSelectReasoning: true`, `canTune: false`, with Kimi K3 effort available.
Read-only checks using the deployed code resolved both saved China MiniMax models
to CNY rate/cost estimates. No provider inference was invoked, no live user settings
were changed, and historical usage was preserved. Kimi Code stays unpriced because
its subscription has no configured per-token monetary rate.

### TTS playback tail and development runtime capacity (2026-11-29)

- [x] Reproduced a browser output-device clock lag of about 33 ms at the PCM source
      ended event. The old manual player immediately closed the AudioContext then.
      Natural completion now drains reported device latency and checks the output
      timestamp before closing or reopening the phone microphone; explicit stop is
      still immediate. A real Chromium fixture confirmed the completion callback's
      device timestamp passed the final audible sample after the fix.
- [x] Compared both named voices through local TTS WAV and streaming endpoints:
      the comparison sentence had identical sample counts in both paths. Retained
      original TTS generation settings; these checks do not establish subjective
      pronunciation or physical-device quality.
- [x] Relevant player/speech/phone tests: 81 passed. Repository lint, Web typecheck
      and production Web build passed (existing bundle-size warning).
- [x] Expanded the local development node inventory from 4 vCPUs / 6144 MiB to
      8 vCPUs / 12288 MiB, leaving per-user 2-vCPU / 2048-MiB guests unchanged.
      Provisioned the new owner's separate data disk/network using the verified
      installed image, confirmed a fresh running generation and a successful
      authenticated owner/session-scoped guest command. Existing VMs retained
      their generations. This remains development capacity, not production isolation
      or automatic new-user provisioning.

### Guest browser authorization repair (2026-11-29)

- Traced a personal Main `web_search` denial to Browser Runtime applying the local
  Chrome admin identity gate to Firecracker owners. Guest supervision now checks
  the actual active session owner/tenant and rejects disabled accounts, Viewers,
  closed/team/legacy sessions and missing identity/workspace metadata. Local Chrome
  keeps its single-owner gate; durable active-call and cancellation checks remain.
- Relevant browser/runtime tests: 110 passed, 3 opt-in integration tests skipped.
  Repository lint and full workspace typecheck passed. Read-only replay of the
  affected call's dispatch prefix authorizes the owner; its cancelled live turn
  remains denied. No historical events or website effects were replayed.
- Applied a browser-only derivative image to the local Podman Browser Runtime;
  the previous stopped container remains available for rollback. The affected
  owner's authenticated runtime state request now passes authorization and reports
  no active browser (expected before its next live call). Other services and guest
  images were retained. A fresh live web search has not been executed.

### Zendriver MCP overflow recovery (2026-11-30)

- Oversized MCP responses now fail only the active browser call when their newline
  boundary can be drained within the hard frame ceiling; the connection remains
  available for fresh observation. An incomplete or over-ceiling frame still
  terminates the owned process. Diagnostic notification floods no longer fail the
  pending browser operation.
- Browser Runtime logs safe overflow category, operation, observed bytes, limit,
  and recovery outcome. MCP payloads, arguments and page data are not logged.
- The existing explicit rendered-document capture remains the large-document path:
  bounded chunks, privacy screening, immutable artifact and opaque capture ID.
  No implicit page archive or raw filesystem path was added.
- Zendriver MCP tests: 10 passed. Workspace typecheck, lint and formatting checks
  passed. The change is in source only; deployed Browser Runtime and guest images
  were not restarted or rebuilt.

### 2026-12-08 — Response delivery cleanup

- Removed legacy Telegram report marker parsing. Delivery is driven by typed document metadata.
- Required terminal response function calling when supported, with bounded schema recovery for providers returning prose instead. Ordinary replies use the same response contract without a document.
- Separated document source format and requested file format. Markdown conversion remains available; authored HTML/CSS/SVG is preserved as a downloadable attachment in Web and Telegram. Summary text is never prepended to HTML source.
- Verification: full suite passed 2,193 tests (94 skipped); final content-preservation changes passed 45 focused tests (one skipped). Repository typecheck, changed-file ESLint and diff whitespace checks passed. Deployment and real-provider/device acceptance remain pending for this revision.

### 2026-12-08 — Response delivery review fixes

- Terminal schemas participate in route capability negotiation; unsupported routes cannot silently discard the response contract.
- Required-tool-choice recovery drains the completed provider stream, retaining usage and the original truncation reason.
- Web and Telegram use one downloadable document renderer, distinct from rich-message rendering. Markdown images, alternative text, tables and links survive conversion; converted documents allow embedded data images and block remote resources/scripts.
- Long Telegram summaries are preserved as a separate Markdown attachment in the existing claimed document-group send. Authored HTML bytes remain unchanged.
- Validation: 2,199 tests passed (94 skipped); repository typecheck, changed-file ESLint, frozen offline dependency installation and diff whitespace checks passed. Deployment and real-provider/device acceptance remain pending.

### 2026-12-08 — Terminal response recovery and streaming

- Anthropic uses automatic provider tool choice to preserve thinking compatibility. Trinity still requires the terminal contract and recovers missing output; other adapters retain forced choice.
- Truncated terminal JSON is retained as a bounded rejected candidate. Recovery requests a complete document replacement, while truncated executable calls keep their existing recovery path.
- Terminal text streams through the existing live projection with incremental JSON-string decoding, split Unicode handling and no document-source projection. Committed responses and attachment delivery still require full validation; retries archive provisional text as progress.
- Validation: full suite passed 2,208 tests (94 skipped); final focused checks passed 41 tests. Repository typecheck, changed-file ESLint, formatting and diff whitespace checks passed. Deployment, real-provider and phone/device acceptance remain pending.

### 2026-12-08 — Provisional documents and terminal stream boundaries

- Preserved document format/source metadata when adding verification-incomplete notices, adjusting the body offset without modifying attachment source. Task status remains incomplete.
- Model preambles use the existing committed progress boundary before terminal text begins, including complete-call providers. Trailing provider prose cannot amend the terminal reply stream.
- Validation: full suite passed 2,213 tests (94 skipped); 171 focused tests passed, including document preservation, live/committed stream boundaries, Telegram delivery and the voice controller. Repository typecheck, changed-file ESLint, formatting and diff whitespace checks passed. Deployment and real-provider/device acceptance remain pending.

### 2026-12-08 — Interrupted document recovery and Unicode captions

- Retain bounded terminal document drafts when provider streams or aggregate promises fail. The Loop persists the rejected candidate before recovery and requests a complete replacement, including when the document arrives before summary text. Provisional summaries use progress boundaries rather than continuation prefixes; retry limits and effect fences remain in force.
- Telegram caption truncation preserves complete Unicode code points. Long summaries remain unchanged in their separate Markdown attachment, within the existing document-group dispatch.
- Validation: 309 focused and regression tests passed, covering provider interruption, document-first recovery, replay, Telegram captions, routing, Web and voice behavior. Repository typecheck, changed-file ESLint, formatting and diff whitespace checks passed. This revision is not deployed; real-provider/device acceptance remains pending.

### 2026-12-08 — Kimi Code terminal tool compatibility

The latest Telegram turn on `k3-256k` failed before output with HTTP 400.
A synthetic SDK request reproduced the rejection with forced tool choice;
the same request succeeded with automatic choice. Managed Kimi Code routes
(and the matching environment endpoint) now use automatic tool choice,
retaining mandatory terminal validation and existing bounded schema recovery.
Gateway regression tests pass (40 tests); live conversation recovery remains
unverified until a fresh user turn. No failed turn was replayed.

### 2026-12-08 — Messaging and permission continuity

2026-12-09 follow-up: fixed server capability-store initialization occurring before the Redis queue existed, which made permission-status reads return 503 despite successful delivery-status reads. Web now distinguishes permission-status failures from delivery-status failures. Deployed the matching local stack; focused API/UI regressions and changed-file lint passed. All six containers run. Telegram receipt was reported by the user; broader live acceptance remains open.

Implemented the [coordinated plan](improve-plan-2026-12-08.md) across contracts, PostgreSQL, server/worker/control-worker, ACP and Web:

- Personal Chat/Work share agent sending policy and exact effect approval. Telegram's sending row inherits account Tool settings; incoming-origin tool restrictions and Web admission are separate. Only audited generated defaults are migrated; explicit restrictions remain.
- More → Send to IM reviews committed text, immutable report documents and verified original uploads, then queues an idempotent direct user action without a model call. Unsupported attachment capabilities fail explicitly. Agent sends can attach an existing response document by `responsePromptId` with its source digest in approval.
- Registered denied capabilities can produce durable Keep disabled / Enable and continue cards. Authenticated decisions validate revisions, scope, owner, expiry and task fences. Task grants cannot bypass account denial. Migration 0046 adds monotonic permission revisions so disabling and restoring settings cannot revive old grants. Fresh durable continuations preserve root budgets/deadlines, context and existing artifacts; effect approval remains separate.
- Web retries retain authorized inbound reply lineage. Delivery events/status distinguish pending, provider acceptance, failed, cancelled and unknown; explicit confirmed-failure retries are idempotent. Unknown sends never repeat. Delivery-only task status follows current receipts without rewriting historical completion or manual forwarding history.
- Validation: full suite passed 2,228 tests; 121 PostgreSQL integration checks passed (43 opt-in checks skipped) on an isolated PostgreSQL 18 instance after the complete migration chain, including audit-restricted migration, forwarding/retry deduplication, Chat report sending, upload references, revocation and unknown claims. Repository typecheck, changed-file ESLint/formatting, Web production build and whitespace checks passed. Browser fixture inspection verified menu/preview, scoped continuation, provider-acceptance status and draft preservation without external I/O.

Local Podman rollout completed 2026-12-08: backed up `trinity_harness`, applied migrations 0045–0046, and deployed matching server/agent-worker/control-worker/Web images after confirming no active turns or unresolved queued prompts. All six containers run and API/control-worker health checks pass. The server exceeded its 60-second graceful-stop window and was force-stopped before its replacement became healthy. Shared blob/workspace storage and the durable prompt dispatcher are configured. Live provider/Telegram/device acceptance remains open; see the [production checklist](production-checklist.md#messaging-and-permission-continuity--2026-12-08).

### 2026-12-09 — Workspace files in Web and Telegram replies

- The terminal response commits summary text and workspace-relative artifact paths. Web opens those paths in the session's Workspace viewer, including its isolated HTML preview. Existing inline reports retain their download and forwarding behavior.
- Telegram uploads the referenced files through the same bounded Sandbox reader used by approved `send_message.artifacts`. Automatic replies require successful file receipts for the named paths and preserve the original reply claim. Manual Send to IM reviews the committed paths and uses the files at delivery.
- Validation: 2,229 tests passed in the default suite, with 121 skipped. Separately, 29 messaging tests passed on disposable PostgreSQL 18 after the full migration chain. Workspace typecheck, changed-file lint and formatting, and the Web production build passed. Local Podman deployment completed 2026-12-09. The release script rebuilt the Web/application and gateway images, applied the current migration set, and replaced all six containers. Migration reported no pending changes. API and control-worker health checks, gateway HTML response, and all container states passed. The old server exceeded its 60-second graceful-stop window and was force-stopped. Brief gateway 502 responses occurred during service replacement. No guest image or browser binary changed. Live Telegram delivery acceptance remains pending.

### 2026-12-09 — Telegram finalization incident and output repair

- Traced the latest inbound request (`01a25868-f302-7000-a944-d8048f021ea0`) to three prose-only Kimi finalization attempts, discarded null candidates and repeat research during recovery. The turn ended in generation error; Telegram accepted its failure notification. File creation was independently denied by the explicit channel tool settings, despite the conversation using `workspace-write`.
- The Loop retains actual rejected drafts, advertises only `final_response` during bounded output repair, and rejects executable calls returned during that phase. Transport retries and truncation preserve repair state. Instructions cover incomplete deliverables and `requiredTools`. Worker capability explanations retain conversation/channel provenance while enforcing the same policy intersection.
- Real configured `k3-256k` acceptance: normal request (two provider calls, including successful repair) and injected prose-draft repair (one provider call) completed with the expected `write_file` capability request. Three quota-metered synthetic provider calls used 8,311 input / 689 output tokens. No research, file writes or external messages executed; original failed history and channel settings were preserved. This proves bounded terminal repair for the tested cases, not full HTML generation or physical-device delivery.
- Follow-on file-workflow blocker: generated Telegram policy now retains internal `task` plan/evidence bookkeeping. Optional file tools and explicit conversation denials are preserved. A deterministic owner-enabled workflow covers plan → write → read → verify → workspace artifact response.
- Validation: full default suite passed 2,234 tests (121 skipped) before the final bookkeeping correction; the final focused set passed 106 tests, including the complete file workflow. Repository typecheck, changed-file lint/formatting and whitespace checks passed. Local Podman rollout completed at 09:46 HKT: all six services run, API health/readiness and control-worker health pass, and deployed Loop/channel-policy hashes match the checkout. Final application image: `28e01f0e3e05e5a9086a218730a04c19b52beb9eaa2846d1d6e4a664f6c7afa6`. The old server required SIGKILL after its 60-second shutdown window, with transient gateway 502s during replacement. No database migration or guest binary/image change was needed. A fresh owner-authorized HTML/Telegram journey remains an acceptance gate.

### 2026-12-09 — HTML artifact retry and delivery guard

- Latest retry on Telegram prompt `01a2587e-f3f4-7000-8f49-64cbf8d0862c` streamed an HTML report as ordinary model prose. No `write_file`, `read_file` or `edit_file` call occurred in that turn. The model's later `final_response` nevertheless named `banking-cybersecurity-report.html`, which made Web project a workspace link without an actual file receipt.
- Telegram's claim guard correctly refused to read/send that model-authored path: no exact-path successful file receipt existed between the prompt and final response. Both manual delivery retries repeated the guard failure; Telegram's send API was never called. The local session workspace also has no report file.
- Fix the Loop boundary: requested workspace deliverables no longer stream provisional model text into the user-visible message; output repair may regain only the task/file tools when the requested artifact is still uncreated; and `final_response.artifacts` must match a successful exact-path file operation in the current turn. Normal output-only repair still cannot repeat effects.
- The draft was ordinary streamed prose containing HTML markup, not the legacy inline-document contract or marker format. Deployed locally after confirming zero active turns and queued replies: image `9399e2ee75a5d2eadf5bb81511f99726d5a3eff76377d51fb4809b66551ed615`. All six containers, API health/readiness and control-worker health pass; deployed `agent-loop.ts` hash matches the checkout (`dd68ba187a15839e7cc4afe452d18474f1aafc587804c020c56873d301fae241`). The old server again exceeded its 60-second shutdown and was killed; brief gateway 502s recovered. A fresh owner-authorized report generation/delivery is still required to prove end-to-end behavior. No failed turn or Telegram send is replayed.

### 2026-12-09 — Durable deliverable association

- The subsequent Telegram prompt `01a25897-ad02-7000-b728-84ebbbf73f7e` successfully wrote and read `bank-cybersecurity-report.html` (16,631 bytes), then omitted `artifacts` during terminal-output repair. The provider accepted text only; no document upload was requested.
- Added typed `task.plan.artifacts` bindings and deterministic current-prompt receipt projection. Confirmed declared files populate the committed response even when terminal output omits them; existing exact-path intent declarations remain compatible. Rejected verification candidates preserve confirmed references across repair/replay. Incidental reads, intermediate files and citations do not publish deliverables.
- Missing declared files remain incomplete with a partial outcome. Reply delivery events and Web distinguish text acceptance from requested document acceptance/count. Existing Sandbox authorization, bounded reads, isolated HTML preview and durable dispatch claims remain in force.
- Validation: full default suite 2,252 passed / 122 skipped; isolated PostgreSQL 18 migration chain and Telegram integration 4 passed. Typecheck, changed-file lint/formatting and whitespace checks pass. Read-only replay of the actual failing prompt resolves `bank-cybersecurity-report.html` as a confirmed artifact. Local Podman rollout completed at 10:43 HKT with application image `186cec539be199e7d560e0eee358d6900f173ee2bf4f510c2cf6901340b06462`: all six services, API health/readiness and control-worker health pass; deployed Loop, deliverable projection and Telegram store hashes match the checkout. The old server required SIGKILL after its 60-second stop window; brief gateway 502s recovered. No database migration or guest image change was required; historical committed responses are not rewritten or resent automatically.

### 2026-12-09 — Runtime-owned task state and independent artifacts

Saved the agreed architecture and incident review in `docs/improve-2026-12-09.md`.
New execution-v3 turns project RuntimeFacts from committed requests, steering,
ordered tool results, outputs and delivery events. They expose no task tool and
require no plan/checklist bookkeeping or reserved verification lane. Recorded
legacy turns retain v2 semantics and tests explicitly exercise that replay path.
Permissions, approvals, budgets, cancellation and uncertain-effect safeguards
remain separate. Partial/clarification assessments use final_response.outcome.

New-turn artifact selection is independent of task plans. Successful file reads
(including bounded existing-file reads) cause terminal output to require explicit
artifacts selection; [] supports source-only reads. Missing selection triggers
bounded output repair. Repair permits reads, never new mutations. The runtime
fully reads selected files through the originating Sandbox and binds SHA-256
versions. Automatic Telegram replies validate bytes before sending; Web exposes
version changes in the workspace viewer. Provisional text is buffered uniformly
for v3, avoiding extension/keyword execution modes and inline file-source display.

Validation: full default suite 2,257 passed / 122 skipped; workspace typecheck,
changed-file ESLint and diff checks passed. Follow-up targeted selection/replay/
version tests: 21 passed. Real-model selection quality, live Telegram acceptance,
immutable snapshots and extending version binding to explicit latest-at-dispatch
outbox/manual sends remain separate gates. No historical response was rewritten
or report resent. Deployment status is recorded below after health verification.

Deployment verified at 11:33 HKT: application image
`0847b240b29be08145999bb66ae611d559313e67ad4e7e96ee7c0667dcf8d517`;
gateway image `41fae8d803ca7c8d37667bb2c60cd0cd32a9d234032dc6a3b72084ce9a6060fe`.
All six containers are running; API health/readiness and control-worker health
return ok. Agent-loop, RuntimeFacts and dispatch-validator hashes inside the
running workers match the tested checkout. Final full regression run: 2,257
passed, 122 skipped. No schema or guest-image changes were required. Server and
agent-worker exceeded the existing 60-second shutdown allowance and were killed
by the deployment script; pre-deploy active-turn count was zero. Brief gateway
unavailability during replacement recovered. No external report resend was made.
