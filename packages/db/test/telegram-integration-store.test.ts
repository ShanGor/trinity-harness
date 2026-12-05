import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createDb,
  createPool,
  PgTelegramIntegrationStore,
  PgPrivateMessageOutbox,
  users,
  privateMessageBindings,
} from '../src/index.js';

const url = process.env['DATABASE_URL'];
const pool = createPool(url ?? 'postgresql://invalid');
const db = createDb(pool);
afterAll(async () => pool.end());

describe.skipIf(!url)('Telegram integration store', () => {
  it('isolates owners, consumes a matching pairing hash once and revokes the outbound identity', async () => {
    const owner = { tenantId: randomUUID(), userId: randomUUID() };
    const other = { tenantId: randomUUID(), userId: owner.userId };
    const id = randomUUID();
    const now = new Date();
    await db.insert(users).values({
      id: owner.userId,
      tenantId: owner.tenantId,
      email: `${owner.userId}@test.invalid`,
      passwordHash: 'x',
    });
    const store = new PgTelegramIntegrationStore(db);
    const enrollment = {
      ...owner,
      id,
      botId: id,
      botName: 'test_bot',
      sealedToken: 'ciphertext',
      pairingHash: 'expected',
      expiresAt: new Date(+now + 600_000),
    };
    expect(await store.begin(enrollment)).toBe(true);
    expect(await store.begin({ ...enrollment, id: randomUUID() })).toBe(false);
    expect(await store.get(other, now)).toEqual({ status: 'disconnected' });
    await store.disconnect(other);
    await store.withConnection(id, async (_connection, pair) => pair('wrong', '42', now));
    expect(await store.get(owner, now)).toMatchObject({ status: 'pending' });
    await store.withConnection(id, async (_connection, pair) => {
      await pair('expected', '42', now);
      await pair('expected', '43', now);
    });
    expect(await new PgTelegramIntegrationStore(db).get(owner, now)).toEqual({
      status: 'connected',
      botName: 'test_bot',
      preferences: {
        notifications: false,
        receiveReplies: false,
        allowAgentMessages: false,
        allowPublicResearch: false,
        enabledTools: [],
      },
    });
    const preferences = {
      notifications: true,
      receiveReplies: true,
      allowAgentMessages: true,
      enabledTools: ['read_file'] as ['read_file'],
    };
    expect(await store.configure(other, preferences)).toBe(false);
    expect(await store.configure(owner, preferences)).toBe(true);
    let destination = '';
    await store.withConnection(id, async (paired) => {
      expect(paired).toMatchObject({ chatId: '42', agentMessageId: expect.any(String) });
      destination = paired.agentMessageId!;
    });
    const target = {
      ...owner,
      destination,
      enrolledAt: now.toISOString(),
    };
    const outbox = new PgPrivateMessageOutbox(db);
    await outbox.advertise(target, 'telegram', now);
    await store.configure(owner, { ...preferences, allowAgentMessages: false });
    await store.configure(owner, preferences);
    const [revoked] = await db
      .select()
      .from(privateMessageBindings)
      .where(eq(privateMessageBindings.destination, destination));
    expect(revoked).toBeUndefined();
    let replacement = '';
    await store.withConnection(id, async (current) => {
      expect(current.agentMessageId).not.toBe(destination);
      replacement = current.agentMessageId!;
    });
    await outbox.advertise({ ...target, destination: replacement }, 'telegram', now);
    await store.disconnect(owner);
    expect(await store.get(owner, now)).toEqual({ status: 'disconnected' });
    expect(await store.connectionIds(now)).not.toContain(id);
    const [disconnected] = await db
      .select()
      .from(privateMessageBindings)
      .where(eq(privateMessageBindings.destination, replacement));
    expect(disconnected).toBeUndefined();
  });
});
