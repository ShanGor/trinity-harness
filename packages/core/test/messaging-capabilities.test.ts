import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  parsePermissionPolicy,
  resolveToolCapability,
  telegramToolPolicy,
  intersectPermissionPolicies,
} from '@trinity-harness/contracts';
import {
  CoreAgentLoop,
  CoreToolRegistry,
  MemorySessionStore,
  createSendMessageTool,
  createTaskTool,
  writeFileTool,
  readFileTool,
} from '../src/index.js';
import { FakeLLM, FakeSandbox, toolCallThenFinish } from '../src/testing/index.js';

it('keeps receiving replies separate from Telegram sending permission and account denial', () => {
  const policy = telegramToolPolicy({ enabledTools: [] });
  expect(policy.tools.task).toBe('allowed');
  expect(policy.tools.write_file).toBeUndefined();
  expect(
    intersectPermissionPolicies(
      policy,
      { ...parsePermissionPolicy('workspace-write'), tools: { task: 'denied' } },
      [],
    ).tools.task,
  ).toBe('denied');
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

it('creates and presents Telegram files with runtime-owned task state', async () => {
  const store = new MemorySessionStore();
  const sandbox = new FakeSandbox();
  const tools = new CoreToolRegistry(sandbox);
  tools.register(createTaskTool(store));
  tools.register(writeFileTool);
  tools.register(readFileTool);
  const llm = new FakeLLM(
    () =>
      toolCallThenFinish('write', 'write_file', {
        path: 'report.html',
        content: '<!doctype html><h1>Report</h1>',
      }),
    () => toolCallThenFinish('read', 'read_file', { path: 'report.html' }),
    () => [
      { kind: 'response', value: { text: 'Report created.', artifacts: ['report.html'] } },
      { kind: 'finish', reason: 'stop' },
    ],
  );
  const loop = new CoreAgentLoop({
    workspaceFinalization: async () => undefined,
    llm,
    model: 'test',
    store,
    tools,
    workspaceRoot: '/ws',
    verification: true,
    approvals: {
      request: async (request) => ({
        approvalId: request.approvalId,
        outcome: 'allowed',
        decidedBy: 'owner',
      }),
    },
  });
  const outcome = await loop.run(
    's',
    'Create report.html and inspect the result.',
    { emit() {} },
    {
      policy: intersectPermissionPolicies(
        parsePermissionPolicy('workspace-write'),
        telegramToolPolicy({ enabledTools: ['write_file', 'read_file'] }),
        [],
      ),
    },
  );
  expect(outcome.reason).toBe('completed');
  expect(sandbox.files.get('report.html')).toContain('<h1>Report</h1>');
  const events = await store.load('s');
  expect(events.some((event) => event.type === 'task/plan')).toBe(false);
  expect(
    events.filter((event) => event.type === 'tool/result').every((event) => !event.isError),
  ).toBe(true);
  expect(events.findLast((event) => event.type === 'message/assistant')).toMatchObject({
    phase: 'final',
    artifacts: ['report.html'],
  });
  expect(llm.requests.every((request) => !request.tools.some((tool) => tool.name === 'task'))).toBe(
    true,
  );
  llm.assertExhausted();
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
