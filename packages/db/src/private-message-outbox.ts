import { createHash } from 'node:crypto';
import { z } from 'zod';
import { privateMessageDestination } from './private-message-destination.js';
import { PgCapabilityChanges } from './capability-changes.js';
import { forwardingContent } from './message-forwarding.js';
import { journalDelivery } from './delivery-journal.js';
import { and, asc, eq, gte, isNull, lte, ne, sql } from 'drizzle-orm';
import {
  calendarPreferencesSchema,
  messageSourceSchema,
  type ReplyDocument,
  type MessageAttachmentPort,
  type PrivateMessageArtifact,
  defaultCalendarPreferences,
  sendMessageParametersSchema,
  privateMessageArtifactsSchema,
  workspaceArtifactVersionsSchema,
  privateMessageApprovalSummary,
  isPrivateMessageTimeAllowed,
  parsePermissionPolicy,
  resolveToolCapability,
  toolPreferencesSchema,
  type PrivateChannel,
  type DeferredMessageApprovalPort,
  type PrivateMessageOutbox,
  type PrivateMessageSource,
  type PrivateMessageSender,
  type ReadPrivateMessageArtifacts,
  type PreparePrivateMessageArtifacts,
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
  artifactDeliveryReferences,
} from './schema.js';
import { PgSessionStore } from './session-store.js';
import { pinArtifactDeliveries } from './artifact-revision-store.js';

type OwnerScope = Pick<PrivateMessageSource, 'sessionId' | 'userId' | 'tenantId'>;
type QueryDb = Pick<Db, 'select'>;

const leaseMs = 30_000;
const artifactLeaseMs = 150_000;
const expiryMs = 86_400_000;

function ownedPersonal(db: QueryDb, scope: OwnerScope) {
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
        isNull(sessions.closedAt),
      ),
    );
}

export class PgPrivateMessageOutbox implements PrivateMessageOutbox, DeferredMessageApprovalPort {
  constructor(
    private readonly db: Db,
    private readonly readArtifacts?: ReadPrivateMessageArtifacts,
    private readonly renderDocument?: (document: ReplyDocument) => PrivateMessageArtifact,
    private readonly attachmentReader?: MessageAttachmentPort,
    private readonly prepareArtifacts?: PreparePrivateMessageArtifacts,
  ) {}

  private async sendPolicy(
    db: Db,
    owner: Awaited<ReturnType<typeof ownedPersonal>>[number] | undefined,
    source: PrivateMessageSource,
  ): Promise<string | undefined> {
    if (!owner?.policy) return;
    const original = parsePermissionPolicy(owner.policy);
    const policy = await new PgCapabilityChanges(db).taskPolicy(
      source.sessionId,
      source.promptId,
      original,
    );
    if (!policy) return;
    const capability = resolveToolCapability({
      tool: 'send_message',
      policy,
      preferences: toolPreferencesSchema.parse(owner.toolPreferences),
    });
    if (!['allowed', 'approval_required'].includes(capability.reason)) return;
    return policy === original ? owner.policy : JSON.stringify(policy);
  }

