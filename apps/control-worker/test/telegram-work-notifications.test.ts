import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { telegramWorkChannel } from '../src/telegram-work-notifications.js';

const telegramWorkNotifications = (...args: Parameters<typeof telegramWorkChannel>) =>
  telegramWorkChannel(...args).destinations;

const target = {
  tenantId: randomUUID(),
  userId: randomUUID(),
  chatId: '12345',
  enrolledAt: '2026-12-05T00:00:00.000Z',
};
const env = {
  TELEGRAM_WORK_BOT_TOKEN: `12345:${'x'.repeat(40)}`,
  TELEGRAM_WORK_TARGETS: JSON.stringify([target]),
  TELEGRAM_WORK_PUBLIC_ORIGIN: 'https://trinity.test',
};
const signal = new AbortController().signal;

describe('Telegram Work notifications', () => {
  it('uses only the configured destination and a generic Work status', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ ok: true, result: { message_id: 27 } }));
    const [delivery] = telegramWorkNotifications(env, request);
    expect(delivery!.target).not.toHaveProperty('chatId');
    expect(await delivery!.sender.send('needs_input', signal)).toEqual({
      status: 'accepted',
      receipt: '27',
    });
    expect(request).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/api\.telegram\.org\/bot[^/]+\/sendRichMessage$/),
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        signal: expect.any(AbortSignal),
      }),
    );
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
      chat_id: target.chatId,
      rich_message: {
        html: '<p>Your Trinity Work task needs your answer.<br>https://trinity.test/?updates=1</p>',
      },
    });
  });

  it('honors a confirmed Telegram rate limit and treats interrupted sends as uncertain', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { ok: false, error_code: 429, parameters: { retry_after: 42 } },
          { status: 429 },
        ),
      )
      .mockRejectedValueOnce(new Error('transport request interrupted'))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const sender = telegramWorkNotifications(env, request)[0]!.sender;
    expect(await sender.send('completed', signal)).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 42,
    });
    expect(await sender.send('completed', signal)).toEqual({ status: 'unknown' });
    expect(await sender.send('completed', signal)).toEqual({ status: 'unknown' });
  });

  it('polls once per bot and binds only opted-in private senders before advancing the offset', async () => {
    const noticeId = randomUUID();
    const now = '2026-12-05T10:00:00.000Z';
    const second = { ...target, chatId: '98765', userId: randomUUID(), receiveReplies: true };
    const message = (id: number) => ({
      from: { id, is_bot: false },
      chat: { id, type: 'private' },
      date: Date.parse(now) / 1000,
      text: `/reply ${noticeId} choose A`,
    });
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          result: [
            { update_id: 24, message: message(98765) },
            { update_id: 22, message: { ...message(12345), forward_origin: {} } },
            { update_id: 25, message: message(10456) },
            { update_id: 23, message: message(12345) },
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ ok: true, result: [] }));
    const channel = telegramWorkChannel(
      {
        ...env,
        TELEGRAM_WORK_TARGETS: JSON.stringify([{ ...target, receiveReplies: true }, second]),
      },
      request,
    );
    expect(telegramWorkChannel(env, request).poller).toBeUndefined();
    const batch = await channel.poller!.poll('', signal);
    expect(batch.replies).toEqual([
      {
        binding: channel.destinations[0]!.target,
        reply: { externalId: '23', noticeId, text: 'choose A', receivedAt: now },
      },
      {
        binding: channel.destinations[1]!.target,
        reply: { externalId: '24', noticeId, text: 'choose A', receivedAt: now },
      },
    ]);
    expect(JSON.parse(batch.cursor)).toMatchObject({ offset: 26 });
    expect(await channel.poller!.poll(batch.cursor, signal)).toEqual({ cursor: '', replies: [] });
    expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toMatchObject({ offset: 26 });
  });

  it('requires complete private-chat enrollment and a canonical HTTPS origin', () => {
    expect(telegramWorkNotifications({})).toEqual([]);
    expect(() => telegramWorkNotifications({ ...env, TELEGRAM_WORK_BOT_TOKEN: '' })).toThrow();
    expect(() =>
      telegramWorkNotifications({
        ...env,
        TELEGRAM_WORK_PUBLIC_ORIGIN: 'https://trinity.test/user',
      }),
    ).toThrow();
    expect(() =>
      telegramWorkNotifications({
        ...env,
        TELEGRAM_WORK_TARGETS: JSON.stringify([{ ...target, chatId: '-123' }]),
      }),
    ).toThrow();
    expect(() =>
      telegramWorkNotifications({
        ...env,
        TELEGRAM_WORK_TARGETS: JSON.stringify([target, target]),
      }),
    ).toThrow();
  });
});

