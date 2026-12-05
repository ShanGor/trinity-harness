import { randomUUID } from 'node:crypto';
import { and, eq, gt, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { telegramPreferencesSchema } from '@trinity-harness/contracts';
import type {
  TelegramConnection,
  TelegramEnrollment,
  TelegramIntegrationStore,
  TelegramOwner,
} from '@trinity-harness/contracts';
import type { TelegramPreferences, TelegramSettings } from '@trinity-harness/shared';
import type { Db } from './client.js';
import { privateMessageBindings, telegramConnections as connections, users } from './schema.js';

function forOwner(owner: TelegramOwner) {
  return and(eq(connections.tenantId, owner.tenantId), eq(connections.userId, owner.userId));
}

function activeOwner() {
  return and(
    eq(connections.userId, users.id),
    eq(connections.tenantId, users.tenantId),
    eq(users.disabled, false),
  );
}

function connection(row: typeof connections.$inferSelect): TelegramConnection {
  return {
    id: row.id,
    tenantId: row.tenantId,
    userId: row.userId,
    botId: row.botId,
    botName: row.botName,
    sealedToken: row.sealedToken,
    expiresAt: row.expiresAt,
    chatId: row.chatId,
    enrolledAt: row.enrolledAt,
    agentMessageId: row.agentMessageId,
    preferences: telegramPreferencesSchema.parse({
      notifications: row.notifications,
      receiveReplies: row.receiveReplies,
      allowAgentMessages: row.allowAgentMessages,
      allowPublicResearch: row.allowPublicResearch,
      enabledTools: row.enabledTools,
    }),
  };
}

export class PgTelegramIntegrationStore implements TelegramIntegrationStore {
  constructor(private readonly db: Db) {}

  async get(owner: TelegramOwner, at: Date): Promise<TelegramSettings> {
    const [row] = await this.db.select().from(connections).where(forOwner(owner));
    if (!row) return { status: 'disconnected' };
    if (row.chatId) {
      return {
        status: 'connected',
        botName: row.botName,
        preferences: connection(row).preferences,
      };
    }
    if (row.expiresAt <= at) return { status: 'disconnected' };
    return { status: 'pending', botName: row.botName, expiresAt: row.expiresAt.toISOString() };
  }

  async begin(enrollment: TelegramEnrollment): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx
        .delete(connections)
        .where(
          and(
            isNull(connections.chatId),
            lte(connections.expiresAt, new Date()),
            or(forOwner(enrollment), eq(connections.botId, enrollment.botId)),
          ),
        );
      const rows = await tx
        .insert(connections)
        .values(enrollment)
        .onConflictDoNothing()
        .returning({ id: connections.id });
      return rows.length === 1;
    });
  }

  async configure(owner: TelegramOwner, preferences: TelegramPreferences): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(connections)
        .where(and(forOwner(owner), isNotNull(connections.chatId)))
        .for('update');
      if (!row) return false;
      if (!preferences.allowAgentMessages && row.agentMessageId) {
        await tx
          .delete(privateMessageBindings)
          .where(eq(privateMessageBindings.destination, row.agentMessageId));
      }
      const agentMessageId = preferences.allowAgentMessages
        ? (row.agentMessageId ?? randomUUID())
        : null;
      await tx
        .update(connections)
        .set({ ...preferences, agentMessageId })
        .where(eq(connections.id, row.id));
      return true;
    });
  }

  async disconnect(owner: TelegramOwner): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .delete(connections)
        .where(forOwner(owner))
        .returning({ agentMessageId: connections.agentMessageId });
      if (row?.agentMessageId) {
        await tx
          .delete(privateMessageBindings)
          .where(eq(privateMessageBindings.destination, row.agentMessageId));
      }
    });
  }

  async connectionIds(at: Date): Promise<string[]> {
    await this.db
      .delete(connections)
      .where(and(isNull(connections.chatId), lte(connections.expiresAt, at)));
    const rows = await this.db
      .select({ id: connections.id })
      .from(connections)
      .innerJoin(users, activeOwner())
      .where(or(isNotNull(connections.chatId), gt(connections.expiresAt, at)));
    return rows.map(({ id }) => id);
  }

  async withConnection(
    id: string,
    visit: Parameters<TelegramIntegrationStore['withConnection']>[1],
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [found] = await tx
        .select({ row: connections })
        .from(connections)
        .innerJoin(users, activeOwner())
        .where(eq(connections.id, id))
        .for('update', { of: connections, skipLocked: true });
      if (!found) return;
      await visit(connection(found.row), async (hash, chatId, at) => {
        await tx
          .update(connections)
          .set({ chatId, enrolledAt: at, pairingHash: null })
          .where(
            and(
              eq(connections.id, id),
              isNull(connections.chatId),
              eq(connections.pairingHash, hash),
              gt(connections.expiresAt, at),
            ),
          );
      });
    });
  }
}
