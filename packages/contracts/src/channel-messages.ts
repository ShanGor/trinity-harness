import { z } from 'zod';

export const privateChannelSchema = z.enum(['telegram', 'wechat']);
export type PrivateChannel = z.infer<typeof privateChannelSchema>;

export const sendMessageParametersSchema = z
  .object({
    channel: privateChannelSchema,
    sendAt: z.iso.datetime().optional(),
    deferApproval: z.literal(true).optional(),
    text: z
      .string()
      .min(1)
      .max(1000)
      .refine((text) => text.trim().length > 0),
  })
  .strict();
export type SendMessageParameters = z.infer<typeof sendMessageParametersSchema>;

/** Scheduled owner messages have a one-hour dispatch window before intent expiry. */
export function isPrivateMessageTimeAllowed(sendAt: string | undefined, now: Date): boolean {
  if (!sendAt) return true;
  const delayMs = Date.parse(sendAt) - now.getTime();
  return Number.isFinite(delayMs) && delayMs >= 0 && delayMs <= 23 * 3600_000;
}

export interface PrivateMessageSource {
  sessionId: string;
  tenantId: string;
  userId: string;
  promptId: string;
  callId: string;
}

export interface PrivateMessageOutbox {
  destination(source: PrivateMessageSource, channel: PrivateChannel): Promise<string | undefined>;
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
