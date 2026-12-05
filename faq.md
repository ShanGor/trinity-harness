# Frequently asked questions

## Do all agents share Redis? Is that a security issue?

Server and agent-worker processes configured with the same `REDIS_URL` share a Redis deployment for task queues, session event streams, live updates, approvals and coordination. This does not necessarily mean Redis Cluster mode: the current client uses a configured Redis endpoint. PostgreSQL is the authoritative event log; Redis distributes events and work.

| Component                    | Access                                                         |
| ---------------------------- | -------------------------------------------------------------- |
| API server and agent workers | Trusted backend access to shared Redis                         |
| User browser                 | Authenticated backend APIs; no direct Redis credentials        |
| Personal Firecracker guest   | No Redis/PostgreSQL credentials or direct control-plane client |

The agent loop and model calls run in the shared control plane. A personal microVM executes authorized tools through the Node Agent and private guest RPC channel. Sharing Redis does not give a guest access to other users' queues or events.

The main risk is compromise of a trusted backend service or its Redis credentials. A broadly privileged credential can expose other users' events, queue payloads or coordination state. Session key prefixes avoid collisions; they do not enforce tenant isolation. PostgreSQL authorization protects application operations but does not prevent data disclosure by a service that can read Redis directly. Redis logical database numbers are not a substitute for access controls either.

Production hardening should include private network access, TLS, separate Redis ACL credentials by service role, restricted key/channel patterns and commands compatible with each service's actual operations, and authenticated session ownership checks before delivering events or accepting approval responses. Validate queue, stream, Pub/Sub and script requirements before restricting ACLs. These are deployment requirements, not a claim that this development installation has been audited or configured with all of them.

Keep credentials out of guest images, tool environments, browser payloads and logs. Dedicated Redis deployments can provide a stronger infrastructure boundary for customers or tenant groups that require one; a separate deployment per user is generally unnecessary. The current shared deployment alone is not an enforced tenant isolation guarantee.

