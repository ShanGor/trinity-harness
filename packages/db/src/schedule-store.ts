import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import {
  scheduleCreateSchema,
  scheduleDefinitionSchema,
  scheduleRecordSchema,
  inboxItemSchema,
  nextScheduleInstant,
  scheduledRequest,
  reviewWithinCatchupWindow,
  parsePermissionPolicy,
  sessionEventSchema,
  calendarSourceSchema,
  removedPromptIds,
  type Identity,
  type ScheduleCreate,
  type ScheduleRecord,
  type ScheduleStore,
  type InboxItem,
  type SessionEvent,
} from '@trinity-harness/contracts';
import { completedWorkStatus } from './work-status.js';
import type { Db } from './client.js';
import {
  assistantSchedules,
  scheduleOccurrences,
  sessions,
  sessionEvents,
  users,
  personalCalendarItems,
  personalWorkUpdates as workUpdates,
} from './schema.js';
import { computeEventHash, GENESIS_HASH, PgSessionStore } from './session-store.js';

function record(row: typeof assistantSchedules.$inferSelect): ScheduleRecord {
  return scheduleRecordSchema.parse({
    ...scheduleDefinitionSchema.parse(row.definition),
    id: row.id,
    revision: row.revision,
    enabled: row.enabled,
    nextFireAt: row.nextFireAt ? new Date(row.nextFireAt).toISOString() : null,
    createdAt: new Date(row.createdAt).toISOString(),
  });
}
function owned(identity: Identity) {
  return and(
    eq(assistantSchedules.tenantId, identity.tenantId),
    eq(assistantSchedules.userId, identity.userId),
  );
}

