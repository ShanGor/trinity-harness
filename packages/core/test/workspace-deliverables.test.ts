import { LegacyAgentLoop as CoreAgentLoop } from '../src/testing/legacy-agent-loop.js';
import { describe, expect, it } from 'vitest';
import type { SessionEvent, StreamChunk } from '@trinity-harness/contracts';
import { taskPlanSchema } from '@trinity-harness/contracts';
import {
  CoreToolRegistry,
  MemorySessionStore,
  createTaskTool,
  readFileTool,
  writeFileTool,
} from '../src/index.js';
import { workspaceDeliverables } from '../src/loop/workspace-deliverables.js';
import { taskVerification } from '../src/loop/task-verification.js';
import { FakeLLM, toolCallThenFinish } from '../src/testing/fake-llm.js';
import { FakeSandbox } from '../src/testing/fake-sandbox.js';

const at = '2026-12-09T02:17:44.952Z';
const meta = () => ({ eventId: crypto.randomUUID(), at });
const path = 'reports/银行网络安全.html';
const check = { id: 'report', requirement: 'Requested HTML exists', kind: 'observation' as const };
const final = (artifacts?: string[]): StreamChunk[] => [
  { kind: 'response', value: { text: '报告已生成。', ...(artifacts ? { artifacts } : {}) } },
  { kind: 'finish', reason: 'stop' },
];
function prompt(): Extract<SessionEvent, { type: 'message/user' }> {
  return {
    ...meta(),
    type: 'message/user',
    surfaceOp: 'append',
    content: [{ kind: 'text', text: '生成 HTML 报告' }],
  };
}
function plan(promptId: string, artifacts: string[] = [path]): SessionEvent {
  return { ...meta(), type: 'task/plan', promptId, artifacts, checks: [check], evidenceVersion: 2 };
}
function receipt(file = path, isError = false): SessionEvent[] {
  const callId = crypto.randomUUID();
  return [
    {
      ...meta(),
      type: 'tool/call',
      callId,
      name: 'write_file',
      args: { path: file, content: 'HTML' },
    },
    { ...meta(), type: 'tool/result', callId, isError, value: { path: file, bytes: 4 } },
  ];
}

it.each([false, true])(
  'retains the generated report when final output omits artifacts (Telegram: %s)',
  async (telegramReply) => {
    const store = new MemorySessionStore();
    const user = { ...prompt(), ...(telegramReply ? { telegramReply: true as const } : {}) };
    await store.append('s', [user]);
    const sandbox = new FakeSandbox();
    const tools = new CoreToolRegistry(sandbox);
    tools.register(createTaskTool(store));
    tools.register(writeFileTool);
    const llm = new FakeLLM(
      () =>
        toolCallThenFinish('plan', 'task', {
          operation: 'plan',
          artifacts: [path],
          checks: [check],
        }),
      () => toolCallThenFinish('write', 'write_file', { path, content: '<html>报告</html>' }),
      () => [
        { kind: 'text-delta', text: '报告已生成。' },
        { kind: 'response', value: undefined },
        { kind: 'finish', reason: 'stop' },
      ],
      () => final(),
    );
    const emitted: unknown[] = [];
    const loop = new CoreAgentLoop({
      workspaceExecution: async (run) => run(),
      workspaceFinalization: async () => {
        expect((await store.load('s')).at(-1)?.type).toBe('turn/finalizing');
      },
      publishArtifacts: async (input) => {
        expect(input.paths).toEqual([path]);
        const events = await store.load('s');
        expect(events.some((e) => e.type === 'message/assistant' && e.phase === 'final')).toBe(
          true,
        );
        expect(events.some((e) => e.type === 'turn/end')).toBe(false);
      },
      llm,
      tools,
      store,
      model: 'fake',
      workspaceRoot: '/ws',
    });
    expect(
      await loop.run('s', '生成 HTML 报告', { emit: (e) => emitted.push(e) }, { promptSeq: 1 }),
    ).toMatchObject({ reason: 'completed' });
    const events = await store.load('s');
    expect(
      events.findLast((e) => e.type === 'message/assistant' && e.phase === 'final'),
    ).toMatchObject({ artifacts: [path] });
    expect(emitted).toContainEqual(
      expect.objectContaining({ type: 'message/assistant', phase: 'final', artifacts: [path] }),
    );
    expect(events.filter((e) => e.type === 'tool/call' && e.name === 'write_file')).toHaveLength(1);
    expect(sandbox.files.get(path)).toBe('<html>报告</html>');
    llm.assertExhausted();
  },
);

it('retains explicit candidate artifacts across verification repair and a replacement that omits them', async () => {
  const store = new MemorySessionStore();
  const sandbox = new FakeSandbox();
  const tools = new CoreToolRegistry(sandbox);
  tools.register(createTaskTool(store));
  tools.register(writeFileTool);
  tools.register(readFileTool);
  const llm = new FakeLLM(
    () => toolCallThenFinish('plan', 'task', { operation: 'plan', checks: [check] }),
    () => toolCallThenFinish('w', 'write_file', { path, content: '<html>报告</html>' }),
    () => toolCallThenFinish('r', 'read_file', { path }),
    () => final([path]),
    () => toolCallThenFinish('verify', 'task', { operation: 'verify', id: check.id, callId: 'r' }),
    () => final(),
  );
  const loop = new CoreAgentLoop({
    workspaceFinalization: async () => undefined,
    llm,
    tools,
    store,
    model: 'fake',
    workspaceRoot: '/ws',
    verification: true,
  });
  expect(await loop.run('s', '生成 HTML 报告', { emit: () => undefined })).toMatchObject({
    reason: 'completed',
  });
  const events = await store.load('s');
  expect(events.find((e) => e.type === 'response/candidate')).toMatchObject({ artifacts: [path] });
  expect(
    events.findLast((e) => e.type === 'message/assistant' && e.phase === 'final'),
  ).toMatchObject({ artifacts: [path] });
  llm.assertExhausted();
});

