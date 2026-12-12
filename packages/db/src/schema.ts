import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  bigint,
  boolean,
  check,
  customType,
  integer,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Append-only session event log (docs/design.md §7).
 *
 * Rules (AGENTS.md §4.3):
 * - Only INSERT and SELECT are allowed on this table. A database trigger
 *   (`session_events_append_only`, see migrations) rejects UPDATE/DELETE.
 * - `(session_id, seq)` is monotonic; seq is assigned transactionally by
 *   `PgSessionStore.append` (advisory xact lock + max(seq)+1).
 * - `prev_hash` chains rows into a tamper-evident hash chain.
 */
export const sessionEvents = pgTable(
  'session_events',
  {
    sessionId: uuid('session_id').notNull(),
    seq: bigint('seq', { mode: 'bigint' }).notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    actor: text('actor').notNull().default('system'),
    prevHash: text('prev_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.seq] })],
);

export type SessionEventRow = typeof sessionEvents.$inferSelect;
export type NewSessionEventRow = typeof sessionEvents.$inferInsert;

export const assistantEnvironments = pgTable(
  'assistant_environments',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    nodeId: text('node_id').notNull(),
    generation: uuid('generation').notNull(),
    state: text('state').notNull(),
    vcpus: bigint('vcpus', { mode: 'number' }).notNull(),
    memoryMiB: bigint('memory_mib', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('assistant_environment_owner').on(t.tenantId, t.userId)],
);

export const firecrackerNodeMaintenance = pgTable('firecracker_node_maintenance', {
  nodeId: text('node_id').primaryKey(),
  state: text('state').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

export const environmentEvents = pgTable(
  'environment_events',
  {
    id: uuid('id').primaryKey(),
    environmentId: uuid('environment_id').notNull(),
    type: text('type').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('environment_events_owner').on(t.environmentId, t.createdAt)],
);

export const assistantSchedules = pgTable(
  'assistant_schedules',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    operationId: uuid('operation_id').notNull(),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    definition: jsonb('definition').notNull(),
    enabled: boolean('enabled').notNull(),
    nextFireAt: timestamp('next_fire_at', { withTimezone: true, mode: 'string' }),
    reviewCatchupInitialized: boolean('review_catchup_initialized').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [
    uniqueIndex('assistant_schedule_operation').on(t.tenantId, t.userId, t.operationId),
    index('assistant_schedule_due').on(t.enabled, t.nextFireAt),
  ],
);

export const personalCalendarItems = pgTable(
  'personal_calendar_items',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    definition: jsonb('definition').notNull(),
    status: text('status').notNull(),
    source: jsonb('source'),
    scheduleId: uuid('schedule_id'),
    nextAt: timestamp('next_at', { withTimezone: true, mode: 'string' }),
    reminderNextAt: timestamp('reminder_next_at', { withTimezone: true, mode: 'string' }),
    reminderDueAt: timestamp('reminder_due_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [
    index('personal_calendar_owner').on(t.tenantId, t.userId),
    index('personal_calendar_next').on(t.status, t.nextAt),
    index('personal_calendar_reminder_cursor').on(t.status, t.reminderDueAt),
    uniqueIndex('personal_calendar_schedule').on(t.scheduleId),
  ],
);

export const personalCalendarChanges = pgTable(
  'personal_calendar_changes',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    operationId: uuid('operation_id').notNull(),
    itemId: uuid('item_id').notNull(),
    input: jsonb('input').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [uniqueIndex('personal_calendar_operation').on(t.tenantId, t.userId, t.operationId)],
);

export const personalCalendarPreferences = pgTable(
  'personal_calendar_preferences',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    preferences: jsonb('preferences').notNull(),
    subscription: jsonb('subscription'),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId] })],
);

