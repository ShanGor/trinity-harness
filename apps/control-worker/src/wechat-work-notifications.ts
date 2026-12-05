import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  type WorkClarificationReply,
  type WorkNotificationKind,
  type WorkNotificationResult,
} from '@trinity-harness/contracts';
import {
  readWorkNotificationResponse,
  parseWorkReply,
  workUpdatesLink,
  type WorkNotificationDestination,
} from './work-notification-destination.js';

const ilinkOrigin = 'https://ilinkai.weixin.qq.com';
const credential = z.string().regex(/^[\x21-\x7e]{1,8192}$/);
const versionPattern = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;
const targetSchema = z
  .object({
    tenantId: z.uuid(),
    userId: z.uuid(),
    enrolledAt: z.iso.datetime(),
    botId: z.string().regex(/^[A-Za-z0-9_.-]{1,240}@im\.bot$/),
    botToken: credential,
    peerId: z.string().regex(/^[A-Za-z0-9_.-]{1,240}@im\.wechat$/),
    contextToken: credential,
    receiveReplies: z.boolean().default(false),
    allowAgentMessages: z.boolean().default(false),
    channelVersion: z
      .string()
      .regex(versionPattern)
      .refine((version) => version.split('.').every((component) => Number(component) <= 255)),
  })
  .strict();
const resultSchema = z.object({
  ret: z.number().int().optional(),
  errcode: z.number().int().optional(),
});

const pollResponse = resultSchema.extend({
  get_updates_buf: z.string().max(24_000).optional(),
  msgs: z.array(z.unknown()).max(256).default([]),
});
const directText = z.object({
  from_user_id: z.string(),
  to_user_id: z.string(),
  group_id: z.literal('').optional(),
  message_type: z.literal(1),
  message_id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  create_time_ms: z.number().int().positive().max(4_102_444_800_000),
  delete_time_ms: z.literal(0).optional(),
  item_list: z.tuple([
    z.object({
      type: z.literal(1),
      text_item: z.object({ text: z.string().max(3100) }),
    }),
  ]),
});

function normalizeReply(raw: unknown, peerId: string, botId: string): WorkClarificationReply[] {
  const message = directText.safeParse(raw);
  if (!message.success) return [];
  const data = message.data;
  if (data.from_user_id !== peerId || data.to_user_id !== botId) return [];
  return parseWorkReply(
    data.item_list[0].text_item.text,
    String(data.message_id),
    new Date(data.create_time_ms).toISOString(),
  );
}

const workText: Record<WorkNotificationKind, string> = {
  completed: '你的 Trinity Work 任务已完成。',
  needs_input: '你的 Trinity Work 任务需要你回复。',
  partial: '你的 Trinity Work 任务已有部分结果。',
  failed: '你的 Trinity Work 任务需要你处理。',
};

