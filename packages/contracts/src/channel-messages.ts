import { z } from 'zod';
import { workspacePathSchema } from './sandbox.js';
import type { WorkNotificationResult } from './work-notifications.js';

export const privateChannelSchema = z.enum(['telegram', 'wechat']);
export type PrivateChannel = z.infer<typeof privateChannelSchema>;

export const privateMessageArtifactsSchema = z
  .array(
    workspacePathSchema.refine(
      (path) => path.length > 0 && path.length <= 180 && !/[\p{Cc}\p{Cf}]/u.test(path),
    ),
  )
  .max(4)
  .refine((paths) => new Set(paths).size === paths.length);

export const sendMessageParametersSchema = z
  .object({
    sendAt: z.iso.datetime().optional(),
    deferApproval: z.literal(true).optional(),
    artifacts: privateMessageArtifactsSchema
      .describe('Up to four workspace document paths. Delivery uses the latest files.')
      .optional(),
    text: z
      .string()
      .min(1)
      .max(1000)
      .refine((text) => text.trim().length > 0),
  })
  .strict();
export type SendMessageParameters = z.infer<typeof sendMessageParametersSchema>;

export function privateMessageApprovalSummary(
  message: SendMessageParameters,
  channel: PrivateChannel,
): string {
  const when = message.sendAt ? ` at ${message.sendAt}` : '';
  const files = message.artifacts?.length
    ? `\n\nAttach the latest files at delivery:\n${message.artifacts.map((path) => `- ${path}`).join('\n')}`
    : '';
  return `Send to your private ${channel} chat${when}:\n\n${message.text}${files}`;
}

/** Scheduled owner messages have a one-hour dispatch window before intent expiry. */
export function isPrivateMessageTimeAllowed(sendAt: string | undefined, now: Date): boolean {
  if (!sendAt) return true;
  const delayMs = Date.parse(sendAt) - now.getTime();
  return Number.isFinite(delayMs) && delayMs >= 0 && delayMs <= 23 * 3600_000;
}

export const replyReportSchema = z.object({
  bodyOffset: z.number().int().min(0),
  format: z.enum(['markdown', 'html']),
});
export type ReplyReport = z.infer<typeof replyReportSchema>;

export const replyDocumentSchema = z.object({
  filename: z.enum(['full-report.md', 'full-report.html']),
  markdown: z.string().min(1),
});
export type ReplyDocument = z.infer<typeof replyDocumentSchema>;

/** Model-authored response content, independent of its delivery destination. */
export const responseOutputSchema = z.strictObject({
  text: z.string().min(1).max(1_000_000),
  document: z
    .strictObject({
      format: z.enum(['markdown', 'html']),
      markdown: z.string().min(1).max(1_000_000),
    })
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
  const caption = (summary || text.trim()).split(/\r?\n[ \t]*\r?\n/, 1)[0] ?? '';
  const body = text.slice(report.bodyOffset).trim();
  return {
    text: caption.length <= 900 ? caption : '',
    document: {
      filename: report.format === 'html' ? 'full-report.html' : 'full-report.md',
      markdown: summary === caption && caption.length <= 900 && body ? body : text,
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

export type ReadPrivateMessageArtifacts = (
  source: PrivateMessageSource,
  paths: readonly string[],
  signal: AbortSignal,
) => Promise<PrivateMessageArtifact[]>;

export type PrivateMessageSender = (
  text: string,
  signal: AbortSignal,
  artifacts?: readonly PrivateMessageArtifact[],
) => Promise<WorkNotificationResult>;

export interface PrivateMessageOutbox {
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
