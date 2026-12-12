import { companionEpisodes } from './schema.js';
import { completedWorkStatus } from './work-status.js';
import { createHash } from 'node:crypto';

import type { SessionEvent } from '@trinity-harness/contracts';
import {
  assertSteeringAppend,
  projectMessages,
  sessionEventSchema,
  topicEpisodeSchema,
  suggestTopic,
} from '@trinity-harness/contracts';
import type { AppendOptions, Message, SeqRange, SessionStore } from '@trinity-harness/contracts';
import { and, asc, desc, eq, gt, lt, lte, sql } from 'drizzle-orm';

import type { Db } from './client.js';
import { sessionEvents, sessions, conversationEpisodes } from './schema.js';

/** prev_hash of the first event in a session. */
export const GENESIS_HASH = 'GENESIS';

/** Deterministic JSON (sorted object keys) so the hash chain is stable. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function computeEventHash(
  sessionId: string,
  seq: number,
  prevHash: string,
  payload: SessionEvent,
): string {
  return createHash('sha256')
    .update(`${sessionId}|${seq}|${prevHash}|${canonicalJson(payload)}`)
    .digest('hex');
}

/**
 * PostgreSQL-backed {@link SessionStore} (docs/design.md §7).
 *
 * Concurrency: `append` takes a per-session advisory transaction lock
 * (`pg_advisory_xact_lock`) before reading `max(seq)`, which guarantees
 * monotonic `(session_id, seq)` across concurrent writers.
 */
export class PgSessionStore implements SessionStore {
  constructor(private readonly db: Pick<Db, 'select' | 'transaction' | 'delete'>) {}

