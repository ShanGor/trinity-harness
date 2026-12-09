import type {
  AuthenticatedUser,
  Identity,
  PasswordHasher,
  Role,
  User,
  UserStore,
  UserUpdateOutcome,
} from '@trinity-harness/contracts';
import {
  conversationPreferencesSchema,
  type ConversationPreferences,
  toolPreferencesSchema,
  type ToolPreferences,
  historicalRoleSchema,
  UserCreateError,
  roleSchema,
  historyPreferencesSchema,
  type HistoryPreferences,
  speechPreferencesSchema,
  type SpeechPreferences,
  webResearchProviderPreferenceSchema,
  type WebResearchProviderPreference,
} from '@trinity-harness/contracts';
import { and, asc, eq, sql } from 'drizzle-orm';
import { newId } from '@trinity-harness/shared';

import type { Db } from './client.js';
import { users, auditLog } from './schema.js';

function toUser(row: typeof users.$inferSelect): User {
  return {
    id: row.id,
    tenantId: row.tenantId,
    email: row.email,
    role: historicalRoleSchema.parse(row.role),
    createdAt: new Date(row.createdAt).toISOString(),
    disabled: row.disabled,
  };
}

function toAuthenticatedUser(row: typeof users.$inferSelect): AuthenticatedUser {
  return {
    ...toUser(row),
    ...(row.credentialVersion ? { credentialVersion: row.credentialVersion } : {}),
  };
}

/** PostgreSQL-backed {@link UserStore} (docs/design.md §15 `users`). */
export class PgUserStore implements UserStore {
  constructor(
    private readonly db: Db,
    private readonly hasher: PasswordHasher,
  ) {}

