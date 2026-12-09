import { and, asc, eq, inArray, isNull, ne, notExists, sql } from 'drizzle-orm';
import {
  deferredToolTicketSchema,
  userMessageEventSchema,
  type DeferredToolApprovalPort,
  type DeferredToolDecisionPort,
  type DeferredToolTicket,
  type DeferredToolState,
  type TurnTask,
  type SessionEvent,
  type SessionEventPublisher,
} from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import type { Db } from './client.js';
import {
  approvals,
  deferredToolApprovals as waits,
  sessionEvents,
  sessions,
  users,
} from './schema.js';
import { PgSessionStore } from './session-store.js';

type Owner = { sessionId: string; tenantId: string; userId: string };
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

function stale(ticket: DeferredToolTicket) {
  return sql`exists (select 1 from session_events e where e.session_id = ${ticket.sessionId}::uuid
    and e.seq > ${ticket.promptSeq} and (
      e.type in ('message/user','prompt/queued','session/closed')
      or (e.type in ('message/removed','turn/end','prompt/discarded') and e.payload->>'promptId'=${ticket.promptId})
      or (e.type='turn/cancel_requested' and (e.payload->>'throughPromptSeq')::bigint >= ${ticket.cancellationSeq})
      or (e.type='steering/accepted' and e.seq > ${ticket.callSeq})
    ))`;
}
const ownerOf = (ticket: DeferredToolTicket): Owner => ({
  sessionId: ticket.sessionId,
  tenantId: ticket.tenantId,
  userId: ticket.actor,
});