export const personalCalendarReminders = pgTable(
  'personal_calendar_reminders',
  {
    id: uuid('id').primaryKey(),
    itemId: uuid('item_id').notNull(),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    title: text('title').notNull(),
    eventAt: timestamp('event_at', { withTimezone: true, mode: 'string' }).notNull(),
    dueAt: timestamp('due_at', { withTimezone: true, mode: 'string' }).notNull(),
    offset: bigint('offset_minutes', { mode: 'number' }).notNull(),
    status: text('status').notNull(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true, mode: 'string' }),
    readAt: timestamp('read_at', { withTimezone: true, mode: 'string' }),
    pushStatus: text('push_status').notNull(),
    pushAttempts: bigint('push_attempts', { mode: 'number' }).notNull().default(0),
    pushAfter: timestamp('push_after', { withTimezone: true, mode: 'string' }),
  },
  (t) => [
    uniqueIndex('personal_calendar_reminder_occurrence').on(
      t.itemId,
      t.revision,
      t.eventAt,
      t.offset,
    ),
    index('personal_calendar_reminder_due').on(t.status, t.dueAt),
    index('personal_calendar_push_due').on(t.status, t.pushStatus, t.pushAfter, t.dueAt),
    index('personal_calendar_reminder_owner').on(t.tenantId, t.userId, t.eventAt),
  ],
);

export const personalWorkUpdates = pgTable(
  'personal_work_updates',
  {
    sessionId: uuid('session_id').primaryKey(),
    noticeId: uuid('notice_id').notNull().unique(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    status: text('status').notNull(),
    at: timestamp('at', { withTimezone: true, mode: 'string' }).notNull(),
    readAt: timestamp('read_at', { withTimezone: true, mode: 'string' }),
    pushAfter: timestamp('push_after', { withTimezone: true, mode: 'string' }),
    attempts: integer('attempts').notNull().default(0),
  },
  (t) => [
    index('work_updates_owner').on(t.tenantId, t.userId, t.at),
    index('work_updates_push_due').on(t.pushAfter),
  ],
);

export const scheduleOccurrences = pgTable(
  'schedule_occurrences',
  {
    id: uuid('id').primaryKey(),
    scheduleId: uuid('schedule_id').notNull(),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true, mode: 'string' }).notNull(),
    sessionId: uuid('session_id'),
    promptId: uuid('prompt_id'),
    title: text('title').notNull(),
    status: text('status').notNull(),
    reason: text('reason').notNull(),
    attempts: bigint('attempts', { mode: 'number' }).notNull().default(0),
    taskPushAfter: timestamp('task_push_after', { withTimezone: true, mode: 'string' }),
    taskPushAttempts: integer('task_push_attempts').notNull().default(0),
    retryAt: timestamp('retry_at', { withTimezone: true, mode: 'string' }),
    readAt: timestamp('read_at', { withTimezone: true, mode: 'string' }),
  },
  (t) => [
    uniqueIndex('schedule_occurrence_unique').on(t.scheduleId, t.revision, t.scheduledAt),
    index('schedule_task_push_due').on(t.taskPushAfter),
    index('schedule_inbox_owner').on(t.tenantId, t.userId, t.scheduledAt),
  ],
);

/** Managed browser authority and at-most-once dispatch journal; evidence stays in blobs/logs. */
export const browserRuntimes = pgTable('browser_runtimes', {
  sessionId: uuid('session_id').primaryKey(),
  generation: uuid('generation').notNull(),
  owner: uuid('owner').notNull(),
  status: text('status').notNull(),
});
export const browserControls = pgTable('browser_controls', {
  sessionId: uuid('session_id').primaryKey(),
  record: jsonb('record').notNull(),
});
export const browserUserInputs = pgTable(
  'browser_user_inputs',
  {
    sessionId: uuid('session_id').notNull(),
    requestId: uuid('request_id').notNull(),
    record: jsonb('record').notNull(),
    effect: text('effect'),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.requestId] })],
);
export const browserCommands = pgTable(
  'browser_commands',
  {
    sessionId: uuid('session_id').notNull(),
    callId: text('call_id').notNull(),
    requestHash: text('request_hash').notNull(),
    generation: uuid('generation').notNull(),
    result: jsonb('result'),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.callId] })],
);

/** Tenant isolation root (docs/design.md §12.4, §15). */
export const tenants = pgTable('tenants', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  /** M5: per-tenant token quota (docs/design.md §17); null ⇒ unlimited. */
  quota: jsonb('quota'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
});