  async findByEmail(email: string): Promise<User | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.email, email), eq(users.disabled, false)))
      .limit(1);
    return row ? toUser(row) : null;
  }

  async findById(userId: string): Promise<AuthenticatedUser | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, userId), eq(users.disabled, false)))
      .limit(1);
    return row ? toAuthenticatedUser(row) : null;
  }

  async verifyCredentials(email: string, password: string): Promise<AuthenticatedUser | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.email, email), eq(users.disabled, false)))
      .limit(1);
    if (!row) {
      // Fail-closed without an oracle: burn comparable work on unknown users.
      await this.hasher.verify(password, '$scrypt$unknown$unknown');
      return null;
    }
    const ok = await this.hasher.verify(password, row.passwordHash);
    return ok ? toAuthenticatedUser(row) : null;
  }

  async createUser(input: {
    tenantId: string;
    email: string;
    passwordHash: string;
    role: Role;
    actorId?: string;
  }): Promise<User> {
    return this.db.transaction(async (tx) => {
      if (input.actorId) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.tenantId}, 0))`);
        const [actor] = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.id, input.actorId),
              eq(users.tenantId, input.tenantId),
              eq(users.role, 'admin'),
              eq(users.disabled, false),
            ),
          );
        if (!actor) throw new UserCreateError('forbidden');
      }
      const [row] = await tx
        .insert(users)
        .values({
          id: newId(),
          tenantId: input.tenantId,
          email: input.email,
          passwordHash: input.passwordHash,
          role: roleSchema.parse(input.role),
        })
        .onConflictDoNothing({ target: users.email })
        .returning();
      if (!row) throw new UserCreateError('email_taken');
      return toUser(row);
    });
  }

  async setRole(
    tenantId: string,
    userId: string,
    role: Role,
    actorId?: string,
  ): Promise<'updated' | 'not_found' | 'last_admin' | 'forbidden'> {
    const outcome = await this.updateUser(tenantId, userId, { role }, actorId, 'admin/user-role');
    if (outcome === 'email_taken') throw new Error('Unexpected email conflict on role update');
    return outcome;
  }

  async updateUser(
    tenantId: string,
    userId: string,
    changes: { email?: string; passwordHash?: string; role?: Role; disabled?: boolean },
    actorId?: string,
    action = 'admin/user-update',
  ): Promise<UserUpdateOutcome> {
    try {
      return await this.db.transaction(async (tx) => {
        // Serialize changes affecting the set of enabled Admins.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${tenantId}, 0))`);
        if (actorId) {
          const [actor] = await tx
            .select({ id: users.id })
            .from(users)
            .where(
              and(
                eq(users.id, actorId),
                eq(users.tenantId, tenantId),
                eq(users.role, 'admin'),
                eq(users.disabled, false),
              ),
            );
          if (!actor) return 'forbidden';
        }
        const scope = and(eq(users.tenantId, tenantId), eq(users.id, userId));
        const [target] = await tx.select().from(users).where(scope).for('update');
        if (!target) return 'not_found';
        const role = changes.role === undefined ? target.role : roleSchema.parse(changes.role);
        const disabled = changes.disabled ?? target.disabled;
        if (target.role === 'admin' && !target.disabled && (role !== 'admin' || disabled)) {
          const admins = await tx
            .select({ id: users.id })
            .from(users)
            .where(
              and(eq(users.tenantId, tenantId), eq(users.role, 'admin'), eq(users.disabled, false)),
            )
            .limit(2);
          if (admins.length < 2) return 'last_admin';
        }
        const revoke =
          role !== target.role ||
          disabled !== target.disabled ||
          changes.passwordHash !== undefined;
        await tx
          .update(users)
          .set({
            email: changes.email,
            passwordHash: changes.passwordHash,
            role,
            disabled,
            credentialVersion: revoke ? newId() : undefined,
          })
          .where(scope);
        await tx.insert(auditLog).values({
          id: newId(),
          tenantId,
          userId: actorId ?? 'operator',
          action,
          target: userId,
          result: 'ok',
          detail: {
            before: historicalRoleSchema.parse(target.role),
            role,
            disabled,
            emailChanged: changes.email !== undefined && changes.email !== target.email,
            passwordChanged: changes.passwordHash !== undefined,
          },
        });
        return 'updated';
      });
    } catch (error) {
      const cause: unknown = error instanceof Error ? error.cause : undefined;
      if (
        cause &&
        typeof cause === 'object' &&
        'constraint' in cause &&
        cause.constraint === 'users_email_key'
      )
        return 'email_taken';
      throw error;
    }
  }

  async getConversationPreferences(
    tenantId: string,
    userId: string,
  ): Promise<ConversationPreferences> {
    const [row] = await this.db
      .select({ profile: users.conversationProfile })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId), eq(users.disabled, false)))
      .limit(1);
    if (!row) throw new Error('Conversation preferences unavailable');
    return conversationPreferencesSchema.parse(row);
  }

  async setConversationPreferences(
    tenantId: string,
    userId: string,
    preferences: ConversationPreferences,
  ): Promise<boolean> {
    const parsed = conversationPreferencesSchema.parse(preferences);
    const rows = await this.db
      .update(users)
      .set({ conversationProfile: parsed.profile })
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId), eq(users.disabled, false)))
      .returning({ id: users.id });
    return rows.length === 1;
  }

  async getToolPreferences(tenantId: string, userId: string): Promise<ToolPreferences> {
    const [row] = await this.db
      .select({ preferences: users.toolPreferences })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId), eq(users.disabled, false)))
      .limit(1);
    if (!row) throw new Error('Tool preferences unavailable');
    return toolPreferencesSchema.parse(row.preferences);
  }
  async setToolPreferences(
    tenantId: string,
    userId: string,
    preferences: ToolPreferences,
  ): Promise<boolean> {
    const parsed = toolPreferencesSchema.parse(preferences);
    const rows = await this.db
      .update(users)
      .set({ toolPreferences: parsed })
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId), eq(users.disabled, false)))
      .returning({ id: users.id });
    return rows.length === 1;
  }

  async getWebResearchPreference(
    tenantId: string,
    userId: string,
  ): Promise<WebResearchProviderPreference> {
    const [row] = await this.db
      .select({ preference: users.webResearchProvider })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId), eq(users.disabled, false)))
      .limit(1);
    if (!row) throw new Error('Web research preference unavailable');
    return row.preference == null
      ? 'browser'
      : webResearchProviderPreferenceSchema.parse(row.preference);
  }

  async setWebResearchPreference(
    tenantId: string,
    userId: string,
    preference: WebResearchProviderPreference,
  ): Promise<boolean> {
    const parsed = webResearchProviderPreferenceSchema.parse(preference);
    const rows = await this.db
      .update(users)
      .set({ webResearchProvider: parsed })
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId), eq(users.disabled, false)))
      .returning({ id: users.id });
    return rows.length === 1;
  }

  async getHistoryPreferences(
    tenantId: string,
    userId: string,
  ): Promise<HistoryPreferences | null> {
    const [row] = await this.db
      .select({ timezone: users.historyTimezone })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
      .limit(1);
    return row?.timezone == null ? null : historyPreferencesSchema.parse(row);
  }
  async setHistoryPreferences(
    tenantId: string,
    userId: string,
    preferences: HistoryPreferences,
  ): Promise<boolean> {
    const parsed = historyPreferencesSchema.parse(preferences);
    const rows = await this.db
      .update(users)
      .set({ historyTimezone: parsed.timezone })
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
      .returning({ id: users.id });
    return rows.length === 1;
  }

  async getSpeechPreferences(tenantId: string, userId: string): Promise<SpeechPreferences | null> {
    const [row] = await this.db
      .select({ voiceStyle: users.speechVoiceStyle, voiceName: users.speechVoiceName })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
      .limit(1);
    return row?.voiceStyle == null ? null : speechPreferencesSchema.parse(row);
  }

  async setSpeechPreferences(
    tenantId: string,
    userId: string,
    preferences: SpeechPreferences,
  ): Promise<boolean> {
    const parsed = speechPreferencesSchema.parse(preferences);
    const rows = await this.db
      .update(users)
      .set({ speechVoiceStyle: parsed.voiceStyle, speechVoiceName: parsed.voiceName ?? 'peach' })
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
      .returning({ id: users.id });
    return rows.length === 1;
  }

  async listByTenant(tenantId: string): Promise<User[]> {
    const rows = await this.db
      .select()
      .from(users)
      .where(eq(users.tenantId, tenantId))
      .orderBy(asc(users.createdAt), asc(users.email));
    return rows.map(toUser);
  }
}

/** Bootstrap guard: is this a first boot (no users at all)? */
export async function countUsers(db: Db): Promise<number> {
  const rows = await db.select({ id: users.id }).from(users).limit(1);
  return rows.length;
}

export function identityOf(user: User): Identity {
  return { userId: user.id, tenantId: user.tenantId, role: user.role };
}
