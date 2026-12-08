import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  parsePermissionPolicy,
  resolveToolCapability,
  telegramToolPolicy,
} from '@trinity-harness/contracts';
import {
  CoreAgentLoop,
  CoreToolRegistry,
  MemorySessionStore,
  createSendMessageTool,
} from '../src/index.js';
import { FakeLLM, FakeSandbox } from '../src/testing/index.js';

it('keeps receiving replies separate from Telegram sending permission and account denial', () => {
  const policy = telegramToolPolicy({ enabledTools: [] });
  expect(policy.tools.send_message).toBe('ask');
  expect(
    resolveToolCapability({
      tool: 'send_message',
      preferences: { disabledTools: ['send_message'] },
      policy,
    }).reason,
  ).toBe('account_disabled');
  expect(
    resolveToolCapability({
      tool: 'send_message',
      preferences: { disabledTools: [] },
      policy: { ...policy, tools: { send_message: 'denied' } },
    }).reason,
  ).toBe('conversation_disabled');
});

it('records a bounded permission request only for an actually registered denied tool', async () => {
  const store = new MemorySessionStore();
  const sessionId = randomUUID();
  const promptId = randomUUID();
  const at = new Date().toISOString();
  await store.append(
    sessionId,
    [
      {
        type: 'message/user',
        eventId: promptId,
        at,
        surfaceOp: 'append',
        content: [{ kind: 'text', text: 'Send my existing report to Telegram.' }],
      },
    ],
    { actor: 'owner' },
  );
  const tools = new CoreToolRegistry(new FakeSandbox());
  tools.register(
    createSendMessageTool({ destination: async () => undefined, enqueue: async () => null }),
  );
  const llm = new FakeLLM(() => [
    {
      kind: 'response',
      value: {
        text: 'The report is ready. Messaging needs your permission.',
        requiredTools: ['send_message', 'bash'],
      },
    },
    { kind: 'finish', reason: 'stop' },
  ]);
  const loop = new CoreAgentLoop({ llm, model: 'fixture', tools, store, workspaceRoot: '/ws' });
  const outcome = await loop.run(
    sessionId,
    'Send my existing report to Telegram.',
    { emit() {} },
    {
      actor: 'owner',
      promptSeq: 1,
      policy: {
        ...parsePermissionPolicy('workspace-write'),
        tools: { send_message: 'denied', prompt: 'allowed' },
      },
    },
  );
  expect(outcome).toMatchObject({ reason: 'completed' });
  expect(JSON.stringify(llm.requests[0])).toContain('requiredTools');
  const requests = (await store.load(sessionId)).filter((e) => e.type === 'capability/requested');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ promptId, tool: 'send_message' });
  expect((await store.load(sessionId)).some((e) => e.type === 'tool/call')).toBe(false);
});
