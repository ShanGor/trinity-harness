import { parsePermissionPolicy } from '@trinity-harness/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { EventSink, LLMRequest, LoopEvent, SessionEvent } from '@trinity-harness/contracts';

import {
  CoreAgentLoop,
  CoreToolRegistry,
  MemorySessionStore,
  bashTool,
  createResearchTool,
  readFileTool,
  writeFileTool,
} from '../src/index.js';
import {
  FakeLLM,
  reasoningChunks,
  textChunks,
  toolCallThenFinish,
} from '../src/testing/fake-llm.js';
import { FakeSandbox } from '../src/testing/fake-sandbox.js';

function makeLoop(scripts: FakeLLM, sandbox = new FakeSandbox(), extra?: { maxSteps?: number }) {
  const store = new MemorySessionStore();
  const registry = new CoreToolRegistry(sandbox);
  registry.register(writeFileTool);
  const loop = new CoreAgentLoop({
    llm: scripts,
    model: 'fake/model',
    systemPrompt: 'you are a test agent',
    tools: registry,
    store,
    workspaceRoot: '/ws',
    ...(extra?.maxSteps !== undefined ? { maxSteps: extra.maxSteps } : {}),
  });
  return { store, loop, sandbox };
}

class CollectingSink implements EventSink {
  readonly events: LoopEvent[] = [];
  emit(event: LoopEvent): void {
    this.events.push(event);
  }
  types(): string[] {
    return this.events.map((e) => e.type);
  }
}

const eventTypes = (events: SessionEvent[]) => events.map((e) => e.type);

