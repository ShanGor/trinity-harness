import { executionProfileSchema, workspaceModeSchema, profileSnapshotSchema } from './identity.js';
import { capabilityContinuationSchema, deliveryViewSchema } from './messaging-continuity.js';
import { configurableToolSchema } from './identity.js';
import { llmSessionSettingsSchema, llmRouteReceiptSchema } from './llm-configuration.js';
import { promptDeliverySchema } from './prompt-delivery.js';
import { permissionPolicySchema } from './approval.js';
import { personalContextEventSchema } from './personal-assistant.js';
import { z } from 'zod';
import { modelUsageSchema } from './usage.js';
import { taskEventSchemas, modelRetrySchema } from './task.js';
import { executionContextEventSchemas, toolEffectSchema } from './execution-context.js';

import { skillSummarySchema, skillSnapshotSchema } from './skills.js';
import { answerCitationListSchema } from './citations.js';
import {
  replyReportSchema,
  workspaceArtifactsSchema,
  workspaceArtifactVersionsSchema,
} from './channel-messages.js';
import {
  webResearchRouteSchema,
  webResearchSessionPreferenceEventSchema,
  webResearchUsageEventSchema,
} from './web-research.js';

/** Content blocks exchanged with the model (AI SDK-compatible shape). */
export const contentBlockSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }),
  /**
   * Model reasoning ("thinking") block, assistant messages only. Must be
   * replayed verbatim during active tool steps for reasoning models; finished
   * turns retain only their final text in model context. The provider
   * signature is kept when the provider returns one (Anthropic format).
   */
  z.object({
    kind: z.literal('reasoning'),
    text: z.string(),
    signature: z.string().optional(),
  }),
  z.object({
    kind: z.literal('image'),
    uri: z.string(),
    mimeType: z.string().optional(),
  }),
  z.object({
    kind: z.literal('file'),
    uri: z.string(),
    mimeType: z.string().optional(),
  }),
]);
export type ContentBlock = z.infer<typeof contentBlockSchema>;

const baseFields = {
  eventId: z.uuid(),
  /** ISO-8601 UTC timestamp, set by the appending process. */
  at: z.iso.datetime(),
};

export const modelUsageEventSchema = z.object({
  ...baseFields,
  type: z.literal('model/usage'),
  usage: modelUsageSchema,
});

export const sessionCreatedEventSchema = z.object({
  ...baseFields,
  type: z.literal('session/created'),
  profile: executionProfileSchema.optional(),
  workspaceMode: workspaceModeSchema.optional(),
  companionSpace: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .optional(),
  profileSnapshot: profileSnapshotSchema.optional(),
  llmProfileId: z.uuid().optional(),
  workspaceUri: z.string().min(1).nullable(),
  kind: z.enum(['chat', 'work']).optional(),
  sessionRole: z.enum(['main', 'side', 'task']).optional(),
  creationOperationId: z.uuid().optional(),
  originSessionId: z.uuid().optional(),
  forkedFrom: z.uuid().optional(),
});

export const sessionClosedEventSchema = z.object({
  ...baseFields,
  type: z.literal('session/closed'),
});

/** One-time workspace allocation for Chat sessions created before automatic workspaces. */
export const sessionWorkspaceBoundEventSchema = z.object({
  ...baseFields,
  type: z.literal('session/workspace_bound'),
  workspaceUri: z.string().min(1),
});

export const sessionAttachmentEventSchema = z.object({
  ...baseFields,
  type: z.literal('session/attachment'),
  attachmentId: z.uuid().optional(),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  filename: z.string().max(200).optional(),
  origin: z.enum(['file', 'paste']).optional(),
  uri: z.string().startsWith('blob://'),
  workspacePath: z.string().min(1).max(500),
  mimeType: z.string().min(1).max(100),
  size: z.number().int().nonnegative(),
});

export const turnStartEventSchema = z.object({
  ...baseFields,
  type: z.literal('turn/start'),
  promptId: z.uuid().optional(),
  executionVersion: z.union([z.literal(2), z.literal(3)]).optional(),
});

export const turnEndEventSchema = z.object({
  ...baseFields,
  type: z.literal('turn/end'),
  timings: z
    .object({
      elapsedMs: z.number().nonnegative(),
      finalizationMs: z.number().nonnegative(),
    })
    .optional(),
  promptId: z.uuid().optional(),
  reason: z.enum(['completed', 'max-tokens', 'blocked', 'aborted', 'error']),
  detail: z.string().optional(),
});

const messageRevisionProvenanceSchema = z.object({
  promptId: z.uuid(),
  kind: z.enum(['retry', 'amend']),
});

