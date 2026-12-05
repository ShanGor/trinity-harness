import { formatTelegramReply } from './telegram-format.js';
import type { WorkReplyPoller } from './work-clarification-runner.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  TelegramChatInput,
  WorkNotificationKind,
  WorkNotificationResult,
} from '@trinity-harness/contracts';
import {
  readWorkNotificationResponse,
  parseWorkReply,
  workUpdatesLink,
  type WorkNotificationDestination,
} from './work-notification-destination.js';

const targetSchema = z.object({
  tenantId: z.uuid(),
  userId: z.uuid(),
  // Telegram private chats use the recipient's positive numerical ID.
  chatId: z.string().regex(/^[1-9]\d{0,15}$/),
  enrolledAt: z.iso.datetime(),
  receiveReplies: z.boolean().default(false),
  allowAgentMessages: z.boolean().default(false),
});

const resultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), result: z.object({ message_id: z.number().int().positive() }) }),
  z.object({
    ok: z.literal(false),
    error_code: z.number().int(),
    parameters: z.object({ retry_after: z.number().int().positive() }).optional(),
  }),
]);

const updateId = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER - 1);
const cursorSchema = z.object({
  offset: z.number().int().nonnegative(),
  savedAt: z.number().int().nonnegative(),
});
const pollResult = z.object({
  ok: z.literal(true),
  result: z.array(z.object({ update_id: updateId, message: z.unknown().optional() })).max(25),
});
const directMessage = z.object({
  message_id: z.number().int().positive().optional(),
  from: z.object({ id: z.number().int().positive(), is_bot: z.literal(false) }),
  chat: z.object({ id: z.number().int().positive(), type: z.literal('private') }),
  date: z.number().int().positive().max(4_102_444_800),
  text: z.string().max(3100),
  sender_chat: z.undefined().optional(),
  forward_origin: z.undefined().optional(),
});

const workText: Record<WorkNotificationKind, string> = {
  completed: 'Your Trinity Work task finished.',
  needs_input: 'Your Trinity Work task needs your answer.',
  partial: 'Your Trinity Work task has a partial result.',
  failed: 'Your Trinity Work task needs your attention.',
};