describe('CoreAgentLoop', () => {
  it('commits the prepared web route and releases paid admission on policy denial', async () => {
    const connectionId = crypto.randomUUID();
    const credentialVersionId = crypto.randomUUID();
    const attemptId = crypto.randomUUID();
    let executed = false;
    const llm = new FakeLLM(
      () => toolCallThenFinish('web-call', 'browser', { operation: 'web_search', query: 'test' }),
      () => textChunks('The search was denied before dispatch.'),
    );
    const store = new MemorySessionStore();
    const registry = new CoreToolRegistry(new FakeSandbox());
    registry.register({
      name: 'browser',
      description: 'Web research',
      parameters: z.object({ operation: z.literal('web_search'), query: z.string() }),
      prepare: async (_args, ctx) => {
        if (!ctx.userPromptId || !ctx.callId) throw new Error('Missing loop admission metadata');
        const rate = {
          version: 'test-v1',
          currency: 'CNY',
          perSuccessfulRequest: '0.005',
        };
        return {
          effect: { kind: 'read', scope: 'reference', evidence: 'immutable-observation' },
          webResearch: {
            route: {
              kind: 'deepseek-api',
              operation: 'search',
              preference: 'api',
              reason: 'preference-api',
              providerConfigRevision: 'test:1:1',
              connectionId,
              credentialVersionId,
              rateLimitGroup: 'test-account',
              rate,
            },
            reservation: {
              attemptId,
              promptId: ctx.userPromptId,
              callId: ctx.callId,
              attempt: 1,
              provider: 'deepseek-api',
              operation: 'search',
              providerConfigRevision: 'test:1:1',
              stage: 'reserved',
              outcome: 'unknown',
              reservedCost: { currency: 'CNY', amount: '0.00500000000000' },
              rate,
            },
          },
        };
      },
      execute: async () => {
        executed = true;
        return { isError: false, value: {} };
      },
    });
    const loop = new CoreAgentLoop({
      llm,
      model: 'fake/model',
      tools: registry,
      store,
      workspaceRoot: '/ws',
    });
    await loop.run('web-session', 'Search test', new CollectingSink(), {
      policy: {
        onAsk: 'deny',
        tools: { browser: 'denied' },
        allowWorkspaceInternalBash: false,
      },
    });
    const events = await store.load('web-session');
    const call = events.find((event) => event.type === 'tool/call');
    const result = events.find((event) => event.type === 'tool/result');
    const usage = events.filter((event) => event.type === 'web/usage');
    expect(executed).toBe(false);
    expect(call).toMatchObject({
      type: 'tool/call',
      webResearchRoute: { kind: 'deepseek-api', operation: 'search' },
      effect: { kind: 'read', scope: 'reference' },
    });
    expect(result).toMatchObject({
      type: 'tool/result',
      isError: true,
      webResearchRoute: { kind: 'deepseek-api', operation: 'search' },
      effect: { kind: 'read', scope: 'reference' },
    });
    expect(usage.map((event) => event.type === 'web/usage' && event.usage.stage)).toEqual([
      'reserved',
      'released-predispatch',
    ]);
    llm.assertExhausted();
  });

  it('keeps current-request language guidance on the first response and tool continuations', async () => {
    const llm = new FakeLLM(
      (request) => {
        expect(request.system).toContain('including the first acknowledgment, progress updates');
        expect(request.system).toContain(
          'answer a Chinese request in Chinese from the first sentence',
        );
        expect(request.system).toContain(
          'An explicit request for another response language takes precedence',
        );
        return [
          ...textChunks('我先查看已有资料。').filter((chunk) => chunk.kind !== 'finish'),
          ...toolCallThenFinish('read', 'read_file', { path: 'movies.txt' }),
        ];
      },
      (request) => {
        expect(request.system).toContain(
          'source pages, earlier assistant text and runtime guidance written in English do not change the response language',
        );
        expect(JSON.stringify(request.messages)).toContain('Comedy recommendations in English');
        return textChunks('可以看看这部喜剧。');
      },
    );
    const sandbox = new FakeSandbox();
    sandbox.files.set('movies.txt', 'Comedy recommendations in English');
    const store = new MemorySessionStore();
    const registry = new CoreToolRegistry(sandbox);
    registry.register(readFileTool);
    // Use a custom deployment prompt to ensure language guidance does not
    // depend on the default role framing.
    const languageLoop = new CoreAgentLoop({
      llm,
      model: 'fake/model',
      systemPrompt: 'Custom assistant',
      tools: registry,
      store,
      workspaceRoot: '/ws',
    });
    expect(
      await languageLoop.run('s', '有没有什么特别好看的喜剧电影啊', new CollectingSink()),
    ).toMatchObject({ reason: 'completed' });
    llm.assertExhausted();
    expect((await store.load('s')).filter((event) => event.type === 'message/assistant')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          phase: 'progress',
          content: [{ kind: 'text', text: '我先查看已有资料。' }],
        }),
        expect.objectContaining({
          phase: 'final',
          content: [{ kind: 'text', text: '可以看看这部喜剧。' }],
        }),
      ]),
    );
  });
  it('persists general failure guidance before dispatch and isolates it from the next prompt', async () => {
    const llm = new FakeLLM(
      () => toolCallThenFinish('a', 'inspect', { item: 'one' }),
      () => toolCallThenFinish('b', 'inspect', { item: 'one' }),
      (req) => {
        expect(JSON.stringify(req.messages)).toContain('Repeated tool failures: inspect');
        expect(req.system).toContain('Choose the smallest action');
        expect(req.system).toContain('never seek physical host access');
        return textChunks('Inspection is unavailable; the requested fact remains unknown.');
      },
      (req) => {
        expect(JSON.stringify(req.messages)).not.toContain('Repeated tool failures: inspect');
        return textChunks('A separate answer.');
      },
    );
    const store = new MemorySessionStore();
    const tools = new CoreToolRegistry(new FakeSandbox());
    tools.register({
      name: 'inspect',
      description: 'Inspect an item',
      parameters: z.object({ item: z.string() }),
      effect: { kind: 'read', scope: 'workspace', evidence: 'observation' },
      execute: async () => ({ isError: true, value: { code: 'UNAVAILABLE' } }),
    });
    const loop = new CoreAgentLoop({
      llm,
      model: 'fake/model',
      tools,
      store,
      workspaceRoot: '/ws',
    });
    await loop.run('s', 'Inspect item one', new CollectingSink());
    expect(
      (await store.load('s')).some(
        (event) =>
          event.type === 'turn/guidance' &&
          event.advice.includes('Repeated tool failures: inspect'),
      ),
    ).toBe(true);
    await loop.run('s', 'Answer separately', new CollectingSink());
    llm.assertExhausted();
  });

  it('advertises the effective policy and omits denied tools while retaining execution denial', async () => {
    const llm = new FakeLLM(
      (request) => {
        expect(request.tools.map((t) => t.name)).toEqual(['read_file']);
        expect(JSON.stringify(request.messages)).toContain(
          'Session permission policy excludes these tools: bash',
        );
        // A generated call must still be denied even if it was never advertised.
        return toolCallThenFinish('denied-call', 'bash', { command: 'uname -a' });
      },
      () => textChunks('Shell execution is denied by the session policy.'),
    );
    const sandbox = new FakeSandbox();
    const store = new MemorySessionStore();
    const registry = new CoreToolRegistry(sandbox);
    registry.register(bashTool);
    registry.register(readFileTool);
    const loop = new CoreAgentLoop({
      llm,
      model: 'fake/model',
      systemPrompt: 'test',
      tools: registry,
      store,
      workspaceRoot: '/ws',
    });
    const { parsePermissionPolicy } = await import('@trinity-harness/contracts');
    await loop.run('policy-session', 'Describe the runtime', new CollectingSink(), {
      policy: parsePermissionPolicy('read-only'),
    });
    expect(
      (await store.load('policy-session')).find((e) => e.type === 'tool/result'),
    ).toMatchObject({
      isError: true,
      value: { message: expect.stringContaining('denied by the session permission policy') },
    });
    llm.assertExhausted();
  });
  it('guides workspace reads to read_file instead of Bash', async () => {
    const llm = new FakeLLM(() => textChunks('Done.'));
    const store = new MemorySessionStore();
    const registry = new CoreToolRegistry(new FakeSandbox());
    registry.register(readFileTool);
    registry.register(bashTool);
    const loop = new CoreAgentLoop({
      llm,
      model: 'fake/model',
      systemPrompt: 'you are a test agent',
      tools: registry,
      store,
      workspaceRoot: '/ws',
    });

    await loop.run('s1', 'inspect src/app.ts', new CollectingSink());

    const request = llm.requests[0]!;
    expect(request.system).toContain('use read_file');
    expect(request.system).toContain('Sensitive-file reads are checked by the agent');
    expect(request.system).toContain('do not invoke a separate approval tool');
    expect(request.tools.map((tool) => tool.name)).toEqual(['read_file', 'bash']);
    expect(request.tools[0]!.description).toContain('Prefer this over Bash');
    expect(request.tools[1]!.description).toContain(
      'Use read_file to inspect workspace text files',
    );
  });

  it('completes a tool-free turn with a single model call', async () => {
    const llm = new FakeLLM(() => textChunks('Hello!', ' How can I help?'));
    const { store, loop } = makeLoop(llm);
    const sink = new CollectingSink();

    const outcome = await loop.run('s1', 'hi there', sink);

    expect(outcome).toEqual({ reason: 'completed', steps: 1 });
    expect(eventTypes(await store.load('s1'))).toEqual([
      'message/user',
      'model/clock',
      'model/context',
      'model/usage',
      'message/assistant',
      'task/completion',
      'turn/end',
    ]);
    expect(sink.types()).toEqual([
      'text-delta',
      'text-delta',
      'model/usage',
      'message/assistant',
      'turn/end',
    ]);

    const [request] = llm.requests;
    expect(request!.model).toBe('fake/model');
    expect(request!.system).toContain('you are a test agent');
    expect(request!.system).toContain('reference documents actually read');
    expect(request!.system).toContain(
      'An unavailable page does not establish a browser-wide outage',
    );
    expect(request!.system).toContain('Do not claim an unvisited source failed');
    expect(request!.messages).toEqual([
      { role: 'user', content: 'hi there' },
      expect.objectContaining({
        context: 'control',
        content: expect.stringContaining('[Runtime clock snapshot;'),
      }),
    ]);
    expect(request!.tools.map((t) => t.name)).toEqual(['write_file']);
  });

  it('runs a multi-step tool conversation and feeds results back to the model', async () => {
    const llm = new FakeLLM(
      () => toolCallThenFinish('c1', 'write_file', { path: 'out.txt', content: '42' }),
      () => textChunks('Done.'),
    );
    const { store, loop, sandbox } = makeLoop(llm);
    const sink = new CollectingSink();

    const outcome = await loop.run('s1', 'write 42 to out.txt', sink);

    expect(outcome).toEqual({ reason: 'completed', steps: 2 });
    expect(sandbox.files.get('out.txt')).toBe('42');

    // Event-sourcing: everything replayable from the log, in order (design.md §6.1).
    expect(eventTypes(await store.load('s1'))).toEqual([
      'message/user',
      'model/clock',
      'model/context',
      'model/usage',
      'tool/call',
      'tool/result',
      'model/clock',
      'model/context',
      'model/usage',
      'message/assistant',
      'task/completion',
      'turn/end',
    ]);

    // Second model call must see the user message + tool result.
    const second = llm.requests[1]!;
    expect(second.messages).toEqual([
      { role: 'user', content: 'write 42 to out.txt' },
      llm.requests[0]!.messages.at(-1),
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c1', name: 'write_file', args: { path: 'out.txt', content: '42' } }],
      },
      {
        role: 'tool',
        content: JSON.stringify({ path: 'out.txt', bytes: 2 }),
        toolCallId: 'c1',
        toolName: 'write_file',
      },
      expect.objectContaining({
        context: 'control',
        content: expect.stringContaining('[Runtime clock snapshot;'),
      }),
    ]);

    // Real-time sink events mirror the log.
    expect(sink.types()).toEqual([
      'model/usage',
      'tool/call',
      'tool/result',
      'text-delta',
      'model/usage',
      'message/assistant',
      'turn/end',
    ]);
  });

  it('keeps the turn alive after an isError tool result', async () => {
    const llm = new FakeLLM(
      () => toolCallThenFinish('c1', 'write_file', { path: 123 }), // invalid args → isError
      () => textChunks('That failed, sorry.'),
    );
    const { store, loop } = makeLoop(llm);
    const outcome = await loop.run('s1', 'go', new CollectingSink());

    expect(outcome).toEqual({ reason: 'completed', steps: 2 });
    const log = await store.load('s1');
    const toolResult = log.find((e) => e.type === 'tool/result');
    expect(toolResult).toMatchObject({ isError: true });
  });

  it('ends with error when the model keeps calling tools past the step limit', async () => {
    const llm = new FakeLLM(
      ...Array.from(
        { length: 3 },
        () => () => toolCallThenFinish('c', 'write_file', { path: 'x', content: 'y' }),
      ),
    );
    const { store, loop } = makeLoop(llm, new FakeSandbox(), { maxSteps: 2 });
    const outcome = await loop.run('s1', 'go', new CollectingSink());

    expect(outcome).toEqual({ reason: 'error', steps: 2 });
    const log = await store.load('s1');
    expect(log.at(-1)).toMatchObject({
      type: 'turn/end',
      reason: 'error',
      detail: 'step limit (2) reached',
    });
  });

  it('honours AbortSignal mid-turn', async () => {
    const ac = new AbortController();
    const llm = new FakeLLM(() => textChunks('partial'));
    const { store, loop } = makeLoop(llm);
    ac.abort();
    const outcome = await loop.run('s1', 'go', new CollectingSink(), { signal: ac.signal });
    expect(outcome.reason).toBe('aborted');
    expect((await store.load('s1')).at(-1)).toMatchObject({ type: 'turn/end', reason: 'aborted' });
  });

  it('propagates cancellation raised during tool preparation without recording a failed call', async () => {
    const ac = new AbortController();
    const llm = new FakeLLM(() =>
      toolCallThenFinish('research-call', 'browser', {
        operation: 'web_search',
        query: 'public research',
      }),
    );
    const store = new MemorySessionStore();
    const registry = new CoreToolRegistry(new FakeSandbox());
    let executed = false;
    registry.register({
      name: 'browser',
      description: 'Web research',
      parameters: z.object({ operation: z.literal('web_search'), query: z.string() }),
      prepare: async () => {
        ac.abort();
        throw ac.signal.reason;
      },
      execute: async () => {
        executed = true;
        return { isError: false, value: {} };
      },
    });
    const loop = new CoreAgentLoop({
      llm,
      model: 'fake/model',
      systemPrompt: 'you are a test agent',
      tools: registry,
      store,
      workspaceRoot: '/ws',
    });

    const outcome = await loop.run('cancel-during-prepare', 'research', new CollectingSink(), {
      signal: ac.signal,
    });

    expect(outcome.reason).toBe('aborted');
    expect(executed).toBe(false);
    const events = await store.load('cancel-during-prepare');
    expect(events.some((event) => event.type === 'tool/call' || event.type === 'tool/result')).toBe(
      false,
    );
    expect(events.at(-1)).toMatchObject({ type: 'turn/end', reason: 'aborted' });
  });

  it('recovers a reasoning-only finish once without offering tools or committing an empty answer', async () => {
    const llm = new FakeLLM(
      () => [...reasoningChunks('private'), { kind: 'finish', reason: 'stop' }],
      (req) => {
        expect(req.tools).toEqual([]);
        return textChunks('Here is the answer.');
      },
    );
    const { loop, store } = makeLoop(llm);
    expect(await loop.run('s', 'Question', new CollectingSink())).toMatchObject({
      reason: 'completed',
      steps: 2,
    });
    const history = await store.load('s');
    expect(
      history.filter((e) => e.type === 'message/assistant' && e.phase === 'final'),
    ).toHaveLength(1);
    expect(history.find((e) => e.type === 'task/recovery')).toMatchObject({ kind: 'empty-answer' });
  });

  it('persists reasoning for audit but excludes it from a completed turn context', async () => {
    const llm = new FakeLLM(
      () => [...reasoningChunks('Let me think. '), ...textChunks('answer: 4')],
      () => textChunks('6'),
    );
    const { store, loop } = makeLoop(llm);

    const first = await loop.run('s1', 'what is 2+2?', new CollectingSink());
    expect(first).toEqual({ reason: 'completed', steps: 1 });

    // Reasoning is part of the assistant event (replayable from the log).
    const assistantEvent = (await store.load('s1')).find((e) => e.type === 'message/assistant');
    expect(assistantEvent).toEqual(
      expect.objectContaining({
        content: [
          { kind: 'reasoning', text: 'Let me think. ', signature: 'sig-test' },
          { kind: 'text', text: 'answer: 4' },
        ],
      }),
    );

    const second = await loop.run('s1', 'and 3+3?', new CollectingSink());

    expect(second).toEqual({ reason: 'completed', steps: 1 });
    // A completed turn contributes its final answer, without internal reasoning.
    expect(llm.requests[1]!.messages).toEqual([
      { role: 'user', content: 'what is 2+2?' },
      {
        role: 'assistant',
        content: 'answer: 4',
      },
      { role: 'user', content: 'and 3+3?' },
      expect.objectContaining({
        context: 'control',
        content: expect.stringContaining('[Runtime clock snapshot;'),
      }),
    ]);
  });

  it('streams reasoning deltas to the sink in real time', async () => {
    const llm = new FakeLLM(() => [...reasoningChunks('hmm '), ...textChunks('ok')]);
    const { loop } = makeLoop(llm);
    const sink = new CollectingSink();

    await loop.run('s1', 'go', sink);

    expect(sink.types()).toEqual([
      'reasoning-delta',
      'text-delta',
      'model/usage',
      'message/assistant',
      'turn/end',
    ]);
  });

  it('accumulates multiple turns in one session log', async () => {
    const llm = new FakeLLM(
      () => textChunks('first'),
      () => textChunks('second'),
    );
    const { store, loop } = makeLoop(llm);

    await loop.run('s1', 'one', new CollectingSink());
    await loop.run('s1', 'two', new CollectingSink());

    const log = await store.load('s1');
    expect(eventTypes(log)).toEqual([
      'message/user',
      'model/clock',
      'model/context',
      'model/usage',
      'message/assistant',
      'task/completion',
      'turn/end',
      'message/user',
      'model/clock',
      'model/context',
      'model/usage',
      'message/assistant',
      'task/completion',
      'turn/end',
    ]);
    expect(llm.requests[1]!.messages).toEqual([
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'first' },
      { role: 'user', content: 'two' },
      expect.objectContaining({
        context: 'control',
        content: expect.stringContaining('[Runtime clock snapshot;'),
      }),
    ]);
  });
});

