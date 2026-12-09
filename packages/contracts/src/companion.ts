import { z } from 'zod';
import type {
  PersonalContextPort,
  MemorySnapshot,
  TopicEpisode,
  Persona,
} from './personal-assistant.js';
import type { ProfileSnapshot, SessionMeta } from './identity.js';

export const companionScopeSchema = z.object({
  tenantId: z.uuid(),
  userId: z.uuid(),
  space: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
});
export type CompanionScope = z.infer<typeof companionScopeSchema>;
export const companionMemoryChangeSchema = z.object({
  operationId: z.uuid(),
  expectedRevision: z.number().int().nonnegative(),
  operation: z.enum(['remember', 'forget', 'clear']),
  text: z.string().min(1).max(2000).optional(),
  memoryId: z.uuid().optional(),
});
export type CompanionMemoryChange = z.infer<typeof companionMemoryChangeSchema>;
export interface CompanionMemoryStore {
  snapshot(scope: CompanionScope): Promise<MemorySnapshot>;
  change(scope: CompanionScope, change: CompanionMemoryChange): Promise<MemorySnapshot>;
  episodes(scope: CompanionScope, query?: string): Promise<TopicEpisode[]>;
  evidence(scope: CompanionScope, episodeId: string): Promise<TopicEpisode | null>;
}
export interface CompanionPersonaStore {
  persona(scope: CompanionScope): Promise<Persona>;
  savePersona(scope: CompanionScope, content: string, expectedRevision: number): Promise<Persona>;
}
export interface CompanionCapabilities {
  tools: readonly string[];
  browserOperations: readonly string[];
  search: number;
  fetch: number;
}
export interface CompanionPort extends PersonalContextPort {
  readonly capabilities: CompanionCapabilities;
  profileSnapshot(scope: CompanionScope): Promise<ProfileSnapshot>;
}
export function companionScope(meta: SessionMeta): CompanionScope {
  if (meta.profile !== 'companion' || meta.scope === 'team' || meta.sessionRole === 'main')
    throw new Error('Companion scope unavailable');
  return companionScopeSchema.parse({ ...meta, space: meta.companionSpace ?? 'default' });
}
