import { and, eq, gte, sql } from 'drizzle-orm';
import {
  calendarPreferencesSchema,
  defaultCalendarPreferences,
  deliveryViewSchema,
  manualSendSchema,
  messageSourceSchema,
  privateChannelSchema,
  privateMessageArtifactsSchema,
  reportDelivery,
  sendMessageParametersSchema,
  workspaceArtifactVersionsSchema,
  type DeliveryView,
  type ManualMessagePort,
  type ManualSend,
  type MessagePreview,
  type MessageAttachmentPort,
  type MessageSource,
  type MessagingOwner,
  type PreparePrivateMessageArtifacts,
  type WorkspaceArtifactVersions,
  type SessionEvent,
} from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import type { Db } from './client.js';
import {
  personalCalendarPreferences,
  privateMessageBindings,
  privateMessageOutbox,
  telegramChatTurns,
  telegramConnections,
} from './schema.js';
import { pinArtifactDeliveries } from './artifact-revision-store.js';
import { messageOwner } from './messaging-owner.js';
import { PgCapabilityChanges } from './capability-changes.js';
import { journalDelivery } from './delivery-journal.js';
import { PgSessionStore } from './session-store.js';

/** Immutable source resolution shared by review, admission and dispatch. */
function isArtifactPinRejection(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ARTIFACT_DELETED' || code === 'ARTIFACT_DELIVERY_UNAVAILABLE';
}

export function forwardingContent(
  events: readonly SessionEvent[],
  source: MessageSource,
): {
  eventId: string;
  text: string;
  document?: MessagePreview['document'];
  attachments?: string[];
  artifacts?: MessagePreview['artifacts'];
  artifactVersions?: WorkspaceArtifactVersions;
} | null {
  if (events.some((e) => e.type === 'message/removed' && e.promptId === source.promptId))
    return null;
  const start = events.findIndex((e) => e.type === 'message/user' && e.eventId === source.promptId);
  if (start < 0) return null;
  const prompt = events[start];
  if (prompt?.type !== 'message/user' || prompt.trigger) return null;
  if (source.role === 'user') {
    const attachments = prompt.content.flatMap((p) =>
      p.kind === 'file' || p.kind === 'image' ? [p.uri] : [],
    );
    if (attachments.length > 4 || attachments.some((uri) => !uri.startsWith('blob://attachment/')))
      return null;
    const text = prompt.content.flatMap((p) => (p.kind === 'text' ? [p.text] : [])).join('\n');
    return text.trim() || attachments.length
      ? { eventId: prompt.eventId, text, ...(attachments.length ? { attachments } : {}) }
      : null;
  }
  const next = events.findIndex((e, i) => i > start && e.type === 'message/user');
  const turn = events.slice(start + 1, next < 0 ? undefined : next);
  const end = turn.findIndex(
    (e) => e.type === 'turn/end' && (!e.promptId || e.promptId === source.promptId),
  );
  if (end < 0) return null;
  const final = turn
    .slice(0, end)
    .findLast((e) => e.type === 'message/assistant' && e.phase === 'final');
  if (final?.type !== 'message/assistant') return null;
  const text = final.content.flatMap((p) => (p.kind === 'text' ? [p.text] : [])).join('\n');
  return text.trim()
    ? {
        eventId: final.eventId,
        ...(final.report ? reportDelivery(text, final.report) : { text }),
        ...(final.artifacts?.length ? { artifacts: final.artifacts } : {}),
        ...(final.artifactVersions !== undefined
          ? { artifactVersions: final.artifactVersions }
          : {}),
      }
    : null;
}

export class PgMessageForwarding implements ManualMessagePort {
  constructor(
    private readonly db: Db,
    private readonly attachmentReader?: MessageAttachmentPort,
    private readonly prepareArtifacts?: PreparePrivateMessageArtifacts,
  ) {}