/** Users are provisioned per tenant (admin API); passwords stored scrypt-hashed. */
export const users = pgTable(
  'users',
  {
    permissionRevision: bigint('permission_revision', { mode: 'number' }).notNull().default(0),
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    credentialVersion: uuid('credential_version'),
    disabled: boolean('disabled').notNull().default(false),
    speechVoiceStyle: text('speech_voice_style'),
    speechVoiceName: text('speech_voice_name').notNull().default('peach'),
    historyTimezone: text('history_timezone'),
    conversationProfile: text('conversation_profile').notNull().default('professional'),
    toolPreferences: jsonb('tool_preferences').notNull().default({ disabledTools: [] }),
    webResearchProvider: text('web_research_provider'),
    role: text('role').notNull().default('member'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('users_email_key').on(t.email),
    check(
      'users_conversation_profile_valid',
      sql`${t.conversationProfile} in ('professional', 'companion')`,
    ),
    check('users_role_valid', sql`${t.role} in ('admin', 'expert', 'member', 'viewer')`),
  ],
);

/** Session ownership/metadata; the event log lives in session_events. */
export const sessions = pgTable(
  'sessions',
  {
    permissionRevision: bigint('permission_revision', { mode: 'number' }).notNull().default(0),
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    title: text('title').notNull().default(''),
    workspaceUri: text('workspace_uri'),
    profile: text('profile'),
    workspaceMode: text('workspace_mode'),
    companionSpace: text('companion_space'),
    profileSnapshot: jsonb('profile_snapshot'),
    kind: text('kind'),
    sessionRole: text('session_role'),
    creationOperationId: uuid('creation_operation_id'),
    originSessionId: uuid('origin_session_id'),
    /**
     * Workspace scope (docs/design.md §15): 'personal' → the creator's
     * directory, 'team' → a team directory the creator is a member of.
     */
    scope: text('scope').notNull().default('personal'),
    /** Team id when scope === 'team'. */
    scopeId: uuid('scope_id'),
    /** M3: permission policy (preset name or JSON policy; default at insert). */
    policy: text('policy'),
    forkedFrom: uuid('forked_from'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true, mode: 'string' }),
  },
  (t) => [
    check(
      'sessions_kind_workspace_check',
      sql`((profile is null and ((kind is null and session_role is null and workspace_uri is not null) or (kind = 'chat' and session_role in ('main', 'side') and scope = 'personal' and scope_id is null) or (kind = 'work' and session_role = 'task' and workspace_uri is not null))) or (kind = 'chat' and profile in ('professional','companion') and session_role in ('main','side') and ((profile = 'professional' and workspace_mode in ('auto','selected') and workspace_uri is not null and companion_space is null) or (profile = 'companion' and workspace_mode = 'none' and workspace_uri is null and scope = 'personal' and scope_id is null and companion_space ~ '^[a-zA-Z0-9_-]{1,64}$' and profile_snapshot is not null)))) is true`,
    ),
    index('sessions_scope_idx').on(t.scope, t.scopeId),
    uniqueIndex('sessions_operation_key').on(t.tenantId, t.userId, t.creationOperationId),
    uniqueIndex('sessions_main_key')
      .on(t.tenantId, t.userId, sql`coalesce(${t.profile}, 'professional')`)
      .where(sql`session_role = 'main'`),
  ],
);

/**
 * Teams: tenant-scoped groups sharing one workspace directory
 * (`$WORKSPACE_ROOT/<team_id>`). A user may belong to many teams.
 */
export const teams = pgTable(
  'teams',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('teams_tenant_idx').on(t.tenantId)],
);

/** Team membership (M:N users ↔ teams). The creator joins as 'owner'. */
export const teamMembers = pgTable(
  'team_members',
  {
    teamId: uuid('team_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: text('role').notNull().default('member'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.userId] }),
    index('team_members_user_idx').on(t.userId),
  ],
);

/**
 * Audit projection written by the audit consumer (docs/design.md §13).
 * Columnar-friendly fields for SIEM-style querying; hot table, no triggers.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').notNull(),
    tenantId: uuid('tenant_id').notNull(),
    userId: text('user_id').notNull(),
    sessionId: uuid('session_id'),
    action: text('action').notNull(),
    target: text('target'),
    result: text('result').notNull(),
    detail: jsonb('detail'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    index('audit_log_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('audit_log_session_idx').on(t.sessionId),
  ],
);

/**
 * Approval trail (docs/design.md §12.2, §15 `approvals`): every gated tool
 * call leaves a row; the outcome columns are filled by the first reply
 * (idempotent). Mutable by design — this is NOT part of the append-only log.
 */
export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').notNull(),
    sessionId: uuid('session_id').notNull(),
    toolCallId: text('tool_call_id').notNull(),
    toolName: text('tool_name').notNull(),
    argsPreview: text('args_preview').notNull(),
    /** null while pending. */
    outcome: text('outcome'),
    decidedBy: text('decided_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'string' }),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    index('approvals_session_idx').on(t.sessionId, t.createdAt),
  ],
);