it('classifies provider failures triggered by cancellation as aborted', async () => {
  const controller = new AbortController();
  const store = new MemorySessionStore();
  const loop = new CoreAgentLoop({
    llm: {
      stream: async () => {
        controller.abort();
        throw new Error('No output generated');
      },
    },
    model: 'fake/model',
    tools: new CoreToolRegistry(new FakeSandbox()),
    store,
    workspaceRoot: '/ws',
  });
  expect(
    (await loop.run('cancel-provider', 'go', new CollectingSink(), { signal: controller.signal }))
      .reason,
  ).toBe('aborted');
});

it('honors a durable Stop received during a model request before executing its tools', async () => {
  const store = new MemorySessionStore();
  const sandbox = new FakeSandbox();
  const tools = new CoreToolRegistry(sandbox);
  tools.register(writeFileTool);
  const loop = new CoreAgentLoop({
    llm: {
      stream: async () =>
        (async function* () {
          await store.append('durable-stop', [
            {
              type: 'turn/cancel_requested',
              throughPromptSeq: 1,
              eventId: crypto.randomUUID(),
              at: '2026-01-01T00:00:00.000Z',
            },
          ]);
          yield* toolCallThenFinish('write', 'write_file', {
            path: 'out.txt',
            content: 'side effect',
          });
        })(),
    },
    model: 'fake/model',
    tools,
    store,
    workspaceRoot: '/ws',
  });
  expect((await loop.run('durable-stop', 'write file', new CollectingSink())).reason).toBe(
    'aborted',
  );
  expect(sandbox.files.size).toBe(0);
});