export function telegramWorkChannel(
  env: NodeJS.ProcessEnv,
  request: typeof fetch = fetch,
  managed?: {
    pair?: (code: string, chatId: string) => Promise<void>;
    chat?: { chatId: string; admit: (input: TelegramChatInput) => Promise<void> };
  },
): {
  destinations: WorkNotificationDestination[];
  poller?: WorkReplyPoller;
  replyToChat?: (
    text: string,
    messageId: number,
    signal: AbortSignal,
  ) => Promise<WorkNotificationResult>;
} {
  const token = env['TELEGRAM_WORK_BOT_TOKEN'];
  const targets = env['TELEGRAM_WORK_TARGETS'];
  const origin = env['TELEGRAM_WORK_PUBLIC_ORIGIN'];
  if (!token && !targets && !origin) return { destinations: [] };
  if (
    !token ||
    !/^[1-9]\d{0,15}:[A-Za-z0-9_-]{30,100}$/.test(token) ||
    !targets ||
    targets.length > 12_000
  )
    throw new Error('Invalid Telegram Work notification configuration');
  const updatesLink = managed && !origin ? '' : '\n' + workUpdatesLink(origin);
  const parsed = z.array(targetSchema).min(1).max(10).parse(JSON.parse(targets));
  if (
    new Set(parsed.map(({ chatId }) => chatId)).size !== parsed.length ||
    new Set(parsed.map(({ tenantId, userId }) => `${tenantId}/${userId}`)).size !== parsed.length
  )
    throw new Error('Duplicate Telegram Work bindings');

  const botId = token.split(':')[0];
  let replyToChat:
    | ((text: string, messageId: number, signal: AbortSignal) => Promise<WorkNotificationResult>)
    | undefined;
  const bindings = new Map<string, WorkNotificationDestination['target']>();
  const destinations = parsed.map(
    ({
      tenantId,
      userId,
      chatId,
      enrolledAt,
      receiveReplies,
      allowAgentMessages,
    }): WorkNotificationDestination => {
      const target = {
        tenantId,
        userId,
        enrolledAt,
        destination: createHash('sha256')
          .update(JSON.stringify(['telegram', botId, tenantId, userId, chatId, enrolledAt]))
          .digest('hex'),
      };
      if (receiveReplies) bindings.set(chatId, target);
      const sendText = async (
        text: string,
        signal: AbortSignal,
        replyTo?: number,
        markdown = false,
      ): Promise<WorkNotificationResult> => {
        try {
          const response = await request(`https://api.telegram.org/bot${token}/sendRichMessage`, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              rich_message: formatTelegramReply(text, markdown),
              ...(replyTo !== undefined
                ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }
                : {}),
            }),
          });
          // Telegram echoes the full rich message, including expanded table cells.
          const result = resultSchema.safeParse(
            await readWorkNotificationResponse(response, 524_288),
          );
          if (!result.success) return { status: 'unknown' };
          if (result.data.ok) {
            return response.ok
              ? { status: 'accepted', receipt: String(result.data.result.message_id) }
              : { status: 'unknown' };
          }
          if (response.status === 429 && result.data.error_code === 429 && result.data.parameters) {
            return {
              status: 'rate_limited',
              retryAfterSeconds: result.data.parameters.retry_after,
            };
          }
          if (
            [400, 401, 403, 404].includes(response.status) &&
            result.data.error_code === response.status
          )
            return { status: 'failed' };
          return { status: 'unknown' };
        } catch {
          // Transport interruption and unparseable responses leave the effect uncertain.
          return { status: 'unknown' };
        }
      };
      if (managed?.chat?.chatId === chatId) {
        replyToChat = (text, messageId, signal) => sendText(text, signal, messageId, true);
      }
      return {
        target,
        agentMessages: allowAgentMessages
          ? { channel: 'telegram', send: (text, signal) => sendText(text, signal, undefined, true) }
          : undefined,
        sender: {
          async send(
            kind: WorkNotificationKind,
            signal: AbortSignal,
            noticeId?: string,
          ): Promise<WorkNotificationResult> {
            const replyInstructions =
              receiveReplies && kind === 'needs_input' && noticeId
                ? `\nAfter reading the question, send /reply ${noticeId} followed by your answer within 24 hours.`
                : '';

            return sendText(`${workText[kind]}${updatesLink}${replyInstructions}`, signal);
          },
        },
      };
    },
  );
  if (!bindings.size && !managed?.pair && !managed?.chat) return { destinations };
  const cursorKey = createHash('sha256')
    .update(JSON.stringify(['telegram-inbox', botId]))
    .digest('hex');
  return {
    destinations,
    ...(replyToChat ? { replyToChat } : {}),
    poller: {
      cursorKey,
      async poll(cursor, signal) {
        const previous = cursor ? cursorSchema.parse(JSON.parse(cursor)) : undefined;
        const offset =
          previous && Date.now() - previous.savedAt < 3_600_000 ? previous.offset : undefined;
        const response = await request(`https://api.telegram.org/bot${token}/getUpdates`, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(managed ? 5000 : 35_000)]),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            offset,
            limit: 25,
            timeout: managed ? 0 : 25,
            allowed_updates: ['message'],
          }),
        });
        const result = pollResult.safeParse(await readWorkNotificationResponse(response, 524_288));
        if (!response.ok || !result.success) throw new Error('Telegram inbox unavailable');
        const updates = result.data.result.sort((a, b) => a.update_id - b.update_id);
        const replies = [];
        for (const update of updates) {
          if (offset !== undefined && update.update_id < offset) continue;
          const direct = directMessage.safeParse(update.message);
          if (!direct.success || direct.data.chat.id !== direct.data.from.id) continue;
          if (managed?.pair) {
            const code = /^\/start ([A-Za-z0-9_-]{32})$/.exec(direct.data.text)?.[1];
            if (code) await managed.pair(code, String(direct.data.chat.id));
            continue;
          }
          const receivedAt = new Date(direct.data.date * 1000).toISOString();
          const text = direct.data.text.trim();
          if (
            managed?.chat?.chatId === String(direct.data.chat.id) &&
            direct.data.message_id &&
            text &&
            !text.startsWith('/')
          ) {
            await managed.chat.admit({
              updateId: update.update_id,
              messageId: direct.data.message_id,
              receivedAt,
              text,
            });
            continue;
          }
          const binding = bindings.get(String(direct.data.chat.id));
          if (!binding) continue;
          replies.push(
            ...parseWorkReply(direct.data.text, String(update.update_id), receivedAt).map(
              (reply) => ({ binding, reply }),
            ),
          );
        }
        const last = updates.at(-1)?.update_id;
        return {
          cursor:
            last === undefined
              ? ''
              : JSON.stringify({
                  offset: Math.max(offset ?? 0, last + 1),
                  savedAt: Date.now(),
                }),
          replies,
        };
      },
    },
  };
}