/**
 * Model token usage (docs/design.md §15 `model_usage`, §17 配额). Written by
 * the Agent Loop per model request; aggregated per tenant over calendar
 * windows for quota enforcement and cost reporting. Insert-only in practice
 * (a retention job may prune old rows — unlike `session_events` this table
 * is NOT append-only-critical, it is a metering projection).
 */
export const modelUsage = pgTable(
  'model_usage',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    model: text('model').notNull(),
    inputTokens: bigint('input_tokens', { mode: 'bigint' }).notNull(),
    outputTokens: bigint('output_tokens', { mode: 'bigint' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('model_usage_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('model_usage_session_idx').on(t.sessionId),
  ],
);

/** Scope stream; revisions are serialized per tenant/owner. */
export const memoryEvents = pgTable(
  'memory_events',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    operationId: uuid('operation_id').notNull(),
    memoryId: uuid('memory_id').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId, t.revision] }),
    uniqueIndex('memory_operation_key').on(t.tenantId, t.userId, t.operationId),
  ],
);

/** Rebuildable source projection. A terminal turn and its index commit in one transaction. */
export const conversationEpisodes = pgTable(
  'conversation_episodes',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    promptId: uuid('prompt_id').notNull(),
    payload: jsonb('payload').notNull(),
  },
  (t) => [
    uniqueIndex('episode_prompt_key').on(t.sessionId, t.promptId),
    index('episode_owner_page').on(t.tenantId, t.userId, t.id),
  ],
);

export const episodeChanges = pgTable('episode_changes', {
  id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  episodeId: text('episode_id').notNull(),
  payload: jsonb('payload').notNull(),
});

/** Global immutable originals. Retained while any ingestion/event can reference them. */
export const attachmentContents = pgTable(
  'attachment_contents',
  {
    sha256: text('sha256').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.sha256, t.size] })],
);

/** Progress is mutable; committed session/attachment receipts remain append-only. */
export const attachmentIngestions = pgTable(
  'attachment_ingestions',
  {
    id: uuid('id').primaryKey(),
    sessionId: uuid('session_id').notNull(),
    operationId: uuid('operation_id').notNull(),
    record: jsonb('record').notNull(),
  },
  (t) => [uniqueIndex('attachment_ingestion_operation').on(t.sessionId, t.operationId)],
);

/** Current user-editable Markdown and append-only revisions, committed together. */
export const userPersonas = pgTable(
  'user_personas',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    content: text('content').notNull(),
    autoSaveEnabled: boolean('auto_save_enabled').notNull().default(false),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    suppressionRevision: bigint('suppression_revision', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId] })],
);
export const personaEvents = pgTable(
  'persona_events',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    operationId: uuid('operation_id').notNull(),
    content: text('content').notNull(),
    autoSaveEnabled: boolean('auto_save_enabled').notNull().default(false),
    source: jsonb('source'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId, t.revision] }),
    uniqueIndex('persona_operation_key').on(t.tenantId, t.userId, t.operationId),
  ],
);

