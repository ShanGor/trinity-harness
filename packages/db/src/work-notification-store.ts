import { and, asc, eq, gte, inArray, isNull, lte, ne, notExists, sql } from 'drizzle-orm';
import {
  calendarPreferencesSchema,
  defaultCalendarPreferences,
  workNotificationKindSchema,
  type WorkNotificationDeliveryPort,
} from '@trinity-harness/contracts';
import { quietUntil } from './calendar-quiet-hours.js';
import type { Db } from './client.js';
import {
  personalCalendarPreferences as preferences,
  personalWorkUpdates as notices,
  privateMessageOutbox as messages,
  sessionEvents,
  sessions,
  users,
  workNotificationDeliveries as deliveries,
} from './schema.js';

export class PgWorkNotificationStore {
  constructor(private readonly db: Db) {}

  async tick(
    target: {
      tenantId: string;
      userId: string;
      destination: string;
      enrolledAt: string;
      agentMessageDestination?: string;
    },
    sender: WorkNotificationDeliveryPort,
    at: Date,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    const now = at.toISOString();
    const oldest = new Date(Math.max(at.getTime() - 24 * 3600_000, Date.parse(target.enrolledAt)));
    const activeNotice = and(
      eq(notices.tenantId, target.tenantId),
      eq(notices.userId, target.userId),
      isNull(notices.readAt),
      gte(notices.at, oldest.toISOString()),
      lte(notices.at, now),
      inArray(notices.status, workNotificationKindSchema.options),
    );

    const claim = await this.db.transaction(async (tx) => {
      // Expired claims cannot be retried: a previous worker may already have sent them.
      await tx
        .update(deliveries)
        .set({ state: 'unknown' })
        .where(
          and(
            eq(deliveries.destination, target.destination),
            eq(deliveries.state, 'dispatching'),
            lte(deliveries.dueAt, now),
          ),
        );
      const latest = await tx
        .select({ noticeId: notices.noticeId })
        .from(notices)
        .where(
          and(
            activeNotice,
            notExists(
              tx
                .select({ noticeId: deliveries.noticeId })
                .from(deliveries)
                .where(
                  and(
                    eq(deliveries.destination, target.destination),
                    eq(deliveries.noticeId, notices.noticeId),
                  ),
                ),
            ),
          ),
        )
        .orderBy(asc(notices.at), asc(notices.noticeId))
        .limit(3);
      if (latest.length) {
        await tx
          .insert(deliveries)
          .values(
            latest.map(({ noticeId }) => ({
              noticeId,
              destination: target.destination,
              state: 'queued',
              dueAt: now,
            })),
          )
          .onConflictDoNothing();
      }
      const [pending] = await tx
        .select()
        .from(deliveries)
        .where(
          and(
            eq(deliveries.destination, target.destination),
            eq(deliveries.state, 'queued'),
            lte(deliveries.dueAt, now),
          ),
        )
        .orderBy(asc(deliveries.dueAt), asc(deliveries.noticeId))
        .limit(1)
        .for('update', { skipLocked: true });
      if (!pending) return undefined;
      await tx
        .update(deliveries)
        .set({ state: 'dispatching', dueAt: new Date(at.getTime() + 30_000).toISOString() })
        .where(
          and(
            eq(deliveries.noticeId, pending.noticeId),
            eq(deliveries.destination, target.destination),
          ),
        );
      return pending;
    });
    if (!claim) return;

    // The claim commits before the provider call. Locks here fence acknowledgment,
    // closure and account changes at the actual send boundary.
    await this.db.transaction(async (tx) => {
      const key = and(
        eq(deliveries.noticeId, claim.noticeId),
        eq(deliveries.destination, target.destination),
      );
      const [entry] = await tx.select().from(deliveries).where(key).for('update');
      if (entry?.state !== 'dispatching') return;
      const [notice] = await tx
        .select({
          status: notices.status,
          deliveryOnly: sql<boolean>`exists (select 1 from session_events terminal
            join session_events completion on completion.session_id=terminal.session_id
              and completion.type='task/completion' and completion.seq < terminal.seq
              and completion.payload->>'promptId'=terminal.payload->>'promptId'
            join session_events outcome on outcome.session_id=completion.session_id
              and outcome.type='task/outcome' and outcome.seq < completion.seq
              and outcome.payload->>'eventId'=completion.payload->>'outcomeId'
            where terminal.session_id=${notices.sessionId} and terminal.type='turn/end'
              and terminal.payload->>'eventId'=${notices.noticeId}::text
              and outcome.payload->>'deliveryOnly'='true')`,
          sessionId: notices.sessionId,
          timezone: users.historyTimezone,
        })
        .from(notices)
        .innerJoin(
          sessions,
          and(
            eq(sessions.id, notices.sessionId),
            eq(sessions.userId, notices.userId),
            eq(sessions.tenantId, notices.tenantId),
            eq(sessions.scope, 'personal'),
            sql`coalesce(${sessions.profile},'professional') = 'professional'`,
            isNull(sessions.closedAt),
          ),
        )
        .innerJoin(
          users,
          and(
            eq(users.id, notices.userId),
            eq(users.tenantId, notices.tenantId),
            eq(users.disabled, false),
            ne(users.role, 'viewer'),
          ),
        )
        .where(and(activeNotice, eq(notices.noticeId, claim.noticeId)))
        .for('share', { of: [sessions, users, notices] });
      const kind = workNotificationKindSchema.safeParse(notice?.status);
      if (!notice || !kind.success) {
        await tx.update(deliveries).set({ state: 'cancelled' }).where(key);
        return;
      }
      if (kind.data === 'completed' || (kind.data === 'partial' && notice.deliveryOnly)) {
        // A successful Work turn can have one completion notification per destination.
        // Its immediate approved message takes precedence over the generic notice.
        const sends = await tx
          .select({ state: messages.state })
          .from(messages)
          .innerJoin(
            sessionEvents,
            and(
              eq(sessionEvents.sessionId, messages.sessionId),
              eq(sessionEvents.type, 'turn/end'),
              sql`${sessionEvents.payload}->>'eventId' = ${claim.noticeId}`,
              sql`${sessionEvents.payload}->>'promptId' = ${messages.promptId}::text`,
            ),
          )
          .where(
            and(
              eq(messages.sessionId, notice.sessionId),
              isNull(messages.manualSource),
              eq(messages.tenantId, target.tenantId),
              eq(messages.userId, target.userId),
              eq(messages.destination, target.agentMessageDestination ?? target.destination),
              inArray(messages.state, ['accepted', 'unknown', 'queued', 'dispatching']),
              sql`exists (
              select 1 from session_events call
              join session_events prompt on prompt.session_id = call.session_id
                and prompt.type = 'message/user'
                and prompt.payload->>'eventId' = ${messages.promptId}::text
                and prompt.seq < call.seq
              where call.session_id = ${messages.sessionId}
                and call.seq < ${sessionEvents.seq}
                and call.type = 'tool/call'
                and call.payload->>'callId' = ${messages.callId}
                and call.payload->>'name' = 'send_message'
                and call.payload->>'privateMessageDestination' = ${messages.destination}
                and call.payload->'args'->>'sendAt' is null
                and call.payload->'args'->>'deferApproval' is null
            )`,
            ),
          );
        if (sends.some(({ state }) => state === 'accepted' || state === 'unknown')) {
          await tx.update(deliveries).set({ state: 'cancelled' }).where(key);
          return;
        }
        if (sends.length) {
          await tx
            .update(deliveries)
            .set({
              state: 'queued',
              dueAt: new Date(at.getTime() + 30_000).toISOString(),
            })
            .where(key);
          return;
        }
      }
      const [configuration] = await tx
        .select({ prefs: preferences.preferences })
        .from(preferences)
        .where(
          and(eq(preferences.tenantId, target.tenantId), eq(preferences.userId, target.userId)),
        )
        .for('share');
      const prefs = calendarPreferencesSchema.parse(
        configuration?.prefs ?? {
          ...defaultCalendarPreferences,
          timezone: notice.timezone ?? 'UTC',
        },
      );
      const deferUntil = quietUntil(at, prefs);
      if (deferUntil) {
        await tx.update(deliveries).set({ state: 'queued', dueAt: deferUntil }).where(key);
        return;
      }
      signal.throwIfAborted();
      const result =
        kind.data === 'needs_input'
          ? await sender.send(kind.data, signal, claim.noticeId)
          : await sender.send(kind.data, signal);
      const attempts = entry.attempts + 1;
      if (
        result.status === 'rate_limited' &&
        attempts < 3 &&
        result.retryAfterSeconds * 1000 < 24 * 3600_000
      ) {
        const retry = Math.max(1, result.retryAfterSeconds);
        await tx
          .update(deliveries)
          .set({
            state: 'queued',
            dueAt: new Date(at.getTime() + retry * 1000).toISOString(),
            attempts,
          })
          .where(key);
        return;
      }
      await tx
        .update(deliveries)
        .set({
          state: result.status === 'rate_limited' ? 'failed' : result.status,
          receipt: result.status === 'accepted' ? (result.receipt ?? null) : null,
          attempts,
        })
        .where(key);
    });
  }
}
