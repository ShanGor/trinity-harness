import { expect, it } from 'vitest';
import { runtimeFactsSchema } from '@trinity-harness/contracts';
import {
  CoreAgentLoop,
  CoreToolRegistry,
  MemorySessionStore,
  createTaskTool,
  readFileTool,
  writeFileTool,
} from '../src/index.js';
import { runtimeFacts } from '../src/loop/runtime-facts.js';
import { FakeLLM, toolCallThenFinish } from '../src/testing/fake-llm.js';
import { FakeSandbox } from '../src/testing/fake-sandbox.js';

it.each([false, true])(
  'repairs missing selection for existing-file redelivery without planning or rewriting (Telegram %s)',
  async (telegramReply) => {
    const store = new MemorySessionStore();
    const promptId = crypto.randomUUID();
    await store.append('s', [
      {
        eventId: promptId,
        at: new Date().toISOString(),
        type: 'message/user',
        surfaceOp: 'append',
        ...(telegramReply ? { telegramReply: true as const } : {}),
        content: [{ kind: 'text', text: 'The report was not attached. Give me the report.' }],
      },
    ]);
    const sandbox = new FakeSandbox();
    sandbox.files.set('report.html', '<h1>Report</h1>');
    const tools = new CoreToolRegistry(sandbox);
    tools.register(createTaskTool(store));
    tools.register(readFileTool);
    tools.register(writeFileTool);
    const llm = new FakeLLM(
      (request) => {
        expect(request.tools.some((tool) => tool.name === 'task')).toBe(false);
        return toolCallThenFinish('read', 'read_file', { path: 'report.html', maxBytes: 4 });
      },
      (request) => {
        expect(request.response?.parameters.required).toContain('artifacts');
        return [
          { kind: 'response', value: { text: 'Here is the report.' } },
          { kind: 'finish', reason: 'stop' },
        ];
      },
      () => [
        { kind: 'response', value: { text: 'Here is the report.', artifacts: ['report.html'] } },
        { kind: 'finish', reason: 'stop' },
      ],
    );
    const loop = new CoreAgentLoop({
      llm,
      store,
      tools,
      model: 'fake',
      workspaceRoot: '/ws',
      verification: true,
    });
    expect(await loop.run('s', '', { emit() {} }, { promptSeq: 1 })).toMatchObject({
      reason: 'completed',
    });
    const events = await store.load('s');
    expect(events.filter((event) => event.type === 'tool/call').map((event) => event.name)).toEqual(
      ['read_file'],
    );
    expect(
      events.findLast((event) => event.type === 'message/assistant' && event.phase === 'final'),
    ).toMatchObject({
      artifacts: ['report.html'],
      artifactVersions: [{ path: 'report.html', version: expect.stringMatching(/^[a-f0-9]{64}$/) }],
    });
    expect(events.some((event) => event.type === 'task/plan')).toBe(false);
    expect(runtimeFactsSchema.parse(runtimeFacts(events, promptId))).toMatchObject({
      execution: 'completed',
      selectedArtifacts: ['report.html'],
      receipts: [{ callId: 'read', success: true }],
    });
    llm.assertExhausted();
  },
);

it('allows source-only reads to finish with an explicit empty selection', async () => {
  const store = new MemorySessionStore();
  const sandbox = new FakeSandbox();
  sandbox.files.set('source.txt', 'source');
  const tools = new CoreToolRegistry(sandbox);
  tools.register(readFileTool);
  const llm = new FakeLLM(
    () => toolCallThenFinish('read', 'read_file', { path: 'source.txt' }),
    () => [
      { kind: 'response', value: { text: 'Summary.', artifacts: [] } },
      { kind: 'finish', reason: 'stop' },
    ],
  );
  expect(
    await new CoreAgentLoop({
      llm,
      store,
      tools,
      model: 'fake',
      workspaceRoot: '/ws',
      verification: true,
    }).run('s', 'Summarize the source', { emit() {} }),
  ).toMatchObject({ reason: 'completed' });
  expect(
    (await store.load('s')).findLast((event) => event.type === 'message/assistant'),
  ).not.toHaveProperty('artifacts');
  llm.assertExhausted();
});

it('records clarification through final output without task assessment calls', async () => {
  const store = new MemorySessionStore();
  const tools = new CoreToolRegistry(new FakeSandbox());
  const llm = new FakeLLM(() => [
    {
      kind: 'response',
      value: {
        text: 'Which report?',
        outcome: { status: 'needs-clarification', unresolved: ['Which report?'] },
      },
    },
    { kind: 'finish', reason: 'stop' },
  ]);
  await new CoreAgentLoop({
    llm,
    store,
    tools,
    model: 'fake',
    workspaceRoot: '/ws',
    verification: true,
  }).run('s', 'Send that report', { emit() {} });
  expect((await store.load('s')).findLast((event) => event.type === 'task/outcome')).toMatchObject({
    outcome: 'needs-clarification',
    unresolved: ['Which report?'],
  });
});

it('retains a validated file selection when repairing other malformed final fields', async () => {
  const store = new MemorySessionStore();
  const sandbox = new FakeSandbox();
  sandbox.files.set('report.html', '<h1>Report</h1>');
  const tools = new CoreToolRegistry(sandbox);
  tools.register(readFileTool);
  const llm = new FakeLLM(
    () => toolCallThenFinish('read', 'read_file', { path: 'report.html' }),
    () => [
      { kind: 'response', value: { text: '', artifacts: ['report.html'] } },
      { kind: 'finish', reason: 'stop' },
    ],
    () => [
      { kind: 'response', value: { text: 'Here is the report.' } },
      { kind: 'finish', reason: 'stop' },
    ],
  );
  expect(
    await new CoreAgentLoop({ llm, store, tools, model: 'fake', workspaceRoot: '/ws' }).run(
      's',
      'Give me the report',
      { emit() {} },
    ),
  ).toMatchObject({ reason: 'completed' });
  expect(
    (await store.load('s')).findLast((event) => event.type === 'message/assistant'),
  ).toMatchObject({ artifacts: ['report.html'] });
  llm.assertExhausted();
});
