import { z } from 'zod';
import { configurableToolSchema, type ToolPreferences } from './identity.js';
import { type PermissionPolicy } from './approval.js';
import {
  replyDocumentSchema,
  workspaceArtifactsSchema,
  privateChannelSchema,
  type PrivateMessageArtifact,
} from './channel-messages.js';

export const deliveryStateSchema = z.enum([
  'queued',
  'awaiting_approval',
  'dispatching',
  'accepted',
  'failed',
  'unknown',
  'cancelled',
]);
export const messageSourceSchema = z.strictObject({
  promptId: z.uuid(),
  role: z.enum(['user', 'assistant']),
});
export type MessageSource = z.infer<typeof messageSourceSchema>;
export const manualSendSchema = z.strictObject({
  operationId: z.uuid(),
  source: messageSourceSchema,
  destination: z.string().min(1).max(128),
});
export type ManualSend = z.infer<typeof manualSendSchema>;
export const deliveryViewSchema = z.object({
  deliveryId: z.uuid(),
  promptId: z.uuid(),
  channel: privateChannelSchema,
  kind: z.enum(['reply', 'manual', 'agent']),
  sourceRole: z.enum(['user', 'assistant']).optional(),
  state: deliveryStateSchema,
  /** Group sends settle together; explicit parts distinguish text-only acceptance. */
  content: z
    .object({
      text: deliveryStateSchema,
      documents: z
        .object({ count: z.number().int().min(1).max(5), state: deliveryStateSchema })
        .optional(),
    })
    .optional(),
});
export type DeliveryView = z.infer<typeof deliveryViewSchema>;
export const forwardedAttachmentSchema = z.object({
  filename: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(100),
  size: z
    .number()
    .int()
    .positive()
    .max(20 * 1024 * 1024),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type ForwardedAttachment = z.infer<typeof forwardedAttachmentSchema>;
export interface MessageAttachmentPort {
  describe(sessionId: string, uri: string): Promise<ForwardedAttachment | null>;
  read(sessionId: string, uri: string, signal: AbortSignal): Promise<PrivateMessageArtifact | null>;
}
export const messagePreviewSchema = z.object({
  source: messageSourceSchema,
  text: z.string().max(1_000_000),
  attachments: z.array(forwardedAttachmentSchema).max(4).optional(),
  document: replyDocumentSchema.optional(),
  artifacts: workspaceArtifactsSchema.optional(),
  destinations: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        channel: privateChannelSchema,
        acceptsArtifacts: z.boolean(),
        isDefault: z.boolean(),
      }),
    )
    .max(10),
});
export type MessagePreview = z.infer<typeof messagePreviewSchema>;
export interface MessagingOwner {
  sessionId: string;
  tenantId: string;
  userId: string;
}
export interface ManualMessagePort {
  preview(owner: MessagingOwner, source: MessageSource): Promise<MessagePreview | null>;
  send(owner: MessagingOwner, input: ManualSend): Promise<DeliveryView | null>;
  deliveries(owner: MessagingOwner, promptId: string): Promise<DeliveryView[]>;
  retry(owner: MessagingOwner, deliveryId: string, operationId: string): Promise<boolean>;
}

export const capabilityReasonSchema = z.enum([
  'allowed',
  'approval_required',
  'account_disabled',
  'conversation_disabled',
  'channel_disabled',
  'unsupported',
  'integration_unavailable',
]);
export const effectiveToolCapabilitySchema = z.object({
  tool: configurableToolSchema,
  reason: capabilityReasonSchema,
});
export type EffectiveToolCapability = z.infer<typeof effectiveToolCapabilitySchema>;
/** Shared precedence for advertisement, explanations and authenticated decisions. */
export function resolveToolCapability(input: {
  tool: z.infer<typeof configurableToolSchema>;
  preferences: ToolPreferences;
  policy: PermissionPolicy;
  channelPolicy?: PermissionPolicy;
  supported?: boolean;
  connected?: boolean;
}): EffectiveToolCapability {
  const { tool, policy, preferences, channelPolicy } = input;
  const decision = policy.tools[tool] ?? policy.tools['*'] ?? 'ask';
  const channel = channelPolicy?.tools[tool] ?? channelPolicy?.tools['*'];
  const reason =
    input.supported === false
      ? 'unsupported'
      : input.connected === false
        ? 'integration_unavailable'
        : preferences.disabledTools.includes(tool)
          ? 'account_disabled'
          : decision === 'denied'
            ? 'conversation_disabled'
            : channel === 'denied'
              ? 'channel_disabled'
              : decision === 'ask' || channel === 'ask'
                ? 'approval_required'
                : 'allowed';
  return { tool, reason };
}
export const capabilityContinuationSchema = z.strictObject({
  requestId: z.uuid(),
  rootPromptId: z.uuid(),
  tool: configurableToolSchema,
});
export const capabilityRequestSchema = z.object({
  requestId: z.uuid(),
  promptId: z.uuid(),
  tool: configurableToolSchema,
  reason: capabilityReasonSchema,
  revision: z.string().max(10000),
  expiresAt: z.iso.datetime(),
  scopes: z.array(z.enum(['task', 'account'])).max(2),
  state: z.enum(['pending', 'enabled', 'kept_disabled', 'stale']),
});
export type CapabilityRequest = z.infer<typeof capabilityRequestSchema>;
export const capabilityDecisionSchema = z.strictObject({
  requestId: z.uuid(),
  revision: z.string().max(10000),
  decision: z.enum(['keep_disabled', 'enable']),
  scope: z.enum(['task', 'account']).optional(),
});
export type CapabilityDecision = z.infer<typeof capabilityDecisionSchema>;
export interface CapabilityChangePort {
  requests(owner: MessagingOwner, promptId: string): Promise<CapabilityRequest[]>;
  decide(owner: MessagingOwner, input: CapabilityDecision): Promise<boolean>;
  taskPolicy(
    sessionId: string,
    promptId: string,
    policy: PermissionPolicy,
  ): Promise<PermissionPolicy | null>;
}