  async preview(owner: MessagingOwner, raw: MessageSource): Promise<MessagePreview | null> {
    const source = messageSourceSchema.parse(raw);
    if (!(await messageOwner(this.db, owner))) return null;
    const content = forwardingContent(
      await new PgSessionStore(this.db).load(owner.sessionId),
      source,
    );
    if (!content) return null;
    const attachments = await Promise.all(
      (content.attachments ?? []).map((uri) =>
        this.attachmentReader?.describe(owner.sessionId, uri),
      ),
    );
    if (attachments.some((file) => !file) || !(await messageOwner(this.db, owner))) return null;
    const [pref] = await this.db
      .select()
      .from(personalCalendarPreferences)
      .where(
        and(
          eq(personalCalendarPreferences.userId, owner.userId),
          eq(personalCalendarPreferences.tenantId, owner.tenantId),
        ),
      );
    const preferred = calendarPreferencesSchema.parse(
      pref?.preferences ?? defaultCalendarPreferences,
    ).privateMessageChannel;
    const destinations = await this.db
      .select()
      .from(privateMessageBindings)
      .where(
        and(
          eq(privateMessageBindings.userId, owner.userId),
          eq(privateMessageBindings.tenantId, owner.tenantId),
          gte(privateMessageBindings.expiresAt, new Date().toISOString()),
        ),
      )
      .limit(10);
    return {
      source,
      ...(attachments.length ? { attachments: attachments.filter((file) => !!file) } : {}),
      text: content.text,
      ...(content.document ? { document: content.document } : {}),
      ...(content.artifacts?.length ? { artifacts: content.artifacts } : {}),
      destinations: destinations.map((d) => ({
        id: d.destination,
        channel: privateChannelSchema.parse(d.channel),
        acceptsArtifacts: d.acceptsArtifacts,
        isDefault: d.channel === preferred,
      })),
    };
  }

  private async sendAdmission(
    db: Db,
    owner: MessagingOwner,
    input: ManualSend,
  ): Promise<
    | {
        binding: typeof privateMessageBindings.$inferSelect;
        content: NonNullable<ReturnType<typeof forwardingContent>>;
      }
    | { delivery: DeliveryView }
    | null
  > {
    if (!(await messageOwner(db, owner))) return null;
    const [existing] = await db
      .select()
      .from(privateMessageOutbox)
      .where(eq(privateMessageOutbox.id, input.operationId));
    if (existing) {
      const matches =
        existing.sessionId === owner.sessionId &&
        existing.userId === owner.userId &&
        existing.tenantId === owner.tenantId &&
        existing.destination === input.destination &&
        existing.manualSource &&
        messageSourceSchema.parse(existing.manualSource).promptId === input.source.promptId &&
        messageSourceSchema.parse(existing.manualSource).role === input.source.role;
      return matches
        ? {
            delivery: deliveryViewSchema.parse({
              deliveryId: existing.id,
              promptId: existing.promptId,
              channel: existing.channel,
              kind: 'manual',
              sourceRole: input.source.role,
              state: existing.state,
            }),
          }
        : null;
    }
    const [binding] = await db
      .select()
      .from(privateMessageBindings)
      .where(
        and(
          eq(privateMessageBindings.destination, input.destination),
          eq(privateMessageBindings.userId, owner.userId),
          eq(privateMessageBindings.tenantId, owner.tenantId),
          gte(privateMessageBindings.expiresAt, new Date().toISOString()),
        ),
      )
      .for('share');
    const content = forwardingContent(
      await new PgSessionStore(db).load(owner.sessionId),
      input.source,
    );
    if (
      !binding ||
      !content ||
      ((content.document || content.attachments?.length || content.artifacts?.length) &&
        !binding.acceptsArtifacts)
    )
      return null;
    const attachmentChecks = await Promise.all(
      (content.attachments ?? []).map((uri) =>
        this.attachmentReader?.describe(owner.sessionId, uri),
      ),
    );
    if (attachmentChecks.some((file) => !file)) return null;
    return { binding, content };
  }