it('reserves the last step for a final answer instead of more tools', async () => {
  const llm = new FakeLLM(
    () => toolCallThenFinish('c', 'write_file', { path: 'x', content: 'evidence' }),
    (req) => {
      expect(req.tools).toEqual([]);
      expect(JSON.stringify(req.messages)).toContain('final answer now');
      return textChunks('Here is the result; remaining work is incomplete.');
    },
  );
  const { loop, store } = makeLoop(llm, new FakeSandbox(), { maxSteps: 2 });
  expect(await loop.run('s', 'research', new CollectingSink())).toEqual({
    reason: 'completed',
    steps: 2,
  });
  expect((await store.load('s')).filter((event) => event.type === 'tool/call')).toHaveLength(1);
});

it('replays conversation command grants and never overrides a denied tool', async () => {
  const store = new MemorySessionStore();
  const registry = new CoreToolRegistry(new FakeSandbox());
  // An unregistered command returns an error, but still must bypass approval.
  await store.append('s', [
    {
      eventId: crypto.randomUUID(),
      at: new Date().toISOString(),
      type: 'approval/command_granted',
      approvalId: crypto.randomUUID(),
      prefix: ['custom-cli'],
      decidedBy: 'user',
    },
  ]);
  const policy = {
    onAsk: 'ask' as const,
    tools: { bash: 'ask' as const },
    allowWorkspaceInternalBash: false,
  };
  const run = async (denied: boolean): Promise<void> => {
    const loop = new CoreAgentLoop({
      store,
      tools: registry,
      workspaceRoot: '/ws',
      model: 'fake',
      llm: new FakeLLM(
        () => toolCallThenFinish(denied ? 'd' : 'c', 'bash', { command: 'custom-cli inspect' }),
        () => textChunks('done'),
      ),
    });
    await loop.run('s', 'go', new CollectingSink(), {
      policy: denied ? { ...policy, tools: { bash: 'denied' } } : policy,
    });
  };
  await run(false);
  await run(true);
  const events = await store.load('s');
  expect(events.filter((event) => event.type === 'approval/requested')).toHaveLength(0);
  expect(
    events.find((event) => event.type === 'tool/result' && event.callId === 'd'),
  ).toMatchObject({ isError: true, value: { message: expect.stringContaining('denied') } });
});

