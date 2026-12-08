import { and, eq, sql } from 'drizzle-orm';
import type { MessagingOwner } from '@trinity-harness/contracts';
import type { Db } from './client.js';
import { sessions, users } from './schema.js';

export async function messageOwner(
  db: Pick<Db, 'select'>,
  owner: MessagingOwner,
): Promise<boolean> {
  const [row] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .innerJoin(
      users,
      and(
        eq(users.id, sessions.userId),
        eq(users.tenantId, sessions.tenantId),
        eq(users.disabled, false),
        sql`${users.role} <> 'viewer'`,
      ),
    )
    .where(
      and(
        eq(sessions.id, owner.sessionId),
        eq(sessions.userId, owner.userId),
        eq(sessions.tenantId, owner.tenantId),
        eq(sessions.scope, 'personal'),
        sql`${sessions.closedAt} is null`,
      ),
    );
  return !!row;
}
