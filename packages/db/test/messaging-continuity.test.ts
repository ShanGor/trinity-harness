import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { completedWorkStatus } from '../src/work-status.js';
import { auditLog } from '../src/index.js';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  parsePermissionPolicy,
  type MessagingOwner,
  type SessionEvent,
  type TelegramConnection,
} from '@trinity-harness/contracts';
import {
  createDb,
  createPool,
  PgCapabilityChanges,
  PgMessageForwarding,
  PgPrivateMessageOutbox,
  PgSessionStore,
  PgTelegramChatStore,
  privateMessageOutbox,
  sessions,
  users,
  telegramChatTurns,
} from '../src/index.js';

const url = process.env['DATABASE_URL'];
const pool = createPool(url ?? 'postgresql://invalid');
const db = createDb(pool);
afterAll(async () => pool.end());
const id = (): string => randomUUID();
const now = (): string => new Date().toISOString();
async function fixture(policy = 'workspace-write', disabledTools: string[] = []) {
  const owner: MessagingOwner = { sessionId: id(), userId: id(), tenantId: id() };
  await db.insert(users).values({
    id: owner.userId,
    tenantId: owner.tenantId,
    email: `${owner.userId}@invalid.test`,
    passwordHash: 'x',
    toolPreferences: { disabledTools },
  });
  await db.insert(sessions).values({
    id: owner.sessionId,
    userId: owner.userId,
    tenantId: owner.tenantId,
    scope: 'personal',
    kind: 'chat',
    sessionRole: 'side',
    policy,
  });
  const store = new PgSessionStore(db);
  const promptId = id();
  const requestId = id();
  const html =
    '<!doctype html><html><body><h1>Report</h1><a href="https://example.com/source">Source</a></body></html>';
  const events: SessionEvent[] = [
    {
      type: 'session/created',
      eventId: id(),
      at: now(),
      workspaceUri: null,
      kind: 'chat',
      sessionRole: 'side',
    },
    {
      type: 'message/user',
      eventId: promptId,
      at: now(),
      surfaceOp: 'append',
      content: [{ kind: 'text', text: 'Create the report and send it to my Telegram.' }],
    },
    {
      type: 'message/assistant',
      eventId: id(),
      at: now(),
      phase: 'progress',
      surfaceOp: 'append',
      content: [{ kind: 'text', text: 'Private intermediate output' }],
    },
    {
      type: 'message/assistant',
      eventId: id(),
      at: now(),
      phase: 'final',
      surfaceOp: 'append',
      report: { bodyOffset: 10, sourceFormat: 'html', format: 'html' },
      content: [
        { kind: 'reasoning', text: 'Private reasoning' },
        { kind: 'text', text: `Summary.\n\n${html}` },
      ],
    },
    { type: 'capability/requested', eventId: requestId, at: now(), promptId, tool: 'send_message' },
    { type: 'turn/end', eventId: id(), at: now(), promptId, reason: 'completed' },
  ];
  await store.append(owner.sessionId, events, { actor: owner.userId });
  const outbox = new PgPrivateMessageOutbox(db, undefined, (document) => ({
    filename: document.filename,
    document: new Blob([document.content]),
  }));
  const target = { ...owner, destination: id(), enrolledAt: now() };
  await outbox.advertise(target, 'telegram', new Date());
  return {
    owner,
    promptId,
    requestId,
    store,
    outbox,
    target,
    html,
    forwarding: new PgMessageForwarding(db),
    capabilities: new PgCapabilityChanges(db),
  };
}