it('reserves the last configured model step for an answer', async () => {
  const llm = new FakeLLM(
    ...Array.from(
      { length: 63 },
      (_, i) => () => toolCallThenFinish(`c${i}`, 'write_file', { path: 'x', content: String(i) }),
    ),
    (request) => {
      expect(request.tools).toEqual([]);
      expect(JSON.stringify(request.messages)).toContain('final answer now');
      return textChunks('Completed with these limits.');
    },
  );
  const { loop, store } = makeLoop(llm, new FakeSandbox(), { maxSteps: 64 });
  expect(await loop.run('s', 'update x', new CollectingSink())).toEqual({
    reason: 'completed',
    steps: 64,
  });
  expect((await store.load('s')).filter((event) => event.type === 'tool/call')).toHaveLength(63);
  expect((await store.load('s')).filter((event) => event.type === 'turn/guidance')).toHaveLength(1);
});

it('continues past 64 steps by default without disabling tools or forcing a conclusion', async () => {
  const llm = new FakeLLM(
    ...Array.from({ length: 65 }, (_, i) => (request: LLMRequest) => {
      expect(request.tools.length).toBeGreaterThan(0);
      expect(JSON.stringify(request.messages)).not.toContain('final answer now');
      return toolCallThenFinish(`c${i}`, 'write_file', { path: 'x', content: String(i) });
    }),
    () => textChunks('Done.'),
  );
  const { loop, store } = makeLoop(llm);
  expect(await loop.run('s', 'update x', new CollectingSink())).toEqual({
    reason: 'completed',
    steps: 66,
  });
  expect((await store.load('s')).some((event) => event.type === 'turn/guidance')).toBe(false);
  llm.assertExhausted();
});

