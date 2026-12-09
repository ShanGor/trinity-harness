import { memoryFactSchema, playbookSchema } from './memory-evolution.js';
import { z } from 'zod';
import type { Identity, SessionMeta } from './identity.js';
import type { ConversationMessage } from './llm.js';
import { sourceExcerptSchema } from './execution-context.js';

export const memorySourceSchema = z.object({
  sessionId: z.uuid(),
  eventId: z.uuid(),
  excerpt: z.string().max(4000),
  at: z.iso.datetime().optional(),
});
export const personaToolParametersSchema = z.discriminatedUnion('operation', [
  z.strictObject(
    { operation: z.literal('read') },
    {
      error:
        'Read does not save or forget facts. For any edits, set operation to update and supply expectedRevision, sourceQuote and edits.',
    },
  ),
  z
    .object({
      operation: z.literal('update'),
      expectedRevision: z.number().int().nonnegative(),
      sourceQuote: z.string().min(1).max(4000),
      sourceEpisodeId: z
        .uuid()
        .optional()
        .describe(
          'Scheduled memory consolidation only: the expanded original episode. Omit in ordinary conversation.',
        ),
      sourceEventId: z
        .uuid()
        .optional()
        .describe(
          'Optional in ordinary conversation: must identify the current committed user message. An earlier source is allowed only for scheduled memory consolidation with sourceEpisodeId.',
        ),
      edits: z
        .array(
          z.object({ oldText: z.string().max(16000), newText: z.string().max(16000) }).strict(),
        )
        .min(1)
        .max(8),
    })
    .strict(),
]);

/** Conservative nightly source admission; unsupported wording remains a review proposal.
 * This checks direct declarations, not whether a claim is true or remains current. */
