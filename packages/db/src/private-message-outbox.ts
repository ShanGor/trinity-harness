import { and, asc, eq, gte, isNull, lte, ne, sql } from 'drizzle-orm';
import {
  calendarPreferencesSchema,
  defaultCalendarPreferences,
  sendMessageParametersSchema,
  privateMessageArtifactsSchema,
  privateMessageApprovalSummary,
  privateChannelSchema,
  isPrivateMessageTimeAllowed,
  parsePermissionPolicy,
  toolPreferencesSchema,
  type PrivateChannel,
  type DeferredMessageApprovalPort,
  type PrivateMessageOutbox,
  type PrivateMessageSource,
  type PrivateMessageSender,
  type ReadPrivateMessageArtifacts,
  type SendMessageParameters,
  type WorkChannelBinding,
} from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import { quietUntil } from './calendar-quiet-hours.js';
import type { Db } from './client.js';
import {
  personalCalendarPreferences,
  approvals,
  privateMessageBindings as bindings,
  privateMessageOutbox as messages,
  sessionEvents,
  sessions,
  users,
} from './schema.js';
import { PgSessionStore } from './session-store.js';

type OwnerScope = Pick<PrivateMessageSource, 'sessionId' | 'userId' | 'tenantId'>;
type QueryDb = Pick<Db, 'select'>;

const leaseMs = 30_000;
const artifactLeaseMs = 150_000;
const expiryMs = 86_400_000;

function ownedWork(db: QueryDb, scope: OwnerScope) {
  return db
    .select({
      policy: sessions.policy,
      timezone: users.historyTimezone,
      toolPreferences: users.toolPreferences,
    })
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
        eq(sessions.id, scope.sessionId),
        eq(sessions.userId, scope.userId),
        eq(sessions.tenantId, scope.tenantId),
        eq(sessions.scope, 'personal'),
        eq(sessions.kind, 'work'),
        isNull(sessions.closedAt),
      ),
    );
}

function currentSendPolicy(
  owner: Awaited<ReturnType<typeof ownedWork>>[number] | undefined,
): string | undefined {
  if (
    !owner?.policy ||
    toolPreferencesSchema.parse(owner.toolPreferences).disabledTools.includes('send_message')
  )
    return;
  const { tools } = parsePermissionPolicy(owner.policy);
  if ((tools.send_message ?? tools['*']) !== 'denied') return owner.policy;
}

export class PgPrivateMessageOutbox implements PrivateMessageOutbox, DeferredMessageApprovalPort {
  constructor(
    private readonly db: Db,
    private readonly readArtifacts?: ReadPrivateMessageArtifacts,
  ) {}

  async advertise(target: WorkChannelBinding, channel: PrivateChannel, at: Date): Promise<void> {
    const values = {
      destination: target.destination,
      tenantId: target.tenantId,
      userId: target.userId,
      channel,
      acceptsArtifacts: channel === 'telegram' && !!this.readArtifacts,
      expiresAt: new Date(at.getTime() + leaseMs).toISOString(),
    };
    await this.db
      .insert(bindings)
      .values(values)
      .onConflictDoUpdate({
        target: bindings.destination,
        set: { expiresAt: values.expiresAt, acceptsArtifacts: values.acceptsArtifacts },
      });
  }

  private async target(
    db: QueryDb,
    scope: OwnerScope,
  ): ReturnType<PrivateMessageOutbox['destination']> {
    const [configuration] = await db
      .select({ prefs: personalCalendarPreferences.preferences })
      .from(personalCalendarPreferences)
      .where(
        and(
          eq(personalCalendarPreferences.tenantId, scope.tenantId),
          eq(personalCalendarPreferences.userId, scope.userId),
        ),
      );
    const channel = calendarPreferencesSchema.parse(
      configuration?.prefs ?? defaultCalendarPreferences,
    ).privateMessageChannel;
    const live = await db
      .select({
        destination: bindings.destination,
        channel: bindings.channel,
        acceptsArtifacts: bindings.acceptsArtifacts,
      })
      .from(bindings)
      .where(
        and(
          eq(bindings.tenantId, scope.tenantId),
          eq(bindings.userId, scope.userId),
          channel ? eq(bindings.channel, channel) : undefined,
          gte(bindings.expiresAt, new Date().toISOString()),
        ),
      )
      .limit(2);
    const selected = live.length === 1 ? live[0] : undefined;
    return selected
      ? {
          destination: selected.destination,
          channel: privateChannelSchema.parse(selected.channel),
          ...(selected.acceptsArtifacts ? { acceptsArtifacts: true } : {}),
        }
      : undefined;
  }