  async advertise(target: WorkChannelBinding, channel: PrivateChannel, at: Date): Promise<void> {
    const values = {
      destination: target.destination,
      tenantId: target.tenantId,
      userId: target.userId,
      channel,
      acceptsArtifacts: channel === 'telegram' && !!(this.readArtifacts || this.renderDocument),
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

  async responseDocument(
    source: PrivateMessageSource,
    promptId: string,
  ): Promise<{ filename: string; sha256: string } | null> {
    const [owner] = await ownedPersonal(this.db, source);
    if (!(await this.sendPolicy(this.db, owner, source))) return null;
    const content = forwardingContent(await new PgSessionStore(this.db).load(source.sessionId), {
      promptId,
      role: 'assistant',
    });
    return content?.document
      ? {
          filename: content.document.filename,
          sha256: createHash('sha256').update(content.document.content).digest('hex'),
        }
      : null;
  }

  async destination(scope: PrivateMessageSource): ReturnType<PrivateMessageOutbox['destination']> {
    const [owner] = await ownedPersonal(this.db, scope);
    return (await this.sendPolicy(this.db, owner, scope)) &&
      (await this.sourceExists(this.db, scope))
      ? privateMessageDestination(this.db, scope)
      : undefined;
  }

  private async enqueueAdmission(
    db: Db,
    scope: PrivateMessageSource,
    message: SendMessageParameters,
  ): Promise<
    | {
        policy: string;
        destination: string;
        channel: PrivateChannel;
        responseDocument?: ReplyDocument;
      }
    | { deliveryId: string; state: string }
    | null
  > {
    const [owner] = await ownedPersonal(db, scope).for('share', { of: [sessions, users] });
    const policy = await this.sendPolicy(db, owner, scope);
    if (!policy) return null;
    const source = and(
      eq(messages.sessionId, scope.sessionId),
      eq(messages.promptId, scope.promptId),
      eq(messages.callId, scope.callId),
    );
    const [existing] = await db
      .select({ deliveryId: messages.id, state: messages.state })
      .from(messages)
      .where(source);
    if (existing) return existing;
    const target = await privateMessageDestination(db, scope);
    if (
      !target ||
      ((message.artifacts?.length || message.responsePromptId) && !target.acceptsArtifacts)
    )
      return null;
    const { destination, channel } = target;
    if (!(await this.sourceExists(db, scope, { ...message, destination }))) return null;
    const selectedResponse = message.responsePromptId
      ? forwardingContent(await new PgSessionStore(db).load(scope.sessionId), {
          promptId: message.responsePromptId,
          role: 'assistant',
        })
      : undefined;
    if (message.responsePromptId && !selectedResponse?.document) return null;
    if (!isPrivateMessageTimeAllowed(message.sendAt, new Date())) return null;
    if (message.deferApproval) {
      const [pending] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(eq(messages.sessionId, scope.sessionId), eq(messages.state, 'awaiting_approval')),
        )
        .limit(1);
      if (pending) return null;
    }
    return {
      policy,
      destination,
      channel,
      ...(selectedResponse?.document ? { responseDocument: selectedResponse.document } : {}),
    };
  }

  async enqueue(
    scope: PrivateMessageSource,
    input: SendMessageParameters,
  ): Promise<{
    deliveryId: string;
    state: string;
  } | null> {
    const message = sendMessageParametersSchema.parse(input);
    const shouldPrepare = !!(message.artifacts?.length && this.prepareArtifacts);
    if (shouldPrepare) {
      const preflight = await this.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${scope.sessionId}))`);
        return this.enqueueAdmission(tx, scope, message);
      });
      if (!preflight || 'deliveryId' in preflight) return preflight;
    }
    // Publication performs workspace and event-log I/O. Keep it outside the
    // session admission lock, then repeat every admission fence before insert.
    const preparedArtifacts = shouldPrepare
      ? workspaceArtifactVersionsSchema.parse(
          await this.prepareArtifacts!(scope, message.artifacts!),
        )
      : undefined;
    if (
      preparedArtifacts &&
      (preparedArtifacts.length !== message.artifacts?.length ||
        preparedArtifacts.some(
          (artifact) => !artifact.artifactId || !message.artifacts?.includes(artifact.path),
        ))
    )
      throw new Error('Pinned artifact revisions unavailable');
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${scope.sessionId}))`);
      const admission = await this.enqueueAdmission(tx, scope, message);
      if (!admission || 'deliveryId' in admission) return admission;
      const { policy, destination, channel } = admission;
      const at = new Date();
      const now = at.toISOString();
      const id = newId();
      const state = message.deferApproval ? 'awaiting_approval' : 'queued';
      const [queued] = await tx
        .insert(messages)
        .values({
          ...scope,
          id,
          destination,
          channel,
          text: message.text,
          artifacts: message.responsePromptId
            ? { responsePromptId: message.responsePromptId }
            : message.artifacts?.length
              ? message.artifacts
              : null,
          artifactRevisions: preparedArtifacts ?? null,
          policy,
          state,
          createdAt: now,
          nextAt: message.sendAt ? new Date(message.sendAt).toISOString() : now,
        })
        .returning({ deliveryId: messages.id, state: messages.state });
      if (queued && preparedArtifacts?.some((artifact) => artifact.artifactId))
        await pinArtifactDeliveries(tx, {
          deliveryKind: 'outbox',
          deliveryId: id,
          revisionIds: preparedArtifacts.flatMap((artifact) =>
            artifact.artifactId ? [artifact.artifactId] : [],
          ),
        });
      if (queued)
        await journalDelivery(
          tx,
          { id, sessionId: scope.sessionId, promptId: scope.promptId, channel, manualSource: null },
          state,
        );
      if (queued && message.deferApproval) {
        const argsPreview =
          privateMessageApprovalSummary(message, channel) +
          (admission.responseDocument
            ? `\nDocument: ${admission.responseDocument.filename}\nSource SHA-256: ${createHash('sha256').update(admission.responseDocument.content).digest('hex')}`
            : '') +
          (preparedArtifacts?.length
            ? `\nPinned workspace versions:\n${preparedArtifacts.map((item) => `- ${item.path}: ${item.version}`).join('\n')}`
            : '');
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
      const [owner] = await ownedPersonal(tx, scope).for('share', { of: [sessions, users] });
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
      const responseReference =
        row.message.artifacts && !Array.isArray(row.message.artifacts)
          ? z.object({ responsePromptId: z.uuid() }).strict().parse(row.message.artifacts)
          : undefined;
      const responseAvailable =
        !responseReference ||
        !!forwardingContent(await new PgSessionStore(tx).load(scope.sessionId), {
          promptId: responseReference.responsePromptId,
          role: 'assistant',
        })?.document;
      const permitted =
        responseAvailable &&
        decision === 'allowed' &&
        elapsed < expiryMs &&
        (await this.sendPolicy(tx, owner, row.message)) === row.message.policy &&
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
      if (outcome !== 'allowed')
        await tx
          .delete(artifactDeliveryReferences)
          .where(
            and(
              eq(artifactDeliveryReferences.deliveryKind, 'outbox'),
              eq(artifactDeliveryReferences.deliveryId, id),
            ),
          );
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
      await journalDelivery(tx, row.message, outcome === 'allowed' ? 'queued' : 'cancelled');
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
    const stale = await this.db.select().from(messages).where(expired).limit(16);
    for (const row of stale) {
      await this.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${row.sessionId}))`);
        const state = row.state === 'dispatching' ? 'unknown' : 'cancelled';
        const [changed] = await tx
          .update(messages)
          .set({ text: null, artifacts: null, state })
          .where(and(eq(messages.id, row.id), eq(messages.state, row.state), expired))
          .returning();
        if (changed) {
          await tx
            .delete(artifactDeliveryReferences)
            .where(
              and(
                eq(artifactDeliveryReferences.deliveryKind, 'outbox'),
                eq(artifactDeliveryReferences.deliveryId, changed.id),
              ),
            );
          await journalDelivery(tx, changed, state);
        }
      });
    }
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
      await journalDelivery(tx, claim, 'dispatching');
      const [owner] = await ownedPersonal(tx, claim).for('share', { of: [sessions, users] });
      const manual = claim.manualSource
        ? forwardingContent(
            await new PgSessionStore(tx).load(claim.sessionId),
            messageSourceSchema.parse(claim.manualSource),
          )
        : null;
      if (
        claim.text === null ||
        !owner ||
        (claim.manualSource
          ? !manual
          : (await this.sendPolicy(tx, owner, claim)) !== claim.policy) ||
        claim.userId !== target.userId ||
        claim.tenantId !== target.tenantId ||
        at.getTime() - Date.parse(claim.createdAt) > expiryMs ||
        (!claim.manualSource && !(await this.sourceExists(tx, claim)))
      ) {
        await tx
          .update(messages)
          .set({ state: 'cancelled', text: null, artifacts: null })
          .where(eq(messages.id, claim.id));
        await tx
          .delete(artifactDeliveryReferences)
          .where(
            and(
              eq(artifactDeliveryReferences.deliveryKind, 'outbox'),
              eq(artifactDeliveryReferences.deliveryId, claim.id),
            ),
          );
        await journalDelivery(tx, claim, 'cancelled');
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
      const reportSource =
        claim.artifacts && !Array.isArray(claim.artifacts)
          ? z.object({ responsePromptId: z.uuid() }).strict().parse(claim.artifacts)
          : undefined;
      const report = reportSource
        ? forwardingContent(await new PgSessionStore(tx).load(claim.sessionId), {
            promptId: reportSource.responsePromptId,
            role: 'assistant',
          })?.document
        : undefined;
      const paths = privateMessageArtifactsSchema.parse(
        (manual ? manual.artifacts : Array.isArray(claim.artifacts) ? claim.artifacts : []) ?? [],
      );
      let result;
      if (reportSource && !report) {
        await tx
          .update(messages)
          .set({ state: 'cancelled', text: null, artifacts: null })
          .where(eq(messages.id, claim.id));
        await tx
          .delete(artifactDeliveryReferences)
          .where(
            and(
              eq(artifactDeliveryReferences.deliveryKind, 'outbox'),
              eq(artifactDeliveryReferences.deliveryId, claim.id),
            ),
          );
        await journalDelivery(tx, claim, 'cancelled');
        return;
      }
      if (reportSource) {
        result =
          report && this.renderDocument && claim.channel === 'telegram'
            ? await send(claim.text!, signal, [this.renderDocument(report)])
            : { status: 'failed' as const };
      } else if (manual?.attachments?.length) {
        const results = await Promise.allSettled(
          manual.attachments.map((uri) =>
            this.attachmentReader?.read(claim.sessionId, uri, signal),
          ),
        );
        signal.throwIfAborted();
        const files = results.flatMap((result) =>
          result.status === 'fulfilled' && result.value ? [result.value] : [],
        );
        result =
          files.length === manual.attachments.length && claim.channel === 'telegram'
            ? await send(manual.text, signal, files)
            : { status: 'failed' as const };
      } else if (manual?.document) {
        result =
          this.renderDocument && claim.channel === 'telegram'
            ? await send(manual.text, signal, [this.renderDocument(manual.document)])
            : { status: 'failed' as const };
      } else if (paths.length) {
        // A read failure has no Telegram effect. Never send the text on its own.
        const artifacts = await this.readArtifacts?.(
          {
            ...claim,
            artifactVersions: claim.artifactRevisions
              ? workspaceArtifactVersionsSchema.parse(claim.artifactRevisions)
              : undefined,
          },
          paths,
          signal,
        ).catch(() => undefined);
        signal.throwIfAborted();
        result =
          claim.channel === 'telegram' && artifacts?.length === paths.length
            ? await send(manual?.text ?? claim.text, signal, artifacts)
            : { status: 'failed' as const };
      } else {
        result = await send(manual?.text ?? claim.text, signal);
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
        await journalDelivery(tx, claim, 'queued');
      } else {
        await tx
          .update(messages)
          .set({
            state: result.status === 'rate_limited' ? 'failed' : result.status,
            attempts,
            text: result.status === 'failed' ? claim.text : null,
            artifacts: result.status === 'failed' ? claim.artifacts : null,
            receipt: result.status === 'accepted' ? (result.receipt ?? null) : null,
          })
          .where(eq(messages.id, claim.id));
        await tx
          .delete(artifactDeliveryReferences)
          .where(
            and(
              eq(artifactDeliveryReferences.deliveryKind, 'outbox'),
              eq(artifactDeliveryReferences.deliveryId, claim.id),
            ),
          );
        await journalDelivery(
          tx,
          claim,
          result.status === 'rate_limited' ? 'failed' : result.status,
        );
      }
    });
  }
}
