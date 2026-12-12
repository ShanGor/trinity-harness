# Browser deployment

Trinity defaults to attaching to an existing user-owned Chrome over CDP. On this machine that endpoint remains port **9222**. An explicitly configured Zendriver runtime is now available as an alternative; this implementation does not switch the local configuration automatically.

## Existing CDP Chrome

Configure the same endpoint on the inline server and agent worker:

```dotenv
BROWSER_CDP_ENDPOINT=9222
# Optional: restrict authenticated browser use to this user UUID.
# If omitted, the owner is the account identified by ADMIN_EMAIL.
# BROWSER_CDP_OWNER_ID=<owner-user-uuid>
```

A bare port refers to loopback on the machine running the CLI. Containers or remote workers need an explicit reachable HTTP/WebSocket endpoint; their loopback does not refer to the Chrome host. Keep the control endpoint within the owner’s trust domain.

Install a matching `agent-browser` CLI on the executing server/worker PATH. The adapter supports the validated **0.38.x** protocol; this machine uses **0.38.2**. The npm package requires Node 24 for its installation tooling; the native CLI can execute independently of Trinity’s Node 22 runtime. Stock Docker images do not provision Chrome or the CLI: an operator-provided image layer/native installation is required for CDP capture there. Do not run `agent-browser install` as part of Trinity startup.

With the endpoint configured, the `browser` tool advertises `navigate`, `read_page`, `get_page_text`, scoped `click`/`fill`/`key`/`scroll`, `screenshot`, and saved `read_observation`/`search_observation`. Without an endpoint it advertises saved operations only. Typed operations:

- checks the authenticated owner, personal session and tenant, rejecting closed/team/other-owner sessions;
- uses a deterministic named session, explicit `--cdp` and `--pin-tab` on every command;
- validates the discovered browser WebSocket endpoint and CLI version, refusing launch/relaunch or a replacement connection;
- restores its owned CDP target ID from successful session results after restart and never returns the other tabs’ inventory;
- preserves Chrome and the user’s tabs, while saved observations remain readable without a live connection.

The M1 server without authentication is for trusted local use. Worker subagents do not inherit the parent’s browser access. Tool/session permissions still apply; a CLI executable grant does not establish a typed-tool grant.

Runtime catalogs and the bundled browser skill direct ordinary browsing through the typed `browser` operations in the current tool schema. The adapter handles CLI checks, CDP connection and extraction. Operator CLI troubleshooting is a separately loaded skill resource (`references/cli-diagnostics.md`) for explicit diagnostic requests. This instruction change leaves Bash policies unchanged and does not claim to enforce tool selection. Loaded skill snapshots refresh on the next model step when their source changes.

A fresh authenticated `workspace-write` session on 2026-10-11 verified the configured model's choice against a controlled localhost page and linked details: it loaded the bundled skill, used `browser.navigate` and `browser.click`, recorded accepted research references and completed with the correct date, access restriction and source links. Both browser calls succeeded; no direct browser Bash calls occurred. The fixture-link click received a one-time approval through the normal authenticated API. Deterministic tests also check the actual model-request schemas for live and saved-only registries. This is a routing smoke check, not a general model-quality or enforcement guarantee.

This is recorded as `securityMode: "trusted-cdp"` in observations and deliveries. It shares the existing Chrome’s accounts/cookies. It does not establish browser-network egress enforcement, private-page redaction, deployment-wide output budgets, or isolation from legacy Bash/control routes. The stronger `enforced` deployment requirements remain in design §12 and the improvement plan; the trusted adapter does not claim to satisfy them.

## Validate the existing connection

The opt-in integration check uses only a controlled localhost fixture and a dedicated pinned tab. It closes that fixture tab, preserving Chrome and unrelated tabs:

```sh
TRINITY_TEST_CDP_ENDPOINT=9222 pnpm exec vitest run packages/core/test/browser-cdp-live.test.ts
```

Normal `pnpm test` skips this check unless the endpoint is supplied. Unit tests cover missing/wrong owners, endpoints, unsupported versions, unexpected launch, malformed output, cancellation and committed target recovery without a real browser.

## TODO: enforced managed Chrome deployment

The trusted-owner Zendriver mode below is implemented. Enforced multi-tenant managed browsing remains future deployment work, and must not be used as an automatic fallback. Remaining work includes:

- provisioning Chrome and session-isolated profiles without ambient credentials;
- enforcing browser-side egress for redirects, subresources, DNS/private destinations, WebSockets, workers and control endpoints;
- blocking/quarantining downloads, keeping uploads disabled, and implementing capture privacy/redaction;
- defining authenticated takeover, lifecycle cleanup and deployment coordination;
- closing alternate model-facing browser/control/artifact routes before asserting enforced-mode guarantees;
- validating the boundary with controlled fixtures before enabling it.

## Interactions, images and retained artifacts

Actions use the [consequence-based approval strategy](approval-strategy.md). Recognized routine navigation, native expansion, search and scrolling proceed without prompts; consequential named actions require task authority or descriptive approval, and generic/coordinate/unknown actions return inspection guidance. Explicit `browser.click`, `browser.fill`, `browser.key` and `browser.scroll` restrictions remain authoritative. A broad tool/CLI grant does not bypass browser preflight, privacy or freshness. Missing approval channels deny consequential actions. Deploy matching server, worker and Browser Runtime code; fresh captures supply optional action metadata. No migration or guest/browser binary rebuild is required. Use a fresh delivered snapshot and inspect post-action output; provide optional `readiness: {text, timeoutMs}` when a visible outcome matters. Live browser races remain possible in shared owner-controlled Chrome; avoid concurrent interacting turns and user input on the same browser during critical actions. An `applied` driver acknowledgment does not establish that a website accepted or completed the task.

Screenshots are bounded to 2048×2048 and 2 MiB each. There is no cumulative screenshot count or image-byte ceiling per turn. Crop coordinates are viewport CSS pixels; returned image coordinates map through `crop` and `scale`. Suspected credential URLs and recognized sensitive forms are refused. This is conservative detection, not complete private-page redaction. Images appear in Sources / View evidence through a dedicated session-authorized endpoint; generic browser artifact downloads stay blocked. PNG bytes are carried through the model image path, never inline base64 in tool JSON.

Artifacts referenced by retained events/citations are kept. Automatic GC is disabled. Orphan cleanup must use the full retained PostgreSQL log, wait beyond the longest execution/recovery window, and remove only confirmed unreferenced keys; Redis truncation and copied fork receipts are insufficient authority.

## Model comparison

Run the separately opted-in controlled fixture comparison with the same existing Chrome and configured model (two repeats, article/documentation/table/interaction tasks, legacy → saved capture → checked interaction):