it('persists repeated-read guidance, clears it after new evidence, and keeps executing', async () => {
  const { bashTool } = await import('../src/tools/builtin.js');
  const store = new MemorySessionStore();
  const sandbox = new FakeSandbox();
  sandbox.execHandler = (command) => ({
    stdout: command.includes('new') ? 'new evidence' : 'same article',
    stderr: '',
    exitCode: 0,
  });
  const registry = new CoreToolRegistry(sandbox);
  registry.register(bashTool);
  const llm = new FakeLLM(
    ...Array.from(
      { length: 4 },
      (_, i) => () => toolCallThenFinish(`read${i}`, 'bash', { command: 'agent-browser snapshot' }),
    ),
    (request) => {
      expect(JSON.stringify(request.messages)).toContain('last three browser reads');
      return toolCallThenFinish('new', 'bash', { command: 'agent-browser read --filter new' });
    },
    (request) => {
      expect(JSON.stringify(request.messages)).not.toContain('last three browser reads');
      expect(JSON.stringify(request.messages)).toContain('previous progress warning has cleared');
      return textChunks('The evidence supports a qualified answer.');
    },
  );
  const loop = new CoreAgentLoop({
    llm,
    store,
    tools: registry,
    model: 'fake',
    workspaceRoot: '/ws',
  });
  expect(
    await loop.run('s', 'research', new CollectingSink(), {
      policy: { ...parsePermissionPolicy('workspace-write'), commandPrefixes: [['agent-browser']] },
    }),
  ).toEqual({
    reason: 'completed',
    steps: 6,
  });
  expect((await store.load('s')).filter((event) => event.type === 'turn/guidance')).toHaveLength(2);
});

