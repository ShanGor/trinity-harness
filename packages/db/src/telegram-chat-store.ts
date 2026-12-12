import { and, desc, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import {
  hasCapability,
  deliveryViewSchema,
  roleSchema,
  reportDelivery,
  sessionEventSchema,
  telegramChatInputSchema,
  telegramPreferencesSchema,
  telegramToolPolicy,
  workspaceArtifactVersionsSchema,
  type TelegramPreferences,
  type SessionEvent,
  type TelegramChatInput,
  type TelegramChatStore,
  type TelegramConnection,
  type WorkNotificationResult,
} from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import type { Db } from './client.js';
import {
  sessionEvents as events,
  sessions,
  telegramChatTurns as turns,
  telegramConnections as connections,
  artifactRevisions as publishedArtifacts,
  artifactDeliveryReferences,
  workspaceCatalog,
  users,
} from './schema.js';
import { PgSessionStore } from './session-store.js';
import { pinArtifactDeliveries } from './artifact-revision-store.js';

const day = 86_400_000;
const failureText =
  'Trinity could not finish this reply. You can see this conversation in the web app.';

function ownedChat(connection: TelegramConnection) {
  return and(
    eq(sessions.tenantId, connection.tenantId),
    eq(sessions.userId, connection.userId),
    eq(sessions.scope, 'personal'),
    sql`coalesce(${sessions.profile},'professional') = 'professional'`,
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
          sql`coalesce(${sessions.profile},'professional') = 'professional'`,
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
          profile: 'professional',
          workspaceMode: 'auto',
          sessionRole: 'side',
          workspaceUri: null,
          policy: 'workspace-write',
        });
        journal.push({
          type: 'session/created',
          eventId: newId(),
          at: time,
          workspaceUri: null,
          kind: 'chat',
          profile: 'professional',
          workspaceMode: 'auto',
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
        telegramOrigin: true,
        content: [{ kind: 'text', text: input.text }],
      });
      await new PgSessionStore(tx).append(sessionId, journal, { actor: connection.userId });
      await this.journal(tx, { sessionId, promptId }, 'pending');
    });
  }

  private async journal(
    db: Db,
    row: { sessionId: string; promptId: string },
    state: string,
    documentCount?: number,
  ): Promise<void> {
    if (documentCount === undefined) {
      const [prior] = await db
        .select({ payload: events.payload })
        .from(events)
        .where(
          and(
            eq(events.sessionId, row.sessionId),
            eq(events.type, 'message/delivery'),
            sql`${events.payload}->'delivery'->>'deliveryId' = ${row.promptId}`,
          ),
        )
        .orderBy(desc(events.seq))
        .limit(1);
      const previous = sessionEventSchema.safeParse(prior?.payload);
      if (
        previous.success &&
        previous.data.type === 'message/delivery' &&
        previous.data.delivery.content
      )
        documentCount = previous.data.delivery.content.documents?.count ?? 0;
    }
    const deliveryState = state === 'pending' ? 'queued' : state;
    await new PgSessionStore(db).append(
      row.sessionId,
      [
        {
          type: 'message/delivery',
          eventId: newId(),
          at: new Date().toISOString(),
          delivery: deliveryViewSchema.parse({
            deliveryId: row.promptId,
            promptId: row.promptId,
            channel: 'telegram',
            kind: 'reply',
            state: deliveryState,
            ...(documentCount !== undefined
              ? {
                  content: {
                    text: deliveryState,
                    ...(documentCount > 0
                      ? { documents: { count: documentCount, state: deliveryState } }
                      : {}),
                  },
                }
              : {}),
          }),
        },
      ],
      { actor: 'control-worker' },
    );
  }

  /** The replayable replacement event is the durable intent; a lost API acknowledgement cannot lose delivery. */
  private async replacements(connection: TelegramConnection, at: Date): Promise<void> {
    const candidates = await this.db
      .select({ sessionId: events.sessionId, payload: events.payload, messageId: turns.messageId })
      .from(events)
      .innerJoin(
        turns,
        and(
          eq(turns.connectionId, connection.id),
          eq(turns.sessionId, events.sessionId),
          sql`${turns.promptId}::text = coalesce(${events.payload}->'revision'->>'promptId', ${events.payload}->'capabilityContinuation'->>'rootPromptId')`,
        ),
      )
      .innerJoin(sessions, eq(sessions.id, events.sessionId))
      .where(
        and(
          ownedChat(connection),
          isNull(sessions.closedAt),
          eq(events.actor, connection.userId),
          sql`${events.type} in ('message/user', 'prompt/queued')`,
          sql`${events.payload}->>'telegramReply' = 'true'`,
          gte(turns.admittedAt, new Date(+at - day)),
          sql`not exists (select 1 from telegram_chat_turns copied where copied.prompt_id::text = ${events.payload}->>'eventId')`,
        ),
      )
      .orderBy(events.seq)
      .limit(16);
    for (const candidate of candidates) {
      const event = sessionEventSchema.parse(candidate.payload);
      if (event.type !== 'message/user' && event.type !== 'prompt/queued') continue;
      await this.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${candidate.sessionId}))`);
        const [added] = await tx
          .insert(turns)
          .values({
            connectionId: connection.id,
            updateId: null,
            messageId: candidate.messageId,
            sessionId: candidate.sessionId,
            promptId: event.eventId,
            admittedAt: at,
            nextAt: at,
          })
          .onConflictDoNothing()
          .returning();
        if (added) await this.journal(tx, added, 'pending');
      });
    }
  }

  async claim(connection: TelegramConnection, at: Date): ReturnType<TelegramChatStore['claim']> {
    await this.replacements(connection, at);
    return this.db.transaction(async (tx) => {
      const oldest = new Date(+at - day);
      const stale = await tx
        .select()
        .from(turns)
        .where(
          and(
            eq(turns.connectionId, connection.id),
            eq(turns.state, 'pending'),
            sql`(${turns.admittedAt} < ${oldest} or exists (select 1 from sessions closed where closed.id = ${turns.sessionId} and closed.closed_at is not null))`,
          ),
        )
        .limit(16);
      for (const row of stale) {
        const [cancelled] = await tx
          .update(turns)
          .set({ state: 'cancelled' })
          .where(and(eq(turns.promptId, row.promptId), eq(turns.state, 'pending')))
          .returning();
        if (cancelled) {
          await tx
            .delete(artifactDeliveryReferences)
            .where(
              and(
                eq(artifactDeliveryReferences.deliveryKind, 'telegram_reply'),
                eq(artifactDeliveryReferences.deliveryId, cancelled.promptId),
              ),
            );
          await this.journal(tx, cancelled, 'cancelled');
        }
      }
      // A crash after a durable claim leaves an uncertain send. Never replay it.
      const uncertain = await tx
        .update(turns)
        .set({ state: 'unknown' })
        .where(
          and(
            eq(turns.connectionId, connection.id),
            eq(turns.state, 'dispatching'),
            lte(turns.nextAt, at),
          ),
        )
        .returning();
      // Claim recovery is serialized by the connection lock held by the control worker.
      for (const row of uncertain) {
        await tx
          .delete(artifactDeliveryReferences)
          .where(
            and(
              eq(artifactDeliveryReferences.deliveryKind, 'telegram_reply'),
              eq(artifactDeliveryReferences.deliveryId, row.promptId),
            ),
          );
        await this.journal(tx, row, 'unknown');
      }
      const [candidate] = await tx
        .select({
          promptId: turns.promptId,
          messageId: turns.messageId,
          sessionId: turns.sessionId,
          workspaceUri: sessions.workspaceUri,
          pinned: turns.artifactRevisions,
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
      const [removed] = await tx
        .select({ seq: events.seq })
        .from(events)
        .where(
          and(
            eq(events.sessionId, candidate.sessionId),
            eq(events.type, 'message/removed'),
            sql`${events.payload}->>'promptId' = ${candidate.promptId}`,
          ),
        )
        .limit(1);
      if (removed) {
        await tx
          .update(turns)
          .set({ state: 'cancelled' })
          .where(eq(turns.promptId, candidate.promptId));
        await tx
          .delete(artifactDeliveryReferences)
          .where(
            and(
              eq(artifactDeliveryReferences.deliveryKind, 'telegram_reply'),
              eq(artifactDeliveryReferences.deliveryId, candidate.promptId),
            ),
          );
        await this.journal(tx, candidate, 'cancelled');
        return null;
      }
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
            .select({ payload: events.payload, seq: events.seq })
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
      const artifacts =
        event.success && event.data.type === 'message/assistant' ? event.data.artifacts : undefined;
      if (artifacts?.length && start && final) {
        // A model-authored path alone cannot grant a Telegram reply access to a file.
        // Only file operations actually authorized and completed in this turn count.
        const receipts = await tx
          .selectDistinct({ path: sql<string>`${events.payload}->'args'->>'path'` })
          .from(events)
          .where(
            and(
              eq(events.sessionId, candidate.sessionId),
              eq(events.type, 'tool/call'),
              gt(events.seq, start.seq),
              lt(events.seq, final.seq),
              sql`${events.payload}->>'name' in ('read_file', 'write_file', 'edit_file')`,
              inArray(sql<string>`${events.payload}->'args'->>'path'`, artifacts),
              sql`exists (select 1 from ${events} as result
              where result.session_id = ${events.sessionId} and result.seq > ${events.seq}
                and result.seq < ${final.seq} and result.type = 'tool/result'
                and result.payload->>'callId' = ${events.payload}->>'callId'
                and result.payload->>'isError' = 'false'
                and (result.payload->'value'->>'path' = ${events.payload}->'args'->>'path'
                  or (${events.payload}->>'name' = 'read_file'
                    and jsonb_typeof(result.payload->'value'->'spilled') = 'string')))`,
            ),
          );
        if (receipts.length !== artifacts.length) {
          await tx
            .update(turns)
            .set({ state: 'failed' })
            .where(eq(turns.promptId, candidate.promptId));
          await tx
            .delete(artifactDeliveryReferences)
            .where(
              and(
                eq(artifactDeliveryReferences.deliveryKind, 'telegram_reply'),
                eq(artifactDeliveryReferences.deliveryId, candidate.promptId),
              ),
            );
          await this.journal(tx, candidate, 'failed', artifacts.length);
          return null;
        }
      }
      const responseVersions =
        event.success && event.data.type === 'message/assistant'
          ? event.data.artifactVersions
          : undefined;
      let pinnedVersions = responseVersions ?? [];
      let publicationError = false;
      let shouldPin = false;
      if (artifacts?.length) {
        const stored = candidate.pinned
          ? workspaceArtifactVersionsSchema.parse(candidate.pinned)
          : undefined;
        if (stored) {
          pinnedVersions = stored;
          publicationError =
            stored.length !== artifacts.length ||
            stored.some(
              (item) =>
                !item.artifactId ||
                !artifacts.includes(item.path) ||
                responseVersions?.some(
                  (expected) => expected.path === item.path && expected.version !== item.version,
                ),
            );
          shouldPin = !publicationError;
        } else if (candidate.workspaceUri) {
          const published = await tx
            .select({ artifact: publishedArtifacts })
            .from(publishedArtifacts)
            .innerJoin(workspaceCatalog, eq(workspaceCatalog.id, publishedArtifacts.workspaceId))
            .where(
              and(
                eq(workspaceCatalog.tenantId, connection.tenantId),
                eq(workspaceCatalog.workspaceUri, candidate.workspaceUri),
                eq(publishedArtifacts.operationId, candidate.promptId),
              ),
            );
          if (published.length) {
            publicationError =
              published.length !== artifacts.length ||
              published.some(
                (row) =>
                  !artifacts.includes(row.artifact.sourcePath) ||
                  responseVersions?.some(
                    (expected) =>
                      expected.path === row.artifact.sourcePath &&
                      expected.version !== row.artifact.hash,
                  ),
              );
            if (!publicationError) {
              pinnedVersions = artifacts.map((path) => {
                const row = published.find((item) => item.artifact.sourcePath === path)!.artifact;
                return {
                  path,
                  version: row.hash,
                  artifactId: row.id,
                  lineageId: row.lineageId,
                  artifactVersion: row.version,
                };
              });
              shouldPin = true;
            }
          } else {
            publicationError = responseVersions !== undefined;
          }
        } else {
          publicationError = responseVersions !== undefined;
        }
      }
      if (publicationError) {
        // New-format responses name immutable versions. Without their committed
        // publication there is no authority to read mutable workspace bytes.
        await tx
          .update(turns)
          .set({ state: 'failed' })
          .where(eq(turns.promptId, candidate.promptId));
        await tx
          .delete(artifactDeliveryReferences)
          .where(
            and(
              eq(artifactDeliveryReferences.deliveryKind, 'telegram_reply'),
              eq(artifactDeliveryReferences.deliveryId, candidate.promptId),
            ),
          );
        await this.journal(tx, candidate, 'failed', artifacts?.length ?? 0);
        return null;
      }
      if (shouldPin)
        await pinArtifactDeliveries(tx, {
          deliveryKind: 'telegram_reply',
          deliveryId: candidate.promptId,
          revisionIds: pinnedVersions.flatMap((item) => (item.artifactId ? [item.artifactId] : [])),
        });
      const text =
        event.success && event.data.type === 'message/assistant'
          ? event.data.content
              .flatMap((part) => (part.kind === 'text' ? [part.text] : []))
              .join('\n')
          : '';
      await tx
        .update(turns)
        .set({
          state: 'dispatching',
          artifactRevisions: pinnedVersions.some((item) => item.artifactId) ? pinnedVersions : null,
          nextAt: new Date(+at + (artifacts?.length ? 180_000 : 60_000)),
        })
        .where(eq(turns.promptId, candidate.promptId));
      const hasReport =
        event.success && event.data.type === 'message/assistant' && !!event.data.report;
      // Count requested deliverables; transport-owned summary documents are auxiliary.
      await this.journal(
        tx,
        candidate,
        'dispatching',
        (artifacts?.length ?? 0) + (hasReport ? 1 : 0),
      );
      return {
        promptId: candidate.promptId,
        messageId: candidate.messageId,
        sessionId: candidate.sessionId,
        ...(artifacts?.length ? { artifacts } : {}),
        ...(pinnedVersions.length ? { artifactVersions: pinnedVersions } : {}),
        ...(event.success && event.data.type === 'message/assistant' && event.data.report
          ? reportDelivery(text, event.data.report)
          : { text: text.trim() || failureText }),
      };
    });
  }

  async isClaimCurrent(connection: TelegramConnection, promptId: string): Promise<boolean> {
    const [current] = await this.db
      .select({ promptId: turns.promptId })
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
      .where(
        and(
          eq(turns.promptId, promptId),
          eq(turns.connectionId, connection.id),
          eq(turns.state, 'dispatching'),
          ownedChat(connection),
          isNull(sessions.closedAt),
          sql`not exists (select 1 from ${events} where ${events.sessionId} = ${turns.sessionId}
          and ${events.type} = 'message/removed' and ${events.payload}->>'promptId' = ${turns.promptId}::text)`,
        ),
      )
      .limit(1);
    return !!current;
  }

  async settle(
    promptId: string,
    result: WorkNotificationResult | { status: 'cancelled' },
    at: Date,
  ): Promise<void> {
    const outcome =
      result.status === 'rate_limited'
        ? {
            state: 'pending',
            nextAt: new Date(+at + Math.min(day, Math.max(1000, result.retryAfterSeconds * 1000))),
          }
        : { state: result.status };
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(turns).where(eq(turns.promptId, promptId));
      if (!row) return;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${row.sessionId}))`);
      const [settled] = await tx
        .update(turns)
        .set(outcome)
        .where(and(eq(turns.promptId, promptId), eq(turns.state, 'dispatching')))
        .returning();
      if (settled) {
        if (outcome.state !== 'pending')
          await tx
            .delete(artifactDeliveryReferences)
            .where(
              and(
                eq(artifactDeliveryReferences.deliveryKind, 'telegram_reply'),
                eq(artifactDeliveryReferences.deliveryId, promptId),
              ),
            );
        await this.journal(tx, settled, outcome.state);
      }
    });
  }
}
