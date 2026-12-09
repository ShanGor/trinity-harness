import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import {
  intersectPermissionPolicies,
  parsePermissionPolicy,
  type TelegramConnection,
} from '@trinity-harness/contracts';
import {
  createDb,
  createPool,
  PgSessionStore,
  PgTelegramChatStore,
  telegramChatTurns,
  sessions,
  users,
  auditLog,
} from '../src/index.js';

const url = process.env['DATABASE_URL'];
const pool = createPool(url ?? 'postgresql://invalid');
const db = createDb(pool);
afterAll(async () => pool.end());

it.skipIf(!url).each(['legacy', 'confirmed', 'unconfirmed', 'accepted'] as const)(
  'links one Telegram update to one durable prompt and checks %s report delivery',
  async (delivery) => {
    const now = new Date();
    const at = now.toISOString();
    const owner = { userId: randomUUID(), tenantId: randomUUID() };
    await db.insert(users).values({
      id: owner.userId,
      tenantId: owner.tenantId,
      email: `${owner.userId}@test.invalid`,
      passwordHash: 'x',
    });
    const connection: TelegramConnection = {
      ...owner,
      id: randomUUID(),
      botId: '1',
      botName: 'fixture_bot',
      sealedToken: 'unused',
      chatId: '42',
      enrolledAt: now,
      expiresAt: now,
      agentMessageId: null,
      preferences: { notifications: false, receiveReplies: false, allowAgentMessages: false },
    };
    const store = new PgTelegramChatStore(db);
    const first = { updateId: 1, messageId: 11, text: 'Hello Trinity', receivedAt: at };
    await Promise.all([store.admit(connection, first, now), store.admit(connection, first, now)]);
    await store.admit(connection, { ...first, updateId: 2, messageId: 12 }, now);
    const rows = await db
      .select()
      .from(telegramChatTurns)
      .where(eq(telegramChatTurns.connectionId, connection.id));
    expect(rows).toHaveLength(2);
    const row = rows.find((item) => item.updateId === 1)!;
    expect(rows[1]?.sessionId).toBe(row.sessionId);
    const eventStore = new PgSessionStore(db);
    const before = await eventStore.load(row.sessionId);
    expect(before.map((event) => event.type)).toEqual([
      'session/created',
      'prompt/queued',
      'message/delivery',
      'prompt/queued',
      'message/delivery',
    ]);
    expect(before[1]).toMatchObject({
      telegramReply: true,
      policy: { tools: { '*': 'denied', prompt: 'allowed' } },
    });
    const [session] = await db.select().from(sessions).where(eq(sessions.id, row.sessionId));
    if (before[1]?.type !== 'prompt/queued' || !session?.policy)
      throw new Error('Missing policy fixture');
    expect(
      intersectPermissionPolicies(before[1].policy, parsePermissionPolicy(session.policy), ['bash'])
        .tools,
    ).toMatchObject({ '*': 'denied', prompt: 'allowed' });
    expect(await store.claim(connection, now)).toBeNull();
    const report = `# Report\n\n${'完整内容。'.repeat(8000)}`;
    const answer = delivery === 'legacy' ? `Summary.\n\n${report}` : 'Summary.';
    const path = 'reports/outline.html';
    await eventStore.append(row.sessionId, [
      {
        type: 'message/user',
        eventId: row.promptId,
        at,
        surfaceOp: 'append',
        content: [{ kind: 'text', text: first.text }],
      },
      { type: 'turn/start', eventId: randomUUID(), at, promptId: row.promptId },
      ...(delivery === 'confirmed' || delivery === 'accepted'
        ? [
            {
              type: 'tool/call' as const,
              eventId: randomUUID(),
              at,
              callId: 'w',
              name: 'write_file',
              args: { path, content: report },
            },
            {
              type: 'tool/result' as const,
              eventId: randomUUID(),
              at,
              callId: 'w',
              value: { path },
              isError: false,
            },
          ]
        : []),
      {
        type: 'message/assistant',
        eventId: randomUUID(),
        at,
        phase: 'progress',
        surfaceOp: 'append',
        content: [{ kind: 'text', text: 'progress' }],
      },
      {
        type: 'message/assistant',
        eventId: randomUUID(),
        at,
        phase: 'final',
        surfaceOp: 'append',
        ...(delivery === 'legacy'
          ? {
              report: {
                bodyOffset: 10,
                format: 'markdown' as const,
                sourceFormat: 'markdown' as const,
              },
            }
          : { artifacts: [path] }),
        content: [
          { kind: 'reasoning', text: 'private' },
          { kind: 'text', text: answer },
        ],
      },
      { type: 'turn/end', eventId: randomUUID(), at, promptId: row.promptId, reason: 'completed' },
    ]);
    const claimed = await store.claim(connection, now);
    if (delivery === 'unconfirmed') expect(claimed).toBeNull();
    else {
      expect(claimed).toEqual({
        promptId: row.promptId,
        messageId: 11,
        sessionId: row.sessionId,
        text: 'Summary.',
        ...(delivery === 'legacy'
          ? { document: { filename: 'full-report.md', sourceFormat: 'markdown', content: report } }
          : { artifacts: [path] }),
      });
    }
    expect(await store.isClaimCurrent(connection, row.promptId)).toBe(delivery !== 'unconfirmed');
    if (delivery === 'accepted') {
      await store.settle(row.promptId, { status: 'rate_limited', retryAfterSeconds: 1 }, now);
      expect(await store.claim(connection, new Date(+now + 2000))).not.toBeNull();
      await store.settle(row.promptId, { status: 'accepted', receipt: 'fixture' }, now);
      const accepted = (await eventStore.load(row.sessionId)).findLast(
        (event) => event.type === 'message/delivery',
      );
      expect(accepted).toMatchObject({
        delivery: {
          state: 'accepted',
          content: { text: 'accepted', documents: { count: 1, state: 'accepted' } },
        },
      });
    }
    expect(await store.claim(connection, new Date(+now + 181_000))).toBeNull();
    const [stored] = await db
      .select()
      .from(telegramChatTurns)
      .where(eq(telegramChatTurns.promptId, row.promptId));
    expect(stored?.state).toBe(
      delivery === 'unconfirmed' ? 'failed' : delivery === 'accepted' ? 'accepted' : 'unknown',
    );

    // Telegram update IDs are scoped to a connection, while the Chat is scoped to the owner.
    const replacement = { ...connection, id: randomUUID(), botId: '2', chatId: '43' };
    const legacyPolicy = {
      onAsk: 'deny',
      tools: { '*': 'denied' },
      allowWorkspaceInternalBash: false,
    };
    await db
      .update(sessions)
      .set({ policy: JSON.stringify(legacyPolicy) })
      .where(eq(sessions.id, row.sessionId));
    await store.admit(replacement, first, now);
    const [repaired] = await db.select().from(sessions).where(eq(sessions.id, row.sessionId));
    expect(parsePermissionPolicy(repaired!.policy!).tools).toEqual({ '*': 'denied' });
    const [audit] = await db.select().from(auditLog).where(eq(auditLog.sessionId, row.sessionId));
    expect(audit).toBeUndefined(); // No provenance: matching-looking policies are never rewritten at admission.
    await store.admit(
      {
        ...replacement,
        preferences: {
          ...replacement.preferences,
          allowPublicResearch: true,
          enabledTools: ['read_file', 'bash'],
        },
      },
      { ...first, updateId: 2 },
      now,
    );
    const [researchEnabled] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, row.sessionId));
    expect(parsePermissionPolicy(researchEnabled!.policy!).tools).toEqual({ '*': 'denied' });
    const channelInput = (await eventStore.load(row.sessionId)).findLast(
      (event) => event.type === 'prompt/queued',
    );
    expect(channelInput).toMatchObject({
      policy: {
        tools: { browser: 'allowed', read_file: 'allowed', bash: 'ask', send_message: 'ask' },
      },
    });
    expect(await store.toolSettingsForSession(row.sessionId)).toEqual({
      allowPublicResearch: false,
      enabledTools: [],
    });
    await db.insert(auditLog).values({
      id: randomUUID(),
      tenantId: owner.tenantId,
      userId: owner.userId,
      sessionId: row.sessionId,
      action: 'session/policy',
      target: 'explicit',
      result: 'ok',
    });
    await db
      .update(sessions)
      .set({ policy: JSON.stringify(legacyPolicy) })
      .where(eq(sessions.id, row.sessionId));
    await store.admit(replacement, { ...first, updateId: 3 }, now);
    const [explicit] = await db.select().from(sessions).where(eq(sessions.id, row.sessionId));
    expect(parsePermissionPolicy(explicit!.policy!).tools).toEqual({ '*': 'denied' });
    const [reconnected] = await db
      .select()
      .from(telegramChatTurns)
      .where(eq(telegramChatTurns.connectionId, replacement.id));
    expect(reconnected?.sessionId).toBe(row.sessionId);
    expect(reconnected?.promptId).not.toBe(row.promptId);
    expect(await db.select().from(sessions).where(eq(sessions.userId, owner.userId))).toHaveLength(
      1,
    );

    await db.update(sessions).set({ closedAt: at }).where(eq(sessions.id, row.sessionId));
    await store.admit(replacement, { ...first, updateId: 4 }, now);
    expect(
      await db
        .select()
        .from(telegramChatTurns)
        .where(eq(telegramChatTurns.connectionId, replacement.id)),
    ).toHaveLength(3);
    expect(await db.select().from(sessions).where(eq(sessions.userId, owner.userId))).toHaveLength(
      1,
    );
  },
);