/** Tenant LLM control plane. Immutable revisions never contain credentials. */
export const llmConfigurations = pgTable('llm_configurations', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id),
  version: bigint('version', { mode: 'number' }).notNull().default(0),
  activeRevision: bigint('active_revision', { mode: 'number' }),
  source: text('source').notNull().default('environment'),
  draft: jsonb('draft'),
});
export const llmConfigurationRevisions = pgTable(
  'llm_configuration_revisions',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    configuration: jsonb('configuration').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.revision] })],
);
export const llmCredentials = pgTable(
  'llm_credentials',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    connectionId: uuid('connection_id').notNull(),
    versionId: uuid('version_id').notNull(),
    sealed: text('sealed').notNull(),
    revoked: boolean('revoked').notNull().default(false),
    current: boolean('current').notNull().default(true),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.connectionId, t.versionId] }),
    uniqueIndex('llm_credentials_current')
      .on(t.tenantId, t.connectionId)
      .where(sql`${t.current} = true`),
  ],
);
export const llmConfigurationOperations = pgTable(
  'llm_configuration_operations',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    operationId: uuid('operation_id').notNull(),
    fingerprint: text('fingerprint').notNull(),
    activity: jsonb('activity').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.operationId] })],
);
export const webResearchBindings = pgTable(
  'web_research_bindings',
  {
    tenantId: uuid('tenant_id')
      .primaryKey()
      .references(() => tenants.id),
    provider: text('provider').notNull().default('deepseek'),
    connectionId: uuid('connection_id').notNull(),
    rateLimitGroup: text('rate_limit_group').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [check('web_research_provider_valid', sql`${t.provider} = 'deepseek'`)],
);
export const webResearchBindingOperations = pgTable(
  'web_research_binding_operations',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    operationId: uuid('operation_id').notNull(),
    fingerprint: text('fingerprint').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.operationId] })],
);
/** Atomic database-clock fixed windows shared by every server and worker process. */
export const webResearchRateWindows = pgTable(
  'web_research_rate_windows',
  {
    rateLimitGroup: text('rate_limit_group').notNull(),
    operation: text('operation').notNull(),
    windowStart: bigint('window_start', { mode: 'number' }).notNull(),
    requestCount: integer('request_count').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.rateLimitGroup, t.operation, t.windowStart] }),
    index('web_research_rate_windows_expiry').on(t.windowStart),
    check('web_research_rate_operation_valid', sql`${t.operation} in ('search', 'fetch')`),
    check('web_research_rate_count_valid', sql`${t.requestCount} > 0`),
  ],
);
export const llmProbes = pgTable(
  'llm_probes',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    operationId: uuid('operation_id').notNull(),
    connectionId: uuid('connection_id').notNull(),
    deploymentId: uuid('deployment_id').notNull(),
    version: bigint('version', { mode: 'number' }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    result: jsonb('result').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.operationId] })],
);
export const llmHealth = pgTable(
  'llm_health',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    deploymentId: uuid('deployment_id').notNull(),
    credentialVersionId: uuid('credential_version_id').notNull(),
    failures: bigint('failures', { mode: 'number' }).notNull().default(0),
    credentialBlocked: boolean('credential_blocked').notNull().default(false),
    connectionId: uuid('connection_id').notNull(),
    retryAt: timestamp('retry_at', { withTimezone: true, mode: 'string' }),
    connectionRetryAt: timestamp('connection_retry_at', { withTimezone: true, mode: 'string' }),
    open: boolean('open').notNull().default(false),
    observedAt: timestamp('observed_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.deploymentId, t.credentialVersionId] }),
    index('llm_health_connection_retry').on(t.tenantId, t.connectionId, t.connectionRetryAt),
  ],
);
export const llmHealthObservations = pgTable(
  'llm_health_observations',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    requestId: uuid('request_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.requestId] })],
);

/** Memory evolution projections are dormant when the deployment switch is off. */
export const memoryEvolutionOwners = pgTable(
  'memory_evolution_owners',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId] })],
);
function evolutionProjection(name: string) {
  return pgTable(
    name,
    {
      tenantId: uuid('tenant_id').notNull(),
      userId: uuid('user_id').notNull(),
      id: uuid('id').notNull(),
      revision: bigint('revision', { mode: 'number' }).notNull(),
      payload: jsonb('payload').notNull(),
    },
    (t) => [
      primaryKey({ columns: [t.tenantId, t.userId, t.id] }),
      index(`${name}_owner_revision`).on(t.tenantId, t.userId, t.revision),
    ],
  );
}
function evolutionEvents(name: string) {
  return pgTable(
    name,
    {
      tenantId: uuid('tenant_id').notNull(),
      userId: uuid('user_id').notNull(),
      revision: bigint('revision', { mode: 'number' }).notNull(),
      operationId: uuid('operation_id').notNull(),
      payload: jsonb('payload').notNull(),
    },
    (t) => [
      primaryKey({ columns: [t.tenantId, t.userId, t.revision] }),
      uniqueIndex(`${name}_operation`).on(t.tenantId, t.userId, t.operationId),
    ],
  );
}
export const memoryFacts = evolutionProjection('memory_facts');
export const memoryFactEvents = evolutionEvents('memory_fact_events');
export const memoryCandidates = evolutionProjection('memory_candidates');
export const memoryCandidateEvents = evolutionEvents('memory_candidate_events');
export const memoryPlaybooks = evolutionProjection('memory_playbooks');
export const memoryPlaybookEvents = evolutionEvents('memory_playbook_events');