  async destination(scope: PrivateMessageSource): ReturnType<PrivateMessageOutbox['destination']> {
    const [owner] = await ownedWork(this.db, scope);
    return currentSendPolicy(owner) && (await this.sourceExists(this.db, scope))
      ? this.target(this.db, scope)
      : undefined;
  }

  async enqueue(
    scope: PrivateMessageSource,
    input: SendMessageParameters,
  ): Promise<{
    deliveryId: string;
    state: string;
  } | null> {
    const message = sendMessageParametersSchema.parse(input);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${scope.sessionId}))`);
      const [owner] = await ownedWork(tx, scope).for('share', { of: [sessions, users] });
      const policy = currentSendPolicy(owner);
      if (!policy) return null;
      const source = and(
        eq(messages.sessionId, scope.sessionId),
        eq(messages.promptId, scope.promptId),
        eq(messages.callId, scope.callId),
      );
      const [existing] = await tx
        .select({ deliveryId: messages.id, state: messages.state })
        .from(messages)
        .where(source);
      if (existing) return existing;
      const target = await this.target(tx, scope);
      if (!target || (message.artifacts?.length && !target.acceptsArtifacts)) return null;
      const { destination, channel } = target;
      if (!(await this.sourceExists(tx, scope, { ...message, destination }))) return null;
      const at = new Date();
      if (!isPrivateMessageTimeAllowed(message.sendAt, at)) return null;
      if (message.deferApproval) {
        const [pending] = await tx
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(eq(messages.sessionId, scope.sessionId), eq(messages.state, 'awaiting_approval')),
          )
          .limit(1);
        if (pending) return null;
      }
      const now = at.toISOString();
      const id = newId();
      const state = message.deferApproval ? 'awaiting_approval' : 'queued';
      const [queued] = await tx
        .insert(messages)
        .values({
          ...scope,
          id,
          destination,
          text: message.text,
          artifacts: message.artifacts?.length ? message.artifacts : null,
          policy,
          state,
          createdAt: now,
          nextAt: message.sendAt ? new Date(message.sendAt).toISOString() : now,
        })
        .returning({ deliveryId: messages.id, state: messages.state });
      if (queued && message.deferApproval) {
        const argsPreview = privateMessageApprovalSummary(message, channel);
        await tx.insert(approvals).values({
          id,
          sessionId: scope.sessionId,
          toolCallId: scope.callId,
          toolName: 'send_message',
          argsPreview,
          createdAt: now,
        });
        await new PgSessionStore(tx).append(
          scope.sessionId,
          [
            {
              type: 'approval/requested',
              eventId: newId(),
              at: now,
              approvalId: id,
              toolCallId: scope.callId,
              toolName: 'send_message',
              argsPreview,
              deferred: true,
            },
          ],
          { actor: scope.userId },
        );
      }
      return queued ?? null;
    });
  }

  private async sourceExists(
    db: QueryDb,
    scope: PrivateMessageSource,
    message?: SendMessageParameters & { destination: string },
  ): Promise<boolean> {
    const [prompt] = await db
      .select({ seq: sessionEvents.seq })
      .from(sessionEvents)
      .where(
        and(
          eq(sessionEvents.sessionId, scope.sessionId),
          eq(sessionEvents.actor, scope.userId),
          eq(sessionEvents.type, 'message/user'),
          sql`${sessionEvents.payload}->>'eventId' = ${scope.promptId}`,
          sql`${sessionEvents.payload}->'trigger' is null`,
        ),
      )
      .limit(1);
    if (!prompt) return false;
    const [fence] = await db
      .select({ seq: sessionEvents.seq })
      .from(sessionEvents)
      .where(
        and(
          eq(sessionEvents.sessionId, scope.sessionId),
          sql`${sessionEvents.seq} > ${prompt.seq}`,
          sql`((${sessionEvents.type} = 'message/removed' and ${sessionEvents.payload}->>'promptId' = ${scope.promptId})
        or (${!!message} and ${sessionEvents.type} = 'turn/end' and ${sessionEvents.payload}->>'promptId' = ${scope.promptId})
        or (${sessionEvents.type} = 'turn/cancel_requested' and
            (${sessionEvents.payload}->>'throughPromptSeq')::bigint >= ${prompt.seq}))`,
        ),
      )
      .limit(1);
    if (fence) return false;
    if (!message) return true;
    const { destination, ...args } = message;
    const [approved] = await db
      .select({ seq: sessionEvents.seq })
      .from(sessionEvents)
      .where(
        and(
          eq(sessionEvents.sessionId, scope.sessionId),
          eq(sessionEvents.type, 'tool/call'),
          sql`${sessionEvents.seq} > ${prompt.seq}`,
          sql`${sessionEvents.payload}->>'name' = 'send_message'`,
          sql`${sessionEvents.payload}->>'callId' = ${scope.callId}`,
          sql`${sessionEvents.payload}->'args' = ${JSON.stringify(args)}::jsonb`,
          sql`${sessionEvents.payload}->>'privateMessageDestination' = ${destination}`,
          message.deferApproval
            ? undefined
            : sql`exists (
        select 1 from session_events request
        join session_events decision on decision.session_id = request.session_id
          and decision.seq > request.seq
          and decision.type = 'approval/resolved'
          and decision.payload->>'approvalId' = request.payload->>'approvalId'
          and decision.payload->>'outcome' = 'allowed'
          and decision.payload->>'decidedBy' = ${scope.userId}
        where request.session_id = ${sessionEvents.sessionId}
          and request.seq > ${sessionEvents.seq}
          and request.type = 'approval/requested'
          and request.payload->>'toolCallId' = ${scope.callId}
          and request.payload->>'toolName' = 'send_message'
        )`,
        ),
      )
      .limit(1);
    return !!approved;
  }

  async decideDeferred(
    scope: OwnerScope,
    id: string,
    decision: 'allowed' | 'rejected',
    at: Date,
  ): Promise<boolean | null> {
    return this.settleDeferred(scope, id, decision, at, false);
  }

  private async settleDeferred(
    scope: OwnerScope,
    id: string,
    decision: 'allowed' | 'rejected',
    at: Date,
    expired: boolean,
  ): Promise<boolean | null> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${scope.sessionId}))`);
      const [row] = await tx
        .select({ message: messages, approval: approvals })
        .from(messages)
        .innerJoin(approvals, eq(approvals.id, messages.id))
        .where(
          and(
            eq(messages.id, id),
            eq(messages.sessionId, scope.sessionId),
            eq(messages.userId, scope.userId),
            eq(messages.tenantId, scope.tenantId),
          ),
        )
        .for('update', { of: [messages, approvals] });
      if (!row) return null;
      if (row.message.state !== 'awaiting_approval') return row.approval.outcome === decision;
      const now = at.toISOString();
      const [owner] = await ownedWork(tx, scope).for('share', { of: [sessions, users] });
      const [binding] = await tx
        .select()
        .from(bindings)
        .where(
          and(
            eq(bindings.destination, row.message.destination),
            eq(bindings.userId, scope.userId),
            eq(bindings.tenantId, scope.tenantId),
            gte(bindings.expiresAt, now),
          ),
        )
        .for('share');
      const elapsed = at.getTime() - Date.parse(row.message.createdAt);
      const permitted =
        decision === 'allowed' &&
        elapsed < expiryMs &&
        currentSendPolicy(owner) === row.message.policy &&
        binding &&
        (row.message.artifacts === null || binding.acceptsArtifacts) &&
        (await this.sourceExists(tx, row.message)) &&
        (row.message.nextAt === row.message.createdAt ||
          Date.parse(row.message.nextAt) >= at.getTime());
      const outcome = decision === 'allowed' && permitted ? 'allowed' : 'rejected';
      const decidedBy = expired ? 'timeout' : decision === outcome ? scope.userId : 'system';
      await tx
        .update(messages)
        .set(
          outcome === 'allowed'
            ? { state: 'queued', nextAt: row.message.nextAt > now ? row.message.nextAt : now }
            : { state: 'cancelled', text: null, artifacts: null },
        )
        .where(eq(messages.id, id));
      await tx
        .update(approvals)
        .set({ outcome, decidedBy, decidedAt: now })
        .where(eq(approvals.id, id));
      await new PgSessionStore(tx).append(
        scope.sessionId,
        [
          {
            type: 'approval/resolved',
            eventId: newId(),
            at: now,
            approvalId: id,
            deferredToolCallId: row.message.callId,
            outcome,
            decidedBy,
          },
        ],
        { actor: decidedBy },
      );
      return outcome === decision;
    });
  }

  async expire(at: Date): Promise<void> {
    const now = at.toISOString();
    const cutoff = new Date(at.getTime() - expiryMs).toISOString();
    const pending = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.state, 'awaiting_approval'),
          sql`(${messages.createdAt} <= ${cutoff}::timestamptz or
        (${messages.nextAt} <> ${messages.createdAt} and ${messages.nextAt} < ${now}::timestamptz))`,
        ),
      )
      .limit(16);
    for (const row of pending) await this.settleDeferred(row, row.id, 'rejected', at, true);
    // Bounded cleanup also settles rows for a destination that was removed.
    const expired = sql`(${messages.state} = 'dispatching' and ${messages.nextAt} <= ${now}::timestamptz)
      or (${messages.state} = 'queued' and ${messages.createdAt} < ${cutoff}::timestamptz)`;
    const stale = await this.db
      .select({ id: messages.id, state: messages.state })
      .from(messages)
      .where(expired)
      .limit(16);
    for (const row of stale)
      await this.db
        .update(messages)
        .set({
          text: null,
          artifacts: null,
          state: row.state === 'dispatching' ? 'unknown' : 'cancelled',
        })
        .where(and(eq(messages.id, row.id), eq(messages.state, row.state), expired));
  }

  async tick(
    target: WorkChannelBinding,
    send: PrivateMessageSender,
    at: Date,
    signal: AbortSignal,
  ): Promise<void> {
    const started = performance.now();
    const now = at.toISOString();
    signal.throwIfAborted();
    const claim = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.destination, target.destination),
            eq(messages.state, 'queued'),
            lte(messages.nextAt, now),
          ),
        )
        .orderBy(asc(messages.nextAt))
        .limit(1)
        .for('update', { skipLocked: true });
      if (!row) return;
      await tx
        .update(messages)
        .set({
          state: 'dispatching',
          nextAt: new Date(
            at.getTime() + (row.artifacts === null ? leaseMs : artifactLeaseMs),
          ).toISOString(),
        })
        .where(eq(messages.id, row.id));
      return row;
    });
    if (!claim) return;
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${claim.sessionId}))`);
      const [live] = await tx
        .select()
        .from(messages)
        .where(eq(messages.id, claim.id))
        .for('update');
      if (live?.state !== 'dispatching') return;
      const [owner] = await ownedWork(tx, claim).for('share', { of: [sessions, users] });
      if (
        !claim.text ||
        !owner ||
        currentSendPolicy(owner) !== claim.policy ||
        claim.userId !== target.userId ||
        claim.tenantId !== target.tenantId ||
        at.getTime() - Date.parse(claim.createdAt) > expiryMs ||
        !(await this.sourceExists(tx, claim))
      ) {
        await tx
          .update(messages)
          .set({ state: 'cancelled', text: null, artifacts: null })
          .where(eq(messages.id, claim.id));
        return;
      }
      const [pref] = await tx
        .select({ prefs: personalCalendarPreferences.preferences })
        .from(personalCalendarPreferences)
        .where(
          and(
            eq(personalCalendarPreferences.userId, claim.userId),
            eq(personalCalendarPreferences.tenantId, claim.tenantId),
          ),
        )
        .for('share');
      const prefs = calendarPreferencesSchema.parse(
        pref?.prefs ?? {
          ...defaultCalendarPreferences,
          timezone: owner.timezone ?? 'UTC',
        },
      );
      const defer = quietUntil(at, prefs);
      if (defer) {
        await tx
          .update(messages)
          .set({ state: 'queued', nextAt: defer })
          .where(eq(messages.id, claim.id));
        return;
      }
      signal.throwIfAborted();
      const paths = privateMessageArtifactsSchema.parse(claim.artifacts ?? []);
      let result;
      if (paths.length) {
        // A read failure has no Telegram effect. Never send the text on its own.
        const artifacts = await this.readArtifacts?.(claim, paths, signal).catch(() => undefined);
        signal.throwIfAborted();
        result =
          artifacts?.length === paths.length
            ? await send(claim.text, signal, artifacts)
            : { status: 'failed' as const };
      } else {
        result = await send(claim.text, signal);
      }
      const attempts = claim.attempts + 1;
      if (
        result.status === 'rate_limited' &&
        attempts < 3 &&
        result.retryAfterSeconds < expiryMs / 1000
      ) {
        await tx
          .update(messages)
          .set({
            state: 'queued',
            attempts,
            nextAt: new Date(
              at.getTime() +
                (performance.now() - started) +
                1000 * Math.max(1, result.retryAfterSeconds),
            ).toISOString(),
          })
          .where(eq(messages.id, claim.id));
      } else {
        await tx
          .update(messages)
          .set({
            state: result.status === 'rate_limited' ? 'failed' : result.status,
            attempts,
            text: null,
            artifacts: null,
            receipt: result.status === 'accepted' ? (result.receipt ?? null) : null,
          })
          .where(eq(messages.id, claim.id));
      }
    });
  }
}
