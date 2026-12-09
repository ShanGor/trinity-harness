import { z } from 'zod';
import { historyPreferencesSchema } from './identity.js';
import { workspaceArtifactsSchema } from './channel-messages.js';

export const effectScopeSchema = z.enum([
  'workspace',
  'browser',
  'reference',
  'control',
  'unknown',
]);
export const effectResourcePathSchema = z
  .string()
  .min(1)
  .max(1000)
  .refine(
    (path) =>
      !path.includes('\\') &&
      path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
  );
export const toolEffectSchema = z.object({
  kind: z.enum(['read', 'navigation', 'mutation', 'unknown']),
  scope: effectScopeSchema,
  resourcePaths: z.array(effectResourcePathSchema).max(32).optional(),
  evidence: z.enum(['none', 'observation', 'immutable-observation']).optional(),
});
export type ToolEffect = z.infer<typeof toolEffectSchema>;
export const contextSectionKindSchema = z.enum(['reference', 'control']);
export type ContextSectionKind = z.infer<typeof contextSectionKindSchema>;

export const sourceExcerptSchema = z.object({
  eventId: z.uuid(),
  seq: z.number().int().positive(),
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
  totalCharacters: z.number().int().nonnegative(),
  text: z.string().max(64_000),
  attachments: z
    .array(
      z.object({
        kind: z.enum(['image', 'file']),
        uri: z.string().max(2000),
        mimeType: z.string().max(100).optional(),
        workspacePath: z.string().max(500).optional(),
      }),
    )
    .max(32)
    .optional(),
});

export const runtimeClockSchema = z
  .object({
    timestamp: z.iso.datetime(),
    timezone: historyPreferencesSchema.shape.timezone,
  })
  .strict();
export type RuntimeClock = z.infer<typeof runtimeClockSchema>;

export const executionContextEventSchemas = [
  z.object({
    type: z.literal('model/clock'),
    guidance: z.string().max(64000).optional(),
    promptId: z.uuid(),
    requestId: z.uuid(),
    clock: runtimeClockSchema,
  }),
  z.object({
    type: z.literal('model/context'),
    promptId: z.uuid(),
    requestId: z.uuid(),
    version: z.literal(2),
    purpose: z.enum(['assistant', 'compaction']),
    sourceToSeq: z.number().int().nonnegative(),
    selectionEventId: z.uuid().optional(),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.number().int().nonnegative(),
    sections: z
      .object({
        systemBytes: z.number().int().nonnegative(),
        messageBytes: z.number().int().nonnegative(),
        toolBytes: z.number().int().nonnegative(),
        toolCount: z.number().int().nonnegative(),
      })
      .optional(),
    /** Private artifact; never exposed by generic blob routes or tools. */
    snapshotUri: z.string().startsWith('blob://model-context/').optional(),
  }),
  z.object({
    type: z.literal('response/candidate'),
    promptId: z.uuid(),
    planId: z.uuid().optional(),
    contextId: z.uuid().optional(),
    text: z.string(),
    artifacts: workspaceArtifactsSchema.optional(),
    failedConditions: z.array(z.string()).max(32),
  }),
] as const;
