import { and, desc, eq, gt, gte, isNull, lt, lte, notExists, or, sql } from 'drizzle-orm';
import {
  hasCapability,
  roleSchema,
  reportDelivery,
  sessionEventSchema,
  telegramChatInputSchema,
  telegramPreferencesSchema,
  telegramToolPolicy,
  type TelegramPreferences,
  type PermissionPolicy,
  type SessionEvent,
  type TelegramChatInput,
  type TelegramChatStore,
  type TelegramConnection,
  type WorkNotificationResult,
} from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import type { Db } from './client.js';
import {
  auditLog,
  sessionEvents as events,
  sessions,
  telegramChatTurns as turns,
  telegramConnections as connections,
  users,
} from './schema.js';
import { PgSessionStore } from './session-store.js';

const legacyChatPolicy: PermissionPolicy = {
  onAsk: 'deny',
  tools: { '*': 'denied' },
  allowWorkspaceInternalBash: false,
};
const day = 86_400_000;
const failureText =
  'Trinity could not finish this reply. You can see this conversation in the web app.';

function ownedChat(connection: TelegramConnection) {
  return and(
    eq(sessions.tenantId, connection.tenantId),
    eq(sessions.userId, connection.userId),
    eq(sessions.scope, 'personal'),
    eq(sessions.kind, 'chat'),
  );
}

export class PgTelegramChatStore implements TelegramChatStore {
  constructor(private readonly db: Db) {}

  async toolSettingsForSession(
    sessionId: string,
  ): Promise<Pick<TelegramPreferences, 'allowPublicResearch' | 'enabledTools'> | null> {
    const [row] = await this.db
      .select({
        allowPublicResearch: connections.allowPublicResearch,
        enabledTools: connections.enabledTools,
      })
      .from(sessions)
      .leftJoin(
        connections,
        and(
          eq(connections.tenantId, sessions.tenantId),
          eq(connections.userId, sessions.userId),
          sql`${connections.chatId} is not null`,
        ),
      )
      .where(
        and(
          eq(sessions.id, sessionId),
          eq(sessions.kind, 'chat'),
          eq(sessions.scope, 'personal'),
          sql`exists (select 1 from ${turns} where ${turns.sessionId} = ${sessions.id})`,
        ),
      )
      .limit(1);
    if (!row) return null;
    const preferences = telegramPreferencesSchema.parse({
      notifications: false,
      receiveReplies: false,
      allowAgentMessages: false,
      allowPublicResearch: row.allowPublicResearch === true,
      enabledTools: row.enabledTools ?? [],
    });
    return {
      allowPublicResearch: preferences.allowPublicResearch,
      enabledTools: preferences.enabledTools,
    };
  }

