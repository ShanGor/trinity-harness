import { and, eq, gte, isNull, ne, sql } from 'drizzle-orm';
import {
  parsePermissionPolicy,
  workChannelBindingSchema,
  workClarificationReplySchema,
  type WorkChannelBinding,
  type WorkClarificationReply,
  type WorkClarificationInbox,
} from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import type { Db } from './client.js';
import {
  personalWorkUpdates as notices,
  sessions,
  users,
  workChannelCursors as cursors,
  workChannelReplies as replies,
  workNotificationDeliveries as deliveries,
} from './schema.js';
import { PgSessionStore } from './session-store.js';

const replyWindowMs = 24 * 3600_000;

export class PgWorkClarificationStore implements WorkClarificationInbox {
  constructor(private readonly db: Db) {}

  async cursor(destination: string): Promise<string> {
    const [row] = await this.db.select().from(cursors).where(eq(cursors.destination, destination));
    return row?.cursor ?? '';
  }

  /** Discard a stale poll result if another worker has already advanced the cursor. */
  async advance(destination: string, previous: string, next: string): Promise<void> {
    if (next === previous) return;
    await this.db.transaction(async (tx) => {
      await tx.insert(cursors).values({ destination, cursor: '' }).onConflictDoNothing();
      await tx
        .update(cursors)
        .set({ cursor: next })
        .where(and(eq(cursors.destination, destination), eq(cursors.cursor, previous)));
    });
  }

  async admit(
    bindingInput: WorkChannelBinding,
    replyInput: WorkClarificationReply,
    now: Date,
    signal: AbortSignal,
  ): Promise<boolean> {
    const binding = workChannelBindingSchema.parse(bindingInput);
    const reply = workClarificationReplySchema.parse(replyInput);
    const received = Date.parse(reply.receivedAt);
    if (
      received < Date.parse(binding.enrolledAt) ||
      received < now.getTime() - replyWindowMs ||
      received > now.getTime() + 60_000
    )
      return false;
    signal.throwIfAborted();
    return this.db.transaction(async (tx) => {
      const match = and(
        eq(notices.noticeId, reply.noticeId),
        eq(notices.tenantId, binding.tenantId),
        eq(notices.userId, binding.userId),
        eq(notices.status, 'needs_input'),
        gte(
          notices.at,
          new Date(
            Math.max(now.getTime() - replyWindowMs, Date.parse(binding.enrolledAt)),
          ).toISOString(),
        ),
      );
      const [candidate] = await tx
        .select({ sessionId: notices.sessionId })
        .from(notices)
        .where(match);
      if (!candidate) return false;
      const { sessionId } = candidate;
      // The same lock as normal prompt admission serializes competing answers.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sessionId}))`);
      const [pending] = await tx
        .select({ policy: sessions.policy, at: notices.at, state: deliveries.state })
        .from(notices)
        .innerJoin(
          sessions,
          and(
            eq(sessions.id, notices.sessionId),
            eq(sessions.tenantId, binding.tenantId),
            eq(sessions.userId, binding.userId),
            eq(sessions.scope, 'personal'),
            sql`coalesce(${sessions.profile},'professional') = 'professional'`,
            isNull(sessions.closedAt),
          ),
        )
        .innerJoin(
          users,
          and(
            eq(users.id, binding.userId),
            eq(users.tenantId, binding.tenantId),
            eq(users.disabled, false),
            ne(users.role, 'viewer'),
          ),
        )
        .innerJoin(
          deliveries,
          and(
            eq(deliveries.noticeId, reply.noticeId),
            eq(deliveries.destination, binding.destination),
          ),
        )
        .where(match)
        .for('share', { of: [sessions, users] });
      if (!pending || !pending.policy || received < Date.parse(pending.at)) return false;
      if (pending.state === 'dispatching') throw new Error('Work notification still settling');
      if (pending.state !== 'accepted') return false;
      signal.throwIfAborted();
      const [receipt] = await tx
        .insert(replies)
        .values({
          destination: binding.destination,
          externalId: reply.externalId,
          noticeId: reply.noticeId,
        })
        .onConflictDoNothing()
        .returning({ externalId: replies.externalId });
      if (!receipt) return false;
      const promptId = newId();
      await new PgSessionStore(tx).append(
        sessionId,
        [
          {
            type: 'prompt/queued',
            eventId: promptId,
            promptId,
            at: now.toISOString(),
            actor: binding.userId,
            tenantId: binding.tenantId,
            content: [{ kind: 'text', text: reply.text }],
            clarificationNoticeId: reply.noticeId,
            policy: parsePermissionPolicy(pending.policy),
          },
        ],
        { actor: binding.userId },
      );
      await tx.delete(notices).where(match);
      return true;
    });
  }
}