export class PgDeferredToolApprovalStore
  implements DeferredToolApprovalPort, DeferredToolDecisionPort
{
  constructor(
    private readonly db: Db,
    private readonly publisher?: SessionEventPublisher,
  ) {}

  private async publish(sessionId: string, seq: number, event: SessionEvent): Promise<void> {
    try {
      await this.publisher?.publish(sessionId, [{ seq, event }]);
    } catch {
      // Delivery replays from PostgreSQL if publication fails.
      console.warn('[tool-approval] event publication unavailable');
    }
  }

  private async authorized(tx: Tx, owner: Owner): Promise<boolean> {
    const [session] = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .innerJoin(
        users,
        and(
          eq(users.id, sessions.userId),
          eq(users.tenantId, sessions.tenantId),
          eq(users.disabled, false),
          ne(users.role, 'viewer'),
        ),
      )
      .where(
        and(
          eq(sessions.id, owner.sessionId),
          eq(sessions.userId, owner.userId),
          eq(sessions.tenantId, owner.tenantId),
          sql`coalesce(${sessions.profile},'professional') = 'professional'`,
          eq(sessions.scope, 'personal'),
          isNull(sessions.closedAt),
        ),
      )
      .for('share', { of: [sessions, users] });
    return !!session;
  }

  private async unchanged(tx: Tx, ticket: DeferredToolTicket): Promise<boolean> {
    const [valid] = await tx
      .select({ seq: sessionEvents.seq })
      .from(sessionEvents)
      .where(
        and(
          eq(sessionEvents.sessionId, ticket.sessionId),
          eq(sessionEvents.seq, BigInt(ticket.callSeq)),
          eq(sessionEvents.type, 'tool/call'),
          sql`${sessionEvents.payload}->>'callId' = ${ticket.callId}`,
          sql`${sessionEvents.payload}->>'name' = ${ticket.toolName}`,
          sql`not ${stale(ticket)}`,
        ),
      );
    return !!valid;
  }

  async suspend(raw: DeferredToolTicket): Promise<boolean> {
    const ticket = deferredToolTicketSchema.parse(raw);
    const appended = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ticket.sessionId}))`);
      if (!(await this.authorized(tx, ownerOf(ticket))) || !(await this.unchanged(tx, ticket)))
        return false;
      const [existing] = await tx
        .select({ id: waits.id })
        .from(waits)
        .where(
          and(
            eq(waits.sessionId, ticket.sessionId),
            ne(waits.state, 'finished'),
            sql`not exists(select 1 from session_events terminal where terminal.session_id=${waits.sessionId}
            and terminal.type in ('turn/end','prompt/discarded') and terminal.payload->>'promptId'=${waits.promptId}::text)`,
          ),
        )
        .limit(1);
      if (existing) return false;
      await tx.insert(waits).values({
        id: ticket.id,
        sessionId: ticket.sessionId,
        promptId: ticket.promptId,
        ticket,
        state: 'pending',
        expiresAt: ticket.expiresAt,
      });
      await tx.insert(approvals).values({
        id: ticket.id,
        sessionId: ticket.sessionId,
        toolCallId: ticket.callId,
        toolName: ticket.toolName,
        argsPreview: ticket.argsPreview,
        createdAt: ticket.at,
      });
      const event: SessionEvent = {
        type: 'approval/requested',
        eventId: newId(),
        at: ticket.at,
        approvalId: ticket.id,
        toolCallId: ticket.callId,
        toolName: ticket.toolName,
        argsPreview: ticket.argsPreview,
        waitsForTool: true,
      };
      const range = await new PgSessionStore(tx).append(ticket.sessionId, [event], {
        actor: ticket.actor,
      });
      return { event, seq: range.to };
    });
    if (!appended) return false;
    await this.publish(ticket.sessionId, appended.seq, appended.event);
    return true;
  }

  async current(
    sessionId: string,
    promptId: string,
  ): Promise<{ ticket: DeferredToolTicket; state: DeferredToolState } | null> {
    const [row] = await this.db
      .select()
      .from(waits)
      .where(
        and(
          eq(waits.sessionId, sessionId),
          eq(waits.promptId, promptId),
          inArray(waits.state, ['pending', 'allowed', 'rejected', 'dispatching']),
        ),
      )
      .limit(1);
    return row
      ? {
          ticket: deferredToolTicketSchema.parse(row.ticket),
          state: row.state as DeferredToolState,
        }
      : null;
  }

  async decide(
    scope: Owner,
    id: string,
    outcome: 'allowed' | 'rejected',
    at: Date,
  ): Promise<boolean> {
    return this.resolve(scope, id, outcome, at, false);
  }

  private async resolve(
    scope: Owner,
    id: string,
    requested: 'allowed' | 'rejected',
    at: Date,
    timeout: boolean,
  ): Promise<boolean> {
    const appended = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${scope.sessionId}))`);
      const [row] = await tx
        .select()
        .from(waits)
        .where(and(eq(waits.id, id), eq(waits.sessionId, scope.sessionId)))
        .for('update');
      if (!row || row.state !== 'pending') return false;
      const ticket = deferredToolTicketSchema.parse(row.ticket);
      if (
        ticket.actor !== scope.userId ||
        ticket.tenantId !== scope.tenantId ||
        (!timeout && !(await this.authorized(tx, scope)))
      )
        return false;
      const allowed =
        requested === 'allowed' &&
        at.toISOString() < ticket.expiresAt &&
        (await this.unchanged(tx, ticket));
      const outcome = allowed ? 'allowed' : 'rejected';
      const decidedBy = timeout ? 'timeout' : requested === outcome ? scope.userId : 'system';
      await tx.update(waits).set({ state: outcome }).where(eq(waits.id, id));
      await tx
        .update(approvals)
        .set({ outcome, decidedBy, decidedAt: at.toISOString() })
        .where(eq(approvals.id, id));
      const event: SessionEvent = {
        type: 'approval/resolved',
        eventId: newId(),
        at: at.toISOString(),
        approvalId: id,
        outcome,
        decidedBy,
      };
      const range = await new PgSessionStore(tx).append(scope.sessionId, [event], {
        actor: decidedBy,
      });
      await tx.execute(sql`select pg_notify('assistant_prompt_dispatch', ${scope.sessionId})`);
      return { event, seq: range.to, accepted: requested === outcome };
    });
    if (!appended) return false;
    await this.publish(scope.sessionId, appended.seq, appended.event);
    return appended.accepted;
  }

  async claim(id: string, at: Date): Promise<boolean> {
    const [row] = await this.db.select().from(waits).where(eq(waits.id, id));
    if (!row) return false;
    const ticket = deferredToolTicketSchema.parse(row.ticket);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ticket.sessionId}))`);
      if (!(await this.authorized(tx, ownerOf(ticket))) || !(await this.unchanged(tx, ticket)))
        return false;
      const [claimed] = await tx
        .update(waits)
        .set({ state: 'dispatching' })
        .where(
          and(
            eq(waits.id, id),
            eq(waits.state, 'allowed'),
            sql`${waits.expiresAt} > ${at.toISOString()}::timestamptz`,
          ),
        )
        .returning({ id: waits.id });
      return !!claimed;
    });
  }

  async finish(id: string): Promise<void> {
    await this.db.update(waits).set({ state: 'finished' }).where(eq(waits.id, id));
  }

  async expire(at: Date): Promise<void> {
    const rows = await this.db
      .select()
      .from(waits)
      .where(
        and(
          eq(waits.state, 'pending'),
          sql`(${waits.expiresAt} <= ${at.toISOString()}::timestamptz or exists (
        select 1 from session_events e where e.session_id=${waits.sessionId} and
        e.seq > (${waits.ticket}->>'callSeq')::bigint and
        e.type in ('turn/cancel_requested','message/user','prompt/queued','session/closed','steering/accepted','turn/end','prompt/discarded')
      ))`,
        ),
      )
      .orderBy(asc(waits.expiresAt))
      .limit(50);
    for (const row of rows) {
      const ticket = deferredToolTicketSchema.parse(row.ticket);
      await this.resolve(ownerOf(ticket), ticket.id, 'rejected', at, true);
    }
  }

  async ready(): Promise<TurnTask[]> {
    const rows = await this.db
      .select({ ticket: waits.ticket, prompt: sessionEvents.payload })
      .from(waits)
      .innerJoin(sessions, and(eq(sessions.id, waits.sessionId), isNull(sessions.closedAt)))
      .innerJoin(
        sessionEvents,
        and(
          eq(sessionEvents.sessionId, waits.sessionId),
          sql`${sessionEvents.seq}=(${waits.ticket}->>'promptSeq')::bigint`,
        ),
      )
      .where(
        and(
          inArray(waits.state, ['allowed', 'rejected', 'dispatching', 'finished']),
          sql`not exists(select 1 from deferred_tool_approvals newer
            where newer.session_id=${waits.sessionId} and newer.prompt_id=${waits.promptId}
            and (newer.ticket->>'callSeq')::bigint > (${waits.ticket}->>'callSeq')::bigint)`,
          notExists(
            this.db
              .select({ seq: sql`1` })
              .from(sql`session_events terminal`)
              .where(
                sql`terminal.session_id=${waits.sessionId} and terminal.type in ('turn/end','prompt/discarded') and terminal.payload->>'promptId'=${waits.promptId}::text`,
              ),
          ),
        ),
      )
      .orderBy(asc(waits.expiresAt))
      .limit(100);
    return rows.map((row) => {
      const ticket = deferredToolTicketSchema.parse(row.ticket);
      const prompt = userMessageEventSchema.parse(row.prompt);
      return {
        sessionId: ticket.sessionId,
        actor: ticket.actor,
        tenantId: ticket.tenantId,
        promptSeq: ticket.promptSeq,
        cancellationSeq: ticket.cancellationSeq,
        approvalResumeId: ticket.id,
        prompt: prompt.content
          .flatMap((block) => (block.kind === 'text' ? [block.text] : []))
          .join('\n'),
        content: prompt.content,
        policy: ticket.policy,
      };
    });
  }
}