it('accepts pairing commands only from a private, matching sender', async () => {
  const code = 'a'.repeat(32);
  const message = {
    from: { id: 12345, is_bot: false },
    chat: { id: 12345, type: 'private' },
    date: 1796463251,
    text: `/start ${code}`,
  };
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      ok: true,
      result: [
        { update_id: 1, message: { ...message, chat: { id: 12345, type: 'group' } } },
        { update_id: 2, message: { ...message, from: { id: 678, is_bot: false } } },
        { update_id: 3, message: { ...message, forward_origin: {} } },
        { update_id: 4, message },
      ],
    }),
  );
  const pair = vi.fn(async () => {});
  const { poller } = telegramWorkChannel(env, request, { pair });
  const batch = await poller!.poll('', signal);
  expect(pair.mock.calls).toEqual([[code, '12345']]);
  expect(batch.replies).toEqual([]);
  expect(JSON.parse(batch.cursor)).toMatchObject({ offset: 5 });
});

it('admits ordinary messages only from the paired private chat and replies to their message ID', async () => {
  const privateMessage = {
    message_id: 7,
    from: { id: 12345, is_bot: false },
    chat: { id: 12345, type: 'private' },
    date: 1796463251,
    text: 'Hello Trinity',
  };
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        result: [
          { update_id: 1, message: { ...privateMessage, text: '/reply bad ignored' } },
          {
            update_id: 2,
            message: {
              ...privateMessage,
              from: { id: 99, is_bot: false },
              chat: { id: 99, type: 'private' },
            },
          },
          { update_id: 3, message: privateMessage },
        ],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        result: {
          message_id: 8,
          rich_message: {
            blocks: [
              {
                type: 'table',
                cells: Array.from({ length: 100 }, () =>
                  Array.from({ length: 10 }, () => ({ text: 'Cell', align: 'left' })),
                ),
              },
            ],
          },
        },
      }),
    );
  const admit = vi.fn(async () => {});
  const channel = telegramWorkChannel(env, request, { chat: { chatId: '12345', admit } });
  await channel.poller!.poll('', signal);
  expect(admit).toHaveBeenCalledExactlyOnceWith({
    updateId: 3,
    messageId: 7,
    receivedAt: new Date(1796463251000).toISOString(),
    text: 'Hello Trinity',
  });
  expect(
    await channel.replyToChat?.('| Name | Value |\n| --- | --- |\n| A | 42 |', 7, signal),
  ).toMatchObject({
    status: 'accepted',
  });
  expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toMatchObject({
    chat_id: '12345',
    reply_parameters: { message_id: 7, allow_sending_without_reply: true },
    rich_message: {
      html: '<table bordered><tr><th>Name</th><th>Value</th></tr><tr><td>A</td><td>42</td></tr></table>',
    },
  });
});

it('uses rich formatting for approved agent messages', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ ok: true, result: { message_id: 29 } }));
  const [delivery] = telegramWorkNotifications(
    { ...env, TELEGRAM_WORK_TARGETS: JSON.stringify([{ ...target, allowAgentMessages: true }]) },
    request,
  );

  expect(await delivery!.agentMessages!.send('**Update**', signal)).toEqual({
    status: 'accepted',
    receipt: '29',
  });
  expect(request.mock.calls[0]?.[0]).toMatch(/\/sendRichMessage$/);
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
    chat_id: target.chatId,
    rich_message: { html: '<p><b>Update</b></p>' },
  });
});
