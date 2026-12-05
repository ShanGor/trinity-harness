import {
  workClarificationReplySchema,
  type WorkClarificationReply,
} from '@trinity-harness/contracts';
import type {
  PrivateChannel,
  WorkChannelBinding,
  WorkClarificationReceiver,
  WorkNotificationDeliveryPort,
  WorkNotificationResult,
} from '@trinity-harness/contracts';

export interface WorkNotificationDestination {
  target: WorkChannelBinding;
  receiver?: WorkClarificationReceiver;
  sender: WorkNotificationDeliveryPort;
  agentMessages?: {
    channel: PrivateChannel;
    send(text: string, signal: AbortSignal): Promise<WorkNotificationResult>;
  };
}

export function workUpdatesLink(origin: string | undefined): string {
  if (!origin || !URL.canParse(origin))
    throw new Error('Work notifications require an HTTPS origin');
  const url = new URL(origin);
  if (url.protocol !== 'https:' || origin !== url.origin)
    throw new Error('Work notifications require an HTTPS origin');
  return new URL('/?updates=1', url).href;
}

/** Provider responses are small JSON; callers classify invalid responses as uncertain. */
export async function readWorkNotificationResponse(
  response: Response,
  limit = 16_384,
): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const decoder = new TextDecoder();
  let body = '';
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        return undefined;
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    body += decoder.decode();
    return JSON.parse(body) as unknown;
  } finally {
    reader.releaseLock();
  }
}

export function parseWorkReply(
  raw: string,
  externalId: string,
  receivedAt: string,
): WorkClarificationReply[] {
  const command = /^\/reply[ \t]+([a-f0-9-]{36})\s+([\s\S]+)$/i.exec(raw);
  if (!command) return [];
  const result = workClarificationReplySchema.safeParse({
    noticeId: command[1]?.toLowerCase(),
    externalId,
    receivedAt,
    text: command[2],
  });
  return result.success ? [result.data] : [];
}
