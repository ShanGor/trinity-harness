import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { wechatWorkNotifications } from '../src/wechat-work-notifications.js';

const target = {
  tenantId: randomUUID(),
  userId: randomUUID(),
  enrolledAt: '2026-12-05T00:00:00.000Z',
  botId: 'example@im.bot',
  botToken: 'fixture-bot-token',
  peerId: 'example@im.wechat',
  contextToken: 'fixture-context-token',
  channelVersion: '3.2.4',
};
const env = {
  WECHAT_WORK_TARGETS: JSON.stringify([target]),
  WECHAT_WORK_PUBLIC_ORIGIN: 'https://trinity.test',
};
const signal = new AbortController().signal;

describe('WeChat Work notifications', () => {
  it('sends generic Chinese text to the enrolled peer through Tencent and records acceptance without a receipt', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ret: 0 }));
    const [delivery] = wechatWorkNotifications(env, request);
    expect(delivery!.target).toEqual({
      tenantId: target.tenantId,
      userId: target.userId,
      enrolledAt: target.enrolledAt,
      destination: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(await delivery!.sender.send('completed', signal)).toEqual({ status: 'accepted' });
    expect(request).toHaveBeenCalledExactlyOnceWith(
      'https://ilinkai.weixin.qq.com/ilink/bot/sendmessage',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        signal: expect.any(AbortSignal),
        headers: expect.objectContaining({
          AuthorizationType: 'ilink_bot_token',
          Authorization: 'Bearer fixture-bot-token',
          'iLink-App-Id': 'bot',
          'iLink-App-ClientVersion': String(0x030204),
          'X-WECHAT-UIN': expect.stringMatching(/^[A-Za-z0-9+/]+=*$/),
        }),
      }),
    );
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
      msg: {
        from_user_id: '',
        to_user_id: target.peerId,
        client_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
        message_type: 2,
        message_state: 2,
        context_token: target.contextToken,
        item_list: [
          {
            type: 1,
            text_item: { text: '你的 Trinity Work 任务已完成。\nhttps://trinity.test/?updates=1' },
          },
        ],
      },
      base_info: { channel_version: '3.2.4', bot_agent: 'Trinity' },
    });
  });

  it('distinguishes a provider rejection from uncertain dispatch and sends once per call', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ret: 0, errcode: -14 }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ ret: 0 }, { status: 502 }))
      .mockResolvedValueOnce(new Response('x'.repeat(20_000)))
      .mockRejectedValueOnce(new Error('network interruption'));
    const sender = wechatWorkNotifications(env, request)[0]!.sender;
    expect(await sender.send('completed', signal)).toEqual({ status: 'failed' });
    for (let attempt = 0; attempt < 4; attempt++)
      expect(await sender.send('completed', signal)).toEqual({ status: 'unknown' });
    expect(request).toHaveBeenCalledTimes(5);
  });

  it('polls only when enrolled for replies and keeps provider fields out of the admitted reply', async () => {
    const noticeId = randomUUID();
    const receivedAt = '2026-12-05T10:00:00.000Z';
    const message = {
      from_user_id: target.peerId,
      to_user_id: target.botId,
      message_type: 1,
      message_id: 17,
      create_time_ms: Date.parse(receivedAt),
      context_token: 'new-context',
      item_list: [{ type: 1, text_item: { text: `/reply ${noticeId} use the first option` } }],
    };
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          ret: 0,
          get_updates_buf: 'next-buffer',
          msgs: [
            { ...message, group_id: 'group' },
            { ...message, from_user_id: 'other@im.wechat' },
            { ...message, to_user_id: 'other@im.bot' },
            { ...message, message_type: 2 },
            message,
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ ret: 0 }));
    expect(wechatWorkNotifications(env, request)[0]!.receiver).toBeUndefined();
    const [binding] = wechatWorkNotifications(
      {
        ...env,
        WECHAT_WORK_TARGETS: JSON.stringify([{ ...target, receiveReplies: true }]),
      },
      request,
    );
    expect(await binding!.receiver!.poll('prev-buffer', signal)).toEqual({
      cursor: 'next-buffer',
      replies: [{ externalId: '17', noticeId, receivedAt, text: 'use the first option' }],
    });
    expect(request.mock.calls[0]?.[0]).toBe('https://ilinkai.weixin.qq.com/ilink/bot/getupdates');
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toMatchObject({
      get_updates_buf: 'prev-buffer',
    });
    await binding!.sender.send('needs_input', signal, noticeId);
    const sent = JSON.parse(String(request.mock.calls[1]?.[1]?.body));
    expect(sent.msg.item_list[0].text_item.text).toContain(`/reply ${noticeId}`);
  });

  it('requires an enrolled private peer with context and preserves dedupe across token refreshes', () => {
    expect(wechatWorkNotifications({})).toEqual([]);
    expect(() =>
      wechatWorkNotifications({ ...env, WECHAT_WORK_PUBLIC_ORIGIN: 'http://trinity.test' }),
    ).toThrow();
    const configure = (...targets: (typeof target)[]) =>
      wechatWorkNotifications({ ...env, WECHAT_WORK_TARGETS: JSON.stringify(targets) });
    expect(() => configure({ ...target, contextToken: '' })).toThrow();
    expect(() => configure({ ...target, peerId: 'example@chatroom' })).toThrow();
    expect(() => configure({ ...target, channelVersion: '3.256.0' })).toThrow();
    expect(() => configure(target, { ...target, userId: randomUUID() })).toThrow();
    expect(configure(target)[0]?.target).toEqual(
      configure({ ...target, botToken: 'refreshed', contextToken: 'new-context' })[0]?.target,
    );
  });
});