```sh
TRINITY_RUN_BROWSER_EVAL=1 TRINITY_TEST_CDP_ENDPOINT=9222 \
  node --env-file=.env node_modules/vitest/vitest.mjs run packages/core/test/browser-research-eval.test.ts
```

Results default to `/tmp/trinity-browser-evaluation.json`; override `TRINITY_BROWSER_EVAL_REPORT`. The runner records actual cumulative provider tokens, calls, bytes, latency, citation failures, answers and explicit coverage checks. It does not contact public websites or submit external account actions. Review the answers as well as metrics before rollout; synthetic fixtures do not establish current-world research quality. See [research-evaluation.md](./research-evaluation.md).

Screenshot paint readiness is bounded. A background or minimized shared Chrome may not produce animation frames: the PNG is retained as partial visual evidence, with an explicit warning that pixels may lag the DOM. Coordinate actions require a ready screenshot; reobserve after bringing Chrome into view. Native controls use a fixed checked DOM activation, which does not supply a trusted user gesture. Custom controls and coordinate input use the pointer path; do not automatically retry an unknown effect.

## Chat session storage

New Main and side Chat created by the stock client use `workspace-write` with normal approvals, matching the default Work policy. Chat creation and its recovery descriptor must never force `read-only` based on kind. Explicit per-session policies remain authoritative; an admin role does not bypass them. Existing sessions and pending creation retries retain their recorded policy to preserve idempotency and deliberate restrictions. Correct an affected existing session through the authenticated `POST /api/sessions/:sessionId/policy` endpoint with `{"policy":"workspace-write"}` before submitting a new prompt; do not bulk-upgrade stored policies or rewrite creation events.

Chat allocates `$WORKSPACE_ROOT/sessions/<user_id>/<session_uuid_v7>` automatically; Task/Work uses the selected personal/team workspace. Keep this directory on the same persistent shared workspace disk accessible to server and workers. Chat uploads retain blob storage references and writable copies under their session's `uploads/` directory. Browser evidence continues to use the existing artifact store with bounded retrieval.

Apply migration 0010 before running this version. Existing null-workspace Chat sessions acquire their immutable binding on first execution or upload through a logged transaction; no original event is rewritten. A missing binder or invalid directory prevents execution instead of falling back to the deployment root. Configured tools and permissions apply equally to Chat and Task/Work.

### Workspace revisions, scratch and shared object storage (2026-12-11)

Apply migrations `0049`–`0051` and deploy matching server, agent-worker, control-worker and Web readers before writers. The updated Firecracker guest TypeScript payload accepts the larger bounded fixed-script argv; rebuild/install it through the normal confirmed-stop/rootfs/fresh-generation gate. `deploy/firecracker/trinity-guest.service` provides a separate `/scratch` tmpfs and `SCRATCH_ROOT`/`SCRATCH_QUOTA_BYTES`; local/server/worker processes derive per-session directories below their configured scratch root. Preserve workspace/profile data disks during guest rollout.

The default local BlobStore remains **single-node**: durable revisions survive process replacement but not loss of that storage node. For portable committed state configure `S3_BUCKET`, `S3_REGION`, optional `S3_ENDPOINT`/`S3_PREFIX`, and `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` (plus optional session token) identically on server, agent-worker and control-worker. Use HTTPS outside local MinIO development, restrict network egress to the object store, and keep credentials out of guests, events, logs and frontend payloads. Helm exposes non-secret S3 settings in ConfigMap and credentials in Secret. Do not advertise replacement-VM recovery until a real shared-store materialization test passes.

`WORKSPACE_REVISION_LIMIT=20`, `WORKSPACE_QUOTA_BYTES`, `WORKSPACE_MAX_FILE_BYTES`, `WORKSPACE_MAX_ENTRIES`, `WORKSPACE_MAX_DEPTH`, `SCRATCH_QUOTA_BYTES` and `ARTIFACT_DELETED_RETENTION=7d` are platform-wide. Agent-worker or inline-server reconciliation runs independently of `SCHEDULING_ENABLED`; keep one of those execution services deployed. Drain or explicitly fail legacy active latest-at-dispatch file intents before enabling pinned writers. Then exercise real S3/MinIO, empty replacement-VM materialization, interrupted recovery, multi-session editor/restore conflicts and Telegram pinned retries as separate acceptance gates.

## Managed Zendriver (opt-in)

This mode uses the Rust `zendriver-mcp` from TurtIeSocks/zendriver-rs, pinned to **0.16.37** with its published lockfile and default optional features disabled. Trinity applies tracked patches for the private process-level `--user-data-dir` argument and native human input. The latter fixes held-button drag events and adds an optional private `immediate` mouse flag for human clicks. The model-facing Trinity tool schema remains unchanged. Build the patched executable at setup time, never during a turn:

```bash
./scripts/build-zendriver-mcp.sh /opt/zendriver
```

The script applies `apps/browser-runtime/patches/zendriver-mcp-user-data-dir.patch`, `zendriver-mcp-human-input.patch` , `zendriver-mcp-viewport-capture.patch` and `zendriver-mcp-frame-read.patch` to the pinned crate source and installs the executable under `/opt/zendriver/bin`. `deploy/docker/Dockerfile.browser-runtime` performs this build automatically. An unpatched binary rejects the runtime's `--user-data-dir` argument and fails closed. The human-input adapter requires the `immediate` flag; the viewport-capture patch fixes screenshots of tabs opened by native Chrome bookmarks using a bounded layout-metrics clip. Rebuild the executable before restarting Browser Runtime. For Firecracker, rebuild the guest rootfs with this binary, then use the [maintenance release procedure](../deploy/firecracker/README.md#draining-a-node-before-release), preserve user data disks and wake a fresh generation. Restarting the control plane alone does not update the guest executable.

The tested Chrome build is **155.0.8059.84**. Runtime startup verifies the binary version; each launch verifies the Chrome product version, native profile and requested isolation/CSP overrides. `ZENDRIVER_CHROME_VERSION` explicitly selects another administrator-validated build. Upstream reports RMCP 2.2.0 in its MCP handshake; this is checked separately from executable identity. Chrome must run with its sandbox available as a non-root user. The child environment is minimal and does not inherit CI's automatic no-sandbox switch, runtime credentials or provider keys.

Run `pnpm db:migrate` for migration 0011. The supervisor requires PostgreSQL ownership metadata and the same `WORKSPACE_ROOT`/blob storage as server and worker. Configure the same administrator-generated `BROWSER_RUNTIME_TOKEN` (at least 32 characters) in the supervisor and every server/worker. Remove any `BROWSER_CDP_ENDPOINT` assignment from the environment **and dotenv files** when selecting Zendriver:

