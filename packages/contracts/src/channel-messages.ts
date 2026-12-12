import { z } from 'zod';
import { configurableToolSchema } from './identity.js';
import { workspacePathSchema } from './sandbox.js';
import type { WorkNotificationResult } from './work-notifications.js';

export const privateChannelSchema = z.enum(['telegram', 'wechat']);
export type PrivateChannel = z.infer<typeof privateChannelSchema>;

export const workspaceArtifactsSchema = z
  .array(
    workspacePathSchema.refine(
      (path) => path.length > 0 && path.length <= 180 && !/[\p{Cc}\p{Cf}]/u.test(path),
    ),
  )
  .max(4)
  .refine((paths) => new Set(paths).size === paths.length);

export const workspaceArtifactVersionsSchema = z
  .array(
    z.object({
      path: workspacePathSchema,
      version: z.string().regex(/^[a-f0-9]{64}$/),
      artifactId: z.uuid().optional(),
      lineageId: z.uuid().optional(),
      artifactVersion: z.number().int().positive().optional(),
    }),
  )
  .max(4);
export type WorkspaceArtifactVersions = z.infer<typeof workspaceArtifactVersionsSchema>;

export type WorkspaceArtifacts = z.infer<typeof workspaceArtifactsSchema>;
export const privateMessageArtifactsSchema = workspaceArtifactsSchema;

export const sendMessageParametersSchema = z
  .object({
    responsePromptId: z
      .uuid()
      .describe(
        'Forward a legacy inline report from this completed assistant response in the current session.',
      )
      .optional(),
    sendAt: z.iso.datetime().optional(),
    deferApproval: z.literal(true).optional(),
    artifacts: privateMessageArtifactsSchema
      .describe(
        'Up to four workspace document paths. Admission pins immutable artifact revisions for delivery and retries.',
      )
      .optional(),
    text: z
      .string()
      .min(1)
      .max(1000)
      .refine((text) => text.trim().length > 0),
  })
  .strict()
  .refine((message) => !(message.responsePromptId && message.artifacts?.length), {
    message: 'Choose either a committed response document or workspace artifacts.',
  });
export type SendMessageParameters = z.infer<typeof sendMessageParametersSchema>;

export function privateMessageApprovalSummary(
  message: SendMessageParameters,
  channel: PrivateChannel,
): string {
  const when = message.sendAt ? ` at ${message.sendAt}` : '';
  const files = message.artifacts?.length
    ? `\n\nAttach immutable revisions of these workspace files; retries retain the same versions:\n${message.artifacts.map((path) => `- ${path}`).join('\n')}`
    : '';
  const response = message.responsePromptId
    ? `\n\nAttach the committed report from response request ${message.responsePromptId}.`
    : '';
  return `Send to your private ${channel} chat${when}:\n\n${message.text}${files}${response}`;
}

/** Scheduled owner messages have a one-hour dispatch window before intent expiry. */
export function isPrivateMessageTimeAllowed(sendAt: string | undefined, now: Date): boolean {
  if (!sendAt) return true;
  const delayMs = Date.parse(sendAt) - now.getTime();
  return Number.isFinite(delayMs) && delayMs >= 0 && delayMs <= 23 * 3600_000;
}

export const replyReportSchema = z.object({
  bodyOffset: z.number().int().min(0),
  sourceFormat: z.enum(['markdown', 'html']),
  format: z.enum(['markdown', 'html']),
});
export type ReplyReport = z.infer<typeof replyReportSchema>;

export const replyDocumentSchema = z.object({
  filename: z.enum(['full-report.md', 'full-report.html']),
  sourceFormat: z.enum(['markdown', 'html']),
  content: z.string().min(1),
});
export type ReplyDocument = z.infer<typeof replyDocumentSchema>;

/** Model-authored response content, independent of its delivery destination. */
export const responseOutputSchema = z.strictObject({
  outcome: z
    .object({
      status: z.enum(['partial', 'needs-clarification']),
      unresolved: z.array(z.string().trim().min(1).max(1000)).min(1).max(32),
    })
    .optional()
    .describe(
      'Model assessment of incomplete work or a question requiring the user. Omit for an ordinary answer; omission does not certify fulfillment.',
    ),
  requiredTools: z
    .array(configurableToolSchema)
    .max(4)
    .describe(
      'Registered denied tools needed to finish explicitly requested deliverables. This requests an authenticated permission choice; it never grants access.',
    )
    .optional(),
  text: z.string().min(1).max(1_000_000),
  artifacts: workspaceArtifactsSchema
    .describe(
      'Up to four session workspace paths to completed deliverable files in the requested formats.',
    )
    .optional(),
});
export type ResponseOutput = z.infer<typeof responseOutputSchema>;

export function reportDelivery(
  text: string,
  report: ReplyReport,
): {
  text: string;
  document: ReplyDocument;
} {
  const summary = text.slice(0, report.bodyOffset).trim();
  return {
    text: summary,
    document: {
      filename: report.format === 'html' ? 'full-report.html' : 'full-report.md',
      sourceFormat: report.sourceFormat,
      content: text.slice(report.bodyOffset),
    },
  };
}

export interface PrivateMessageSource {
  sessionId: string;
  tenantId: string;
  userId: string;
  promptId: string;
  callId: string;
}

export interface PrivateMessageArtifact {
  filename: string;
  document: Blob;
}

export type PreparePrivateMessageArtifacts = (
  source: PrivateMessageSource,
  paths: readonly string[],
  expectedVersions?: readonly { path: string; version: string }[],
) => Promise<WorkspaceArtifactVersions>;

export type ReadPrivateMessageArtifacts = (
  source: Pick<PrivateMessageSource, 'sessionId' | 'tenantId' | 'userId'> & {
    artifactVersions?: WorkspaceArtifactVersions;
  },
  paths: readonly string[],
  signal: AbortSignal,
) => Promise<PrivateMessageArtifact[]>;

export type PrivateMessageSender = (
  text: string,
  signal: AbortSignal,
  artifacts?: readonly PrivateMessageArtifact[],
) => Promise<WorkNotificationResult>;

export interface PrivateMessageOutbox {
  responseDocument?(
    source: PrivateMessageSource,
    promptId: string,
  ): Promise<{ filename: string; sha256: string } | null>;
  destination(
    source: PrivateMessageSource,
  ): Promise<
    { destination: string; channel: PrivateChannel; acceptsArtifacts?: boolean } | undefined
  >;
  enqueue(
    source: PrivateMessageSource,
    message: SendMessageParameters,
  ): Promise<{
    deliveryId: string;
    state: string;
  } | null>;
}

export interface DeferredMessageApprovalPort {
  /** null means the approval belongs to another flow; false means this approval is no longer actionable. */
  decideDeferred(
    scope: Pick<PrivateMessageSource, 'sessionId' | 'tenantId' | 'userId'>,
    approvalId: string,
    outcome: 'allowed' | 'rejected',
    at: Date,
  ): Promise<boolean | null>;
}