const memoryVector = customType<{ data: number[]; driverData: string }>({
  dataType: () => 'vector',
  toDriver: (value) => `[${value.join(',')}]`,
  fromDriver: (value) => z.array(z.number().finite()).min(1).max(16000).parse(JSON.parse(value)),
});
export const episodeEmbeddings = pgTable(
  'episode_embeddings',
  {
    episodeId: uuid('episode_id').notNull(),
    embeddingModel: text('embedding_model').notNull(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    contentSha256: text('content_sha256').notNull(),
    policyRevision: bigint('policy_revision', { mode: 'number' }).notNull(),
    embedding: memoryVector('embedding'),
    dimensions: integer('dimensions'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.episodeId, t.embeddingModel] }),
    index('episode_embeddings_owner_model').on(t.tenantId, t.userId, t.embeddingModel),
  ],
);

export const workNotificationDeliveries = pgTable(
  'work_notification_deliveries',
  {
    noticeId: uuid('notice_id').notNull(),
    destination: text('destination').notNull(),
    state: text('state').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true, mode: 'string' }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    receipt: text('receipt'),
  },
  (t) => [
    primaryKey({ columns: [t.noticeId, t.destination] }),
    index('work_notification_due').on(t.destination, t.state, t.dueAt),
    check(
      'work_notification_state',
      sql`${t.state} in ('queued','dispatching','accepted','failed','cancelled','unknown')`,
    ),
  ],
);

export const workChannelCursors = pgTable('work_channel_cursors', {
  destination: text('destination').primaryKey(),
  cursor: text('cursor').notNull(),
});