```dotenv
BROWSER_DRIVER=zendriver
BROWSER_RUNTIME_ENDPOINT=http://127.0.0.1:3010
BROWSER_RUNTIME_TOKEN=<administrator-generated-random-secret>
BROWSER_PROFILE_DIR=/opt/local/browser-data
ZENDRIVER_BINARY=/opt/zendriver/bin/zendriver-mcp
ZENDRIVER_CHROME_VERSION=155.0.8059.84
```

`BROWSER_PROFILE_DIR` is required by the supervisor and must point to operator-provisioned persistent encrypted storage, writable by the browser-runtime service UID/GID. Mount it only into the browser-runtime process/container. Trinity creates private directories at `<root>/<tenant-id>/<user-id>`; Chrome stores its `Default` profile inside each directory. Profile paths come from authenticated session metadata and are never model arguments or event data. Directory permissions are set to `0700` and lock files to `0600`.

With `EXECUTION_DRIVER=firecracker`, `SANDBOX_PROXY_URL` selects the host-provided HTTP proxy for the whole guest. The host egress installer reads the deployment `.env` (or `--env-file`) and installs the guest-only adapter and DNS relay; empty/unset selects direct host routing. No URL or proxy credentials enter the guest. The control plane and host default route stay unchanged. Use the maintenance release wrapper for host changes and validate a fresh assigned guest afterward; see the [host guide](../deploy/firecracker/README.md#whole-guest-egress-with-sandbox_proxy_url).

Start the separate supervisor with `pnpm start:browser-runtime` (or `pnpm dev:browser-runtime` for development), then run server/worker normally. `DATABASE_URL`, `WORKSPACE_ROOT` and the configured owner's `ADMIN_EMAIL` or `BROWSER_CDP_OWNER_ID` must agree across processes. Only that owner's personal sessions can use this trusted local process mode, for both Chat and Work. Team/other-owner/closed sessions are denied. Worker subagents remain saved-only.

Startup failures report the failing phase and safe configuration guidance without raw error details or credentials. `EADDRINUSE` means the configured port is occupied, including by an existing `trinity-browser-runtime` Podman container. Reuse that runtime, or stop it before starting the development process. To run a separate development instance, set `BROWSER_RUNTIME_PORT` to a free port and use the matching `BROWSER_RUNTIME_ENDPOINT` in its server/worker processes.

The supervisor binds loopback by default on port 3010 and authenticates every request. A remote `BROWSER_RUNTIME_ENDPOINT` must use HTTPS; expose the supervisor only through an operator-provided authenticated TLS proxy/network policy, never directly on the public internet. No arbitrary upstream MCP endpoint is accepted. `BROWSER_RUNTIME_MAX_SESSIONS` defaults to 4 shared browser instances and `BROWSER_RUNTIME_IDLE_MS` to 300000. Exhausted capacity refuses new allocations. Restarting workers keeps the surviving supervisor/browser; idle expiry, Main closure and normal supervisor shutdown stop owned processes while retaining durable user profiles. Main, side chats and personal Work resolve to the same user's Main browser anchor and reuse one Chrome process/profile; closing a side chat leaves it running. All views share a single controller lease, while model command journals and evidence stay in their originating sessions. The current managed mode remains restricted to the configured owner's personal sessions and does not provide hostile-tenant isolation.

`deploy/docker/Dockerfile.browser-runtime` is an opt-in build recipe: supply an HTTPS `CHROME_DEB_URL` and its independently verified `CHROME_DEB_SHA256` as build arguments. It compiles the pinned Rust binary and verifies the supplied Chrome version. This recipe requires compatible amd64 Chrome packaging and a deployment that permits Chrome's sandbox. The stock Helm chart does not provision managed-browser isolation, TLS proxying or this workload; those remain deployment gates. Use a private container network/sidecar proxy or trusted host topology and a writable shared workspace. Do not call this `enforced` mode: LocalSandbox and separate profiles do not provide hostile-tenant isolation or a network firewall. Existing Bash routes remain subject to their existing policies.

### Interactive browser frames and human control

Apply migration `0016_great_gressill.sql` before deploying the matching browser-runtime, server, worker and Web. In **Browser → Open browser**, choose **Start browser** or **Take control**, click the picture and type, drag or scroll; use the address field to navigate. **Return control to agent** explicitly resumes model browser access after a fresh observation. Closing/hiding the view or losing the controller lease pauses control. **Restart browser** disposes the owned browser without deleting its durable profile.

The owner-only BFF `POST /api/sessions/:id/browser-interaction` forwards validated structured commands to the private runtime `/interaction`. Generation, epoch, request UUID, sequence and a recent frame fence each input. Request reservations persist before dispatch; unknown outcomes are never automatically replayed. Pixels and typed values are excluded from ACP/model history; control/effect metadata invalidates current browser evidence. Viewer cancellation discards admitted screenshot responses without killing Chrome. Sensitive frames require explicit control and are delivered only to that view. Legacy CDP remains read-only. This covers the managed browser adapter, with the existing `trusted-managed` limitations; full OS desktop control and enforced coordination with arbitrary guest processes remain pending. See [runtime behavior](runtime-implementation.md#managed-browser-交互部署与行为).

### Recovery and uncertain outcomes

The runtime holds a PostgreSQL session lock through the complete operation, evidence capture and command-journal outcome write. Request identity includes the originating tool call and normalized arguments. Duplicate completed commands return the recorded result; a durable dispatch without an outcome returns an unknown effect and is never resent. HTTP timeout/cancellation does not assert that website effects were undone. The supervisor stops its owned process group before releasing local control and invalidates old target generations. Saved observations remain readable offline and retain their original capture time.

After a **graceful** stop, the next call can allocate a new generation and reuse the same durable profile. After a **crash**, an active row owned by an old supervisor blocks automatic takeover: first stop the old runtime container/process group and confirm its Chrome descendants cannot continue. Only then may an administrator invalidate the matching `browser_runtimes` row (`status='invalid'`, scoped to its session ID and old owner ID) and remove the corresponding stale `<BROWSER_PROFILE_DIR>/.locks/<tenant-id>-<user-id>.lock`. Keep the user's profile directory, `browser_commands` and evidence intact. Delete the profile directory only after stopping its browser and when intentionally revoking that user's stored login state. This explicit recovery requirement prevents a second browser from acting alongside an unconfirmed old process; it is not automatic process reclamation.

The real browser compatibility check contacts only a local fixture:

```bash
ZENDRIVER_INTEGRATION=1 ZENDRIVER_BINARY=/absolute/path/to/zendriver-mcp pnpm exec vitest run packages/core/test/zendriver-integration.test.ts
```

It checks Unicode evidence, input replacement, key/click behavior, PNG capture, successful receipts and offline screenshot replay. Ordinary deterministic tests fake MCP/runtime peers. Public-site bot-defense improvements have not been measured; compare user-identified failing sites separately before changing the default driver.

## Server readiness

Helm routes traffic only after `GET /api/ready` can reach the configured PostgreSQL and Redis instances. It returns HTTP 503 on probe failure and HTTP 200 on recovery. `GET /api/health` stays available for process liveness. Verify migration state, worker availability, shared workspace access, guest runtime and provider capacity through their own release checks.

## Runtime latency diagnostics

On one development machine, give each process a different Prometheus port. Restart the existing process with its port setting rather than starting a second queue consumer or binding the same API port twice. For example, run these in separate terminals in place of the usual server/worker commands:

```bash
OTEL_PROMETHEUS_PORT=9464 pnpm dev:server
OTEL_PROMETHEUS_PORT=9465 pnpm dev:worker
```

For managed browsing, restart the existing Browser Runtime with `OTEL_PROMETHEUS_PORT=9466 pnpm dev:browser-runtime` to capture that process's guest RPCs as well. Keep metrics endpoints on an operator-controlled network. Prometheus exporters bind a listening port; do not expose it through public ingress. Production deployments can instead use the existing `OTEL_EXPORTER_OTLP_ENDPOINT` collector setting.

Prometheus-only mode disables the SDK's implicit localhost trace exporter, so it needs no collector. An explicit OTLP endpoint uses HTTP/protobuf (`/v1/traces` and `/v1/metrics`, normally port 4318).

After a representative request, inspect worker metrics:

```bash
curl --fail --silent http://127.0.0.1:9465/metrics | rg 'trinity_(llm_latency_ms|guest_rpc_duration_ms)_(sum|count)'
```

Compare counter differences across that request (sum difference divided by count difference gives the mean per phase). Metrics are cumulative per process, and a multi-step turn may contain several model calls and many RPCs. Do not add first-output/text times to full model duration: these are overlapping measurements. Exporters expose histograms for aggregate distributions; use OTLP traces when individual calls matter.

- Model `preparation` measures the dispatch guards, budget reservation and context receipt persistence before provider dispatch. `first_output` includes reasoning/text/tool calls; `first_text` starts at the same dispatch boundary but requires nonempty answer text. `duration` runs through stream consumption, excluding subsequent usage persistence. Purpose distinguishes assistant/subagent/compaction calls.
- Guest `metadata` measures the router's session/user lookup, `environment` measures assignment lookup and any lifecycle reconciliation/wake, and `transport` includes Node Agent checks, vsock, guest work and response decoding. `total` includes all RPC phases and validation. Operation labels distinguish actual file/exec/browser allocation from subprocess transport reads/writes.
- A `processRead` with no new output intentionally long polls for up to 25 seconds; it runs concurrently with process writes and is not a browser-command latency measurement.
- The existing tool and step spans include broader harness work. UI lag after backend completion should be investigated through event delivery rather than inferred from model timings.

No guest image rebuild is required for the telemetry and Node Agent authorization changes described here. For the browser boundary change, deploy the control plane and Browser Runtime first so `browserOpen` no longer carries proxy settings, then rebuild the guest payload/rootfs to remove guest-side proxy configuration and start a fresh guest generation. Restart server, worker and Browser Runtime to load updated dependencies, and run `sudo systemctl restart trinity-node-agent.service` for the host authorization optimization. Restarting the Node Agent does not require restarting a healthy VM. Redis publication and PG-backed gap repair are applied without clearing either store. A lost final publication still requires a later event or reconnect; this is not a transactional outbox.

The subsequent typed guest-file-error change additionally requires a rebuilt guest payload/rootfs and a fresh VM generation. Upgrade the control plane first; old guests remain compatible but keep returning generic errors. Follow the [development guest maintenance instructions](../deploy/firecracker/README.md#development-guest-with-actual-tools-and-zendriver); preserve per-user volumes and do not overwrite an image used by a running VMM. Explicitly denied tools are now omitted from model schemas, while tools requiring approval remain listed. Tool visibility never bypasses execution authorization.

## General action controls

Server and worker now use general action-economy/continuation instructions, a safe current-run policy snapshot and replayable strategy warnings for repeated tool failures or unchanged reads. Stock v2 verification checks for a committed minimal task plan before mutations/unknown-effect calls, including small edits, so a missing final-verification prerequisite is reported before changes run. Routine reads/direct answers need no plan. Existing permission and guest boundaries remain enforced; no physical-host diagnostics are exposed to personal agents.

`TASK_MAX_TOOL_CALLS` optionally sets a shared per-task tool-call ceiling, including parent, children, control calls and attempted rejected waves. Configure the same value in server and worker; Helm exposes `config.taskMaxToolCalls` (default null). Omission remains unlimited. The task captures the setting at creation; changes do not raise previously recorded limits. A complete wave that cannot fit is rejected before approvals/execution, and conservative reservations survive crashes. The next model step concludes without tools if other model budgets permit it. This bounds calls, not semantic quality or the duration of an individual tool. Existing deadlines, quotas, cancellation and per-call timeouts remain separate.

Deploy matching updated event readers/server/worker and rebuild the production web bundle before enabling the new `task/tool_reservation` event writer. These are control-plane changes: no guest image rebuild, Node Agent restart or VM restart is required. Existing development watch processes reload changed sources; production processes need their normal deployment/restart. See [the execution design](intent-execution-design.md#general-action-selection-and-shared-tool-allowance-2026-10-25) and [evaluation procedure](intent-evaluation.md).

## Single-host Podman deployment

### Command guide

Run these commands as the same unprivileged user that deployed the containers.
The scripts find the checkout from their own location; examples assume the
repository root. Use `./scripts/podman-services.sh --help` for usage.

| Task                                             | Command                                    | Behavior                                                                   |
| ------------------------------------------------ | ------------------------------------------ | -------------------------------------------------------------------------- |
| Initial deployment or updated code/configuration | `./scripts/deploy-podman.sh`               | Build images, apply migrations and replace all configured containers       |
| Start an existing deployment                     | `./scripts/podman-services.sh start`       | Start saved containers and check runtime/API/web readiness                 |
| Stop application services                        | `./scripts/podman-services.sh stop`        | Stop containers in reverse dependency order, retaining them and their data |
| Restart application services                     | `./scripts/podman-services.sh restart`     | Stop, then start the same containers with readiness checks                 |
| Inspect container state                          | `./scripts/podman-services.sh status`      | Show each container; exit nonzero if any is missing or not running         |
| Read service logs                                | `podman logs --tail 100 -f trinity-server` | Follow logs; substitute any container name below                           |

`deploy-podman.sh` remains the full build-and-deploy command. There was no
stack-wide service lifecycle script before `podman-services.sh`; the package
`dev:*`/`start:*` commands launch individual processes rather than manage this
Podman deployment. Firecracker build/install/release/recovery scripts manage the
host or guest lifecycle separately; they are not application restart commands.

Service-only commands do not build images, run migrations, pull images or replace
containers. Start is safe for already-running containers. Start/restart require
all configured containers to exist and validate saved configuration before proceeding;
if one is missing, use the full deployment command. Stop tolerates missing or
already-stopped containers. It allows 60 seconds per container for graceful
shutdown before Podman's forced stop. Stop/restart interrupt active application
work and connections; schedule them when that interruption is acceptable.
Readiness failure exits nonzero and leaves the current containers available for
status/log diagnosis; it does not attempt rollback.

Start/restart read the environment saved in `trinity-server`, and the gateway's
saved web-port label, without loading the checkout's current `.env`. Changes to
`.env`, ports, workspace mounts or application code require full deployment.
For older containers created before the web-port label was added, the default is
8080; supply the original custom port, for example
`WEB_PORT=8181 ./scripts/podman-services.sh start`. This override changes the
readiness check only, not the gateway's listening port. Status reports process
state, not application or guest health.

These controls cover the configured application containers only. PostgreSQL and Redis
must already be running under their host supervisors. Start/restart ensure the
installed Node Agent is active using the same polkit path as deployment, but do
not restart it. Stop leaves it running. None of these service commands stop,
restart or upgrade guest VMs or host runtimes. Scheduling is enabled by default by the single-host deployment script. It starts
`trinity-control-worker` with matching server/worker configuration, on loopback
`CONTROL_WORKER_PORT` (default 3020), and requires its `/health` reconciliation
check to pass. Set the existing `SCHEDULING_ENABLED=false` explicitly to omit it.
Service-only commands use the saved server gate, require the scheduler when enabled,
start it after the agent worker and stop it before the worker. Missing configured
containers fail before restart stops anything. The full deployment stops/removes
any old scheduler before migrations and before starting matching readers; it never
runs old and new scheduling writers together. A disabled deployment also retires
an old scheduler.

### Build and deployment prerequisites

Run `./scripts/deploy-podman.sh` from this checkout. It builds the frontend,
packages this checkout's installed Linux dependencies, builds Bifrost Bridge from
`/home/sam/sources/Bifrost-Bridge`, applies PostgreSQL migrations, and starts six
rootless containers: `trinity-browser-runtime`, `trinity-server`,
`trinity-agent-worker`, `trinity-audit-consumer`, `trinity-control-worker`, and `trinity-gateway`.
Prerequisites are Podman, Node.js, pnpm with installed checkout dependencies,
Cargo, curl, systemd, host PostgreSQL/Redis, and a provisioned Firecracker node.
This single-host command requires `EXECUTION_DRIVER=firecracker` and
`BROWSER_DRIVER=zendriver`; it rejects other topologies before deployment.

The installed host `trinity-node-agent.service` owns privileged VM lifecycle.
The command leaves an active Node Agent running, starts an inactive installed
service through `pkexec /usr/bin/systemctl start trinity-node-agent.service`
(which may prompt for human authentication), and verifies authenticated routing.
It never restarts the Node Agent, upgrades its binaries or guest images, or
reprovisions guests. Initial node provisioning and host upgrades retain the
[Firecracker setup and maintenance gates](../deploy/firecracker/README.md).
A missing service or mismatched credential fails deployment. No privileged start
is needed when the installed service is already active.

The browser supervisor runs from the same application image as server/worker and
is started before them. `BROWSER_RUNTIME_ENDPOINT` and the single
`FIRECRACKER_NODES` endpoint must use distinct loopback HTTP ports. The browser
container uses the configured endpoint port and `BROWSER_RUNTIME_TOKEN`.
Authenticated invalid-request probes verify both services without executing guest
operations. A responsive browser supervisor outside Podman must be stopped through
its original supervisor before migrating to this command; port conflicts fail
readiness rather than selecting a different driver.

The script parses `.env` without executing it and passes credentials through a
temporary private environment file. This trusted single-host deployment uses host
networking and mounts the absolute `WORKSPACE_ROOT` at the same path with the
invoking user's identity. Bifrost serves the built SPA and routes `/api` and `/acp`
to the API. The gateway listens on `0.0.0.0:8080`; the API stays on loopback port 3100. Override `WEB_PORT`, `API_PORT`, `ENV_FILE`, or `BIFROST_DIR` in the invocation.
Re-running replaces the configured containers without deleting workspace or database
data. Existing development consumers are independent and may consume the same
queues; stop those through their original supervisor when retiring development.
Use `podman logs trinity-browser-runtime` (or the other container names) for
diagnostics. Container restart policies cover process exits; automatic startup
after a host reboot requires an operator-managed Podman/systemd service. This
command does not establish production isolation or TLS.

## Cache-aware Main context rollout

Stable personal Main dialogue segments are opt-in through
`CONTEXT_SEGMENTS_ENABLED=true`, set consistently on server and agent-worker
(Helm: `config.contextSegmentsEnabled: true`). The default false retains legacy
selection. Deploy all event/receipt readers before enabling writers: receipts can
now hold up to 64 dialogue exchanges plus additive segment metadata. There is no
DB migration. Existing execution locks and authenticated memory/source checks
remain mandatory. See [the implementation and evaluation plan](main-chat-context-plan.md)
and [release gates](production-checklist.md#main-context-rollout-gate-opt-in-implementation-2026-11-03).

Turning the flag off makes new prompts use legacy selection; an already committed
active prompt keeps its exact receipt until completion or invalidation. Old segment
receipts remain replayable. Roll back configuration using the compatible code;
do not downgrade to readers that reject the expanded receipts. Native cache misses
or expiry change cost/performance, never conversation correctness. Provider trials
must use recorded input/read/write/output usage and model price snapshots rather
than an assumed tenfold discount. This change does not restart services or alter
existing deployments automatically.

Main date separators require only the updated Web build; they share History's
browser-local timezone preference and do not reset context at midnight.

### Rendered-document capture pilot

Rendered capture is available automatically through the configured runtime or capture-capable live driver. There is no separate enable flag. Validate the matching guest TypeScript payload, Chrome and patched binary through the authenticated owner route. The binary must advertise `capture_protocol=rendered-document-v1` and `build_id=trinity-document-v1` in the private frame inventory; matching upstream `--version` is insufficient. The pinned build script and Browser Runtime Dockerfile include `zendriver-mcp-document.patch`. The presentation-aware application stack and desktop-enabled development guest image were deployed locally on 2026-11-14. Direct two-boot acceptance passed. Jailer acceptance failed at native prompt text input; image promotion proceeded under the user's explicit request after retaining the previous shared image and assigned data disk backup. The subsequent owner-route check ended at unknown guest process allocation and was not retried, so Twin1 SVG fidelity through the deployed route remains unverified.

The presentation extension preserves bounded computed styles and safe SVG shapes in the policy-filtered document graph. Deploy matching contracts/readers, exporters and the capture writer together in the application stack before updating guest payloads. Record acceptance evidence in [project progress](project-progress.md) and the [production checklist](production-checklist.md). Build the patched binary and guest payload, rebuild the immutable image, preserve profile/data disks and rollback images, then wake a fresh generation through the existing maintenance release gates. An older binary returns no-effect capture unavailability while ordinary navigation/semantic reads and authorized saved reads remain compatible. Never switch drivers or use a shell HTTP fallback. See [browser tool design](browser-tool-design.md) for writer reservations, retained orphan/storage bounds, media limitations and acceptance scope.

### Rendered HTML to Markdown utility

Browser `export_markdown` requires a committed rendered `captureId`, writes HTML/media/manifest files, then reads saved `content.html` through the session Sandbox and converts offline with bundled Turndown/GFM. Conversion uses a cancellable worker with input/output, memory and time limits. There is no native converter binary to install. `export_capture` saves HTML/media without conversion.

Guest preparation snapshots installed Node dependencies, including Turndown/GFM; the image builder checks JavaScript conversion, and real guest acceptance checks saved HTML reads and conversion. Capture still requires the matching guest application and patched Zendriver. Image replacement requires maintenance/confirmed VM shutdown, rollback preservation and fresh-generation owner-route acceptance.

### Personal memory and nightly consolidation

Personal facts use the source-backed `persona` tool and PostgreSQL revision history.
Normal execution guards remain active during writes; child actors cannot write.
Memory shows whether a profile has ever been saved, its last revision and source
history, and conversation receipts show actual delivered context. An empty profile
must not be presented as evidence of successful memory.

After deployment, enable **Nightly memory consolidation** in Scheduled tasks with
an owned personal Work source and account timezone (03:00 is the preset). This
explicit delegation groups each previous local day's conversations into a digest
and may append missing stable user facts when automatic memory is enabled.
Original user evidence must first be expanded using recall. Owner, source removal,
exclusion, suppression, current memory revisions, originating call and occurrence
are rechecked before transactional persistence. Existing facts are never rewritten
by historical consolidation; conflicts remain review proposals. Review-only mode
continues to prohibit Persona writes. Both modes expose results in Updates, retain
the seven-local-day catch-up window and never automatically retry runs that called
Persona. No schema migration or guest image change is required for this increment.
Enable schedules per owner; deployment does not silently enroll every account.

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

## Memory Evolution deployment

The local Podman node deployed the matching readers and enabled these mechanisms
on 2026-11-24 at the user’s request. Migration 0028 is applied with pgvector 0.8.1.
`pnpm db:migrate` fails if the extension is missing; startup never installs schemas
or falls back to a different datastore. Production and local baseline databases
remain separate from disposable evaluation databases.

Deploy matching contracts/readers, then server, agent-worker, control-worker and Web
before enabling `MEMORY_EVOLUTION_ENABLED=true` consistently in all three services.
Readers must understand `injectedFacts`, multi-source merged facts and schedule
`mergeAcceptedFacts` before writers. Older fact readers cannot enforce every merged
source, so do not run them after merged facts are written. Existing schedules do not
gain merge authority: the owner must explicitly authorize it when creating a memory
consolidation schedule. No additional SQL migration is needed for these additive JSON fields.
Helm supplies `config.memoryEvolutionEnabled` and `config.memoryEmbeddingModel` to
all services through the shared ConfigMap; rootless Podman passes the same env file.
Do not mix opposite flag values across writers. Control-worker must be deployed and
running for asynchronous embedding and scheduled consolidation; its existing
scheduling gate remains required. Its image now includes the fixed pricing catalog.

An unset `MEMORY_EMBEDDING_MODEL` leaves recall lexical. A configured `provider/model`
sends eligible historical episode text and foreground search queries to that provider.
Environment mode supports `openai/model`; database mode selects an enabled tenant
OpenAI-compatible connection by UUID (preferred) or unique exact name and an enabled
model, with tenant-scoped encrypted credentials and constrained destination policy.
Database activation never falls back to an environment key. Self-hosted endpoints
use the existing explicit provider destination policy; no additional provider path
or automatic network allowance is introduced.

Embeddings are rebuildable, model/hash-bound and asynchronously claimed with a
five-minute lease and three attempts. A published matching vector is not recomputed;
an unpersisted response can be recomputed after a crash. Unsupported/failed embedding
returns lexical recall. Variable dimensions use exact search after materialized
owner/policy filtering; the partial 1536-D HNSW index is not currently used for
ranking. Measure scale before rollout rather than assuming an index implies an ANN
latency guarantee. Provider usage is recorded with unavailable price when the fixed
catalog lacks a rate; configure prices before relying on money budgets.

The local node has `MEMORY_EVOLUTION_ENABLED=true` consistently in server,
agent-worker and control-worker. `MEMORY_EMBEDDING_MODEL` remains unset, so episode
recall is lexical; Ollama evaluation did not configure a durable provider endpoint.
Automatic fact selection is enabled for personal owners with active accepted facts.
Nightly merging remains per-schedule: only a newly created memory-consolidation
schedule with the explicit owner consent can merge equivalent accepted facts.
Existing schedules gain no authority and deployment does not enroll accounts.
The user requested this narrow local enablement while broader poisoning, owner-route
and scale gates remain open; see [evaluation evidence](memory-evaluation-results.md).
Rollback sets `MEMORY_EVOLUTION_ENABLED=false` on all three services. Existing
facts/candidates/playbooks/vectors remain dormant, baseline tools/Persona/receipts
resume and no historical event is rewritten. A turn that already read archival
memory refuses further dispatch after disabling; a new prompt uses the baseline.

When enabled, automatic fact selection is bounded lexical relevance (five facts,
eight terms, 8 KiB snapshots), not a new embedding request or semantic fact index.
Nightly `memory_merge` can retire only already accepted/recalled same-kind facts with
NFC/whitespace-equivalent wording under an explicitly delegated, current enabled
schedule. It retains every original source and historical input; any contributing
source revocation hides the derived fact. New prose, paraphrases and contradictions
still require owner-reviewed proposals. The aggregate feature flag does not add this
permission to older schedules. Persona and external-effect permissions remain unchanged.

The local configured PostgreSQL 18.6 prerequisite was resolved by human installation
of pgvector 0.8.1 and a successful `pnpm db:migrate` through 0028. The application
containers were not replaced. Local Ollama synthetic evaluation used a temporary
loopback TLS forwarder; configure a lasting HTTPS endpoint and exact operator-origin
policy before a real deployment. Do not weaken endpoint checks or copy live credentials
to a disposable evaluation database. The runner now checks database identity and
emptiness before migration, then rechecks before seeding.

### Personal Work outcomes and notifications

Apply migrations 0029 and 0030 and roll compatible Web, API, agent-worker and control-worker images together. Deploy compatible readers before new writers. Older clients reject the additional task states and nullable schedule IDs, and older event readers may reject the empty-answer recovery kind. Before enabling closed-app delivery, configure the four WEB_PUSH values documented in .env.example on the API and workers. The owner enrolls the device and explicitly opts into personal Work and scheduled task notifications in Calendar preferences. Updates retains the execution and opens its original session. A missing push configuration leaves in-app access available. Validate the device with the browser closed and with quiet hours active.

## PostgreSQL 18 and shared deployment storage

Provision PostgreSQL 18 with pgvector before applying the full migration chain.
Install the extension files on the database server even if Memory Evolution is
disabled. Migration 0028 enables `vector`. Where the application migration role
cannot create the extension, have the database administrator enable it first
in the target database. An existing PostgreSQL 16 or 17 installation needs the
operator's PostgreSQL major-version upgrade or a tested dump/restore into 18.
Application migrations run after the database upgrade.

In Kubernetes, the API and agent worker mount the same ReadWriteMany claim at
`workspace.mountPath`. The claim is enabled by default. Choose an RWX-capable
`workspace.persistence.storageClass`, or leave it null when the cluster default
supports RWX. Keep an explicit empty string for a pre-provisioned classless PV.
Preserve the existing claim/class when updating a working release. Confirm an
attachment uploaded to the API can be opened by a worker, and a worker artifact
can be downloaded through another API replica after a restart.

## Telegram account setup

Apply migrations 0040–0043 and deploy matching Web, API, agent-worker and control-worker code.
Scheduling and the existing credential encryption key ring must be configured.
Allow the API and control worker to reach `api.telegram.org` through their
deployment egress policy. If that route uses an HTTP or HTTPS CONNECT proxy, set
`TELEGRAM_HTTPS_PROXY` in the API and control worker environments. The Podman
deployment reads it from `.env`. This proxy applies only to Telegram Bot API calls.

Open the account menu and select **Integrations → Telegram**. Enter the token for a
dedicated bot created with BotFather. Open the pairing link in Telegram, press
**Start** in the private chat, then check pairing status in Trinity. Turn on
Work notifications, clarification replies, or agent messages as needed.
Agent messages still require Work approval.

After pairing, ordinary private text messages use one dedicated **Telegram**
conversation for your account. Reconnecting or changing bots keeps that history.
Keep the conversation open in the Web app to continue receiving answers.
Trinity sends the final text as a reply to the original Telegram message.
Under **Tools**, enable **Public web search** to use the configured Web
Research API, or expand **Account tool permissions** to select individual
tools for Telegram. Public search can work without live Browser access.
Account and conversation restrictions still apply, and approval requests are
handled in the Web app. The **Work delivery** section controls notifications,
clarification replies and approved agent messages from Work. Work clarification commands resume the task that asked the
question.

To disconnect, open **Telegram connection actions**, select **Disconnect
Telegram**, then confirm. This removes the pairing and stops Telegram delivery.
The conversation history stays in Trinity.

Select **Integrations → WeChat** for the admin setup status. Pairing and
permissions for WeChat still use the [operator setup](#personal-wechat-work-notification-pilot).

Optionally set `TELEGRAM_INTEGRATIONS_PUBLIC_ORIGIN` to the canonical HTTPS Web
origin for notification links. Helm uses
`controlWorker.telegramIntegrationsPublicOrigin`. Without an origin, open
Updates directly in the app. Use a bot with no webhook or other poller. Remove
any old operator enrollment for that account before pairing it in the UI.

## Telegram personal Work notification pilot

Apply migration 0036 and run the matching control worker with scheduling enabled.
The pilot mirrors recent, unread personal Work outcomes already committed to
Updates. It uses generic status text and a link to Updates that requires Trinity
authentication. The Telegram path covers manually started Work. Scheduled-run
outcomes and existing Web Push continue through their existing delivery path.

Use a dedicated bot. Have each participant explicitly opt in and start a private
chat with it. Verify ownership of both the Trinity account and the Telegram chat
through the operator enrollment process before adding the recipient. Record the
enrollment time in UTC. Configure these three values only on the control worker:

- `TELEGRAM_WORK_BOT_TOKEN` contains the bot credential.
- `TELEGRAM_WORK_TARGETS` is a JSON array of `tenantId`, `userId`, `chatId`
  (positive private-chat ID as a string), and `enrolledAt` per verified binding.
- `TELEGRAM_WORK_PUBLIC_ORIGIN` is the canonical HTTPS origin of the Web app.

The Podman deploy script scopes these settings to the control-worker container.
On Helm, reference an existing Secret with those three keys via
`controlWorker.telegramWorkSecret`. Permit the control worker to reach
`api.telegram.org` through the deployment's approved HTTPS egress. To withdraw a
binding, stop all old sender instances before changing the enrollment settings
and starting the updated control worker. Never roll old and new lists concurrently.

Notices past 24 hours, already read, superseded, or attached to inaccessible Work
are ineligible. The dispatcher honors account quiet hours. A confirmed rate-limit
response can be retried with provider timing. An interrupted send has a durable
unknown outcome and is not resent automatically. Telegram acceptance is recorded
as a provider receipt. Device display, inbound replies, enrollment UI, and a
model-callable `send_message` tool are separate acceptance or implementation steps.

For Telegram clarification replies, apply migration 0037 and set
`receiveReplies: true` on each enrolled target that opts in. Run a single
control-worker poller for the bot. Disable any Telegram webhook or other
client consuming that bot's updates before enabling polling. The owner reads
the question in Updates and sends `/reply <notice-id> <answer>`. All Telegram
bindings on the bot share a cursor. Replies only apply to the owner's current
accepted clarification notice.

## Approved private messages from Work

Apply migration 0038 before deploying matching server, agent worker and control
worker code. Set `allowAgentMessages: true` on an owner’s opted-in private
Telegram or WeChat target. In personal Work, the owner can request that the
agent send up to 1,000 characters. Set **Default agent message channel** in
Calendar preferences for accounts with multiple opted-in destinations. With
one enabled destination, automatic selection is sufficient. The approval
shows the selected channel and exact source text. Telegram renders supported
Markdown as message entities. WeChat sends text. Approval queues the message for
the control worker. Queued means the intent was saved. Provider acceptance
and device delivery are separate outcomes. An owner can approve a scheduled
follow-up message by specifying a UTC send time within 23 hours. Quiet hours can delay dispatch
and a message expires after 24 hours. Removing the opt-in and replacing the
control worker stops sending to that target.

If the owner requests approval later, the agent can prepare the private
message as a pending approval and finish the current turn. Return to the
original Work to decide it. The decision must arrive within 24 hours and
before any approved scheduled send time. The worker still checks the
destination, current policy and quiet hours at dispatch.

For optional Telegram workspace attachments, apply migration 0044 and finish
upgrading the control worker before deploying the matching server and agent
worker. Local execution needs the same workspace root mounted in the control
worker. Helm mounts it read-only. Firecracker uses the configured guest route
and can wake the owner's environment at delivery time. A requested attachment
must fit the existing workspace document read limit of 5 MiB. The tool accepts
up to four paths. Telegram must confirm the complete document group for the
delivery to count as accepted.

An immediate approved send for the same Work turn and destination takes
precedence over the automatic completion notice. If the channel confirms
failure, the completion notice may still be sent. An uncertain send suppresses
the notice to avoid a duplicate. Clarifications, failures, and separately
scheduled follow-ups keep their own delivery. Deploy compatible event and Calendar preference readers before enabling this
flow. Older readers reject the managed destination reference and the new
preference.

## Schedule a one-time Work continuation

Open Scheduled Tasks and select **Continue the selected Work once**. Choose a
finished, owned personal Work and enter the next request and local run time.
The API equivalent is `continueWork: true` with an absolute UTC `once` schedule.
The run resumes the original conversation if its committed history and
permissions still match. A newer prompt or changed permissions skips the
occurrence. Pause before the due time to revoke the schedule. Use Stop in
Work after admission. As with other ordinary schedules, a delay of more than
one minute past the due time records a missed occurrence.

## Deferred file approval in Work

Apply migration 0039 and deploy matching server, agent worker and control
worker with scheduling enabled. A bounded file overwrite or edit that requires
approval can now wait without holding a worker. Use the usual Work approval
controls within 15 minutes or before the existing task deadline. The original
turn resumes only if the policy, prompt and file evidence still match.

## Personal WeChat Work notification pilot

The control worker can deliver the same recent, unread personal Work notices to
an enrolled WeChat ClawBot private chat. It sends a short Chinese status and a
link to authenticated Updates. Deploy the matching control worker on a database
with migration 0036 applied. Enable its approved HTTPS egress to
`ilinkai.weixin.qq.com`. The adapter uses the default iLink API origin.

1. Pair a dedicated ClawBot using Tencent's supported enrollment. Verify that
   the opted-in Trinity account and WeChat private chat belong to the same
   person. Have that person send a message in the paired chat to obtain its
   context token. Use enrollment data you control and do not paste credentials
   into terminal output, model inputs or logs.
2. Set `WECHAT_WORK_PUBLIC_ORIGIN` to the canonical HTTPS origin of the Trinity
   Web app. Set `WECHAT_WORK_TARGETS` to a JSON array of at most five verified
   bindings. Populate `tenantId`, `userId` and the UTC `enrolledAt` from
   the Trinity enrollment. Populate `botId` with the raw `ilink_bot_id`,
   `botToken` with the credential from that same bot, `peerId` with the exact
   private `ilink_user_id`, and `contextToken` with the `context_token` from
   its matching inbound message. Tencent's client keeps per-account
   credentials and a context-token file under its configured state directory.
   Use the matching account entries as private enrollment input. Enter the
   three numeric components of the pairing client's iLink-compatible version
   as `channelVersion`.
3. Pass those two environment values only to the control worker. Podman scopes
   them automatically. On Helm, store them in a dedicated existing Secret and
   point `controlWorker.wechatWorkSecret` to it. Stop the old sender instances
   before replacing or revoking a binding. During a token refresh for the same
   pairing, retain the original `enrolledAt` so previously sent notices stay
   deduplicated.

iLink can acknowledge a request without returning a provider message ID. The
journal records this as acceptance with no receipt. An unknown result is not
retried. Provisioning and context-token refresh are operator-managed for this
pilot. Confirm actual phone delivery after a fresh message and after several
hours of inactivity. Test expired bindings, revocation, and worker restart
against the same private peer.

To enable inbound Work clarification for an owner who opted in, apply migration
0037 and deploy compatible server and agent worker readers before starting the
updated control worker. Set `receiveReplies: true` on that owner's existing
WeChat target. Run one polling process per bot and stop any other client polling
that bot before enabling this mode. A new clarification notice includes a
`/reply <notice-id> <answer>` instruction. The user can read the question in
Updates and send the command in the enrolled private chat within 24 hours.
Accepted replies resume the original Work through the durable prompt queue.
Remove `receiveReplies` and replace the control worker to stop polling for that
binding. The bot credential and context token stay in the control worker.

[Tencent pairing instructions](https://github.com/Tencent/openclaw-weixin/blob/main/README.zh_CN.md)
· [Tencent account storage](https://github.com/Tencent/openclaw-weixin/blob/main/src/auth/accounts.ts)
· [Tencent iLink protocol](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md)

### Messaging continuity upgrade (2026-12-08)

Migrations 0045–0046 enable the coordinated Send to IM, permission-continuation and reply-lineage paths described in design §21.14. Deploy compatible server, agent-worker, control-worker and Web together with the migration, draining incompatible readers/writers. The existing durable prompt dispatcher is required for Enable and continue. Control-worker must share the configured workspace/blob storage to deliver verified upload originals; channel credentials stay with it. Destination capability advertisements govern availability, without another feature-enable flag.

The migration changes only Telegram defaults with matching system audit provenance and no explicit policy edit. Ambiguous legacy policies stay restricted. It adds manual-source/channel provenance to the outbox and permits replacement reply receipts without a new inbound update ID. Preserve those receipts on rollback; previous event readers and the old reply primary key are incompatible after new writes. Retain data and use compatible readers or a forward fix. Follow the messaging continuity section of the production checklist for live provider/device acceptance; successful builds and process readiness alone do not establish delivery.
