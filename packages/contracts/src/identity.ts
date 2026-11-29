import { z } from 'zod';

import type { SpeechPreferences } from './speech.js';

import type { PermissionPolicy } from './approval.js';

/**
 * Identity & tenant contracts (docs/design.md §5.1 `Identity & Tenant`, §12.4).
 * Roles are coarse-grained RBAC scopes enforced at the API layer (M2):
 * - `admin`: tenant administration (user provisioning, audit query);
 * - `member`: full agent usage (create/run sessions);
 * - `viewer`: read-only.
 */

export const roleSchema = z.enum(['admin', 'expert', 'member', 'viewer']);
/** Read compatibility only. New writes and tokens use roleSchema. */
export const historicalRoleSchema = z.union([
  roleSchema,
  z.literal('developer').transform(() => 'member' as const),
]);
export const capabilitySchema = z.enum([
  'assistant.run',
  'llm.profile.select',
  'llm.session.tune',
  'llm.configuration.manage',
  'tenant.users.manage',
]);
export type Capability = z.infer<typeof capabilitySchema>;
const roleCapabilities: Record<Role, readonly Capability[]> = {
  admin: capabilitySchema.options,
  expert: ['assistant.run', 'llm.profile.select', 'llm.session.tune'],
  member: ['assistant.run', 'llm.profile.select'],
  viewer: [],
};
export function hasCapability(role: Role, capability: Capability): boolean {
  return roleCapabilities[role]?.includes(capability) ?? false;
}
export type Role = z.infer<typeof roleSchema>;

/** Authenticated principal, attached to the request after token verification. */
export interface Identity {
  userId: string;
  tenantId: string;
  role: Role;
}

export const userSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  email: z.string().email(),
  role: roleSchema,
  createdAt: z.iso.datetime(),
});
export type User = z.infer<typeof userSchema>;

export const sessionMetaSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  userId: z.uuid(),
  title: z.string().max(200),
  workspaceUri: z.string().min(1).nullable(),
  kind: z.enum(['chat', 'work']).optional(),
  sessionRole: z.enum(['main', 'side', 'task']).optional(),
  creationOperationId: z.uuid().optional(),
  /** Derived from committed schedule triggers; never supplied during session creation. */
  scheduledRun: z.boolean().optional(),
  /** Unused schedule source workspace, derived from owned schedules and session events. */
  automationWorkspace: z.boolean().optional(),
  taskState: z
    .enum([
      'draft',
      'queued',
      'running',
      'needs_approval',
      'needs_input',
      'partial',
      'completed',
      'failed',
      'cancelled',
    ])
    .optional(),
  originSessionId: z.uuid().optional(),
  /**
   * Workspace scope: 'personal' → `$WORKSPACE_ROOT/<userId>`, 'team' →
   * `$WORKSPACE_ROOT/<scopeId>` (docs/design.md §15; sandboxed per session).
   */
  scope: z.enum(['personal', 'team']).optional(),
  /** Team id when scope === 'team'. */
  scopeId: z.uuid().optional(),
  /** M3: per-session permission policy (preset name or JSON policy). */
  policy: z.string().max(4000).optional(),
  forkedFrom: z.uuid().optional(),
  createdAt: z.iso.datetime(),
  closedAt: z.iso.datetime().optional(),
});
export type SessionMeta = z.infer<typeof sessionMetaSchema>;

export const sessionSummarySchema = sessionMetaSchema
  .pick({
    userId: true,
    title: true,
    createdAt: true,
    workspaceUri: true,
    scope: true,
    scopeId: true,
    kind: true,
    sessionRole: true,
    originSessionId: true,
    taskState: true,
    scheduledRun: true,
    automationWorkspace: true,
  })
  .extend({ sessionId: z.uuid(), scope: z.enum(['personal', 'team']).default('personal') });
export type SessionSummary = z.infer<typeof sessionSummarySchema>;
export const sessionSummaryListSchema = z.object({ sessions: z.array(sessionSummarySchema) });

