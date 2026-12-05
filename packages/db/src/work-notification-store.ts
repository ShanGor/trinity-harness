import { and, asc, eq, gte, inArray, isNull, lte, ne, notExists } from 'drizzle-orm';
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
  sessions,
  users,
  workNotificationDeliveries as deliveries,
} from './schema.js';

export class PgWorkNotificationStore {
  constructor(private readonly db: Db) {}

  async tick(
    target: { tenantId: string; userId: string; destination: string; enrolledAt: string },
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
            eq(sessions.kind, 'work'),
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
