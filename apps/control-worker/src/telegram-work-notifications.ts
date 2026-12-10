import {
  formatTelegramCaption,
  formatTelegramReply,
  prepareTelegramChatReply,
  telegramReportArtifact,
} from './telegram-format.js';
import type { WorkReplyPoller } from './work-clarification-runner.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  TelegramChatInput,
  ReplyDocument,
  PrivateMessageArtifact,
  PrivateMessageSender,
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

const sentMessageSchema = z.object({ message_id: z.number().int().positive() });
const resultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    result: z.union([sentMessageSchema, z.array(sentMessageSchema).min(2).max(4)]),
  }),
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

type TelegramChatSender = (
  text: string,
  messageId: number,
  signal: AbortSignal,
  document?: ReplyDocument,
  files?: readonly PrivateMessageArtifact[],
) => Promise<WorkNotificationResult>;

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
  replyToChat?: TelegramChatSender;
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
  let replyToChat: TelegramChatSender | undefined;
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
      const send = async (
        method: 'sendRichMessage' | 'sendDocument' | 'sendMediaGroup',
        body: string | FormData,
        signal: AbortSignal,
        count = 1,
      ): Promise<WorkNotificationResult> => {
        try {
          const response = await request(`https://api.telegram.org/bot${token}/${method}`, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.any([
              signal,
              AbortSignal.timeout(typeof body === 'string' ? 5000 : 20_000),
            ]),
            ...(typeof body === 'string'
              ? { headers: { 'Content-Type': 'application/json' } }
              : {}),
            body,
          });
          // Telegram echoes the full rich message, including expanded table cells.
          const result = resultSchema.safeParse(
            await readWorkNotificationResponse(response, 524_288),
          );
          if (!result.success) return { status: 'unknown' };
          if (result.data.ok) {
            const messages = Array.isArray(result.data.result)
              ? result.data.result
              : [result.data.result];
            if (!response.ok || messages.length !== count) return { status: 'unknown' };
            return {
              status: 'accepted',
              receipt: messages.map(({ message_id }) => message_id).join(','),
            };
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
      const sendMessage = (
        text: string,
        signal: AbortSignal,
        artifacts: readonly PrivateMessageArtifact[] = [],
        parameters?: { message_id: number; allow_sending_without_reply: boolean },
        renderedHtml?: string,
      ): Promise<WorkNotificationResult> => {
        if (artifacts.length === 0)
          return send(
            'sendRichMessage',
            JSON.stringify({
              chat_id: chatId,
              rich_message:
                renderedHtml === undefined
                  ? formatTelegramReply(text, true)
                  : { html: renderedHtml },
              ...(parameters ? { reply_parameters: parameters } : {}),
            }),
            signal,
          );
        if (artifacts.some(({ document }) => document.size > 50_000_000))
          return Promise.resolve({ status: 'failed' });
        const form = new FormData();
        form.set('chat_id', chatId);
        if (parameters) form.set('reply_parameters', JSON.stringify(parameters));
        const caption = text ? formatTelegramCaption(text) : '';
        if (artifacts.length === 1) {
          const file = artifacts[0]!;
          form.set('document', file.document, file.filename);
          if (caption) {
            form.set('caption', caption);
            form.set('parse_mode', 'HTML');
          }
          return send('sendDocument', form, signal);
        }
        const media = artifacts.map(({ filename, document }, index) => {
          const field = `file${index}`;
          form.set(field, document, filename);
          return {
            type: 'document',
            media: `attach://${field}`,
            ...(index === 0 && caption ? { caption, parse_mode: 'HTML' } : {}),
          };
        });
        form.set('media', JSON.stringify(media));
        return send('sendMediaGroup', form, signal, artifacts.length);
      };
      const sendAgentMessage: PrivateMessageSender = (text, signal, artifacts) => {
        if (artifacts?.length) {
          if (text.length <= 1000) return sendMessage(text, signal, artifacts);
          return sendMessage(text.slice(0, 900).replace(/[\uD800-\uDBFF]$/, ''), signal, [
            ...artifacts,
            {
              filename: 'summary.md',
              document: new Blob([text], { type: 'text/markdown;charset=utf-8' }),
            },
          ]);
        }
        const reply = prepareTelegramChatReply(text);
        return reply.kind === 'message'
          ? sendMessage(text, signal, [], undefined, reply.html)
          : sendMessage(reply.caption, signal, [reply]);
      };
      const sendText = (
        text: string,
        signal: AbortSignal,
        markdown = false,
      ): Promise<WorkNotificationResult> =>
        send(
          'sendRichMessage',
          JSON.stringify({
            chat_id: chatId,
            rich_message: formatTelegramReply(text, markdown),
          }),
          signal,
        );
      if (managed?.chat?.chatId === chatId) {
        replyToChat = async (text, messageId, signal, document, files = []) => {
          const parameters = { message_id: messageId, allow_sending_without_reply: true };
          if (document || files.length) {
            // Preserve long summaries in the same claimed document-group send.
            // Separate sends could leave a partially delivered reply on retry.
            const artifacts = document ? [telegramReportArtifact(document)] : [...files];
            // The UTF-16 cutoff must not leave half of an astral code point.
            const caption = text.slice(0, 900).replace(/[\uD800-\uDBFF]$/, '');
            if (text.length > 900)
              artifacts.push({
                filename: 'summary.md',
                document: new Blob([text], { type: 'text/markdown;charset=utf-8' }),
              });
            return sendMessage(caption, signal, artifacts, parameters);
          }
          // Ordinary replies use rich messages, with a document for capacity overflow.
          const reply = prepareTelegramChatReply(text);
          return reply.kind === 'message'
            ? sendMessage(text, signal, [], parameters, reply.html)
            : sendMessage(reply.caption, signal, [reply], parameters);
        };
      }
      return {
        target,
        agentMessages: allowAgentMessages
          ? { channel: 'telegram', send: sendAgentMessage }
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