export function wechatWorkNotifications(
  env: NodeJS.ProcessEnv,
  request: typeof fetch = fetch,
): WorkNotificationDestination[] {
  const targets = env['WECHAT_WORK_TARGETS'];
  const origin = env['WECHAT_WORK_PUBLIC_ORIGIN'];
  if (!targets && !origin) return [];
  if (!targets || targets.length > 104_000)
    throw new Error('Invalid WeChat Work notification configuration');
  const updatesLink = workUpdatesLink(origin);
  const parsed = z.array(targetSchema).min(1).max(5).parse(JSON.parse(targets));
  // A pilot binding uses one dedicated, owner-paired bot and the matching private peer.
  if (
    new Set(parsed.map(({ botId }) => botId)).size !== parsed.length ||
    new Set(parsed.map(({ botToken }) => botToken)).size !== parsed.length ||
    new Set(parsed.map(({ tenantId, userId }) => `${tenantId}/${userId}`)).size !== parsed.length
  )
    throw new Error('Duplicate WeChat Work bindings');

  return parsed.map(
    ({
      tenantId,
      userId,
      enrolledAt,
      botId,
      botToken,
      peerId,
      contextToken,
      channelVersion,
      receiveReplies,
      allowAgentMessages,
    }) => {
      const [major, minor, patch] = channelVersion.split('.').map(Number) as [
        number,
        number,
        number,
      ];
      const encodedVersion = (major << 16) | (minor << 8) | patch;
      const call = (
        operation: 'getupdates' | 'sendmessage',
        body: Record<string, unknown>,
        timeout: number,
        signal: AbortSignal,
      ): Promise<Response> =>
        request(`${ilinkOrigin}/ilink/bot/${operation}`, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
          headers: {
            'Content-Type': 'application/json',
            AuthorizationType: 'ilink_bot_token',
            Authorization: `Bearer ${botToken}`,
            'X-WECHAT-UIN': Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64'),
            'iLink-App-Id': 'bot',
            'iLink-App-ClientVersion': String(encodedVersion),
          },
          body: JSON.stringify({
            ...body,
            base_info: { channel_version: channelVersion, bot_agent: 'Trinity' },
          }),
        });
      const sendText = async (
        text: string,
        signal: AbortSignal,
      ): Promise<WorkNotificationResult> => {
        try {
          const response = await call(
            'sendmessage',
            {
              msg: {
                from_user_id: '',
                to_user_id: peerId,
                client_id: randomUUID(),
                message_type: 2,
                message_state: 2,
                context_token: contextToken,
                item_list: [
                  {
                    type: 1,
                    text_item: {
                      text,
                    },
                  },
                ],
              },
            },
            5000,
            signal,
          );
          const result = resultSchema.safeParse(await readWorkNotificationResponse(response));
          if (!result.success) return { status: 'unknown' };
          const { ret, errcode } = result.data;
          if ([401, 403].includes(response.status)) return { status: 'failed' };
          if (!response.ok) return { status: 'unknown' };
          if ((ret !== undefined && ret !== 0) || (errcode !== undefined && errcode !== 0))
            return { status: 'failed' };
          // iLink's success envelope can omit a server receipt. The client_id is local.
          return ret === 0 ? { status: 'accepted' } : { status: 'unknown' };
        } catch {
          return { status: 'unknown' };
        }
      };
      return {
        target: {
          tenantId,
          userId,
          enrolledAt,
          destination: createHash('sha256')
            .update(JSON.stringify(['wechat-ilink', botId, peerId, tenantId, userId, enrolledAt]))
            .digest('hex'),
        },
        receiver: receiveReplies
          ? {
              async poll(
                cursor: string,
                signal: AbortSignal,
              ): Promise<{
                cursor: string;
                replies: WorkClarificationReply[];
              }> {
                const response = await call(
                  'getupdates',
                  { get_updates_buf: cursor },
                  45_000,
                  signal,
                );
                const result = pollResponse.safeParse(
                  await readWorkNotificationResponse(response, 262_144),
                );
                if (
                  !response.ok ||
                  !result.success ||
                  result.data.ret !== 0 ||
                  (result.data.errcode ?? 0) !== 0
                )
                  throw new Error('WeChat inbox unavailable');
                return {
                  cursor: result.data.get_updates_buf || cursor,
                  replies: result.data.msgs.flatMap((message) =>
                    normalizeReply(message, peerId, botId),
                  ),
                };
              },
            }
          : undefined,
        agentMessages: allowAgentMessages ? { channel: 'wechat', send: sendText } : undefined,
        sender: {
          async send(
            kind: WorkNotificationKind,
            signal: AbortSignal,
            noticeId?: string,
          ): Promise<WorkNotificationResult> {
            const replyInstructions =
              receiveReplies && kind === 'needs_input' && noticeId
                ? `\n查看问题后，在此发送 /reply ${noticeId} 你的回答。回复有效期为 24 小时。`
                : '';

            return sendText(`${workText[kind]}\n${updatesLink}${replyInstructions}`, signal);
          },
        },
      };
    },
  );
}