export const workChannelReplies = pgTable(
  'work_channel_replies',
  {
    destination: text('destination').notNull(),
    externalId: text('external_id').notNull(),
    noticeId: uuid('notice_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.destination, t.externalId] })],
);

export const privateMessageBindings = pgTable(
  'private_message_bindings',
  {
    destination: text('destination').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    channel: text('channel').notNull(),
    acceptsArtifacts: boolean('accepts_artifacts').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [index('private_message_binding_owner').on(t.tenantId, t.userId, t.channel)],
);

export const privateMessageOutbox = pgTable(
  'private_message_outbox',
  {
    id: uuid('id').primaryKey(),
    destination: text('destination').notNull(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    promptId: uuid('prompt_id').notNull(),
    callId: text('call_id').notNull(),
    manualSource: jsonb('manual_source'),
    channel: text('channel'),
    policy: text('policy').notNull(),
    text: text('text'),
    artifacts: jsonb('artifacts'),
    artifactRevisions: jsonb('artifact_revisions'),
    state: text('state').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    nextAt: timestamp('next_at', { withTimezone: true, mode: 'string' }).notNull(),
    receipt: text('receipt'),
    attempts: integer('attempts').notNull().default(0),
  },
  (t) => [
    uniqueIndex('private_message_source').on(t.sessionId, t.promptId, t.callId),
    index('private_message_due').on(t.destination, t.state, t.nextAt),
  ],
);

export const deferredToolApprovals = pgTable(
  'deferred_tool_approvals',
  {
    id: uuid('id').primaryKey(),
    sessionId: uuid('session_id').notNull(),
    promptId: uuid('prompt_id').notNull(),
    state: text('state').notNull(),
    ticket: jsonb('ticket').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [
    index('deferred_tool_session_prompt').on(t.sessionId, t.promptId),
    index('deferred_tool_state_expiry').on(t.state, t.expiresAt),
  ],
);

export const telegramConnections = pgTable(
  'telegram_connections',
  {
    permissionRevision: bigint('permission_revision', { mode: 'number' }).notNull().default(0),
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    botId: text('bot_id').notNull().unique(),
    botName: text('bot_name').notNull(),
    sealedToken: text('sealed_token').notNull(),
    pairingHash: text('pairing_hash'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    chatId: text('chat_id'),
    enrolledAt: timestamp('enrolled_at', { withTimezone: true }),
    notifications: boolean('notifications').notNull().default(false),
    receiveReplies: boolean('receive_replies').notNull().default(false),
    allowAgentMessages: boolean('allow_agent_messages').notNull().default(false),
    agentMessageId: uuid('agent_message_id'),
    allowPublicResearch: boolean('allow_public_research').notNull().default(false),
    enabledTools: jsonb('enabled_tools').notNull().default([]),
  },
  (table) => [uniqueIndex('telegram_connections_owner').on(table.tenantId, table.userId)],
);

export const telegramChatTurns = pgTable(
  'telegram_chat_turns',
  {
    connectionId: uuid('connection_id').notNull(),
    updateId: bigint('update_id', { mode: 'number' }),
    messageId: bigint('message_id', { mode: 'number' }).notNull(),
    sessionId: uuid('session_id').notNull(),
    promptId: uuid('prompt_id').primaryKey(),
    admittedAt: timestamp('admitted_at', { withTimezone: true }).notNull(),
    state: text('state').notNull().default('pending'),
    artifactRevisions: jsonb('artifact_revisions'),
    nextAt: timestamp('next_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('telegram_chat_turns_update').on(table.connectionId, table.updateId),
    index('telegram_chat_turns_delivery').on(table.connectionId, table.state, table.nextAt),
  ],
);

/** Physically isolated companion shelves. No professional memory table is reused. */
export const companionMemoryOwners = pgTable(
  'companion_memory_owners',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    space: text('space').notNull(),
    revision: integer('revision').notNull().default(0),
    suppressionRevision: integer('suppression_revision').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId, t.space] })],
);
export const companionMemories = pgTable(
  'companion_memories',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    space: text('space').notNull(),
    payload: jsonb('payload').notNull(),
  },
  (t) => [index('companion_memories_owner_idx').on(t.tenantId, t.userId, t.space)],
);
export const companionMemoryEvents = pgTable(
  'companion_memory_events',
  {
    operationId: uuid('operation_id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    space: text('space').notNull(),
    revision: integer('revision').notNull(),
    payload: jsonb('payload').notNull(),
  },
  (t) => [
    uniqueIndex('companion_memory_events_revision_key').on(
      t.tenantId,
      t.userId,
      t.space,
      t.revision,
    ),
  ],
);
export const companionPersonas = pgTable(
  'companion_personas',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    space: text('space').notNull(),
    payload: jsonb('payload').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId, t.space] })],
);
export const companionPersonaEvents = pgTable(
  'companion_persona_events',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    space: text('space').notNull(),
    revision: integer('revision').notNull(),
    payload: jsonb('payload').notNull(),
  },
  (t) => [
    uniqueIndex('companion_persona_events_revision_key').on(
      t.tenantId,
      t.userId,
      t.space,
      t.revision,
    ),
  ],
);
export const companionEpisodes = pgTable(
  'companion_episodes',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    space: text('space').notNull(),
    sessionId: uuid('session_id').notNull(),
    promptId: uuid('prompt_id').notNull(),
    payload: jsonb('payload').notNull(),
  },
  (t) => [
    uniqueIndex('companion_episodes_prompt_key').on(t.sessionId, t.promptId),
    index('companion_episodes_owner_idx').on(t.tenantId, t.userId, t.space, t.id),
  ],
);

