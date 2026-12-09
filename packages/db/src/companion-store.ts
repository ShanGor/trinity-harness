import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  memorySearchTerms,
  companionScopeSchema,
  companionMemoryChangeSchema,
  memorySnapshotSchema,
  personaSchema,
  savedMemorySchema,
  topicEpisodeSchema,
  type CompanionScope,
  type CompanionMemoryChange,
  type CompanionMemoryStore,
  type CompanionPersonaStore,
  type MemorySnapshot,
  type Persona,
  type TopicEpisode,
} from '@trinity-harness/contracts';
import type { Db } from './client.js';
import {
  companionMemoryOwners as owners,
  companionMemories as memories,
  companionMemoryEvents as events,
  companionPersonas as personas,
  companionPersonaEvents as personaEvents,
  companionEpisodes as episodes,
  sessions,
  sessionEvents,
} from './schema.js';

function ownerWhere(
  table: { tenantId: AnyPgColumn; userId: AnyPgColumn; space: AnyPgColumn },
  scope: CompanionScope,
): ReturnType<typeof and> {
  return and(
    eq(table.tenantId, scope.tenantId),
    eq(table.userId, scope.userId),
    eq(table.space, scope.space),
  );
}
function conflict(): never {
  throw Object.assign(new Error('Companion memory changed; refresh and retry'), {
    code: 'MEMORY_CONFLICT',
  });
}