it('marks a declared but uncreated file incomplete even when ordinary verification is disabled', async () => {
  const store = new MemorySessionStore();
  const user = prompt();
  await store.append('s', [user, plan(user.eventId)]);
  const llm = new FakeLLM(() => final());
  const loop = new CoreAgentLoop({
    llm,
    store,
    tools: new CoreToolRegistry(new FakeSandbox()),
    model: 'fake',
    workspaceRoot: '/ws',
    verification: false,
  });
  await loop.run('s', '生成 HTML 报告', { emit: () => undefined }, { promptSeq: 1 });
  const events = await store.load('s');
  expect(events.findLast((e) => e.type === 'message/assistant')).toMatchObject({
    content: [{ kind: 'text', text: expect.stringContaining('files remain incomplete') }],
  });
  expect(events.findLast((e) => e.type === 'task/outcome')).toMatchObject({
    outcome: 'partial',
    unresolved: [expect.stringContaining(path)],
  });
  expect(taskVerification(events, user.eventId)).toMatchObject({
    status: 'incomplete',
    pending: expect.arrayContaining([expect.stringContaining('artifact:')]),
  });
});

describe('replay and receipt boundaries', () => {
  it('retains declarations across plan revisions and requires a reason to replace or clear them', async () => {
    const store = new MemorySessionStore();
    const user = prompt();
    await store.append('s', [user, plan(user.eventId)]);
    const tools = new CoreToolRegistry(new FakeSandbox());
    tools.register(createTaskTool(store));
    const revise = (args: object) =>
      tools.execute(
        {
          id: crypto.randomUUID(),
          name: 'task',
          args: { operation: 'plan', checks: [check], ...args },
        },
        { sessionId: 's', workspaceRoot: '/ws' },
      );
    expect((await revise({ interpretation: 'Keep the requested report' })).isError).toBe(false);
    expect((await store.load('s')).findLast((e) => e.type === 'task/plan')).toMatchObject({
      artifacts: [path],
    });
    expect((await revise({ artifacts: [] })).isError).toBe(true);
    expect(
      (await revise({ artifacts: [], revisionReason: 'User withdrew the report deliverable' }))
        .isError,
    ).toBe(false);
    expect((await store.load('s')).findLast((e) => e.type === 'task/plan')).toMatchObject({
      artifacts: [],
    });
    expect((await revise({ artifacts: ['.env'] })).isError).toBe(true);
  });

  it('retains confirmed candidate references through a later interrupted draft', () => {
    const user = prompt();
    const candidate: SessionEvent = {
      ...meta(),
      type: 'response/candidate',
      promptId: user.eventId,
      text: 'draft',
      artifacts: [path],
      failedConditions: ['pending'],
    };
    expect(
      workspaceDeliverables(
        [
          user,
          ...receipt(),
          candidate,
          {
            ...candidate,
            eventId: crypto.randomUUID(),
            artifacts: undefined,
            text: '{"text":"partial',
          },
        ],
        user.eventId,
      ).artifacts,
    ).toEqual([path]);
  });

  it('supports an existing exact-path intent declaration without collecting intermediate or source files', () => {
    const user = prompt();
    const legacy: SessionEvent = {
      ...meta(),
      type: 'task/plan',
      promptId: user.eventId,
      checks: [check],
      intent: {
        outcome: 'Requested report',
        sourceEventIds: [user.eventId],
        deliverables: [path, 'An explanation'],
        constraints: [],
      },
    };
    expect(
      workspaceDeliverables(
        [user, legacy, ...receipt(path), ...receipt('draft.html'), ...receipt('source.txt')],
        user.eventId,
      ),
    ).toMatchObject({ artifacts: [path], missing: [], unconfirmed: [] });
  });
  it.each(['failure', 'mismatch', 'reversed', 'previous-turn', 'next-turn', 'protected'])(
    'rejects %s evidence',
    (kind) => {
      const user = prompt();
      const pair = receipt(kind === 'protected' ? '.env' : path, kind === 'failure');
      if (kind === 'mismatch' && pair[1]?.type === 'tool/result')
        pair[1].value = { path: 'other.html' };
      const events =
        kind === 'previous-turn'
          ? [prompt(), ...pair, user, plan(user.eventId)]
          : kind === 'next-turn'
            ? [user, plan(user.eventId), prompt(), ...pair]
            : [user, plan(user.eventId), ...(kind === 'reversed' ? pair.reverse() : pair)];
      expect(workspaceDeliverables(events, user.eventId).artifacts).toEqual([]);
    },
  );
  it('allows explicit plan revisions to retire a deliverable after a candidate', () => {
    const user = prompt();
    const candidate: SessionEvent = {
      ...meta(),
      type: 'response/candidate',
      promptId: user.eventId,
      text: 'draft',
      artifacts: [path],
      failedConditions: ['pending'],
    };
    expect(
      workspaceDeliverables(
        [user, plan(user.eventId), ...receipt(), candidate, plan(user.eventId, [])],
        user.eventId,
      ).artifacts,
    ).toEqual([]);
  });
  it('requires bounded unique relative paths in typed plans', () => {
    for (const artifacts of [
      ['../report.html'],
      ['model-context/private.html'],
      [path, path],
      ['1', '2', '3', '4', '5'],
    ])
      expect(
        taskPlanSchema.safeParse({ operation: 'plan', checks: [check], artifacts }).success,
      ).toBe(false);
  });
});