  async append(
    sessionId: string,
    events: readonly SessionEvent[],
    opts?: AppendOptions,
  ): Promise<SeqRange> {
    if (events.length === 0) {
      throw new Error('append requires at least one event');
    }
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sessionId}))`);

      const [last] = await tx
        .select({ seq: sessionEvents.seq, prevHash: sessionEvents.prevHash })
        .from(sessionEvents)
        .where(eq(sessionEvents.sessionId, sessionId))
        .orderBy(desc(sessionEvents.seq))
        .limit(1);

      if (events.length === 1 && events[0]?.type === 'session/created' && last)
        return { from: 1, to: 1 };

      if (opts?.expectedLastSeq !== undefined && opts.expectedLastSeq !== Number(last?.seq ?? 0))
        throw Object.assign(new Error('Conversation changed; refresh and retry.'), {
          code: 'SESSION_CONFLICT',
        });

      if (events.length === 1 && events[0]?.type === 'activity/reference') {
        const reference = events[0];
        const [prior] = await tx
          .select({ seq: sessionEvents.seq })
          .from(sessionEvents)
          .where(
            and(
              eq(sessionEvents.sessionId, sessionId),
              eq(sessionEvents.type, 'activity/reference'),
              sql`${sessionEvents.payload}->>'sourceSessionId' = ${reference.sourceSessionId}`,
              sql`${sessionEvents.payload}->>'sourceEventId' = ${reference.sourceEventId}`,
            ),
          )
          .limit(1);
        if (prior) return { from: Number(prior.seq), to: Number(prior.seq) };
      }

      if (
        events.some(
          (event) =>
            event.type === 'steering/accepted' ||
            event.type === 'turn/finalizing' ||
            (event.type === 'turn/end' && event.reason === 'completed'),
        )
      ) {
        const rows = await tx
          .select()
          .from(sessionEvents)
          .where(eq(sessionEvents.sessionId, sessionId))
          .orderBy(asc(sessionEvents.seq));
        const history = rows.map((row) => sessionEventSchema.parse(row.payload));
        const accepted =
          events.length === 1 && events[0]?.type === 'steering/accepted' ? events[0] : undefined;
        const duplicate = accepted
          ? history.findIndex(
              (event) => event.type === 'steering/accepted' && event.inputId === accepted.inputId,
            )
          : -1;
        if (duplicate >= 0) {
          if (
            canonicalJson({ ...history[duplicate], at: '', eventId: '' }) !==
            canonicalJson({ ...accepted, at: '', eventId: '' })
          )
            throw Object.assign(new Error('Input ID already used.'), { code: 'STEERING_CONFLICT' });
          return { from: Number(rows[duplicate]!.seq), to: Number(rows[duplicate]!.seq) };
        }
        assertSteeringAppend(history, events);
      }

      let seq = last ? last.seq + 1n : 1n;
      let prevHash = last?.prevHash ?? GENESIS_HASH;
      const from = seq;
      const actor = opts?.actor ?? 'system';

      for (const raw of events) {
        // Narrow at the DB boundary (AGENTS.md §4.1): never trust caller shapes.
        const event = sessionEventSchema.parse(raw);
        const hash = computeEventHash(sessionId, Number(seq), prevHash, event);
        await tx.insert(sessionEvents).values({
          sessionId,
          seq,
          type: event.type,
          payload: event,
          actor,
          prevHash: hash,
        });
        // Keep one actionable update per personal Work. Opening a later prompt clears
        // the previous notice. Scheduled executions use their own occurrence inbox.
        if (event.type === 'turn/end' || event.type === 'approval/requested') {
          const noDeferredNotice = sql`not exists(select 1 from session_events request
            join private_message_outbox m on m.id::text=request.payload->>'approvalId'
            where request.session_id=personal_work_updates.session_id
            and request.payload->>'eventId'=personal_work_updates.notice_id::text
            and request.type='approval/requested' and m.state='awaiting_approval')`;
          const terminalPrompt = event.type === 'turn/end' ? (event.promptId ?? null) : null;
          let status: string | ReturnType<typeof completedWorkStatus> = 'needs_approval';
          if (event.type === 'turn/end') {
            status =
              event.reason === 'completed'
                ? completedWorkStatus(sql`s.id`, sql`${event.promptId ?? null}::text`)
                : event.reason === 'aborted'
                  ? 'cancelled'
                  : 'failed';
          }
          await tx.execute(sql`insert into personal_work_updates
            (session_id,notice_id,tenant_id,user_id,status,at,push_after)
            select s.id,${event.eventId}::uuid,s.tenant_id,s.user_id,
              ${status},
              ${event.at}::timestamptz,case when p.subscription is not null and p.preferences->>'pushEnabled'='true'
                and p.preferences->>'taskUpdatesEnabled'='true' then ${event.at}::timestamptz end
            from sessions s left join personal_calendar_preferences p on p.tenant_id=s.tenant_id and p.user_id=s.user_id
            where s.id=${sessionId} and coalesce(s.profile,'professional')='professional' and s.session_role is distinct from 'main' and s.scope='personal' and s.closed_at is null
              and (${event.type === 'approval/requested'} or not exists(select 1 from session_events e where e.session_id=s.id
                and e.type in ('message/user','prompt/queued') and e.payload->'trigger'->>'kind'='schedule'
                and (${terminalPrompt}::text is null
                  or coalesce(e.payload->>'promptId',e.payload->>'eventId')=${terminalPrompt}::text)))
            on conflict(session_id) do update set notice_id=excluded.notice_id,status=excluded.status,
              at=excluded.at,push_after=excluded.push_after,attempts=0,read_at=null
              where ${event.type === 'approval/requested'} or ${noDeferredNotice}`);
          // A scheduled run may have ended while an approval was outstanding.
          if (event.type === 'turn/end')
            await tx.execute(
              sql`delete from personal_work_updates where session_id=${sessionId} and status='needs_approval' and ${noDeferredNotice}`,
            );
        } else if (event.type === 'message/delivery' && event.delivery.kind === 'agent') {
          // Delivery is a separate projection. Retain the original notice identity,
          // timestamp/read state and completion events while refreshing its label.
          await tx.execute(sql`update personal_work_updates u
            set status = ${completedWorkStatus(sql`u.session_id`, sql`${event.delivery.promptId}::text`)}
            from session_events terminal where u.session_id=${sessionId}
              and terminal.session_id=u.session_id and terminal.type='turn/end'
              and terminal.payload->>'eventId'=u.notice_id::text
              and terminal.payload->>'promptId'=${event.delivery.promptId}
              and terminal.payload->>'reason'='completed'`);
        } else if (event.type === 'message/removed') {
          await tx.execute(sql`delete from personal_work_updates u using session_events notice
            where u.session_id=${sessionId} and notice.session_id=u.session_id and notice.payload->>'eventId'=u.notice_id::text
              and notice.payload->>'promptId'=${event.promptId}`);
        } else if (event.type === 'approval/resolved') {
          await tx.execute(sql`delete from personal_work_updates u using session_events request
            where u.session_id=${sessionId} and u.status='needs_approval' and request.session_id=u.session_id
            and request.type='approval/requested' and request.payload->>'eventId'=u.notice_id::text
            and request.payload->>'approvalId'=${event.approvalId}`);
        } else if (event.type === 'message/user') {
          await tx.execute(sql`delete from personal_work_updates where session_id=${sessionId}`);
        }
        if (event.type === 'turn/end' && event.reason === 'completed' && event.promptId) {
          const [owner] = await tx
            .select()
            .from(sessions)
            .where(eq(sessions.id, sessionId))
            .limit(1);
          if (owner && owner.scope === 'personal') {
            const [source] = await tx
              .select()
              .from(sessionEvents)
              .where(
                and(
                  eq(sessionEvents.sessionId, sessionId),
                  sql`${sessionEvents.payload}->>'eventId' = ${event.promptId}`,
                ),
              )
              .limit(1);
            if (source) {
              const user = sessionEventSchema.parse(source.payload);
              const [answer] = await tx
                .select()
                .from(sessionEvents)
                .where(
                  and(
                    eq(sessionEvents.sessionId, sessionId),
                    eq(sessionEvents.type, 'message/assistant'),
                    gt(sessionEvents.seq, source.seq),
                    lte(sessionEvents.seq, seq),
                  ),
                )
                .orderBy(desc(sessionEvents.seq))
                .limit(1);
              const final = answer ? sessionEventSchema.parse(answer.payload) : null;
              if (
                user.type === 'message/user' &&
                !user.trigger?.consolidation &&
                !(
                  owner.profile === 'companion' &&
                  /^(forget|忘记)\s*[:：]/iu.test(
                    user.content
                      .flatMap((block) => (block.kind === 'text' ? [block.text] : []))
                      .join('\n')
                      .trim(),
                  )
                ) &&
                final?.type === 'message/assistant' &&
                final.phase !== 'progress'
              ) {
                const text = (content: typeof user.content): string =>
                  content
                    .filter((block) => block.kind === 'text')
                    .map((block) => (block.kind === 'text' ? block.text : ''))
                    .join('\n');
                const episodeTable =
                  owner.profile === 'companion' ? companionEpisodes : conversationEpisodes;
                const prior = await tx
                  .select()
                  .from(episodeTable)
                  .where(
                    and(
                      eq(episodeTable.tenantId, owner.tenantId),
                      eq(episodeTable.userId, owner.userId),
                      ...(owner.profile === 'companion'
                        ? [eq(companionEpisodes.space, owner.companionSpace!)]
                        : []),
                    ),
                  )
                  .orderBy(desc(episodeTable.id))
                  .limit(12);
                const supplementRows = await tx
                  .select()
                  .from(sessionEvents)
                  .where(
                    and(
                      eq(sessionEvents.sessionId, sessionId),
                      eq(sessionEvents.type, 'steering/accepted'),
                      sql`${sessionEvents.payload}->>'promptId' = ${user.eventId}`,
                    ),
                  )
                  .orderBy(asc(sessionEvents.seq));
                const supplements = supplementRows
                  .map((row) => sessionEventSchema.parse(row.payload))
                  .flatMap((event) =>
                    event.type === 'steering/accepted' ? [text(event.content)] : [],
                  )
                  .join('\n');
                const request = supplements
                  ? `${text(user.content).slice(0, 2000)}\n[User supplements]\n${supplements.slice(-1900)}`
                  : text(user.content).slice(0, 4000);
                const [selection] = await tx
                  .select()
                  .from(sessionEvents)
                  .where(
                    and(
                      eq(sessionEvents.sessionId, sessionId),
                      eq(sessionEvents.type, 'memory/selection'),
                      sql`${sessionEvents.payload}->'receipt'->>'promptId' = ${user.eventId}`,
                    ),
                  )
                  .orderBy(desc(sessionEvents.seq))
                  .limit(1);
                const selectionEvent = selection
                  ? sessionEventSchema.parse(selection.payload)
                  : null;
                const episode = topicEpisodeSchema.parse({
                  policyRevision:
                    selectionEvent?.type === 'memory/selection'
                      ? selectionEvent.receipt.policyRevision
                      : 0,
                  answerSeq: Number(answer!.seq),
                  episodeId: user.eventId,
                  promptId: user.eventId,
                  sessionId,
                  fromSeq: Number(source.seq),
                  toSeq: Number(seq),
                  at: user.at,
                  request,
                  outcome: text(final.content).slice(0, 6000),
                  topic: suggestTopic(
                    request,
                    prior.map((row) => topicEpisodeSchema.parse(row.payload)),
                  ),
                  excluded: false,
                });
                await tx
                  .insert(episodeTable)
                  .values({
                    tenantId: owner.tenantId,
                    userId: owner.userId,
                    ...(owner.profile === 'companion' ? { space: owner.companionSpace! } : {}),
                    sessionId,
                    promptId: user.eventId,
                    payload: episode,
                  })
                  .onConflictDoNothing();
              }
            }
          }
        }
        prevHash = hash;
        seq += 1n;
      }

      return { from: Number(from), to: Number(seq - 1n) };
    });
  }

  async load(sessionId: string, opts?: { toSeq?: number }): Promise<SessionEvent[]> {
    const conditions = [eq(sessionEvents.sessionId, sessionId)];
    if (opts?.toSeq !== undefined) {
      conditions.push(lte(sessionEvents.seq, BigInt(opts.toSeq)));
    }
    const rows = await this.db
      .select()
      .from(sessionEvents)
      .where(and(...conditions))
      .orderBy(asc(sessionEvents.seq));
    return rows.map((row) => sessionEventSchema.parse(row.payload));
  }

  async loadRange(
    sessionId: string,
    opts: { afterSeq: number; toSeq?: number },
  ): Promise<{ seq: number; event: SessionEvent }[]> {
    const conditions = [
      eq(sessionEvents.sessionId, sessionId),
      gt(sessionEvents.seq, BigInt(opts.afterSeq)),
    ];
    if (opts.toSeq !== undefined) {
      conditions.push(lte(sessionEvents.seq, BigInt(opts.toSeq)));
    }
    const rows = await this.db
      .select()
      .from(sessionEvents)
      .where(and(...conditions))
      .orderBy(asc(sessionEvents.seq));
    return rows.map((row) => ({
      seq: Number(row.seq),
      event: sessionEventSchema.parse(row.payload),
    }));
  }

  async loadPage(
    sessionId: string,
    opts: { beforeSeq?: number; limit: number },
  ): Promise<{
    entries: { seq: number; event: SessionEvent }[];
    nextBefore: number | null;
    lastSeq: number;
  }> {
    const rows = await this.db
      .select()
      .from(sessionEvents)
      .where(
        and(
          eq(sessionEvents.sessionId, sessionId),
          opts.beforeSeq === undefined ? undefined : lt(sessionEvents.seq, BigInt(opts.beforeSeq)),
        ),
      )
      .orderBy(desc(sessionEvents.seq))
      .limit(Math.min(300, opts.limit) + 1);
    const page = rows.slice(0, opts.limit).reverse();
    return {
      entries: page.map((row) => ({
        seq: Number(row.seq),
        event: sessionEventSchema.parse(row.payload),
      })),
      nextBefore: rows.length > opts.limit ? Number(page[0]!.seq) : null,
      lastSeq: Number(rows[0]?.seq ?? 0),
    };
  }

  async projectMessages(sessionId: string): Promise<Message[]> {
    return projectMessages(await this.load(sessionId));
  }

  /**
   * M3 sanctioned append-only exception (see SessionStore.remove in contracts):
   * removing a just-appended user prompt that the permission policy rejected
   * before the turn started. The PG trigger `session_events_append_only`
   * enforces the narrow contract (only a `message/user` TAIL row may go —
   * see migration 0003); a violation surfaces as a query error.
   */
  async remove(sessionId: string, seq: number): Promise<void> {
    await this.db
      .delete(sessionEvents)
      .where(and(eq(sessionEvents.sessionId, sessionId), eq(sessionEvents.seq, BigInt(seq))));
  }
}