/** Authenticated current session details; editing authority is resolved by the server. */
export const sessionSettingsSchema = sessionSummarySchema.extend({
  policy: z.string().min(1),
  canChangePolicy: z.boolean(),
});
export type SessionSettings = z.infer<typeof sessionSettingsSchema>;
export const sessionPolicyUpdateSchema = z.object({ policy: z.string().min(1).max(4000) });
export const sessionPolicyUpdateResponseSchema = z.object({ ok: z.literal(true) });

/** Password hashing is a port so stores stay dumb and hasher stays swappable. */
export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, encoded: string): Promise<boolean>;
}

export const historyPreferencesSchema = z
  .object({
    timezone: z
      .string()
      .min(1)
      .max(100)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }, 'Unknown IANA timezone'),
  })
  .strict();
export type HistoryPreferences = z.infer<typeof historyPreferencesSchema>;

/** User directory (per-tenant). */
export interface UserStore {
  getHistoryPreferences?(tenantId: string, userId: string): Promise<HistoryPreferences | null>;
  setHistoryPreferences?(
    tenantId: string,
    userId: string,
    preferences: HistoryPreferences,
  ): Promise<boolean>;
  findByEmail(email: string): Promise<User | null>;
  findById(userId: string): Promise<User | null>;
  /**
   * Login verification: looks up by email and checks the password with the
   * store's injected {@link PasswordHasher}. Returns null for unknown email OR
   * wrong password (fail-closed, no oracle — same code path both ways).
   */
  verifyCredentials(email: string, password: string): Promise<User | null>;
  createUser(input: {
    tenantId: string;
    email: string;
    passwordHash: string;
    role: Role;
  }): Promise<User>;
  /** Transactionally protects the last tenant Admin. Missing users remain tenant-private. */
  setRole?(
    tenantId: string,
    userId: string,
    role: Role,
    actorId?: string,
  ): Promise<'updated' | 'not_found' | 'last_admin' | 'forbidden'>;
  /** Account TTS preferences, scoped to the authenticated owner, never model context. */
  getSpeechPreferences?(tenantId: string, userId: string): Promise<SpeechPreferences | null>;
  setSpeechPreferences?(
    tenantId: string,
    userId: string,
    preferences: SpeechPreferences,
  ): Promise<boolean>;
  /** Tenant-scoped listing; admin endpoints only. */
  listByTenant(tenantId: string): Promise<User[]>;
}

/**
 * Session metadata/ownership (docs/design.md §15 `sessions` table). The event
 * log (SessionStore) is keyed by session id; this store answers "who owns it".
 */
export interface SessionMetaStore {
  create(meta: Omit<SessionMeta, 'createdAt'>): Promise<void>;
  /** Atomic main mapping / creation operation lookup. */
  findByOperation?(
    tenantId: string,
    userId: string,
    operationId: string,
  ): Promise<SessionMeta | null>;
  getMain?(tenantId: string, userId: string): Promise<SessionMeta | null>;
  get(sessionId: string): Promise<SessionMeta | null>;
  /** Atomically bind a legacy null-workspace Chat and append its workspace receipt. */
  bindChatWorkspace?(sessionId: string, workspaceUri: string): Promise<SessionMeta>;
  /** Own sessions for member/expert/viewer; whole tenant for admin. */
  listForIdentity(identity: Identity): Promise<SessionMeta[]>;
  /** Fill the title from the first prompt when a session began with an upload. */
  setTitleIfEmpty(sessionId: string, title: string): Promise<void>;
  /** Hide a session from history and deny future access; preserve its event log. */
  close(sessionId: string): Promise<void>;
  /** M3: update the permission policy (session/set_config_option). */
  setPolicy(sessionId: string, policy: PermissionPolicy | string): Promise<void>;
}

/**
 * Signed bearer-token service (docs/design.md §12.4: secrets server-side).
 * `verify` returns null for any invalid/expired token — callers fail closed.
 */
export interface TokenService {
  issue(identity: Identity): Promise<string>;
  verify(token: string): Promise<Identity | null>;
}
export const userListSchema = z.object({ users: z.array(userSchema) });
export const userRoleUpdateSchema = z.object({ role: roleSchema }).strict();
