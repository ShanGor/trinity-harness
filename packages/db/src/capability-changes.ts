import { privateMessageDestination } from './private-message-destination.js';
import { and, eq, sql } from 'drizzle-orm';
import {
  capabilityDecisionSchema,
  capabilityRequestSchema,
  configurableToolSchema,
  parsePermissionPolicy,
  intersectPermissionPolicies,
  telegramToolPolicy,
  resolveToolCapability,
  toolPreferencesSchema,
  type CapabilityChangePort,
  type CapabilityDecision,
  type CapabilityRequest,
  type MessagingOwner,
  type PermissionPolicy,
  type SessionEvent,
} from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import type { Db } from './client.js';
import { sessions, users, telegramConnections } from './schema.js';
import { PgSessionStore } from './session-store.js';
import { messageOwner } from './messaging-owner.js';

const day = 86_400_000;
/** Durable grants belong to a single authenticated continuation, never a global runtime snapshot. */
export class PgCapabilityChanges implements CapabilityChangePort {
  constructor(private readonly db: Db) {}

  private async state(
    db: Db,
    owner: MessagingOwner,
  ): Promise<{
    events: SessionEvent[];
    policy: string;
    preferences: string;
    connected: boolean;
    channelPolicy: PermissionPolicy;
    sessionRevision: number;
    accountRevision: number;
    channelRevision: string | null;
  } | null> {
    if (!(await messageOwner(db, owner))) return null;
    const [row] = await db
      .select({
        policy: sessions.policy,
        preferences: users.toolPreferences,
        sessionRevision: sessions.permissionRevision,
        accountRevision: users.permissionRevision,
        userId: sessions.userId,
        tenantId: sessions.tenantId,
      })
      .from(sessions)
      .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.tenantId, sessions.tenantId)))
      .where(eq(sessions.id, owner.sessionId));
    if (!row?.policy) return null;
    const destination = await privateMessageDestination(db, owner);
    const [telegram] = await db
      .select()
      .from(telegramConnections)
      .where(
        and(
          eq(telegramConnections.userId, owner.userId),
          eq(telegramConnections.tenantId, owner.tenantId),
          sql`${telegramConnections.chatId} is not null`,
        ),
      );
    return {
      sessionRevision: row.sessionRevision,
      accountRevision: row.accountRevision,
      channelRevision: telegram ? `${telegram.id}:${telegram.permissionRevision}` : null,
      channelPolicy: telegramToolPolicy({
        allowPublicResearch: telegram?.allowPublicResearch ?? false,
        enabledTools: configurableToolSchema.array().parse(telegram?.enabledTools ?? []),
      }),
      connected: !!destination,
      events: await new PgSessionStore(db).load(owner.sessionId),
      policy: row.policy,
      preferences: JSON.stringify(toolPreferencesSchema.parse(row.preferences)),
    };
  }

  private views(
    state: NonNullable<Awaited<ReturnType<PgCapabilityChanges['state']>>>,
    promptId: string,
  ): CapabilityRequest[] {
    const { events, policy, preferences } = state;
    const start = events.find((e) => e.type === 'message/user' && e.eventId === promptId);
    if (start?.type !== 'message/user' || start.trigger) return [];
    return events.flatMap((event, index) => {
      if (event.type !== 'capability/requested' || event.promptId !== promptId) return [];
      const decision = events.find(
        (e) => e.type === 'capability/decided' && e.requestId === event.eventId,
      );
      const capability = resolveToolCapability({
        tool: event.tool,
        policy: parsePermissionPolicy(policy),
        ...(start.telegramOrigin ? { channelPolicy: state.channelPolicy } : {}),
        preferences: toolPreferencesSchema.parse(JSON.parse(preferences)),
        ...(event.tool === 'send_message' && !state.connected ? { connected: false } : {}),
      });
      const expiresAt = new Date(Date.parse(event.at) + day).toISOString();
      const stale =
        Date.now() >= Date.parse(expiresAt) ||
        events
          .slice(index + 1)
          .some(
            (e) =>
              (e.type === 'message/removed' && e.promptId === promptId) ||
              e.type === 'turn/cancel_requested' ||
              e.type === 'prompt/queued' ||
              e.type === 'message/user',
          );
      const scopes =
        capability.reason === 'account_disabled'
          ? ['account' as const]
          : capability.reason === 'conversation_disabled' ||
              capability.reason === 'channel_disabled'
            ? ['task' as const]
            : [];
      return [
        capabilityRequestSchema.parse({
          requestId: event.eventId,
          promptId,
          tool: event.tool,
          reason: capability.reason,
          revision: JSON.stringify([
            policy,
            preferences,
            start.telegramOrigin ? state.channelPolicy : null,
            state.sessionRevision,
            state.accountRevision,
            start.telegramOrigin ? state.channelRevision : null,
          ]),
          expiresAt,
          scopes,
          state:
            decision?.type === 'capability/decided'
              ? decision.decision === 'enable'
                ? 'enabled'
                : 'kept_disabled'
              : stale
                ? 'stale'
                : 'pending',
        }),
      ];
    });
  }

  async requests(owner: MessagingOwner, promptId: string): Promise<CapabilityRequest[]> {
    const state = await this.state(this.db, owner);
    return state ? this.views(state, promptId) : [];
  }

  async decide(owner: MessagingOwner, raw: CapabilityDecision): Promise<boolean> {
    const input = capabilityDecisionSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner.sessionId}))`);
      // Lock account and conversation settings through admission, including concurrent revocation.
      await tx
        .select({ id: sessions.id })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(eq(sessions.id, owner.sessionId))
        .for('update', { of: [sessions, users] });
      const state = await this.state(tx, owner);
      if (!state) return false;
      const request = state.events.find(
        (e) => e.type === 'capability/requested' && e.eventId === input.requestId,
      );
      if (request?.type !== 'capability/requested') return false;
      const previous = state.events.find(
        (e) => e.type === 'capability/decided' && e.requestId === input.requestId,
      );
      if (previous?.type === 'capability/decided')
        return previous.decision === input.decision && previous.scope === input.scope;
      const view = this.views(state, request.promptId).find((v) => v.requestId === input.requestId);
      if (!view || view.state !== 'pending' || view.revision !== input.revision) return false;
      const source = state.events.find(
        (e) => e.type === 'message/user' && e.eventId === request.promptId,
      );
      if (source?.type !== 'message/user' || source.trigger) return false;
      if (!state.events.some((e) => e.type === 'turn/end' && e.promptId === request.promptId))
        return false;
      const policy = source.telegramOrigin
        ? intersectPermissionPolicies(parsePermissionPolicy(state.policy), state.channelPolicy, [])
        : parsePermissionPolicy(state.policy);
      const preferences = toolPreferencesSchema.parse(JSON.parse(state.preferences));
      let accountRevision = state.accountRevision;
      if (input.decision === 'enable') {
        if (!input.scope || !view.scopes.includes(input.scope)) return false;
        if (request.tool === 'send_message') {
          // A settings change cannot create a verified destination or receiving consent.
          if (!(await privateMessageDestination(tx, owner))) return false;
        }
        if (input.scope === 'account') {
          preferences.disabledTools = preferences.disabledTools.filter((t) => t !== request.tool);
          const [updated] = await tx
            .update(users)
            .set({ toolPreferences: preferences })
            .where(and(eq(users.id, owner.userId), eq(users.tenantId, owner.tenantId)))
            .returning({ revision: users.permissionRevision });
          if (!updated) return false;
          accountRevision = updated.revision;
        }
        policy.tools = { ...policy.tools, [request.tool]: 'ask' };
        policy.onAsk = 'ask';
      }
      const at = new Date().toISOString();
      const continuationPromptId = input.decision === 'enable' ? newId() : undefined;
      const decision: SessionEvent = {
        type: 'capability/decided',
        eventId: newId(),
        at,
        requestId: request.eventId,
        ...(continuationPromptId ? { continuationPromptId } : {}),
        promptId: request.promptId,
        tool: request.tool,
        decision: input.decision,
        ...(input.scope ? { scope: input.scope } : {}),
        policy: state.policy,
        settingsRevision: JSON.stringify([
          state.sessionRevision,
          accountRevision,
          source.telegramOrigin ? state.channelRevision : null,
        ]),
        preferences: JSON.stringify(preferences),
      };
      const rootPromptId = source.capabilityContinuation?.rootPromptId ?? source.eventId;
      await new PgSessionStore(tx).append(
        owner.sessionId,
        [
          decision,
          ...(input.decision === 'enable'
            ? [
                {
                  type: 'prompt/queued' as const,
                  eventId: continuationPromptId!,
                  promptId: continuationPromptId!,
                  at,
                  actor: owner.userId,
                  tenantId: owner.tenantId,
                  policy,
                  content: source.content,
                  ...(source.telegramReply ? { telegramReply: true as const } : {}),
                  ...(source.telegramOrigin ? { telegramOrigin: true as const } : {}),
                  capabilityContinuation: {
                    requestId: request.eventId,
                    rootPromptId,
                    tool: request.tool,
                  },
                },
              ]
            : []),
        ],
        { actor: owner.userId, expectedLastSeq: state.events.length },
      );
      return true;
    });
  }

  async taskPolicy(
    sessionId: string,
    promptId: string,
    policy: PermissionPolicy,
  ): Promise<PermissionPolicy | null> {
    const events = await new PgSessionStore(this.db).load(sessionId);
    const source = events.find(
      (e) =>
        (e.type === 'message/user' && e.eventId === promptId) ||
        (e.type === 'prompt/queued' && e.promptId === promptId),
    );
    if (
      (source?.type !== 'message/user' && source?.type !== 'prompt/queued') ||
      !source.capabilityContinuation
    )
      return policy;
    const { requestId, tool } = source.capabilityContinuation;
    configurableToolSchema.parse(tool);
    const decision = events.find(
      (e) => e.type === 'capability/decided' && e.requestId === requestId,
    );
    if (
      decision?.type !== 'capability/decided' ||
      decision.decision !== 'enable' ||
      decision.continuationPromptId !== promptId ||
      decision.tool !== tool
    )
      return null;
    const [row] = await this.db
      .select({
        policy: sessions.policy,
        preferences: users.toolPreferences,
        sessionRevision: sessions.permissionRevision,
        accountRevision: users.permissionRevision,
        userId: sessions.userId,
        tenantId: sessions.tenantId,
      })
      .from(sessions)
      .innerJoin(
        users,
        and(
          eq(users.id, sessions.userId),
          eq(users.tenantId, sessions.tenantId),
          eq(users.disabled, false),
          sql`${users.role} <> 'viewer'`,
        ),
      )
      .where(and(eq(sessions.id, sessionId), sql`${sessions.closedAt} is null`));
    if (
      !row ||
      row.policy !== decision.policy ||
      JSON.stringify(toolPreferencesSchema.parse(row.preferences)) !== decision.preferences
    )
      return null;
    const [channel] = source.telegramOrigin
      ? await this.db
          .select({ id: telegramConnections.id, revision: telegramConnections.permissionRevision })
          .from(telegramConnections)
          .where(
            and(
              eq(telegramConnections.userId, row.userId),
              eq(telegramConnections.tenantId, row.tenantId),
              sql`${telegramConnections.chatId} is not null`,
            ),
          )
      : [];
    const settingsRevision = JSON.stringify([
      row.sessionRevision,
      row.accountRevision,
      source.telegramOrigin && channel ? `${channel.id}:${channel.revision}` : null,
    ]);
    if (settingsRevision !== decision.settingsRevision) return null;
    const index = events.indexOf(source);
    if (
      Date.now() - Date.parse(decision.at) >= day ||
      events
        .slice(index + 1)
        .some(
          (event) =>
            event.type === 'turn/cancel_requested' ||
            (event.type === 'message/removed' && event.promptId === promptId) ||
            (event.type === 'message/user' && event.eventId !== promptId) ||
            (event.type === 'prompt/queued' && event.promptId !== promptId),
        )
    )
      return null;
    const granted = new Set([tool]);
    let current = source;
    const visited = new Set<string>();
    while (
      (current.type === 'message/user' || current.type === 'prompt/queued') &&
      current.capabilityContinuation &&
      !visited.has(current.eventId)
    ) {
      visited.add(current.eventId);
      const grant = events.find(
        (event) =>
          event.type === 'capability/decided' &&
          event.requestId === current.capabilityContinuation?.requestId,
      );
      if (
        grant?.type !== 'capability/decided' ||
        grant.decision !== 'enable' ||
        grant.policy !== row.policy ||
        grant.preferences !== decision.preferences ||
        grant.settingsRevision !== decision.settingsRevision ||
        Date.now() - Date.parse(grant.at) >= day
      )
        break;
      granted.add(grant.tool);
      const parent = events.find(
        (event) => event.type === 'message/user' && event.eventId === grant.promptId,
      );
      if (parent?.type !== 'message/user') break;
      current = parent;
    }
    return {
      ...policy,
      onAsk: 'ask',
      tools: {
        ...policy.tools,
        ...Object.fromEntries([...granted].map((name) => [name, 'ask' as const])),
      },
    };
  }
}