describe('explanation request completion', () => {
  it.each([false, true])(
    'can finish without research notes after optional read/failed note=%s',
    async (attemptNote) => {
      const store = new MemorySessionStore();
      const sandbox = new FakeSandbox();
      sandbox.files.set('profile.txt', 'Dr Aster studies leadership at Northbridge University.');
      const tools = new CoreToolRegistry(sandbox);
      tools.register(readFileTool);
      tools.register(createResearchTool(store));
      const inspectRequest = (request: LLMRequest): void => {
        expect(JSON.stringify(request.messages)).toContain('Northbridge’s Aster');
        expect(request.system).toContain(
          'Explaining an earlier statement does not require renewing its research',
        );
        expect(request.system).toContain('not a requirement to write a plan');
        expect(request.tools.find((tool) => tool.name === 'research')?.description).toContain(
          'Direct answers and short explanations do not require notes',
        );
      };
      const answer = (request: LLMRequest) => {
        inspectRequest(request);
        return textChunks(
          'It refers to Dr Aster, the leadership researcher at Northbridge University.',
        );
      };
      const llm = new FakeLLM(
        () =>
          textChunks(
            'Northbridge’s Aster means Dr Aster, a leadership researcher at Northbridge University.',
          ),
        ...(attemptNote
          ? [
              (request: LLMRequest) => {
                inspectRequest(request);
                return toolCallThenFinish('profile', 'read_file', { path: 'profile.txt' });
              },
              () => toolCallThenFinish('bad-note', 'research', { action: 'record' }),
            ]
          : []),
        answer,
      );
      const loop = new CoreAgentLoop({
        llm,
        model: 'fake/model',
        store,
        tools,
        workspaceRoot: '/ws',
        verification: true,
      });
      await loop.run('s', 'Explain the attribution.', new CollectingSink());
      const before = (await store.load('s')).length;
      expect(
        await loop.run('s', 'What does “Northbridge’s Aster” mean?', new CollectingSink()),
      ).toMatchObject({ reason: 'completed' });
      llm.assertExhausted();
      const events = (await store.load('s')).slice(before);
      expect(events.filter((event) => event.type === 'tool/call')).toHaveLength(
        attemptNote ? 2 : 0,
      );
      expect(
        events.some((event) => event.type === 'response/candidate' || event.type === 'task/plan'),
      ).toBe(false);
      expect(
        events.filter((event) => event.type === 'message/assistant' && event.phase === 'final'),
      ).toHaveLength(1);
      if (attemptNote)
        expect(
          events.filter((event) => event.type === 'tool/result' && event.isError),
        ).toHaveLength(1);
    },
  );
});