  async send(owner: MessagingOwner, raw: ManualSend): Promise<DeliveryView | null> {
    const input = manualSendSchema.parse(raw);
    const preflight = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner.sessionId}))`);
      return this.sendAdmission(tx, owner, input);
    });
    if (!preflight || 'delivery' in preflight) return preflight?.delivery ?? null;
    let preparedArtifacts: WorkspaceArtifactVersions | undefined;
    if (preflight.content.artifacts?.length && this.prepareArtifacts)
      // As with agent sends, workspace/event I/O stays outside the session lock.
      preparedArtifacts = workspaceArtifactVersionsSchema.parse(
        await this.prepareArtifacts(
          { ...owner, promptId: input.source.promptId, callId: `manual:${input.operationId}` },
          preflight.content.artifacts,
          preflight.content.artifactVersions,
        ),
      );
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner.sessionId}))`);
      const admission = await this.sendAdmission(tx, owner, input);
      if (!admission || 'delivery' in admission) return admission?.delivery ?? null;
      const { binding, content } = admission;
      if (
        preparedArtifacts &&
        (preparedArtifacts.length !== content.artifacts?.length ||
          preparedArtifacts.some(
            (artifact) => !artifact.artifactId || !content.artifacts?.includes(artifact.path),
          ))
      )
        return null;
      if (
        content.artifactVersions !== undefined &&
        (!preparedArtifacts ||
          preparedArtifacts.length !== content.artifacts?.length ||
          preparedArtifacts.some((artifact) => !artifact.artifactId))
      )
        return null;
      const at = new Date().toISOString();
      await tx.insert(privateMessageOutbox).values({
        id: input.operationId,
        ...owner,
        promptId: input.source.promptId,
        callId: `manual:${input.operationId}`,
        destination: binding.destination,
        channel: binding.channel,
        policy: 'manual',
        manualSource: input.source,
        artifacts: content.artifacts ?? null,
        artifactRevisions: preparedArtifacts ?? null,
        text: content.text,
        state: 'queued',
        createdAt: at,
        nextAt: at,
      });
      if (preparedArtifacts?.some((artifact) => artifact.artifactId))
        await pinArtifactDeliveries(tx, {
          deliveryKind: 'outbox',
          deliveryId: input.operationId,
          revisionIds: preparedArtifacts.flatMap((artifact) =>
            artifact.artifactId ? [artifact.artifactId] : [],
          ),
        });
      const delivery = deliveryViewSchema.parse({
        deliveryId: input.operationId,
        promptId: input.source.promptId,
        channel: binding.channel,
        kind: 'manual',
        sourceRole: input.source.role,
        state: 'queued',
      });
      await new PgSessionStore(tx).append(
        owner.sessionId,
        [{ type: 'message/delivery', eventId: newId(), at, delivery }],
        { actor: owner.userId },
      );
      return delivery;
    });
  }

  async deliveries(owner: MessagingOwner, promptId: string): Promise<DeliveryView[]> {
    if (!(await messageOwner(this.db, owner))) return [];
    const events = await new PgSessionStore(this.db).load(owner.sessionId);
    const latest = new Map<string, DeliveryView>();
    for (const event of events)
      if (event.type === 'message/delivery' && event.delivery.promptId === promptId)
        latest.set(event.delivery.deliveryId, event.delivery);
    const stored = await this.db
      .select()
      .from(privateMessageOutbox)
      .where(
        and(
          eq(privateMessageOutbox.sessionId, owner.sessionId),
          eq(privateMessageOutbox.userId, owner.userId),
          eq(privateMessageOutbox.tenantId, owner.tenantId),
          eq(privateMessageOutbox.promptId, promptId),
        ),
      )
      .limit(32);
    for (const row of stored)
      if (row.channel)
        latest.set(
          row.id,
          deliveryViewSchema.parse({
            deliveryId: row.id,
            promptId,
            channel: row.channel,
            kind: row.manualSource ? 'manual' : 'agent',
            ...(row.manualSource
              ? { sourceRole: messageSourceSchema.parse(row.manualSource).role }
              : {}),
            state: row.state,
          }),
        );
    const replies = await this.db
      .select()
      .from(telegramChatTurns)
      .where(
        and(
          eq(telegramChatTurns.sessionId, owner.sessionId),
          eq(telegramChatTurns.promptId, promptId),
        ),
      )
      .limit(1);
    for (const row of replies)
      latest.set(
        row.promptId,
        deliveryViewSchema.parse({
          deliveryId: row.promptId,
          promptId,
          channel: 'telegram',
          kind: 'reply',
          state: row.state === 'pending' ? 'queued' : row.state,
        }),
      );
    return [...latest.values()].slice(-32);
  }

  async retry(owner: MessagingOwner, deliveryId: string, operationId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner.sessionId}))`);
      if (!(await messageOwner(tx, owner))) return false;
      const store = new PgSessionStore(tx);
      const events = await store.load(owner.sessionId);
      const previous = events.find((event) => event.eventId === operationId);
      if (previous)
        return previous.type === 'message/delivery_retry' && previous.deliveryId === deliveryId;
      const at = new Date().toISOString();
      const request = {
        type: 'message/delivery_retry' as const,
        eventId: operationId,
        at,
        deliveryId,
      };
      const [row] = await tx
        .select()
        .from(privateMessageOutbox)
        .where(
          and(
            eq(privateMessageOutbox.id, deliveryId),
            eq(privateMessageOutbox.sessionId, owner.sessionId),
            eq(privateMessageOutbox.userId, owner.userId),
            eq(privateMessageOutbox.tenantId, owner.tenantId),
            eq(privateMessageOutbox.state, 'failed'),
          ),
        )
        .for('update');
      if (row) {
        const [binding] = await tx
          .select()
          .from(privateMessageBindings)
          .where(
            and(
              eq(privateMessageBindings.destination, row.destination),
              eq(privateMessageBindings.userId, owner.userId),
              eq(privateMessageBindings.tenantId, owner.tenantId),
              gte(privateMessageBindings.expiresAt, at),
            ),
          )
          .for('share');
        if (!binding) return false;
        let text: string;
        let artifacts: string[] | { responsePromptId: string } | null = null;
        if (row.artifactRevisions) {
          if (!row.text || !Array.isArray(row.artifacts)) return false;
          text = row.text;
          const paths = privateMessageArtifactsSchema.parse(row.artifacts);
          artifacts = paths;
          const pinned = workspaceArtifactVersionsSchema.parse(row.artifactRevisions);
          if (
            pinned.length !== paths.length ||
            pinned.some((artifact) => !artifact.artifactId || !paths.includes(artifact.path))
          )
            return false;
          try {
            await pinArtifactDeliveries(tx, {
              deliveryKind: 'outbox',
              deliveryId: row.id,
              revisionIds: pinned.map((artifact) => artifact.artifactId!),
            });
          } catch (error) {
            if (isArtifactPinRejection(error)) return false;
            throw error;
          }
        } else if (row.manualSource) {
          const content = forwardingContent(events, messageSourceSchema.parse(row.manualSource));
          if (
            !content ||
            content.artifactVersions !== undefined ||
            ((content.document || content.attachments?.length || content.artifacts?.length) &&
              !binding.acceptsArtifacts)
          )
            return false;
          text = content.text;
          artifacts = content.artifacts ?? null;
        } else {
          const call = events.find(
            (event) =>
              event.type === 'tool/call' &&
              event.callId === row.callId &&
              event.name === 'send_message',
          );
          if (call?.type !== 'tool/call' || call.privateMessageDestination !== row.destination)
            return false;
          const args = sendMessageParametersSchema.safeParse(call.args);
          if (!args.success || (args.data.artifacts?.length && !binding.acceptsArtifacts))
            return false;
          text = args.data.text;
          artifacts = args.data.responsePromptId
            ? { responsePromptId: args.data.responsePromptId }
            : (args.data.artifacts ?? null);
          // Dispatch revalidates the original exact approval, policy and source fences.
          if (
            !(await new PgCapabilityChanges(tx).taskPolicy(owner.sessionId, row.promptId, {
              onAsk: 'ask',
              tools: {},
              allowWorkspaceInternalBash: false,
            }))
          )
            return false;
        }
        await tx
          .update(privateMessageOutbox)
          .set({
            state: 'queued',
            text,
            artifacts,
            createdAt: at,
            nextAt: at,
            attempts: 0,
            channel: binding.channel,
          })
          .where(eq(privateMessageOutbox.id, row.id));
        await store.append(owner.sessionId, [request], { actor: owner.userId });
        await journalDelivery(tx, { ...row, channel: binding.channel }, 'queued');
        return true;
      }
      const [reply] = await tx
        .select({ turn: telegramChatTurns })
        .from(telegramChatTurns)
        .innerJoin(
          telegramConnections,
          and(
            eq(telegramConnections.id, telegramChatTurns.connectionId),
            eq(telegramConnections.userId, owner.userId),
            eq(telegramConnections.tenantId, owner.tenantId),
            sql`${telegramConnections.chatId} is not null`,
          ),
        )
        .where(
          and(
            eq(telegramChatTurns.sessionId, owner.sessionId),
            eq(telegramChatTurns.promptId, deliveryId),
            eq(telegramChatTurns.state, 'failed'),
          ),
        )
        .for('update', { of: telegramChatTurns });
      const content = reply
        ? forwardingContent(events, { promptId: reply.turn.promptId, role: 'assistant' })
        : null;
      if (!reply || !content) return false;
      if (reply.turn.artifactRevisions) {
        const pinned = workspaceArtifactVersionsSchema.parse(reply.turn.artifactRevisions);
        if (
          pinned.length !== content.artifacts?.length ||
          pinned.some(
            (artifact) =>
              !artifact.artifactId ||
              !content.artifacts?.includes(artifact.path) ||
              content.artifactVersions?.some(
                (expected) =>
                  expected.path === artifact.path && expected.version !== artifact.version,
              ),
          )
        )
          return false;
        try {
          await pinArtifactDeliveries(tx, {
            deliveryKind: 'telegram_reply',
            deliveryId: reply.turn.promptId,
            revisionIds: pinned.map((artifact) => artifact.artifactId!),
          });
        } catch (error) {
          if (isArtifactPinRejection(error)) return false;
          throw error;
        }
      }
      await tx
        .update(telegramChatTurns)
        .set({ state: 'pending', admittedAt: new Date(at), nextAt: new Date(at) })
        .where(eq(telegramChatTurns.promptId, deliveryId));
      await store.append(
        owner.sessionId,
        [
          request,
          {
            type: 'message/delivery',
            eventId: newId(),
            at,
            delivery: {
              deliveryId,
              promptId: reply.turn.promptId,
              channel: 'telegram',
              kind: 'reply',
              state: 'queued',
            },
          },
        ],
        { actor: owner.userId },
      );
      return true;
    });
  }
}