export class PgCompanionStore implements CompanionMemoryStore, CompanionPersonaStore {
  constructor(private readonly db: Db) {}
  async persona(raw: CompanionScope): Promise<Persona> {
    const scope = companionScopeSchema.parse(raw);
    const [row] = await this.db.select().from(personas).where(ownerWhere(personas, scope));
    return personaSchema.parse(row?.payload ?? { content: '', revision: 0, updatedAt: null });
  }
  async snapshot(raw: CompanionScope): Promise<MemorySnapshot> {
    const scope = companionScopeSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`${scope.tenantId}:${scope.userId}:${scope.space}`}))`,
      );
      const [owner] = await tx.select().from(owners).where(ownerWhere(owners, scope));
      const rows = await tx.select().from(memories).where(ownerWhere(memories, scope)).limit(500);
      const [persona] = await tx.select().from(personas).where(ownerWhere(personas, scope));
      return memorySnapshotSchema.parse({
        revision: owner?.revision ?? 0,
        suppressionRevision: owner?.suppressionRevision ?? 0,
        hasSuppression: (owner?.suppressionRevision ?? 0) > 0,
        items: rows.map((row) => savedMemorySchema.parse(row.payload)),
        persona: persona?.payload ?? { content: '', revision: 0, updatedAt: null },
      });
    });
  }
  async change(raw: CompanionScope, input: CompanionMemoryChange): Promise<MemorySnapshot> {
    const scope = companionScopeSchema.parse(raw);
    const change = companionMemoryChangeSchema.parse(input);
    await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`${scope.tenantId}:${scope.userId}:${scope.space}`}))`,
      );
      const [prior] = await tx
        .select()
        .from(events)
        .where(eq(events.operationId, change.operationId));
      if (prior) {
        const priorChange = companionMemoryChangeSchema.parse(prior.payload);
        if (
          prior.tenantId !== scope.tenantId ||
          prior.userId !== scope.userId ||
          prior.space !== scope.space ||
          priorChange.operation !== change.operation ||
          priorChange.text !== change.text ||
          priorChange.memoryId !== change.memoryId
        )
          conflict();
        return;
      }
      await tx.insert(owners).values(scope).onConflictDoNothing();
      const [owner] = await tx.select().from(owners).where(ownerWhere(owners, scope));
      if (!owner || owner.revision !== change.expectedRevision) conflict();
      const rows = await tx.select().from(memories).where(ownerWhere(memories, scope)).limit(501);
      const revision = owner.revision + 1;
      const now = new Date().toISOString();
      if (change.operation === 'remember') {
        if (!change.text || rows.length >= 500)
          throw new Error('Companion memory is full or empty');
        const payload = savedMemorySchema.parse({
          memoryId: randomUUID(),
          revision,
          subject: 'user',
          predicate: 'remembered',
          value: change.text,
          status: 'active',
          recordedAt: now,
        });
        await tx.insert(memories).values({ ...scope, id: payload.memoryId, payload });
      } else {
        if (change.operation === 'forget' && !change.text && !change.memoryId)
          throw new Error('A companion memory is required');
        const selected = rows.filter((row) => {
          const item = savedMemorySchema.parse(row.payload);
          return (
            change.operation === 'clear' || row.id === change.memoryId || item.value === change.text
          );
        });
        // Forgetting immediately removes delivery, while preserving the append-only audit.
        for (const row of selected) await tx.delete(memories).where(eq(memories.id, row.id));
      }
      if (change.operation === 'clear') {
        const [row] = await tx.select().from(personas).where(ownerWhere(personas, scope));
        const current = personaSchema.parse(
          row?.payload ?? { content: '', revision: 0, updatedAt: null },
        );
        if (current.content) {
          const payload = personaSchema.parse({
            content: '',
            revision: current.revision + 1,
            updatedAt: now,
          });
          await tx.update(personas).set({ payload }).where(ownerWhere(personas, scope));
          await tx
            .insert(personaEvents)
            .values({ ...scope, id: randomUUID(), revision: payload.revision, payload });
        }
      }
      await tx
        .update(owners)
        .set({
          revision,
          ...(change.operation !== 'remember' ? { suppressionRevision: revision } : {}),
        })
        .where(ownerWhere(owners, scope));
      await tx
        .insert(events)
        .values({ ...scope, operationId: change.operationId, revision, payload: change });
    });
    return this.snapshot(scope);
  }
  async savePersona(
    raw: CompanionScope,
    content: string,
    expectedRevision: number,
  ): Promise<Persona> {
    const scope = companionScopeSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`${scope.tenantId}:${scope.userId}:${scope.space}`}))`,
      );
      const [row] = await tx.select().from(personas).where(ownerWhere(personas, scope));
      const current = personaSchema.parse(
        row?.payload ?? { content: '', revision: 0, updatedAt: null },
      );
      if (current.revision !== expectedRevision) conflict();
      const payload = personaSchema.parse({
        content,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      });
      await tx
        .insert(personas)
        .values({ ...scope, payload })
        .onConflictDoUpdate({
          target: [personas.tenantId, personas.userId, personas.space],
          set: { payload },
        });
      await tx
        .insert(personaEvents)
        .values({ ...scope, id: randomUUID(), revision: payload.revision, payload });
      await tx.insert(owners).values(scope).onConflictDoNothing();
      const [owner] = await tx.select().from(owners).where(ownerWhere(owners, scope));
      if (!owner) conflict();
      const revision = owner.revision + 1;
      await tx
        .update(owners)
        .set({
          revision,
          ...(!content.includes(current.content) ? { suppressionRevision: revision } : {}),
        })
        .where(ownerWhere(owners, scope));
      return payload;
    });
  }
  private async loadEpisodes(
    raw: CompanionScope,
    episodeId?: string,
    query?: string,
  ): Promise<TopicEpisode[]> {
    const scope = companionScopeSchema.parse(raw);
    const terms = memorySearchTerms(query ?? '').slice(0, 8);
    const text = sql`lower((${episodes.payload}->>'request') || ' ' || (${episodes.payload}->>'outcome'))`;
    const score = terms.length
      ? sql.join(
          terms.map(
            (term) =>
              sql`case when position(${term.toLocaleLowerCase()} in ${text}) > 0 then 1 else 0 end`,
          ),
          sql` + `,
        )
      : sql`0::int`;
    // Read only this space, applying suppression/removal/ownership fences before ranking.
    const rows = await this.db
      .select({ payload: episodes.payload })
      .from(episodes)
      .innerJoin(sessions, eq(sessions.id, episodes.sessionId))
      .leftJoin(
        owners,
        and(
          eq(owners.tenantId, episodes.tenantId),
          eq(owners.userId, episodes.userId),
          eq(owners.space, episodes.space),
        ),
      )
      .where(
        and(
          ownerWhere(episodes, scope),
          episodeId ? eq(episodes.promptId, episodeId) : undefined,
          eq(sessions.profile, 'companion'),
          eq(sessions.tenantId, scope.tenantId),
          eq(sessions.userId, scope.userId),
          eq(sessions.companionSpace, scope.space),
          eq(sessions.scope, 'personal'),
          sql`${sessions.closedAt} is null`,
          sql`(${episodes.payload}->>'policyRevision')::int >= coalesce(${owners.suppressionRevision},0)`,
          sql`not exists(select 1 from ${sessionEvents} e where e.session_id=${episodes.sessionId} and e.type='message/removed' and e.payload->>'promptId'=${episodes.promptId}::text)`,
        ),
      )
      .orderBy(desc(score), desc(episodes.id))
      .limit(episodeId ? 1 : 10);
    return rows.map((row) => topicEpisodeSchema.parse(row.payload));
  }
  async episodes(raw: CompanionScope, query?: string): Promise<TopicEpisode[]> {
    return this.loadEpisodes(raw, undefined, query);
  }
  async evidence(scope: CompanionScope, episodeId: string): Promise<TopicEpisode | null> {
    // Validate the exact delivered episode, independent of a later ranking change.
    const item = (await this.loadEpisodes(scope, episodeId)).find(
      (item) => item.episodeId === episodeId,
    );
    if (item) return item;
    return null;
  }
}