/** Stable workspace identity, independent of the sessions that share it. */
export const workspaceCatalog = pgTable(
  'workspace_catalog',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    workspaceUri: text('workspace_uri').notNull(),
    latestRevisionId: uuid('latest_revision_id'),
    latestDurableRevisionId: uuid('latest_durable_revision_id'),
    nextSequence: bigint('next_sequence', { mode: 'number' }).notNull().default(1),
    generation: bigint('generation', { mode: 'number' }).notNull().default(0),
    activeAttemptId: uuid('active_attempt_id'),
    activeSessionId: uuid('active_session_id'),
    activePromptId: uuid('active_prompt_id'),
    executionFence: bigint('execution_fence', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex('workspace_catalog_identity').on(t.tenantId, t.workspaceUri)],
);

export const workspaceRevisions = pgTable(
  'workspace_revisions',
  {
    id: uuid('id').primaryKey(),
    workspaceId: uuid('workspace_id').notNull(),
    sequence: bigint('sequence', { mode: 'number' }).notNull(),
    operationId: uuid('operation_id').notNull(),
    source: jsonb('source').notNull(),
    state: text('state').notNull(),
    manifestHash: text('manifest_hash'),
    manifestUri: text('manifest_uri'),
    changesUri: text('changes_uri'),
    summary: jsonb('summary').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    committedAt: timestamp('committed_at', { withTimezone: true, mode: 'string' }),
    durableAt: timestamp('durable_at', { withTimezone: true, mode: 'string' }),
    failureCode: text('failure_code'),
    offloadAttempts: integer('offload_attempts').notNull().default(0),
    offloadAfter: timestamp('offload_after', { withTimezone: true, mode: 'string' }),
  },
  (t) => [
    uniqueIndex('workspace_revision_sequence').on(t.workspaceId, t.sequence),
    uniqueIndex('workspace_revision_operation').on(t.workspaceId, t.operationId),
    index('workspace_revision_catalog').on(t.workspaceId, t.sequence),
    index('workspace_revision_offload').on(t.state, t.offloadAfter),
    check(
      'workspace_revision_state',
      sql`${t.state} in ('committing','local_committed','durable','failed','evicting','evicted')`,
    ),
  ],
);

export const workspaceRevisionObjects = pgTable(
  'workspace_revision_objects',
  {
    revisionId: uuid('revision_id').notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.revisionId, t.hash] }),
    index('workspace_revision_object_hash').on(t.hash),
  ],
);

export const artifactLineages = pgTable(
  'artifact_lineages',
  {
    id: uuid('id').primaryKey(),
    workspaceId: uuid('workspace_id').notNull(),
    path: text('path').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
    purgeAfter: timestamp('purge_after', { withTimezone: true, mode: 'string' }),
  },
  (t) => [uniqueIndex('artifact_lineage_path').on(t.workspaceId, t.path)],
);

export const artifactRevisions = pgTable(
  'artifact_revisions',
  {
    id: uuid('id').primaryKey(),
    lineageId: uuid('lineage_id').notNull(),
    workspaceId: uuid('workspace_id').notNull(),
    operationId: uuid('operation_id').notNull(),
    version: bigint('version', { mode: 'number' }).notNull(),
    hash: text('hash').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    mimeType: text('mime_type').notNull(),
    sourcePath: text('source_path').notNull(),
    sourceWorkspaceRevisionId: uuid('source_workspace_revision_id'),
    source: jsonb('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
    purgeAfter: timestamp('purge_after', { withTimezone: true, mode: 'string' }),
    purgedAt: timestamp('purged_at', { withTimezone: true, mode: 'string' }),
  },
  (t) => [
    uniqueIndex('artifact_revision_version').on(t.lineageId, t.version),
    uniqueIndex('artifact_revision_operation').on(t.workspaceId, t.operationId, t.sourcePath),
    index('artifact_revision_workspace').on(t.workspaceId, t.createdAt),
    index('artifact_revision_hash').on(t.workspaceId, t.hash),
    index('artifact_revision_gc').on(t.purgeAfter, t.purgedAt),
  ],
);

export const artifactDeliveryReferences = pgTable(
  'artifact_delivery_references',
  {
    deliveryKind: text('delivery_kind').notNull(),
    deliveryId: text('delivery_id').notNull(),
    artifactId: uuid('artifact_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.deliveryKind, t.deliveryId, t.artifactId] }),
    index('artifact_delivery_artifact').on(t.artifactId),
    check('artifact_delivery_kind', sql`${t.deliveryKind} in ('outbox','telegram_reply')`),
  ],
);
