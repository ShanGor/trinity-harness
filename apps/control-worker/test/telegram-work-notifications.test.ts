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

it('delivers authored HTML and SVG unchanged through the attachment sender', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ ok: true, result: { message_id: 31 } }));
  const channel = telegramWorkChannel(env, request, {
    chat: { chatId: target.chatId, admit: async () => undefined },
  });
  const content =
    '<!doctype html><html><style>body{color:navy}</style><body><svg viewBox="0 0 10 10"><circle r="4" cx="5" cy="5"/></svg></body></html>';
  await channel.replyToChat!('Architecture attached', 7, signal, {
    filename: 'full-report.html',
    sourceFormat: 'html',
    content,
  });
  const form = request.mock.calls[0]?.[1]?.body as FormData;
  expect(await (form.get('document') as File).text()).toBe(content);
  expect(request.mock.calls[0]?.[0]).toMatch(/\/sendDocument$/);
});

it('uploads workspace bytes to the original Telegram message', async () => {
  const summary = '五个架构要素见附件。';
  const html = '<!doctype html><h1>五要素</h1>';
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ ok: true, result: { message_id: 30 } }));
  const channel = telegramWorkChannel(env, request, {
    chat: { chatId: target.chatId, admit: async () => undefined },
  });
  await channel.replyToChat!(summary, 7, signal, undefined, [
    { filename: 'architecture.html', document: new Blob([html]) },
  ]);
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0]?.[0]).toMatch(/\/sendDocument$/);
  const form = request.mock.calls[0]?.[1]?.body as FormData;
  expect(form.get('caption')).toBe(summary);
  expect(JSON.parse(String(form.get('reply_parameters'))).message_id).toBe(7);
  const file = form.get('document') as File;
  expect(file.name).toBe('architecture.html');
  expect(await file.text()).toBe(html);
});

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

it('sends approved workspace documents in a single Telegram request', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ ok: true, result: { message_id: 30 } }))
    .mockResolvedValueOnce(
      Response.json({ ok: true, result: [{ message_id: 31 }, { message_id: 32 }] }),
    )
    .mockResolvedValueOnce(
      Response.json({ ok: true, result: [{ message_id: 33 }, { message_id: 34 }] }),
    );
  const [delivery] = telegramWorkNotifications(
    { ...env, TELEGRAM_WORK_TARGETS: JSON.stringify([{ ...target, allowAgentMessages: true }]) },
    request,
  );
  const files = ['report.md', 'report.html'].map((filename) => ({
    filename,
    document: new Blob([filename]),
  }));
  const send = delivery!.agentMessages!.send;
  expect(await send('Summary', signal, files.slice(0, 1))).toEqual({
    status: 'accepted',
    receipt: '30',
  });
  expect(request.mock.calls[0]?.[0]).toMatch(/\/sendDocument$/);
  const single = request.mock.calls[0]?.[1]?.body as FormData;
  expect(single.get('caption')).toBe('Summary');
  expect((single.get('document') as File).name).toBe('report.md');
  expect(await send('Summary', signal, files)).toEqual({ status: 'accepted', receipt: '31,32' });
  expect(request.mock.calls[1]?.[0]).toMatch(/\/sendMediaGroup$/);
  const group = request.mock.calls[1]?.[1]?.body as FormData;
  expect(group.get('chat_id')).toBe(target.chatId);
  expect(JSON.parse(String(group.get('media')))).toEqual([
    { type: 'document', media: 'attach://file0', caption: 'Summary', parse_mode: 'HTML' },
    { type: 'document', media: 'attach://file1' },
  ]);
  expect((group.get('file1') as File).name).toBe('report.html');
  expect(await send('Summary', signal, [...files, files[0]!])).toEqual({ status: 'unknown' });
  expect(request).toHaveBeenCalledTimes(3);
});

it.each(['reply', 'agent'] as const)(
  'formats inline Markdown with attachments for %s sends',
  async (route) => {
    const request = vi.fn<typeof fetch>().mockImplementation(async (_url, options) => {
      const form = options!.body as FormData;
      const media = form.get('media');
      const result = media
        ? (JSON.parse(String(media)) as unknown[]).map((_, index) => ({ message_id: 31 + index }))
        : { message_id: 30 };
      return Response.json({ ok: true, result });
    });
    const channel = telegramWorkChannel(
      { ...env, TELEGRAM_WORK_TARGETS: JSON.stringify([{ ...target, allowAgentMessages: true }]) },
      request,
      { chat: { chatId: target.chatId, admit: async () => undefined } },
    );
    const files = ['report.html', 'data.csv'].map((filename) => ({
      filename,
      document: new Blob([filename]),
    }));
    const send = (text: string, count: number) =>
      route === 'reply'
        ? channel.replyToChat!(text, 7, signal, undefined, files.slice(0, count))
        : channel.destinations[0]!.agentMessages!.send(text, signal, files.slice(0, count));
    const summary = '**报告**：*重点*、`code` 与 [来源](https://example.com)。\nA & B <tag>';
    const formatted =
      '<b>报告</b>：<i>重点</i>、<code>code</code> 与 <a href="https://example.com/">来源</a>。\nA &amp; B &lt;tag&gt;';
    for (const count of [1, 2]) {
      expect(await send(summary, count)).toMatchObject({ status: 'accepted' });
      const form = request.mock.lastCall![1]!.body as FormData;
      if (count === 1) {
        expect(form.get('caption')).toBe(formatted);
        expect(form.get('parse_mode')).toBe('HTML');
        expect(await (form.get('document') as File).text()).toBe('report.html');
      } else {
        expect(JSON.parse(String(form.get('media')))).toEqual([
          { type: 'document', media: 'attach://file0', caption: formatted, parse_mode: 'HTML' },
          { type: 'document', media: 'attach://file1' },
        ]);
      }
    }
    const long = `${summary}\n\n${'详情。'.repeat(400)}`;
    expect(await send(long, 1)).toMatchObject({ status: 'accepted' });
    const form = request.mock.lastCall![1]!.body as FormData;
    expect(JSON.parse(String(form.get('media')))[0]).toMatchObject({
      caption: expect.stringContaining('<b>报告</b>'),
      parse_mode: 'HTML',
    });
    expect(await (form.get('file1') as File).text()).toBe(long);
    expect(request).toHaveBeenCalledTimes(3);
  },
);