export const userMessageEventSchema = z.object({
  ...baseFields,
  type: z.literal('message/user'),
  surfaceOp: z.literal('append'),
  content: z.array(contentBlockSchema),
  trigger: scheduleTriggerSchema.optional(),
  revision: messageRevisionProvenanceSchema.optional(),
  // Server-bound Work question for authenticated channel continuations.
  clarificationNoticeId: z.uuid().optional(),
  delivery: promptDeliverySchema.optional(),
  /** Authenticated Telegram admission. Presentation only. */
  telegramReply: z.literal(true).optional(),
  telegramOrigin: z.literal(true).optional(),
  capabilityContinuation: capabilityContinuationSchema.optional(),
});

export const assistantMessageEventSchema = z.object({
  ...baseFields,
  type: z.literal('message/assistant'),
  surfaceOp: z.enum(['append', 'replace']),
  phase: z.enum(['progress', 'final']).optional(),
  /** Partial answer retained for bounded stream/output-limit continuation. */
  continuation: z.boolean().optional(),
  citationList: answerCitationListSchema.optional(),
  report: replyReportSchema.optional(),
  artifacts: workspaceArtifactsSchema.optional(),
  artifactVersions: workspaceArtifactVersionsSchema.optional(),
  content: z.array(contentBlockSchema),
});

/** Remove one displayed message without rewriting the execution/audit log. */
export const removedMessageEventSchema = z.object({
  ...baseFields,
  type: z.literal('message/removed'),
  promptId: z.uuid(),
  role: z.enum(['user', 'assistant']),
});

export const toolCallEventSchema = z.object({
  ...baseFields,
  type: z.literal('tool/call'),
  // Operator bindings use a digest. Managed Telegram opt-ins use a rotating UUID.
  privateMessageDestination: z.union([z.string().regex(/^[a-f0-9]{64}$/), z.uuid()]).optional(),
  effect: toolEffectSchema.optional(),
  /** Secret-free prepared route; replay must never infer it from current settings. */
  webResearchRoute: webResearchRouteSchema.optional(),
  callId: z.string().min(1),
  name: z.string().min(1),
  args: z.unknown(),
});

export const toolResultEventSchema = z.object({
  ...baseFields,
  type: z.literal('tool/result'),
  durationMs: z.number().nonnegative().optional(),
  effect: toolEffectSchema.optional(),
  /** Actual route carried forward from the prepared tool/call. */
  webResearchRoute: webResearchRouteSchema.optional(),
  callId: z.string().min(1),
  value: z.unknown(),
  isError: z.boolean(),
});

export const compactionSummaryEventSchema = z.object({
  ...baseFields,
  type: z.literal('compaction/summary'),
  fromSeq: z.number().int().positive(),
  toSeq: z.number().int().positive(),
  summary: z.string(),
  /** A rolling checkpoint incorporates all previous summaries. */
  checkpoint: z.boolean().optional(),
  memoryPromptId: z.uuid().optional(),
  memoryPolicyRevision: z.number().int().nonnegative().optional(),
});

export const approvalRequestedEventSchema = z.object({
  ...baseFields,
  type: z.literal('approval/requested'),
  waitsForTool: z.literal(true).optional(),
  deferred: z.literal(true).optional(),
  approvalId: z.uuid(),
  toolCallId: z.string().min(1),
  toolName: z.string().min(1),
  argsPreview: z.string().max(2000),
});

export const approvalResolvedEventSchema = z.object({
  ...baseFields,
  type: z.literal('approval/resolved'),
  deferredToolCallId: z.string().optional(),
  approvalId: z.uuid(),
  outcome: z.enum(['allowed', 'rejected']),
  decidedBy: z.string().min(1),
});

export const commandApprovalGrantedEventSchema = z.object({
  ...baseFields,
  type: z.literal('approval/command_granted'),
  approvalId: z.uuid(),
  prefix: z.array(z.string().min(1).max(500)).min(1).max(32),
  decidedBy: z.string().min(1),
});

export const turnGuidanceEventSchema = z.object({
  ...baseFields,
  type: z.literal('turn/guidance'),
  promptSeq: z.number().int().positive(),
  advice: z.string().min(1).max(2000),
});

export const turnCancelRequestedEventSchema = z.object({
  ...baseFields,
  type: z.literal('turn/cancel_requested'),
  throughPromptSeq: z.number().int().positive(),
});