describe.skipIf(!url)('Messaging continuity', () => {
  it('forwards the committed summary and authored document once without exposing reasoning or changing tool permissions', async () => {
    const f = await fixture('workspace-write', ['send_message']);
    const preview = await f.forwarding.preview(f.owner, {
      promptId: f.promptId,
      role: 'assistant',
    });
    expect(preview?.text).toBe('Summary.');
    expect(preview?.document?.content).toBe(f.html);
    expect(JSON.stringify(preview)).not.toContain('Private');
    const input = { operationId: id(), source: preview!.source, destination: f.target.destination };
    expect((await f.forwarding.send(f.owner, input))?.state).toBe('queued');
    expect((await f.forwarding.send(f.owner, input))?.deliveryId).toBe(input.operationId);
    expect(await f.forwarding.send(f.owner, { ...input, destination: id() })).toBeNull();
    const send = vi.fn(
      async (_text: string, _signal: AbortSignal, artifacts?: readonly { document: Blob }[]) => {
        expect(await artifacts?.[0]?.document.text()).toBe(f.html);
        return { status: 'accepted' as const };
      },
    );
    await f.outbox.tick(f.target, send, new Date(), new AbortController().signal);
    await f.outbox.tick(f.target, send, new Date(), new AbortController().signal);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toBe('Summary.');
    expect((await f.forwarding.deliveries(f.owner, f.promptId))[0]).toMatchObject({
      kind: 'manual',
      state: 'accepted',
    });
    expect(
      (await db.select().from(users).where(eq(users.id, f.owner.userId)))[0]?.toolPreferences,
    ).toEqual({ disabledTools: ['send_message'] });
  });

  it.each(['removed', 'revoked', 'closed'] as const)(
    'cancels a pending manual send when its source is %s',
    async (mode) => {
      const f = await fixture();
      const input = {
        operationId: id(),
        source: { promptId: f.promptId, role: 'assistant' as const },
        destination: f.target.destination,
      };
      await f.forwarding.send(f.owner, input);
      if (mode === 'removed')
        await f.store.append(f.owner.sessionId, [
          {
            type: 'message/removed',
            eventId: id(),
            at: now(),
            promptId: f.promptId,
            role: 'assistant',
          },
        ]);
      if (mode === 'revoked')
        await db.update(users).set({ disabled: true }).where(eq(users.id, f.owner.userId));
      if (mode === 'closed')
        await db
          .update(sessions)
          .set({ closedAt: now() })
          .where(eq(sessions.id, f.owner.sessionId));
      const send = vi.fn();
      await f.outbox.tick(f.target, send, new Date(), new AbortController().signal);
      expect(send).not.toHaveBeenCalled();
      expect(
        (
          await db
            .select()
            .from(privateMessageOutbox)
            .where(eq(privateMessageOutbox.id, input.operationId))
        )[0]?.state,
      ).toBe('cancelled');
    },
  );

  it('never retries unknown sends, and rejects foreign owners, recipients and unsupported document channels', async () => {
    const f = await fixture();
    const source = { promptId: f.promptId, role: 'assistant' as const };
    expect(await f.forwarding.preview({ ...f.owner, userId: id() }, source)).toBeNull();
    expect(await f.forwarding.preview({ ...f.owner, tenantId: id() }, source)).toBeNull();
    expect(
      await f.forwarding.send(f.owner, { operationId: id(), source, destination: id() }),
    ).toBeNull();
    const wechat = { ...f.target, destination: id() };
    await f.outbox.advertise(wechat, 'wechat', new Date());
    expect(
      await f.forwarding.send(f.owner, {
        operationId: id(),
        source,
        destination: wechat.destination,
      }),
    ).toBeNull();
    const input = { operationId: id(), source, destination: f.target.destination };
    await f.forwarding.send(f.owner, input);
    const send = vi.fn().mockResolvedValue({ status: 'unknown' });
    await f.outbox.tick(f.target, send, new Date(), new AbortController().signal);
    expect(await f.forwarding.retry(f.owner, input.operationId, id())).toBe(false);
    await f.outbox.tick(f.target, send, new Date(), new AbortController().signal);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('recovers a durable claim as unknown after a crash', async () => {
    const f = await fixture();
    const input = {
      operationId: id(),
      source: { promptId: f.promptId, role: 'assistant' as const },
      destination: f.target.destination,
    };
    await f.forwarding.send(f.owner, input);
    await f.outbox
      .tick(
        f.target,
        vi.fn().mockRejectedValue(new Error('process lost')),
        new Date(),
        new AbortController().signal,
      )
      .catch(() => undefined);
    await f.outbox.expire(new Date(Date.now() + 180_000));
    expect((await f.forwarding.deliveries(f.owner, f.promptId))[0]?.state).toBe('unknown');
  });

  it('retries a confirmed failed manual document using its existing source', async () => {
    const f = await fixture();
    const input = {
      operationId: id(),
      source: { promptId: f.promptId, role: 'assistant' as const },
      destination: f.target.destination,
    };
    await f.forwarding.send(f.owner, input);
    await f.outbox.tick(
      f.target,
      vi.fn().mockResolvedValue({ status: 'failed' }),
      new Date(),
      new AbortController().signal,
    );
    const retryId = id();
    expect(await f.forwarding.retry(f.owner, input.operationId, retryId)).toBe(true);
    expect(await f.forwarding.retry(f.owner, input.operationId, retryId)).toBe(true);
    const send = vi.fn().mockResolvedValue({ status: 'accepted' });
    await f.outbox.tick(f.target, send, new Date(), new AbortController().signal);
    expect(send).toHaveBeenCalledOnce();
  });

  it('keeps a denial unchanged and persists an idempotent owner decision', async () => {
    const f = await fixture(
      JSON.stringify({
        ...parsePermissionPolicy('workspace-write'),
        tools: { send_message: 'denied' },
      }),
    );
    const [request] = await f.capabilities.requests(f.owner, f.promptId);
    expect(request).toMatchObject({
      reason: 'conversation_disabled',
      scopes: ['task'],
      state: 'pending',
    });
    const decision = {
      requestId: f.requestId,
      revision: request!.revision,
      decision: 'keep_disabled' as const,
    };
    expect(await f.capabilities.decide(f.owner, decision)).toBe(true);
    expect(await f.capabilities.decide(f.owner, decision)).toBe(true);
    const events = await f.store.load(f.owner.sessionId);
    expect(events.filter((e) => e.type === 'capability/decided')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'prompt/queued')).toHaveLength(0);
  });

  it('grants only a fresh task continuation, retains original content and leaves conversation policy unchanged', async () => {
    const policy = JSON.stringify({
      ...parsePermissionPolicy('workspace-write'),
      tools: { send_message: 'denied' },
    });
    const f = await fixture(policy);
    const [request] = await f.capabilities.requests(f.owner, f.promptId);
    const decision = {
      requestId: f.requestId,
      revision: request!.revision,
      decision: 'enable' as const,
      scope: 'task' as const,
    };
    expect(await f.capabilities.decide(f.owner, { ...decision, revision: 'stale' })).toBe(false);
    expect(await f.capabilities.decide(f.owner, decision)).toBe(true);
    expect(await f.capabilities.decide(f.owner, decision)).toBe(true);
    const queued = (await f.store.load(f.owner.sessionId)).filter(
      (e) => e.type === 'prompt/queued',
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      content: [{ kind: 'text', text: 'Create the report and send it to my Telegram.' }],
      capabilityContinuation: { rootPromptId: f.promptId },
    });
    const effective = await f.capabilities.taskPolicy(
      f.owner.sessionId,
      queued[0]!.promptId,
      parsePermissionPolicy(policy),
    );
    expect(effective?.tools.send_message).toBe('ask');
    expect(
      (await db.select().from(sessions).where(eq(sessions.id, f.owner.sessionId)))[0]?.policy,
    ).toBe(policy);
    await db
      .update(users)
      .set({ toolPreferences: { disabledTools: ['send_message'] } })
      .where(eq(users.id, f.owner.userId));
    expect(
      await f.capabilities.taskPolicy(
        f.owner.sessionId,
        queued[0]!.promptId,
        parsePermissionPolicy(policy),
      ),
    ).toBeNull();
  });

  it.each(['account', 'conversation'] as const)(
    'does not resurrect a task grant after %s permissions are disabled and restored',
    async (layer) => {
      const policy = JSON.stringify({
        ...parsePermissionPolicy('workspace-write'),
        tools: { send_message: 'denied' },
      });
      const f = await fixture(policy);
      const [request] = await f.capabilities.requests(f.owner, f.promptId);
      expect(
        await f.capabilities.decide(f.owner, {
          requestId: f.requestId,
          revision: request!.revision,
          decision: 'enable',
          scope: 'task',
        }),
      ).toBe(true);
      const continuation = (await f.store.load(f.owner.sessionId)).find(
        (e) => e.type === 'prompt/queued',
      );
      if (continuation?.type !== 'prompt/queued') throw new Error('Missing continuation');
      expect(
        await f.capabilities.taskPolicy(
          f.owner.sessionId,
          continuation.promptId,
          parsePermissionPolicy(policy),
        ),
      ).not.toBeNull();
      if (layer === 'account') {
        await db
          .update(users)
          .set({ toolPreferences: { disabledTools: ['send_message'] } })
          .where(eq(users.id, f.owner.userId));
        await db
          .update(users)
          .set({ toolPreferences: { disabledTools: [] } })
          .where(eq(users.id, f.owner.userId));
      } else {
        await db
          .update(sessions)
          .set({ policy: 'read-only' })
          .where(eq(sessions.id, f.owner.sessionId));
        await db.update(sessions).set({ policy }).where(eq(sessions.id, f.owner.sessionId));
      }
      expect(
        await f.capabilities.taskPolicy(
          f.owner.sessionId,
          continuation.promptId,
          parsePermissionPolicy(policy),
        ),
      ).toBeNull();
    },
  );

  it('offers connection/default-channel recovery instead of enabling an unusable send', async () => {
    const f = await fixture(
      JSON.stringify({
        ...parsePermissionPolicy('workspace-write'),
        tools: { send_message: 'denied' },
      }),
    );
    await f.outbox.advertise({ ...f.target, destination: id() }, 'wechat', new Date());
    expect((await f.capabilities.requests(f.owner, f.promptId))[0]).toMatchObject({
      reason: 'integration_unavailable',
      scopes: [],
    });
  });

  it('cannot override an account denial with a task grant', async () => {
    const f = await fixture('workspace-write', ['send_message']);
    const [request] = await f.capabilities.requests(f.owner, f.promptId);
    expect(request).toMatchObject({ reason: 'account_disabled', scopes: ['account'] });
    const decision = {
      requestId: f.requestId,
      revision: request!.revision,
      decision: 'enable' as const,
    };
    expect(await f.capabilities.decide(f.owner, { ...decision, scope: 'task' })).toBe(false);
    expect(await f.capabilities.decide(f.owner, { ...decision, scope: 'account' })).toBe(true);
    expect(
      (await db.select().from(users).where(eq(users.id, f.owner.userId)))[0]?.toolPreferences,
    ).toEqual({ disabledTools: [] });
  });

  it.each(['cancel', 'supersede', 'remove', 'expire'] as const)(
    'fences a stale permission choice after %s',
    async (mode) => {
      const f = await fixture(
        JSON.stringify({
          ...parsePermissionPolicy('workspace-write'),
          tools: { send_message: 'denied' },
        }),
      );
      const [request] = await f.capabilities.requests(f.owner, f.promptId);
      if (mode === 'expire') {
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 90_000_000);
      } else {
        const event: SessionEvent =
          mode === 'cancel'
            ? { type: 'turn/cancel_requested', eventId: id(), at: now(), throughPromptSeq: 100 }
            : mode === 'remove'
              ? {
                  type: 'message/removed',
                  eventId: id(),
                  at: now(),
                  promptId: f.promptId,
                  role: 'user',
                }
              : {
                  type: 'message/user',
                  eventId: id(),
                  at: now(),
                  surfaceOp: 'append',
                  content: [{ kind: 'text', text: 'Do something else' }],
                };
        await f.store.append(f.owner.sessionId, [event], { actor: f.owner.userId });
      }
      try {
        expect(
          await f.capabilities.decide(f.owner, {
            requestId: f.requestId,
            revision: request!.revision,
            decision: 'enable',
            scope: 'task',
          }),
        ).toBe(false);
      } finally {
        vi.restoreAllMocks();
      }
    },
  );

  it('sends an approved committed response document from Chat without workspace copies or regeneration', async () => {
    const f = await fixture();
    const promptId = id();
    const callId = id();
    const approvalId = id();
    const args = { text: 'Here is the report.', responsePromptId: f.promptId };
    const scope = { ...f.owner, promptId, callId };
    await f.store.append(
      f.owner.sessionId,
      [
        {
          type: 'message/user',
          eventId: promptId,
          at: now(),
          surfaceOp: 'append',
          content: [{ kind: 'text', text: 'Send the existing report' }],
        },
        {
          type: 'tool/call',
          eventId: id(),
          at: now(),
          callId,
          name: 'send_message',
          args,
          privateMessageDestination: f.target.destination,
        },
        {
          type: 'approval/requested',
          eventId: id(),
          at: now(),
          approvalId,
          toolCallId: callId,
          toolName: 'send_message',
          argsPreview: 'Exact report',
        },
        {
          type: 'approval/resolved',
          eventId: id(),
          at: now(),
          approvalId,
          outcome: 'allowed',
          decidedBy: f.owner.userId,
        },
      ],
      { actor: f.owner.userId },
    );
    expect(await f.outbox.responseDocument(scope, f.promptId)).toMatchObject({
      filename: 'full-report.html',
    });
    expect(await f.outbox.enqueue(scope, args)).toMatchObject({ state: 'queued' });
    const send = vi.fn(
      async (_text: string, _signal: AbortSignal, files?: readonly { document: Blob }[]) => {
        expect(await files?.[0]?.document.text()).toBe(f.html);
        return { status: 'accepted' as const };
      },
    );
    await f.outbox.tick(f.target, send, new Date(), new AbortController().signal);
    expect(send).toHaveBeenCalledOnce();
  });

  it('forwards a user upload through immutable attachment references and preserves its content', async () => {
    const f = await fixture();
    const promptId = id();
    const uri = `blob://attachment/${f.owner.sessionId}/${id()}`;
    await f.store.append(
      f.owner.sessionId,
      [
        {
          type: 'message/user',
          eventId: promptId,
          at: now(),
          surfaceOp: 'append',
          content: [
            { kind: 'text', text: 'The original file' },
            { kind: 'file', uri, mimeType: 'text/plain' },
          ],
        },
      ],
      { actor: f.owner.userId },
    );
    const reader = {
      describe: vi.fn(async () => ({
        filename: 'original.txt',
        mimeType: 'text/plain',
        size: 8,
        sha256: 'a'.repeat(64),
      })),
      read: vi.fn(async () => ({ filename: 'original.txt', document: new Blob(['original']) })),
    };
    const forwarding = new PgMessageForwarding(db, reader);
    const preview = await forwarding.preview(f.owner, { promptId, role: 'user' });
    expect(preview?.attachments).toMatchObject([{ filename: 'original.txt', size: 8 }]);
    expect(
      await forwarding.send(f.owner, {
        operationId: id(),
        source: { promptId, role: 'user' },
        destination: f.target.destination,
      }),
    ).toMatchObject({ state: 'queued' });
    const outbox = new PgPrivateMessageOutbox(db, undefined, undefined, reader);
    const send = vi.fn().mockResolvedValue({ status: 'accepted' });
    await outbox.tick(f.target, send, new Date(), new AbortController().signal);
    expect(reader.read).toHaveBeenCalledWith(f.owner.sessionId, uri, expect.any(AbortSignal));
    expect(send).toHaveBeenCalledOnce();
  });

  it('projects delivery-only incompleteness from current receipts without rewriting historical completion', async () => {
    const f = await fixture();
    const delivery = await f.forwarding.send(f.owner, {
      operationId: id(),
      source: { promptId: f.promptId, role: 'assistant' },
      destination: f.target.destination,
    });
    const outcomeId = id();
    await f.store.append(f.owner.sessionId, [
      {
        type: 'task/outcome',
        eventId: outcomeId,
        at: now(),
        promptId: f.promptId,
        outcome: 'partial',
        unresolved: ['Delivery pending'],
        deliveryOnly: true,
        deliveryIds: [delivery!.deliveryId],
      },
      {
        type: 'task/completion',
        eventId: id(),
        at: now(),
        promptId: f.promptId,
        outcomeId,
        checksStatus: 'verified',
        executionReason: 'completed',
      },
    ]);
    const state = async () =>
      (
        await db.execute(
          sql`select ${completedWorkStatus(sql`${f.owner.sessionId}::uuid`, sql`${f.promptId}::text`)} as state`,
        )
      ).rows[0]?.state;
    expect(await state()).toBe('partial');
    const before = await f.store.load(f.owner.sessionId);
    await f.outbox.tick(
      f.target,
      vi.fn().mockResolvedValue({ status: 'accepted' }),
      new Date(),
      new AbortController().signal,
    );
    expect(await state()).toBe('completed');
    expect((await f.store.load(f.owner.sessionId)).slice(0, before.length)).toEqual(before);
  });

  it('migrates only audited generated Telegram defaults and preserves explicit restrictions', async () => {
    const policy = JSON.stringify({
      ...parsePermissionPolicy('workspace-write'),
      tools: { '*': 'denied', prompt: 'allowed' },
    });
    const migrated = await fixture(policy);
    const explicit = await fixture(policy);
    for (const f of [migrated, explicit]) {
      await db.insert(telegramChatTurns).values({
        connectionId: id(),
        updateId: 123,
        messageId: 12,
        sessionId: f.owner.sessionId,
        promptId: f.promptId,
        admittedAt: new Date(),
        nextAt: new Date(),
      });
      await db.insert(auditLog).values({
        id: id(),
        tenantId: f.owner.tenantId,
        userId: 'system',
        sessionId: f.owner.sessionId,
        action: 'session/policy',
        target: 'telegram-chat-default',
        result: 'ok',
        detail: { policy: JSON.parse(policy) },
      });
    }
    await db.insert(auditLog).values({
      id: id(),
      tenantId: explicit.owner.tenantId,
      userId: explicit.owner.userId,
      sessionId: explicit.owner.sessionId,
      action: 'session/policy',
      target: 'explicit',
      result: 'ok',
    });
    const migration = await readFile(
      new URL('../migrations/0045_blue_shard.sql', import.meta.url),
      'utf8',
    );
    await db.execute(sql.raw(migration.slice(migration.indexOf('-- Only a recorded'))));
    expect(
      (await db.select().from(sessions).where(eq(sessions.id, migrated.owner.sessionId)))[0]
        ?.policy,
    ).toBe('workspace-write');
    expect(
      (await db.select().from(sessions).where(eq(sessions.id, explicit.owner.sessionId)))[0]
        ?.policy,
    ).toBe(policy);
  });

  it('retains authorized reply lineage across a Web retry and claims its existing report once', async () => {
    const f = await fixture();
    const at = new Date();
    const connection: TelegramConnection = {
      ...f.owner,
      id: id(),
      botId: '1',
      botName: 'fixture_bot',
      sealedToken: 'unused',
      chatId: '42',
      enrolledAt: at,
      expiresAt: at,
      agentMessageId: null,
      preferences: { notifications: false, receiveReplies: false, allowAgentMessages: false },
    };
    const chat = new PgTelegramChatStore(db);
    await chat.admit(
      connection,
      { updateId: 1, messageId: 12, text: 'Report', receivedAt: at.toISOString() },
      at,
    );
    const [original] = await db
      .select()
      .from(telegramChatTurns)
      .where(eq(telegramChatTurns.connectionId, connection.id));
    const store = new PgSessionStore(db);
    await store.append(
      original!.sessionId,
      [
        {
          type: 'message/user',
          eventId: original!.promptId,
          at: now(),
          surfaceOp: 'append',
          telegramReply: true,
          content: [{ kind: 'text', text: 'Report' }],
        },
        {
          type: 'turn/end',
          eventId: id(),
          at: now(),
          promptId: original!.promptId,
          reason: 'error',
        },
      ],
      { actor: f.owner.userId },
    );
    const first = await chat.claim(connection, new Date());
    expect(first?.promptId).toBe(original!.promptId);
    await chat.settle(original!.promptId, { status: 'accepted' }, new Date());
    const replacement = id();
    await store.append(
      original!.sessionId,
      [
        {
          type: 'message/removed',
          eventId: id(),
          at: now(),
          promptId: original!.promptId,
          role: 'user',
        },
        {
          type: 'message/removed',
          eventId: id(),
          at: now(),
          promptId: original!.promptId,
          role: 'assistant',
        },
        {
          type: 'message/user',
          eventId: replacement,
          at: now(),
          surfaceOp: 'append',
          telegramReply: true,
          revision: { promptId: original!.promptId, kind: 'retry' },
          content: [{ kind: 'text', text: 'Report' }],
        },
        {
          type: 'message/assistant',
          eventId: id(),
          at: now(),
          phase: 'final',
          surfaceOp: 'append',
          report: { bodyOffset: 10, format: 'html', sourceFormat: 'html' },
          content: [{ kind: 'text', text: `Summary.\n\n${f.html}` }],
        },
        { type: 'turn/end', eventId: id(), at: now(), promptId: replacement, reason: 'completed' },
      ],
      { actor: f.owner.userId },
    );
    expect(await chat.claim(connection, new Date())).toMatchObject({
      promptId: replacement,
      messageId: 12,
      text: 'Summary.',
      document: { content: f.html },
    });
    await chat.settle(replacement, { status: 'accepted' }, new Date());
    expect(await chat.claim(connection, new Date())).toBeNull();
    expect(
      (
        await db
          .select()
          .from(telegramChatTurns)
          .where(
            and(
              eq(telegramChatTurns.connectionId, connection.id),
              eq(telegramChatTurns.promptId, original!.promptId),
            ),
          )
      )[0]?.state,
    ).toBe('accepted');
  });
});