/** Due occurrences and queued user-delegated work commit in one PG transaction. */
export class PgScheduleStore implements ScheduleStore {
  constructor(private readonly db: Db) {}
  async assertRunAuthorized(sessionId: string, actor: string, promptSeq?: number): Promise<void> {
    const [run] = await this.db
      .select({ occurrence: scheduleOccurrences, schedule: assistantSchedules })
      .from(scheduleOccurrences)
      .innerJoin(assistantSchedules, eq(assistantSchedules.id, scheduleOccurrences.scheduleId))
      .where(
        sql`${scheduleOccurrences.id} = (
          select (q.payload->'trigger'->>'occurrenceId')::uuid from ${sessionEvents} q
          where q.session_id = ${sessionId} and q.type = 'prompt/queued'
          and q.payload->'trigger'->>'kind' = 'schedule'
          and (
            q.payload->'trigger'->>'continueWork' is distinct from 'true'
            or q.payload->>'promptId' = (
              select active.payload->>'eventId' from ${sessionEvents} active
              where active.session_id = ${sessionId} and active.seq = ${promptSeq ?? null}::bigint
            )
          )
          limit 1
        )`,
      )
      .limit(1);
    if (!run) return;
    const [calendar] = await this.db
      .select()
      .from(personalCalendarItems)
      .where(eq(personalCalendarItems.scheduleId, run.schedule.id));
    if (
      calendar &&
      (calendar.status !== 'active' ||
        run.schedule.revision !== run.occurrence.revision ||
        (calendar.definition as { kind?: unknown }).kind !== 'task')
    )
      throw new Error('Scheduled execution authorization changed');
    if (calendar?.source) {
      const origin = calendarSourceSchema.parse(calendar.source);
      const [originSession] = await this.db
        .select()
        .from(sessions)
        .where(eq(sessions.id, origin.sessionId));
      const sourceRows = await this.db
        .select()
        .from(sessionEvents)
        .where(eq(sessionEvents.sessionId, origin.sessionId))
        .orderBy(sessionEvents.seq);
      const sourceEvents = sourceRows.map((row) => sessionEventSchema.parse(row.payload));
      if (
        !originSession ||
        originSession.closedAt ||
        originSession.scope !== 'personal' ||
        originSession.userId !== actor ||
        originSession.tenantId !== run.schedule.tenantId ||
        removedPromptIds(sourceEvents).has(origin.eventId)
      )
        throw new Error('Scheduled execution authorization changed');
    }
    const definition = scheduleDefinitionSchema.parse(run.schedule.definition);
    if (definition.continueWork) {
      const [newer] = await this.db
        .select({ seq: sessionEvents.seq })
        .from(sessionEvents)
        .where(
          and(
            eq(sessionEvents.sessionId, sessionId),
            sql`${sessionEvents.seq} > ${definition.continuationSeq ?? -1}`,
            sql`${sessionEvents.type} in ('prompt/queued', 'message/user')`,
            sql`coalesce(${sessionEvents.payload}->>'promptId', ${sessionEvents.payload}->>'eventId')
             is distinct from ${run.occurrence.promptId}::text`,
          ),
        )
        .limit(1);
      if (newer) throw new Error('Scheduled execution authorization changed');
    }
    const [source] = await this.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, definition.sourceSessionId));
    const [target] = await this.db.select().from(sessions).where(eq(sessions.id, sessionId));
    const [owner] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, actor), eq(users.disabled, false)));
    if (
      !source ||
      !target ||
      !owner ||
      owner.role === 'viewer' ||
      source.closedAt ||
      target.closedAt ||
      source.userId !== actor ||
      target.userId !== actor ||
      run.occurrence.userId !== actor ||
      source.tenantId !== owner.tenantId ||
      source.tenantId !== target.tenantId ||
      source.workspaceUri !== target.workspaceUri ||
      (definition.sourcePolicy &&
        !isDeepStrictEqual(
          definition.sourcePolicy,
          parsePermissionPolicy(source.policy ?? 'workspace-write'),
        )) ||
      (definition.continueWork
        ? run.schedule.revision !== run.occurrence.revision || run.occurrence.status !== 'queued'
        : JSON.stringify(parsePermissionPolicy(source.policy ?? 'workspace-write')) !==
          target.policy)
    )
      throw new Error('Scheduled execution authorization changed');
  }
  async list(identity: Identity): Promise<ScheduleRecord[]> {
    const records = (
      await this.db
        .select()
        .from(assistantSchedules)
        .where(owned(identity))
        .orderBy(desc(assistantSchedules.createdAt))
        .limit(200)
    ).map(record);
    const calendar = await this.db
      .select({ id: personalCalendarItems.id, scheduleId: personalCalendarItems.scheduleId })
      .from(personalCalendarItems)
      .where(
        and(
          eq(personalCalendarItems.tenantId, identity.tenantId),
          eq(personalCalendarItems.userId, identity.userId),
        ),
      );
    return records.map((item) => {
      const link = calendar.find((c) => c.scheduleId === item.id);
      return link ? { ...item, calendarItemId: link.id } : item;
    });
  }
  async create(identity: Identity, raw: ScheduleCreate, at: Date): Promise<ScheduleRecord> {
    if (identity.role === 'viewer') throw new Error('Schedule permission denied');
    const input = scheduleCreateSchema.parse(raw);
    const { operationId, ...definition } = input;
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${identity.userId}, 2394))`,
      );
      const [previous] = await tx
        .select()
        .from(assistantSchedules)
        .where(and(owned(identity), eq(assistantSchedules.operationId, operationId)));
      if (previous) {
        const prior = scheduleDefinitionSchema.parse(previous.definition);
        delete prior.sourcePolicy;
        delete prior.continuationSeq;
        if (JSON.stringify(prior) !== JSON.stringify(definition))
          throw new Error('Schedule operation conflict');
        return record(previous);
      }
      const [source] = await tx
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.id, definition.sourceSessionId),
            eq(sessions.tenantId, identity.tenantId),
            eq(sessions.userId, identity.userId),
          ),
        );
      const [owner] = await tx
        .select()
        .from(users)
        .where(
          and(
            eq(users.id, identity.userId),
            eq(users.tenantId, identity.tenantId),
            eq(users.disabled, false),
          ),
        );
      if (
        !source ||
        source.closedAt ||
        source.profile === 'companion' ||
        source.sessionRole === 'main' ||
        source.scope !== 'personal' ||
        !source.workspaceUri ||
        !owner ||
        owner.role === 'viewer'
      )
        throw new Error('An owned personal Work session is required');
      let continuation:
        | { continuationSeq: number; sourcePolicy: ReturnType<typeof parsePermissionPolicy> }
        | undefined;
      if (definition.continueWork) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${source.id}))`);
        const [current] = await tx
          .select()
          .from(sessions)
          .where(eq(sessions.id, source.id))
          .for('share');
        const [last] = await tx
          .select({ seq: sessionEvents.seq, type: sessionEvents.type })
          .from(sessionEvents)
          .where(eq(sessionEvents.sessionId, source.id))
          .orderBy(desc(sessionEvents.seq))
          .limit(1);
        if (!current || current.closedAt || last?.type !== 'turn/end')
          throw new Error('Follow-up requires an idle Work session with a finished turn');
        continuation = {
          continuationSeq: Number(last.seq),
          sourcePolicy: parsePermissionPolicy(current.policy ?? 'workspace-write'),
        };
      }
      const count = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(assistantSchedules)
        .where(owned(identity));
      if ((count[0]?.n ?? 0) >= 200) throw new Error('Schedule limit reached');
      const next = nextScheduleInstant(definition, at);
      if (!next) throw new Error('Schedule must have a future occurrence');
      const [saved] = await tx
        .insert(assistantSchedules)
        .values({
          id: randomUUID(),
          tenantId: identity.tenantId,
          userId: identity.userId,
          operationId,
          revision: 1,
          definition: { ...definition, ...continuation },
          enabled: true,
          nextFireAt: next.toISOString(),
          reviewCatchupInitialized: true,
          createdAt: at.toISOString(),
        })
        .returning();
      return record(saved!);
    });
  }
  async setEnabled(
    identity: Identity,
    id: string,
    revision: number,
    enabled: boolean,
    at: Date,
  ): Promise<ScheduleRecord | null> {
    if (identity.role === 'viewer') throw new Error('Schedule permission denied');
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(assistantSchedules)
        .where(and(owned(identity), eq(assistantSchedules.id, id)))
        .for('update');
      if (!current || current.revision !== revision) return null;
      const [calendar] = await tx
        .select({ id: personalCalendarItems.id })
        .from(personalCalendarItems)
        .where(eq(personalCalendarItems.scheduleId, id));
      if (calendar) throw new Error('Manage linked schedules through Calendar');
      if (enabled) {
        const definition = scheduleDefinitionSchema.parse(current.definition);
        const [source] = await tx
          .select()
          .from(sessions)
          .where(eq(sessions.id, definition.sourceSessionId))
          .for('share');
        const [owner] = await tx
          .select()
          .from(users)
          .where(and(eq(users.id, identity.userId), eq(users.disabled, false)))
          .for('share');
        if (
          !source ||
          source.closedAt ||
          !source.workspaceUri ||
          source.scope !== 'personal' ||
          source.userId !== identity.userId ||
          source.tenantId !== identity.tenantId ||
          !owner ||
          owner.tenantId !== identity.tenantId ||
          owner.role === 'viewer' ||
          (definition.sourcePolicy &&
            !isDeepStrictEqual(
              definition.sourcePolicy,
              parsePermissionPolicy(source.policy ?? 'workspace-write'),
            ))
        )
          throw new Error(
            'Schedule source unavailable; create a replacement with an active Work session',
          );
      }
      const next = enabled
        ? nextScheduleInstant(scheduleDefinitionSchema.parse(current.definition), at)
        : null;
      if (enabled && !next) throw new Error('No future occurrence');
      const [updated] = await tx
        .update(assistantSchedules)
        .set({
          enabled,
          revision: revision + 1,
          nextFireAt: next?.toISOString() ?? null,
          reviewCatchupInitialized: true,
        })
        .where(eq(assistantSchedules.id, id))
        .returning();
      return record(updated!);
    });
  }
  async inbox(identity: Identity): Promise<InboxItem[]> {
    const scheduled = (
      await this.db
        .select({
          occurrence: scheduleOccurrences,
          outcome: sql<string>`case when ${scheduleOccurrences.status}='completed'
            then ${completedWorkStatus(sql`${scheduleOccurrences.sessionId}`, sql`${scheduleOccurrences.promptId}::text`)}
            else ${scheduleOccurrences.status} end`,
        })
        .from(scheduleOccurrences)
        .where(
          and(
            eq(scheduleOccurrences.tenantId, identity.tenantId),
            eq(scheduleOccurrences.userId, identity.userId),
          ),
        )
        .orderBy(desc(scheduleOccurrences.scheduledAt))
        .limit(100)
    ).map(({ occurrence: row, outcome }) =>
      inboxItemSchema.parse({
        id: row.id,
        scheduleId: row.scheduleId,
        title: row.title,
        status: outcome,
        reason: row.reason,
        attempts: row.attempts,
        retryAt: row.retryAt ? new Date(row.retryAt).toISOString() : null,
        sessionId: row.sessionId,
        at: new Date(row.scheduledAt).toISOString(),
        readAt: row.readAt ? new Date(row.readAt).toISOString() : null,
      }),
    );
    const work = await this.db
      .select({
        id: workUpdates.noticeId,
        title: sessions.title,
        status: workUpdates.status,
        sessionId: workUpdates.sessionId,
        at: workUpdates.at,
        readAt: workUpdates.readAt,
      })
      .from(workUpdates)
      .innerJoin(
        sessions,
        and(
          eq(sessions.id, workUpdates.sessionId),
          eq(sessions.userId, workUpdates.userId),
          eq(sessions.tenantId, workUpdates.tenantId),
          eq(sessions.scope, 'personal'),
          sql`${sessions.closedAt} is null`,
        ),
      )
      .where(
        and(eq(workUpdates.tenantId, identity.tenantId), eq(workUpdates.userId, identity.userId)),
      )
      .orderBy(desc(workUpdates.at))
      .limit(100);
    return [
      ...scheduled,
      ...work.map((item) =>
        inboxItemSchema.parse({
          ...item,
          scheduleId: null,
          title: item.title || 'Personal Work',
          at: new Date(item.at).toISOString(),
          readAt: item.readAt ? new Date(item.readAt).toISOString() : null,
        }),
      ),
    ]
      .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
      .slice(0, 100);
  }
  async acknowledge(identity: Identity, id: string, at: Date): Promise<void> {
    const updated = await this.db
      .update(workUpdates)
      .set({ readAt: at.toISOString(), pushAfter: null })
      .where(
        and(
          eq(workUpdates.noticeId, id),
          eq(workUpdates.tenantId, identity.tenantId),
          eq(workUpdates.userId, identity.userId),
        ),
      )
      .returning({ id: workUpdates.noticeId });
    if (updated.length) return;
    await this.db
      .update(scheduleOccurrences)
      .set({ readAt: at.toISOString() })
      .where(
        and(
          eq(scheduleOccurrences.id, id),
          eq(scheduleOccurrences.tenantId, identity.tenantId),
          eq(scheduleOccurrences.userId, identity.userId),
        ),
      );
  }
  async tick(at: Date, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    // Reconcile outcomes independently of queue retention or worker availability.
    await this.db.execute(sql`update schedule_occurrences o set status=case
      when e.type='prompt/discarded' or e.payload->>'reason'='aborted' then 'cancelled'
      when e.payload->>'reason'='completed' then 'completed' else 'failed' end,
      reason='outcome', read_at=null, task_push_attempts=0,
      task_push_after=case when exists (select 1 from personal_calendar_preferences p
        where p.tenant_id=o.tenant_id and p.user_id=o.user_id and p.subscription is not null
          and p.preferences->>'pushEnabled'='true' and p.preferences->>'taskUpdatesEnabled'='true')
        then ${at.toISOString()}::timestamptz else null end,
      retry_at=case when e.type='turn/end' and e.payload->>'reason'='error' and o.attempts < 3
        and exists (select 1 from assistant_schedules s where s.id=o.schedule_id and s.definition->>'consolidation' in ('review','memory'))
        and not exists (select 1 from session_events call where call.session_id=o.session_id and call.type='tool/call' and call.payload->>'name' is distinct from 'recall')
        then (e.payload->>'at')::timestamptz + interval '5 minutes' * greatest(1, o.attempts) else null end
      from session_events e where o.status='queued' and e.session_id=o.session_id
      and e.type in ('turn/end','prompt/discarded') and e.payload->>'promptId'=o.prompt_id::text`);
    await this.db.transaction(async (tx) => {
      const due = await tx
        .select()
        .from(assistantSchedules)
        .where(
          and(
            eq(assistantSchedules.enabled, true),
            isNotNull(assistantSchedules.nextFireAt),
            sql`(${assistantSchedules.definition}->>'consolidation' is null or not exists (
              select 1 from ${scheduleOccurrences} active where active.schedule_id = ${assistantSchedules.id} and active.status = 'queued'
            ))`,
            sql`(${assistantSchedules.definition}->>'consolidation' is null or not exists (
              select 1 from ${scheduleOccurrences} waiting where waiting.schedule_id = ${assistantSchedules.id}
              and waiting.revision = ${assistantSchedules.revision} and waiting.scheduled_at = ${assistantSchedules.nextFireAt}
              and waiting.status = 'failed' and waiting.retry_at > ${at.toISOString()}
            ))`,
            sql`(${assistantSchedules.nextFireAt} <= ${at.toISOString()} or
              (${assistantSchedules.definition}->>'consolidation' in ('review','memory') and not ${assistantSchedules.reviewCatchupInitialized}))`,
          ),
        )
        .orderBy(assistantSchedules.nextFireAt)
        .limit(50)
        .for('update', { skipLocked: true });
      for (const schedule of due) {
        signal?.throwIfAborted();
        const definition = scheduleDefinitionSchema.parse(schedule.definition);
        const review = !!definition.consolidation;
        let scheduledAt = new Date(schedule.nextFireAt!);
        // One-time migration recovery can discover dates skipped by the old scheduler.
        // Resumed revisions deliberately start at their recorded future instant.
        if (review && !schedule.reviewCatchupInitialized && schedule.revision === 1) {
          scheduledAt =
            nextScheduleInstant(definition, new Date(schedule.createdAt)) ?? scheduledAt;
        }
        const advance = async (after: Date): Promise<void> => {
          const next = nextScheduleInstant(definition, after);
          await tx
            .update(assistantSchedules)
            .set({
              nextFireAt: next?.toISOString() ?? null,
              enabled: !!next,
              reviewCatchupInitialized: true,
            })
            .where(eq(assistantSchedules.id, schedule.id));
        };
        if (scheduledAt > at) {
          await tx
            .update(assistantSchedules)
            .set({ reviewCatchupInitialized: true })
            .where(eq(assistantSchedules.id, schedule.id));
          continue;
        }
        const [previous] = await tx
          .select()
          .from(scheduleOccurrences)
          .where(
            and(
              eq(scheduleOccurrences.scheduleId, schedule.id),
              eq(scheduleOccurrences.revision, schedule.revision),
              eq(scheduleOccurrences.scheduledAt, scheduledAt.toISOString()),
            ),
          )
          .limit(1);
        if (review && previous?.status === 'queued') continue;
        if (review && (previous?.status === 'completed' || previous?.status === 'cancelled')) {
          await advance(scheduledAt);
          continue;
        }
        const attempt = Math.max(previous?.attempts ?? 0, previous?.sessionId ? 1 : 0) + 1;
        if (review && previous?.status === 'failed') {
          // Never rerun uncertain effects. Only pure recall-only failures can start a fresh attempt.
          const [effect] = previous.sessionId
            ? await tx
                .select({ seq: sessionEvents.seq })
                .from(sessionEvents)
                .where(
                  and(
                    eq(sessionEvents.sessionId, previous.sessionId),
                    eq(sessionEvents.type, 'tool/call'),
                    sql`${sessionEvents.payload}->>'name' is distinct from 'recall'`,
                  ),
                )
                .limit(1)
            : [];
          if (attempt > 3 || effect || !previous.retryAt) {
            await tx
              .update(scheduleOccurrences)
              .set({ retryAt: null })
              .where(eq(scheduleOccurrences.id, previous.id));
            await advance(scheduledAt);
            continue;
          }
          if (new Date(previous.retryAt) > at) continue;
        }
        // Expired history gets one visible gap marker, then jump into the bounded window.
        const expired = review && !reviewWithinCatchupWindow(definition, scheduledAt, at);
        if (definition.continueWork)
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext(${definition.sourceSessionId}))`,
          );
        const unchanged = definition.continueWork
          ? (
              await tx
                .select({ seq: sessionEvents.seq })
                .from(sessionEvents)
                .where(eq(sessionEvents.sessionId, definition.sourceSessionId))
                .orderBy(desc(sessionEvents.seq))
                .limit(1)
            )[0]?.seq === BigInt(definition.continuationSeq ?? -1)
          : true;
        const [source] = await tx
          .select()
          .from(sessions)
          .where(eq(sessions.id, definition.sourceSessionId))
          .for('share');
        const [owner] = await tx
          .select()
          .from(users)
          .where(and(eq(users.id, schedule.userId), eq(users.disabled, false)))
          .for('share');
        const [active] = await tx
          .select({ id: scheduleOccurrences.id })
          .from(scheduleOccurrences)
          .where(
            and(
              eq(scheduleOccurrences.scheduleId, schedule.id),
              eq(scheduleOccurrences.status, 'queued'),
            ),
          )
          .limit(1);
        const allowed =
          unchanged &&
          source &&
          owner &&
          !source.closedAt &&
          source.workspaceUri &&
          source.scope === 'personal' &&
          source.userId === schedule.userId &&
          source.tenantId === schedule.tenantId &&
          owner.tenantId === schedule.tenantId &&
          (definition.timing.kind !== 'calendar' || !!definition.sourcePolicy) &&
          (!definition.sourcePolicy ||
            isDeepStrictEqual(
              definition.sourcePolicy,
              parsePermissionPolicy(source.policy ?? 'workspace-write'),
            )) &&
          owner.role !== 'viewer';

        if (review && previous?.status === 'failed' && previous.sessionId && allowed) {
          const [original] = await tx
            .select()
            .from(sessions)
            .where(eq(sessions.id, previous.sessionId))
            .limit(1);
          if (
            !original ||
            original.closedAt ||
            original.workspaceUri !== source.workspaceUri ||
            original.userId !== source.userId ||
            original.tenantId !== source.tenantId ||
            original.policy !==
              JSON.stringify(parsePermissionPolicy(source.policy ?? 'workspace-write'))
          ) {
            await tx
              .update(scheduleOccurrences)
              .set({ retryAt: null, reason: 'access_revoked', readAt: null })
              .where(eq(scheduleOccurrences.id, previous.id));
            await tx
              .update(assistantSchedules)
              .set({ enabled: false, reviewCatchupInitialized: true })
              .where(eq(assistantSchedules.id, schedule.id));
            continue;
          }
        }
        // Reviews wait for active runs rather than losing a calendar day to overlap.
        if (review && active && allowed) continue;
        // Ordinary schedules retain their existing one-minute grace and skip policy.
        const reason = !allowed
          ? 'access_revoked'
          : expired
            ? 'expired'
            : !review && at.getTime() - scheduledAt.getTime() > 60_000
              ? 'missed'
              : active
                ? 'overlap'
                : 'due';
        const id = review && previous ? previous.id : randomUUID(),
          sessionId = definition.continueWork ? definition.sourceSessionId : randomUUID(),
          promptId = randomUUID();
        const values = {
          id,
          scheduleId: schedule.id,
          revision: schedule.revision,
          tenantId: schedule.tenantId,
          userId: schedule.userId,
          scheduledAt: scheduledAt.toISOString(),
          title: definition.title,
          sessionId: reason === 'due' ? sessionId : null,
          promptId: reason === 'due' ? promptId : null,
          status: reason === 'due' ? 'queued' : 'skipped',
          reason,
          attempts: reason === 'due' ? attempt : (previous?.attempts ?? 0),
          retryAt: null,
          readAt: null,
        };
        // The schedule row lock serializes retries and competing control workers.
        const [inserted] =
          review && previous
            ? await tx
                .update(scheduleOccurrences)
                .set(values)
                .where(eq(scheduleOccurrences.id, previous.id))
                .returning()
            : await tx.insert(scheduleOccurrences).values(values).onConflictDoNothing().returning();
        if (inserted && reason === 'due' && source) {
          const policy = parsePermissionPolicy(source.policy ?? 'workspace-write');
          if (!definition.continueWork)
            await tx.insert(sessions).values({
              id: sessionId,
              tenantId: schedule.tenantId,
              userId: schedule.userId,
              title: definition.title,
              workspaceUri: source.workspaceUri,
              kind: 'chat',
              profile: 'professional',
              workspaceMode: 'selected',
              sessionRole: 'side',
              creationOperationId: attempt > 1 ? promptId : id,
              originSessionId: source.id,
              scope: 'personal',
              policy: JSON.stringify(policy),
            });
          const events: SessionEvent[] = [
            {
              type: 'session/created',
              eventId: randomUUID(),
              at: at.toISOString(),
              workspaceUri: source.workspaceUri,
              kind: 'chat',
              profile: 'professional',
              workspaceMode: 'selected',
              sessionRole: 'side',
              creationOperationId: attempt > 1 ? promptId : id,
              originSessionId: source.id,
            },
            {
              type: 'prompt/queued',
              eventId: randomUUID(),
              promptId,
              at: at.toISOString(),
              actor: owner!.id,
              tenantId: schedule.tenantId,
              policy,
              content: [{ kind: 'text', text: scheduledRequest(definition, scheduledAt) }],
              trigger: {
                kind: 'schedule',
                ...(definition.continueWork ? { continueWork: true } : {}),
                ...(definition.consolidation
                  ? {
                      consolidation: definition.consolidation,
                      attempt,
                      ...(definition.mergeAcceptedFacts ? { mergeAcceptedFacts: true } : {}),
                    }
                  : {}),
                scheduleId: schedule.id,
                revision: schedule.revision,
                occurrenceId: id,
                scheduledAt: scheduledAt.toISOString(),
              },
            },
          ];
          if (definition.continueWork) {
            await new PgSessionStore(tx).append(sessionId, [events[1]!], {
              actor: schedule.userId,
              expectedLastSeq: definition.continuationSeq,
            });
          } else {
            // Same append lock, sequence, schema and hash semantics as SessionStore.
            await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sessionId}))`);
            let hash = GENESIS_HASH;
            for (const [index, raw] of events.entries()) {
              const event = sessionEventSchema.parse(raw);
              hash = computeEventHash(sessionId, index + 1, hash, event);
              await tx.insert(sessionEvents).values({
                sessionId,
                seq: BigInt(index + 1),
                type: event.type,
                payload: event,
                actor: schedule.userId,
                prevHash: hash,
              });
            }
          }
        }
        // Keep the review cursor on its day until a durable terminal result is reconciled.
        if (review && reason === 'due') {
          await tx
            .update(assistantSchedules)
            .set({ nextFireAt: scheduledAt.toISOString(), reviewCatchupInitialized: true })
            .where(eq(assistantSchedules.id, schedule.id));
          continue;
        }
        if (review && expired && allowed) {
          let oldest = nextScheduleInstant(definition, new Date(at.getTime() - 8 * 86_400_000));
          while (oldest && oldest <= at && !reviewWithinCatchupWindow(definition, oldest, at)) {
            oldest = nextScheduleInstant(definition, oldest);
          }
          await tx
            .update(assistantSchedules)
            .set({
              nextFireAt: oldest?.toISOString() ?? null,
              enabled: !!oldest,
              reviewCatchupInitialized: true,
            })
            .where(eq(assistantSchedules.id, schedule.id));
          continue;
        }
        const next = nextScheduleInstant(definition, review ? scheduledAt : at);
        await tx
          .update(assistantSchedules)
          .set({
            nextFireAt: next?.toISOString() ?? null,
            enabled: !!next && !!allowed,
            reviewCatchupInitialized: true,
          })
          .where(eq(assistantSchedules.id, schedule.id));
      }
    });
  }
}