  async admit(connection: TelegramConnection, raw: TelegramChatInput, at: Date): Promise<void> {
    const input = telegramChatInputSchema.parse(raw);
    const received = Date.parse(input.receivedAt);
    if (
      !connection.chatId ||
      !connection.enrolledAt ||
      received < Math.floor(+connection.enrolledAt / 1000) * 1000 ||
      received < +at - day ||
      received > +at + 60_000
    )
      return;

    await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'telegram-chat:' + connection.tenantId + '/' + connection.userId}))`,
      );
      const [user] = await tx
        .select({ role: users.role })
        .from(users)
        .where(
          and(
            eq(users.id, connection.userId),
            eq(users.tenantId, connection.tenantId),
            eq(users.disabled, false),
          ),
        )
        .for('share');
      const role = roleSchema.safeParse(user?.role);
      if (!role.success || !hasCapability(role.data, 'assistant.run')) return;
      const [duplicate] = await tx
        .select({ promptId: turns.promptId })
        .from(turns)
        .where(and(eq(turns.connectionId, connection.id), eq(turns.updateId, input.updateId)));
      if (duplicate) return;
      // The owner's most recently created Telegram chat is canonical, even if closed.
      // Older transcripts remain readable and reconnecting cannot select a different one.
      const [current] = await tx
        .select({ sessionId: sessions.id })
        .from(sessions)
        .where(
          and(
            ownedChat(connection),
            eq(sessions.sessionRole, 'side'),
            sql`exists (select 1 from ${turns} where ${turns.sessionId} = ${sessions.id})`,
          ),
        )
        .orderBy(desc(sessions.createdAt), desc(sessions.id))
        .limit(1);
      const sessionId = current?.sessionId ?? newId();
      const policy = telegramToolPolicy(connection.preferences);
      if (current) {
        // Use the event append lock order before checking that this chat is still open.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sessionId}))`);
        const [open] = await tx
          .select({ id: sessions.id })
          .from(sessions)
          .where(and(eq(sessions.id, sessionId), isNull(sessions.closedAt)))
          .for('update');
        if (!open) return;
        // Repair only the original generated default. An explicit Web policy stays authoritative.
        const [repaired] = await tx
          .update(sessions)
          .set({ policy: JSON.stringify(policy) })
          .where(
            and(
              eq(sessions.id, sessionId),
              sql`${sessions.policy} <> ${JSON.stringify(policy)}`,
              or(
                eq(sessions.policy, JSON.stringify(legacyChatPolicy)),
                eq(sessions.policy, JSON.stringify(telegramToolPolicy({}))),
                eq(
                  sessions.policy,
                  JSON.stringify(telegramToolPolicy({ allowPublicResearch: true })),
                ),
                sql`exists (select 1 from ${auditLog} where
                  ${auditLog.sessionId} = ${sessionId}
                  and ${auditLog.userId} = 'system' and ${auditLog.target} = 'telegram-chat-default'
                  and ${auditLog.detail}->'policy' = ${sessions.policy}::jsonb)`,
              ),
              notExists(
                tx
                  .select({ id: auditLog.id })
                  .from(auditLog)
                  .where(
                    and(
                      eq(auditLog.sessionId, sessionId),
                      eq(auditLog.action, 'session/policy'),
                      sql`not (${auditLog.userId} = 'system' and ${auditLog.target} = 'telegram-chat-default')`,
                    ),
                  ),
              ),
            ),
          )
          .returning({ id: sessions.id });
        if (repaired) {
          await tx.insert(auditLog).values({
            id: newId(),
            tenantId: connection.tenantId,
            userId: 'system',
            sessionId,
            action: 'session/policy',
            target: 'telegram-chat-default',
            result: 'ok',
            detail: { policy },
          });
        }
      }
      const promptId = newId();
      const time = at.toISOString();
      const journal: SessionEvent[] = [];
      if (!current) {
        await tx.insert(sessions).values({
          id: sessionId,
          tenantId: connection.tenantId,
          userId: connection.userId,
          title: 'Telegram',
          scope: 'personal',
          kind: 'chat',
          sessionRole: 'side',
          workspaceUri: null,
          policy: JSON.stringify(policy),
        });
        journal.push({
          type: 'session/created',
          eventId: newId(),
          at: time,
          workspaceUri: null,
          kind: 'chat',
          sessionRole: 'side',
        });
      }
      await tx.insert(turns).values({
        connectionId: connection.id,
        updateId: input.updateId,
        messageId: input.messageId,
        sessionId,
        promptId,
        admittedAt: at,
        nextAt: at,
      });
      journal.push({
        type: 'prompt/queued',
        eventId: promptId,
        promptId,
        at: time,
        actor: connection.userId,
        tenantId: connection.tenantId,
        policy,
        telegramReply: true,
        content: [{ kind: 'text', text: input.text }],
      });
      await new PgSessionStore(tx).append(sessionId, journal, { actor: connection.userId });
    });
  }

  async claim(connection: TelegramConnection, at: Date): ReturnType<TelegramChatStore['claim']> {
    return this.db.transaction(async (tx) => {
      const oldest = new Date(+at - day);
      // A crash after a durable claim leaves an uncertain send. Never replay it.
      await tx
        .update(turns)
        .set({ state: 'unknown' })
        .where(
          and(
            eq(turns.connectionId, connection.id),
            eq(turns.state, 'dispatching'),
            lte(turns.nextAt, at),
          ),
        );
      const [candidate] = await tx
        .select({
          promptId: turns.promptId,
          messageId: turns.messageId,
          sessionId: turns.sessionId,
          end: events.seq,
        })
        .from(turns)
        .innerJoin(sessions, eq(sessions.id, turns.sessionId))
        .innerJoin(
          users,
          and(
            eq(users.id, sessions.userId),
            eq(users.tenantId, sessions.tenantId),
            eq(users.disabled, false),
            sql`${users.role} <> 'viewer'`,
          ),
        )
        .innerJoin(
          events,
          and(
            eq(events.sessionId, turns.sessionId),
            or(eq(events.type, 'turn/end'), eq(events.type, 'prompt/discarded')),
            sql`${events.payload}->>'promptId' = ${turns.promptId}::text`,
          ),
        )
        .where(
          and(
            eq(turns.connectionId, connection.id),
            ownedChat(connection),
            isNull(sessions.closedAt),
            eq(turns.state, 'pending'),
            gte(turns.admittedAt, oldest),
            lte(turns.nextAt, at),
          ),
        )
        .orderBy(events.seq)
        .limit(1)
        .for('update', { of: turns, skipLocked: true });
      if (!candidate) return null;
      const [start] = await tx
        .select({ seq: events.seq })
        .from(events)
        .where(
          and(
            eq(events.sessionId, candidate.sessionId),
            eq(events.type, 'message/user'),
            sql`${events.payload}->>'eventId' = ${candidate.promptId}`,
            lt(events.seq, candidate.end),
          ),
        )
        .limit(1);
      const [final] = start
        ? await tx
            .select({ payload: events.payload })
            .from(events)
            .where(
              and(
                eq(events.sessionId, candidate.sessionId),
                eq(events.type, 'message/assistant'),
                sql`${events.payload}->>'phase' = 'final'`,
                gt(events.seq, start.seq),
                lt(events.seq, candidate.end),
              ),
            )
            .orderBy(desc(events.seq))
            .limit(1)
        : [];
      const event = sessionEventSchema.safeParse(final?.payload);
      const text =
        event.success && event.data.type === 'message/assistant'
          ? event.data.content
              .flatMap((part) => (part.kind === 'text' ? [part.text] : []))
              .join('\n')
          : '';
      await tx
        .update(turns)
        .set({ state: 'dispatching', nextAt: new Date(+at + 60_000) })
        .where(eq(turns.promptId, candidate.promptId));
      return {
        promptId: candidate.promptId,
        messageId: candidate.messageId,
        ...(event.success && event.data.type === 'message/assistant' && event.data.report
          ? reportDelivery(text, event.data.report)
          : { text: text.trim() || failureText }),
      };
    });
  }

  async settle(promptId: string, result: WorkNotificationResult, at: Date): Promise<void> {
    const outcome =
      result.status === 'rate_limited'
        ? {
            state: 'pending',
            nextAt: new Date(+at + Math.min(day, Math.max(1000, result.retryAfterSeconds * 1000))),
          }
        : { state: result.status };
    await this.db
      .update(turns)
      .set(outcome)
      .where(and(eq(turns.promptId, promptId), eq(turns.state, 'dispatching')));
  }
}
