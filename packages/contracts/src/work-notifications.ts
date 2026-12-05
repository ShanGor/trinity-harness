import { z } from 'zod';

export const workNotificationKindSchema = z.enum(['completed', 'needs_input', 'partial', 'failed']);
export type WorkNotificationKind = z.infer<typeof workNotificationKindSchema>;

export type WorkNotificationResult =
  | { status: 'accepted'; receipt?: string }
  | { status: 'rate_limited'; retryAfterSeconds: number }
  | { status: 'failed' | 'unknown' };

/** The injected adapter is bound to one verified destination. */
export interface WorkNotificationDeliveryPort {
  send(
    kind: WorkNotificationKind,
    signal: AbortSignal,
    noticeId?: string,
  ): Promise<WorkNotificationResult>;
}

export const workChannelBindingSchema = z.object({
  tenantId: z.uuid(),
  userId: z.uuid(),
  enrolledAt: z.iso.datetime(),
  destination: z.string().min(1).max(128),
});
export type WorkChannelBinding = z.infer<typeof workChannelBindingSchema>;

export const workClarificationReplySchema = z.object({
  noticeId: z.uuid(),
  externalId: z.string().min(1).max(128),
  text: z.string().trim().min(1).max(3000),
  receivedAt: z.iso.datetime(),
});
export type WorkClarificationReply = z.infer<typeof workClarificationReplySchema>;

/** Adapter normalizes only verified text from this binding's private peer. */
export interface WorkClarificationReceiver {
  poll(
    cursor: string,
    signal: AbortSignal,
  ): Promise<{
    cursor: string;
    replies: readonly WorkClarificationReply[];
  }>;
}

export interface WorkClarificationInbox {
  cursor(destination: string): Promise<string>;
  admit(
    binding: WorkChannelBinding,
    reply: WorkClarificationReply,
    now: Date,
    signal: AbortSignal,
  ): Promise<boolean>;
  advance(destination: string, previous: string, next: string): Promise<void>;
}