it.each(['markdown', 'html'] as const)('sends a %s document in one reply', async (format) => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ ok: true, result: { message_id: 30 } }));
  const channel = telegramWorkChannel(env, request, {
    chat: { chatId: target.chatId, admit: async () => undefined },
  });
  const summary = '**营收增长 12%**，区域细节见报告。';
  const report =
    '# 财务报告\n\n| 区域 | 增长 |\n| --- | --- |\n| 香港 | 12% |\n\n<script>alert(1)</script>';

  expect(
    await channel.replyToChat!(summary, 7, signal, {
      filename: format === 'html' ? 'full-report.html' : 'full-report.md',
      sourceFormat: 'markdown',
      content: report,
    }),
  ).toEqual({
    status: 'accepted',
    receipt: '30',
  });
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0]?.[0]).toMatch(/\/sendDocument$/);
  const form = request.mock.calls[0]?.[1]?.body as FormData;
  expect(form.get('chat_id')).toBe(target.chatId);
  expect(form.get('caption')).toBe('<b>营收增长 12%</b>，区域细节见报告。');
  expect(form.get('parse_mode')).toBe('HTML');
  expect(JSON.parse(String(form.get('reply_parameters')))).toEqual({
    message_id: 7,
    allow_sending_without_reply: true,
  });
  const file = form.get('document') as File;
  const content = await file.text();
  if (format === 'html') {
    expect(file.name).toBe('full-report.html');
    expect(content).toContain('<th>区域</th>');
    expect(content).not.toContain('alert(1)');
    expect(content).not.toContain('<script>');
  } else {
    expect(file.name).toBe('full-report.md');
    expect(content).toBe(report);
  }
});

it('uses rich-message capacity and attaches the original when it exceeds Telegram limits', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ ok: true, result: { message_id: 30 } }));
  const channel = telegramWorkChannel(env, request, {
    chat: { chatId: target.chatId, admit: async () => undefined },
  });
  const paragraph = 'A complete explanation. '.repeat(200).trim();
  const summary = '**The proposed budget is feasible.**';
  const large = `${summary}\n\n${'细节'.repeat(17_000)}`;
  const manyBlocks = [summary, ...Array.from({ length: 501 }, () => 'Detail.')].join('\n\n');

  await channel.replyToChat!(paragraph, 7, signal);
  expect(request.mock.calls[0]?.[0]).toMatch(/\/sendRichMessage$/);
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body)).rich_message.html).toBe(
    `<p>${paragraph}</p>`,
  );

  for (const [index, text] of [large, manyBlocks].entries()) {
    await channel.replyToChat!(text, 7, signal);
    expect(request.mock.calls[index + 1]?.[0]).toMatch(/\/sendDocument$/);
    const form = request.mock.calls[index + 1]?.[1]?.body as FormData;
    expect(form.get('caption')).toBe('<b>The proposed budget is feasible.</b>');
    expect(form.get('parse_mode')).toBe('HTML');
    expect(await (form.get('document') as File).text()).toBe(text);
  }
});

it.each(['完整摘要。'.repeat(300), 'a'.repeat(899) + '🚀' + 'tail'])(
  'preserves long summaries, Unicode captions and authored HTML in one document-group dispatch (%#)',
  async (summary) => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ ok: true, result: [{ message_id: 41 }, { message_id: 42 }] }),
      );
    const channel = telegramWorkChannel(env, request, {
      chat: { chatId: target.chatId, admit: async () => undefined },
    });
    const html = '<!doctype html><html><body>Report</body></html>';
    expect(
      await channel.replyToChat!(summary, 7, signal, {
        filename: 'full-report.html',
        sourceFormat: 'html',
        content: html,
      }),
    ).toEqual({ status: 'accepted', receipt: '41,42' });
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[0]).toMatch(/\/sendMediaGroup$/);
    const form = request.mock.calls[0]?.[1]?.body as FormData;
    expect(await (form.get('file0') as File).text()).toBe(html);
    expect((form.get('file1') as File).name).toBe('summary.md');
    expect(await (form.get('file1') as File).text()).toBe(summary);
    const caption = JSON.parse(String(form.get('media')))[0].caption as string;
    expect(caption.length).toBeLessThanOrEqual(900);
    expect(summary.startsWith(caption)).toBe(true);
    expect(/[\uD800-\uDBFF]$/.test(caption)).toBe(false);
    expect(JSON.parse(String(form.get('reply_parameters'))).message_id).toBe(7);
  },
);