export const skillCatalogEventSchema = z.object({
  ...baseFields,
  type: z.literal('skill/catalog'),
  skills: z.array(skillSummarySchema).max(128),
  instructions: z.string().max(150_000),
});
export const skillLoadedEventSchema = z.object({
  ...baseFields,
  type: z.literal('skill/loaded'),
  snapshot: skillSnapshotSchema,
});

/**
 * Session event log entry — discriminated union, zod-validated, append-only.
 * See docs/design.md §7.
 */
export const activityReferenceEventSchema = z.object({
  ...baseFields,
  type: z.literal('activity/reference'),
  sourceSessionId: z.uuid(),
  sourceEventId: z.uuid(),
  kind: z.enum(['chat', 'work']),
});

export const queuedPromptEventSchema = z.object({
  ...baseFields,
  type: z.literal('prompt/queued'),
  promptId: z.uuid(),
  content: z.array(contentBlockSchema).min(1).max(10),
  actor: z.string().max(200),
  tenantId: z.uuid(),
  policy: permissionPolicySchema,
  trigger: scheduleTriggerSchema.optional(),
  revision: messageRevisionProvenanceSchema.optional(),
  // Server-bound Work question for authenticated channel continuations.
  clarificationNoticeId: z.uuid().optional(),
  delivery: promptDeliverySchema.optional(),
  telegramReply: z.literal(true).optional(),
  telegramOrigin: z.literal(true).optional(),
  capabilityContinuation: capabilityContinuationSchema.optional(),
});
export const discardedPromptEventSchema = z.object({
  ...baseFields,
  type: z.literal('prompt/discarded'),
  promptId: z.uuid(),
  reason: z.literal('cancelled'),
});

export const steeringAcceptedEventSchema = z.object({
  ...baseFields,
  type: z.literal('steering/accepted'),
  inputId: z.uuid(),
  promptId: z.uuid(),
  actor: z.string().min(1).max(200),
  content: z.array(contentBlockSchema).min(1).max(10),
});
export const steeringAppliedEventSchema = z.object({
  ...baseFields,
  type: z.literal('steering/applied'),
  promptId: z.uuid(),
  inputIds: z.array(z.uuid()).min(1).max(32),
});

export const workspaceRevisionCommittedEventSchema = z.object({
  ...baseFields,
  type: z.literal('workspace/revision_committed'),
  workspaceId: z.uuid(),
  revisionId: z.uuid(),
  sequence: z.number().int().positive(),
  sourceKind: z.enum(['turn', 'interrupted', 'editor', 'restore', 'artifact_restore', 'recovery']),
  manifestHash: z.string().regex(/^[a-f0-9]{64}$/),
  summary: z.object({
    added: z.number().int().nonnegative(),
    modified: z.number().int().nonnegative(),
    deleted: z.number().int().nonnegative(),
    files: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
  }),
});
export const workspaceRevisionDurableEventSchema = z.object({
  ...baseFields,
  type: z.literal('workspace/revision_durable'),
  workspaceId: z.uuid(),
  revisionId: z.uuid(),
  topology: z.enum(['single-node', 'shared']),
});
export const workspaceRevisionFailedEventSchema = z.object({
  ...baseFields,
  type: z.literal('workspace/revision_failed'),
  workspaceId: z.uuid(),
  revisionId: z.uuid().optional(),
  failureCode: z.string().min(1).max(100),
});
export const workspaceRevisionRestoredEventSchema = z.object({
  ...baseFields,
  type: z.literal('workspace/revision_restored'),
  workspaceId: z.uuid(),
  revisionId: z.uuid(),
  targetRevisionId: z.uuid(),
  safetyRevisionId: z.uuid(),
});
export const artifactRevisionPublishedEventSchema = z.object({
  ...baseFields,
  type: z.literal('artifact/revision_published'),
  workspaceId: z.uuid(),
  artifacts: z
    .array(
      z
        .object({
          artifactId: z.uuid(),
          lineageId: z.uuid(),
          version: z.number().int().positive(),
          path: z.string().min(1).max(180),
          hash: z.string().regex(/^[a-f0-9]{64}$/),
          size: z.number().int().nonnegative(),
        })
        .strict(),
    )
    .min(1)
    .max(4),
});
export const artifactDeletedEventSchema = z.object({
  ...baseFields,
  type: z.literal('artifact/deleted'),
  workspaceId: z.uuid(),
  lineageId: z.uuid(),
  artifactId: z.uuid().optional(),
  purgeAfter: z.iso.datetime(),
});
export const artifactUndeletedEventSchema = z.object({
  ...baseFields,
  type: z.literal('artifact/undeleted'),
  workspaceId: z.uuid(),
  lineageId: z.uuid(),
  artifactId: z.uuid().optional(),
});