See [architecture](docs/design.md), [production checklist](docs/production-checklist.md) and [latency diagnostics](docs/deployment-guide.md#runtime-latency-diagnostics).

## How are workspaces assigned and protected?

Each session has a workspace path recorded in authenticated session metadata. If you select a personal folder or an authorized team workspace, Trinity binds the session to that location. If you make no selection, it creates a separate persistent folder named with the session’s UUIDv7:

```text
$WORKSPACE_ROOT/sessions/<user_id>/<session_uuid_v7>
```

This applies to Chat and Work. The automatic folder survives turns and restarts; it is not a shared personal workspace. Existing sessions keep their recorded workspace.

Session ownership and tenant checks protect personal sessions; team sessions also require current team membership. The model cannot choose an arbitrary filesystem root: tools use the workspace derived from authenticated session metadata and pass through the configured Sandbox and session policy. Read-only policies, explicit denials, approvals and sensitive-file checks still apply.

The human Workspace viewer uses the same session-bound Sandbox route. It checks access before and after a read, restricts paths to the workspace, rejects symlinks, excludes private `model-context` files, and bounds listings and text previews. Viewing a file does not add it to model context or evidence.

In Firecracker mode, the control plane routes filesystem operations to the assigned guest. The Node Agent checks session ownership, workspace containment and VM generation around guest calls. Guests receive no PostgreSQL, Redis, provider or host credentials; routing failures do not fall back to local filesystem access.

These boundaries have limits. Local Sandbox path checks are application-level controls, not proof of operating-system isolation. Development Firecracker configuration is not proof of production tenant isolation. See [architecture](docs/design.md), [runtime implementation](docs/runtime-implementation.md) and the [production checklist](docs/production-checklist.md).

## Does Chat have fewer tool permissions than Work?

Chat and Work use the same configured tools under their effective session policy. Chat and Work get separate automatic workspaces unless the user explicitly selects a folder. New Main and side Chat use `workspace-write` with normal approvals, matching the default Work policy. Account admin status does not override a session policy or grant access to the physical VM host.

An earlier stock-client bug explicitly created Chat with `read-only`, which denies Bash and asks before file writes. The correction applies to new creation operations. Existing sessions and pending retries retain their stored policy; change an affected session through authenticated `POST /api/sessions/:sessionId/policy` with `{"policy":"workspace-write"}` before the next prompt. Explicit restrictions are never automatically upgraded. See [deployment guidance](docs/deployment-guide.md#chat-session-storage).

## How does Trinity avoid unnecessary tool activity?

The general Loop instructions require actions to advance the current user objective, reuse evidence and inspect prerequisites before dependent work. Current policy snapshots supersede older assistant statements. Replayable guidance flags repeated tool failures and unchanged reads; it does not decide semantic success or automatically stop legitimate work. Stock v2 verification requires a minimal committed plan before mutations or unknown-effect calls, including small edits; ordinary reads and direct answers need none. This makes the existing final-verification prerequisite explicit before actions run. Plans do not grant execution authority. Personal execution stays inside the assigned guest VM.

Operators can optionally configure `TASK_MAX_TOOL_CALLS` on both server and worker (Helm: `config.taskMaxToolCalls`). It is shared across parent/children and persists across recovery. A tool wave that cannot fit is rejected before execution; the model then concludes with supported findings and gaps when other budgets permit. Omitted ceilings remain unlimited. Limits bound activity; representative model evaluations and human review are still needed to judge whether actions were useful. See [execution controls](docs/deployment-guide.md#general-action-controls) and [evaluation](docs/intent-evaluation.md).

## Does an idle “Connection interrupted—reconnecting…” message wake Firecracker?

No. This message reports a dropped conversation live-update SSE connection. The browser reconnects to the API server; after repeated failures it may make one bounded session-settings request to distinguish authentication or access problems. Neither request wakes a VM or starts an agent turn. They use a small amount of network and control-plane capacity, but do not consume Firecracker guest compute. A VM can be woken by the environment control action or when an authorized agent task needs a guest tool; the SSE reconnect itself does neither. See the [SSE reconnect logic](packages/client-acp/src/acp-client.ts), [session settings route](apps/server/src/server.ts) and [runtime implementation](docs/runtime-implementation.md).

The read-only browser preview is a separate case: while the user has opened the browser viewer, it periodically requests a fresh picture. This can use browser/runtime resources for a capture, but preview viewing does not start a browser or wake a VM. See [Browser Activity](apps/web/src/browser-activity.tsx) and [preview behavior](docs/runtime-implementation.md).

## Can other people use my Telegram bot to access Trinity?

People who find your bot’s username can open a Telegram chat and send it a message. Trinity accepts messages only from the private chat you paired. Other senders are ignored and cannot start a Trinity turn, use your tools, or receive replies from your conversation. Keep your bot token and pairing link private. [Telegram bot discoverability](https://core.telegram.org/bots#how-do-bots-work)

Use `/setjoingroups` in @BotFather to prevent people from adding your bot to groups. This setting leaves private messages to the bot available. [BotFather settings](https://core.telegram.org/bots/features#edit-settings)

Telegram offers an owner-only access setting for Managed Bots. Trinity’s current pairing flow uses its own private chat check. [Managed Bot access settings](https://core.telegram.org/bots/api#setmanagedbotaccesssettings) · [Trinity Telegram setup](docs/deployment-guide.md#telegram-account-setup)

## How does Trinity send messages to Telegram or WeChat?

Trinity automatically replies to an incoming Telegram message in the same
chat. If you enable Work notifications, Trinity also sends status updates
when a task finishes or needs your attention. In Personal Work, the agent can
use `send_message` to propose an additional private message. You review the
destination and text before Trinity queues it.

Enable **Agent messages** for your private destination. If more than one
channel is enabled, select **Default agent message channel** in Calendar
preferences. Telegram renders supported Markdown and WeChat receives text.

If Trinity sends an immediate approved message for a completed Work turn, it
suppresses the generic completion notice to the same destination. It also
suppresses the notice if the provider may have accepted the message and the
result is uncertain. A confirmed failure leaves the notice eligible. You can
still see the task in Updates.