export function isNightlyMemorySource(text: string): boolean {
  if (!text.trim() || text.length > 500 || /[\r\n]/u.test(text)) return false;
  return /^(?:my (?:name|nickname|birthday|birth date|occupation|job|profession|home|hometown|preferred language|pronouns) (?:is|are)\b|I(?: am|’m|'m) (?!asking\b|requesting\b|looking\b|trying\b|going to\b)|I (?:live in|work (?:as|at|in)|prefer|like|dislike|usually|always)\b|remember (?:that )?(?:my |I )|我(?:叫|姓|的(?:名字|姓名|昵称|生日|职业|工作|家乡|母语|偏好|习惯)是|住在|居住在|出生于|喜欢|不喜欢|偏好|习惯|通常|一直|才是真正的)|(?:请)?记住(?:我|我的)|(?:以后|今后|始终|总是).{0,40}(?:回答|回复|称呼))/iu.test(
    text.trim(),
  );
}

export const personaSchema = z.object({
  content: z.string().max(16000),
  autoSaveEnabled: z.boolean().optional(),
  revision: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime().nullable(),
});
export type Persona = z.infer<typeof personaSchema>;
export const personaChangeSchema = z
  .object({
    content: z.string().max(16000),
    expectedRevision: z.number().int().nonnegative(),
    expectedPolicyRevision: z.number().int().nonnegative().optional(),
    operationId: z.uuid(),
    autoSaveEnabled: z.boolean().optional(),
    source: memorySourceSchema.optional(),
    /** Runtime-only provenance for a source-backed nightly consolidation write. */
    consolidation: z
      .object({
        sessionId: z.uuid(),
        promptId: z.uuid(),
        callId: z.string().min(1).max(200),
        episodeId: z.uuid(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type PersonaChange = z.infer<typeof personaChangeSchema>;

export const personaRevisionSchema = personaSchema.extend({
  source: memorySourceSchema.optional(),
});
export const personaHistorySchema = z.object({
  revisions: z.array(personaRevisionSchema).max(20),
  nextBefore: z.number().int().positive().nullable(),
});
export type PersonaHistory = z.infer<typeof personaHistorySchema>;
export const savedMemorySchema = z.object({
  memoryId: z.uuid(),
  revision: z.number().int().positive(),
  subject: z.string().min(1).max(200),
  predicate: z.string().min(1).max(200),
  value: z.string().min(1).max(2000),
  status: z.enum(['active', 'forgotten']),
  recordedAt: z.iso.datetime(),
  source: memorySourceSchema.optional(),
});
export type SavedMemory = z.infer<typeof savedMemorySchema>;
export const memoryCommandSchema = z
  .object({
    operationId: z.uuid(),
    memoryId: z.uuid(),
    expectedRevision: z.number().int().nonnegative(),
    operation: z.enum(['save', 'forget']),
    subject: z.string().min(1).max(200),
    predicate: z.string().min(1).max(200),
    value: z.string().min(1).max(2000),
    source: memorySourceSchema.optional(),
  })
  .strict();
export type MemoryCommand = z.infer<typeof memoryCommandSchema>;
export const memorySnapshotSchema = z.object({
  revision: z.number().int().nonnegative(),
  items: z.array(savedMemorySchema).max(500),
  persona: personaSchema.optional(),
  hasSuppression: z.boolean(),
  /** Earliest eligible history generation; absent retains legacy conservative semantics. */
  suppressionRevision: z.number().int().nonnegative().optional(),
});
export type MemorySnapshot = z.infer<typeof memorySnapshotSchema>;
export interface MemoryStorePort {
  personaHistory?(identity: Identity, before?: number): Promise<PersonaHistory>;
  savePersona?(identity: Identity, change: PersonaChange, signal?: AbortSignal): Promise<Persona>;
  snapshot(identity: Identity): Promise<MemorySnapshot>;
  change(identity: Identity, command: MemoryCommand): Promise<SavedMemory>;
  changeMany?(identity: Identity, commands: readonly MemoryCommand[]): Promise<SavedMemory[]>;
}
export const topicEpisodeSchema = z.object({
  episodeId: z.string().min(1).max(200),
  topic: z.string().min(1).max(200),
  sessionId: z.uuid(),
  promptId: z.uuid(),
  fromSeq: z.number().int().positive(),
  toSeq: z.number().int().positive(),
  at: z.iso.datetime(),
  request: z.string().max(4000),
  outcome: z.string().max(6000),
  excluded: z.boolean(),
  policyRevision: z.number().int().nonnegative().default(0),
  answerSeq: z.number().int().positive().optional(),
});
export type TopicEpisode = z.infer<typeof topicEpisodeSchema>;
export const historyQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(50).default(20),
  query: z.string().max(200).optional(),
  minPolicyRevision: z.number().int().nonnegative().optional(),
  recallOnly: z.boolean().optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  timezone: z.string().max(100).default('UTC'),
});
export type HistoryQuery = z.infer<typeof historyQuerySchema>;
export interface ConversationIndexPort {
  evidence?(identity: Identity, episodeId: string): Promise<TopicEpisode | null>;
  history(
    identity: Identity,
    query: HistoryQuery,
  ): Promise<{ episodes: TopicEpisode[]; nextBefore: number | null }>;
  revise(
    identity: Identity,
    episodeId: string,
    change: { topic?: string; excluded?: boolean },
  ): Promise<void>;
}
export const recallReceiptSchema = z.object({
  namespace: z.enum(['professional', 'companion']).optional(),
  space: z.string().max(64).optional(),
  version: z.union([z.literal(2), z.literal(3)]).optional(),
  recallMode: z.enum(['lexical', 'hybrid']).optional(),
  evolutionRevision: z.number().int().nonnegative().optional(),
  facts: z.array(memoryFactSchema).max(50).optional(),
  injectedFacts: z.array(memoryFactSchema).max(5).optional(),
  playbooks: z.array(playbookSchema).max(50).optional(),
  candidatesDelivered: z.array(z.uuid()).max(50).optional(),
  query: z.string().max(200).optional(),
  dialogue: z
    .array(
      z.object({
        promptId: z.uuid(),
        request: sourceExcerptSchema,
        answer: sourceExcerptSchema,
        supplements: z.array(sourceExcerptSchema).max(32).optional(),
      }),
    )
    .max(64)
    .optional(),
  segment: z
    .object({
      id: z.uuid(),
      revision: z.number().int().positive(),
      configuration: z.string().regex(/^[a-f0-9]{64}$/),
      reason: z.enum(['initial', 'capacity', 'policy', 'source', 'configuration', 'pressure']),
      capacity: z.number().int().nonnegative().max(64_000),
    })
    .optional(),
  promptId: z.uuid(),
  policyRevision: z.number().int().nonnegative(),
  persona: personaSchema.optional(),
  /** Own Persona writes retire earlier active recall pairs without rewriting their audit log. */
  recallAfterSeq: z.number().int().nonnegative().optional(),
  memories: z.array(savedMemorySchema).max(100),
  episodes: z.array(topicEpisodeSchema).max(10),
  omitted: z.boolean(),
  commandResult: z.string().max(4000).optional(),
  interruptedTurns: z
    .array(
      z.object({
        promptId: z.uuid(),
        fromSeq: z.number().int().positive(),
        toSeq: z.number().int().positive(),
        request: z.string().max(4000),
        supplements: z.array(sourceExcerptSchema).max(32).optional(),
        reason: z.enum(['error', 'aborted', 'interrupted']),
      }),
    )
    .max(4)
    .optional(),
});
export type RecallReceipt = z.infer<typeof recallReceiptSchema>;
export const recallResultSchema = z.object({
  evolutionRevision: z.number().int().nonnegative().optional(),
  recallMode: z.enum(['lexical', 'hybrid']).optional(),
  facts: z.array(memoryFactSchema).max(50).optional(),
  playbooks: z.array(playbookSchema).max(50).optional(),
  attachmentsOmitted: z.boolean().optional(),
  policyRevision: z.number().int().nonnegative(),
  episodes: z.array(topicEpisodeSchema).max(10).optional(),
  episodeId: z.string().optional(),
  sources: z
    .array(
      sourceExcerptSchema.extend({
        sessionId: z.uuid(),
        at: z.iso.datetime(),
        truncated: z.boolean(),
      }),
    )
    .max(2)
    .optional(),
});
export interface PersonalContextPort {
  observeRecall?(receipt: RecallReceipt, results: readonly unknown[]): RecallReceipt;
  validate?(meta: SessionMeta, receipt: RecallReceipt, signal?: AbortSignal): Promise<void>;
  select(
    meta: SessionMeta,
    promptId: string,
    query: string,
    signal?: AbortSignal,
    sourceAt?: string,
    dialogueCharacters?: number,
    segmentConfiguration?: string,
  ): Promise<RecallReceipt>;
}
export const personalContextEventSchema = z.object({
  type: z.literal('memory/selection'),
  eventId: z.uuid(),
  at: z.iso.datetime(),
  receipt: recallReceiptSchema,
});
export interface ContextSelection {
  receipt: RecallReceipt;
  messages: ConversationMessage[];
}

/** Topic metadata never determines the current task. */
export function suggestTopic(
  request: string,
  prior: readonly { topic: string; request: string }[],
): string {
  const explicit = /^(?:unrelated|new topic|switching topics)\s*[:：-]\s*(.+)/is.exec(request);
  if (explicit) return explicit[1]!.trim().slice(0, 120) || 'Untitled topic';
  const words = (text: string): Set<string> =>
    new Set(memorySearchTerms(text).filter((word) => word.length >= 2));
  const wanted = words(request);
  const matches = prior
    .map((item) => ({
      item,
      score: [...words(`${item.topic} ${item.request}`)].filter((word) => wanted.has(word)).length,
    }))
    .sort((a, b) => b.score - a.score);
  if ((matches[0]?.score ?? 0) >= 2) return matches[0]!.item.topic;
  if (/^(back to|returning to|continue)\b/i.test(request) && matches[0]?.score)
    return matches[0].item.topic;
  return request.trim().slice(0, 120) || 'Untitled topic';
}

export const episodeChangeSchema = z
  .object({ topic: z.string().min(1).max(200).optional(), excluded: z.boolean().optional() })
  .strict();

/** Explicit saves cannot be used as a credential store. Do not log rejected content. */
export function validateMemoryCommand(command: MemoryCommand): void {
  const content = `${command.subject} ${command.predicate} ${command.value}`;
  if (
    command.operation === 'save' &&
    /api[ _-]?key|password|credential|private[ _-]?key|access[ _-]?token|bearer\s|sk-[a-z0-9]{12}|-----BEGIN.*KEY/i.test(
      content,
    )
  )
    throw Object.assign(new Error('Credentials must use secret storage, not memory.'), {
      code: 'MEMORY_SECRET',
    });
}

export function memoryPredicateKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/response[ _-]?language|language/g, 'language')
    .replace(/answer[ _-]?length/g, 'length')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export const historyPageSchema = z.object({
  episodes: z.array(topicEpisodeSchema).max(50),
  nextBefore: z.number().int().positive().nullable(),
});
export type HistoryPage = z.infer<typeof historyPageSchema>;
export const memorySelectionsResponseSchema = z.object({
  selections: z.array(personalContextEventSchema).max(20),
});
export type MemorySelectionsResponse = z.infer<typeof memorySelectionsResponseSchema>;

/** Word segmentation helps Chinese requests match earlier differently phrased dialogue. */
export function memorySearchTerms(query: string): string[] {
  const stop = new Set([
    'the',
    'and',
    'what',
    'was',
    'were',
    'did',
    'this',
    'that',
    'you',
    'can',
    'for',
    'from',
    'with',
    'about',
    'have',
    'our',
    'back',
    'continue',
    '的',
    '了',
    '我',
    '你',
    '是',
    '什么',
    '吗',
    '呢',
    '之前',
    '我的',
  ]);
  const words = [
    ...new Intl.Segmenter('zh', { granularity: 'word' }).segment(query.toLocaleLowerCase()),
  ]
    .filter((part) => part.isWordLike && !stop.has(part.segment))
    .map((part) => part.segment);
  return [...new Set(words)].slice(0, 20);
}