export const sessionEventSchema = z.discriminatedUnion('type', [
  z.object({ ...baseFields, type: z.literal('message/delivery_retry'), deliveryId: z.uuid() }),
  z.object({
    ...baseFields,
    type: z.literal('capability/requested'),
    promptId: z.uuid(),
    tool: configurableToolSchema,
  }),
  z.object({
    ...baseFields,
    type: z.literal('capability/decided'),
    continuationPromptId: z.uuid().optional(),
    settingsRevision: z.string().max(1000).optional(),
    requestId: z.uuid(),
    promptId: z.uuid(),
    tool: configurableToolSchema,
    decision: z.enum(['keep_disabled', 'enable']),
    scope: z.enum(['task', 'account']).optional(),
    policy: z.string().max(4000),
    preferences: z.string().max(4000),
  }),
  z.object({ ...baseFields, type: z.literal('message/delivery'), delivery: deliveryViewSchema }),
  steeringAcceptedEventSchema,
  steeringAppliedEventSchema,
  z.object({
    ...baseFields,
    type: z.literal('browser/control_changed'),
    generation: z.uuid(),
    epoch: z.number().int().nonnegative(),
    mode: z.enum(['agent', 'human', 'paused', 'quarantined']),
  }),
  z.object({
    ...baseFields,
    type: z.literal('browser/user_input'),
    generation: z.uuid(),
    epoch: z.number().int().nonnegative(),
    requestId: z.uuid(),
    effect: z.enum(['applied', 'unknown']),
  }),
  z.object({
    ...baseFields,
    type: z.literal('browser/runtime_bound'),
    generation: z.uuid(),
    engine: z.literal('zendriver'),
    upstreamVersion: z.string().max(100),
    securityMode: z.literal('trusted-managed'),
  }),
  activityReferenceEventSchema,
  queuedPromptEventSchema,
  discardedPromptEventSchema,
  personalContextEventSchema,
  modelUsageEventSchema,
  webResearchSessionPreferenceEventSchema.extend(baseFields),
  webResearchUsageEventSchema.extend(baseFields),
  z.object({
    ...baseFields,
    type: z.literal('llm/settings'),
    operationId: z.uuid(),
    settings: llmSessionSettingsSchema,
  }),
  z.object({
    ...baseFields,
    type: z.literal('model/route'),
    promptId: z.uuid(),
    requestId: z.uuid(),
    logicalRequestId: z.uuid(),
    purpose: z.enum([
      'assistant',
      'compaction',
      'subagent',
      'memory-embedding',
      'memory-consolidation',
    ]),
    receipt: llmRouteReceiptSchema,
  }),
  z.object({
    ...baseFields,
    type: z.literal('model/route_result'),
    promptId: z.uuid(),
    requestId: z.uuid(),
    logicalRequestId: z.uuid(),
    deploymentId: z.uuid(),
    connectionId: z.uuid(),
    output: z.boolean(),
    success: z.boolean(),
    retry: modelRetrySchema.optional(),
    permanent: z.boolean().optional(),
  }),
  ...taskEventSchemas.map((schema) => schema.extend(baseFields)),
  ...executionContextEventSchemas.map((schema) => schema.extend(baseFields)),
  skillCatalogEventSchema,
  skillLoadedEventSchema,
  sessionCreatedEventSchema,
  sessionClosedEventSchema,
  sessionWorkspaceBoundEventSchema,
  sessionAttachmentEventSchema,
  turnStartEventSchema,
  z.object({
    ...baseFields,
    type: z.literal('turn/finalizing'),
    promptId: z.uuid(),
    attemptId: z.uuid(),
  }),
  turnCancelRequestedEventSchema,
  turnGuidanceEventSchema,
  turnEndEventSchema,
  userMessageEventSchema,
  assistantMessageEventSchema,
  removedMessageEventSchema,
  toolCallEventSchema,
  toolResultEventSchema,
  compactionSummaryEventSchema,
  approvalRequestedEventSchema,
  approvalResolvedEventSchema,
  commandApprovalGrantedEventSchema,
  workspaceRevisionCommittedEventSchema,
  workspaceRevisionDurableEventSchema,
  workspaceRevisionFailedEventSchema,
  workspaceRevisionRestoredEventSchema,
  artifactRevisionPublishedEventSchema,
  artifactDeletedEventSchema,
  artifactUndeletedEventSchema,
]);
export type SessionEvent = z.infer<typeof sessionEventSchema>;
export type SessionEventType = SessionEvent['type'];
import { scheduleTriggerSchema } from './scheduling.js';
