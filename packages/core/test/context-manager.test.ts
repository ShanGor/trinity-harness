import { describe, expect, it } from 'vitest';

import type { LLMRequest, SessionEvent } from '@trinity-harness/contracts';

import {
  AiSdkGateway,
  ContextManager,
  exchangeGroups,
  MemorySessionStore,
  toModelMessages,
} from '../src/index.js';
import { FakeLLM, textChunks } from '../src/testing/fake-llm.js';

const now = new Date().toISOString();
const id = () => crypto.randomUUID();
const text = (t: string) => ({ kind: 'text' as const, text: t });

function user(t: string): SessionEvent {
  return { type: 'message/user', eventId: id(), at: now, surfaceOp: 'append', content: [text(t)] };
}
function assistant(t: string): SessionEvent {
  return {
    type: 'message/assistant',
    eventId: id(),
    at: now,
    surfaceOp: 'append',
    content: [text(t)],
  };
}
function compaction(fromSeq: number, toSeq: number, summary = 's'): SessionEvent {
  return { type: 'compaction/summary', eventId: id(), at: now, fromSeq, toSeq, summary };
}

describe('exchangeGroups (compaction boundary snapping)', () => {
  it('groups a user message with everything up to the next user message', () => {
    const groups = exchangeGroups([
      user('a'),
      assistant('x'),
      { type: 'tool/call', eventId: id(), at: now, callId: 'c1', name: 'bash', args: {} },
      { type: 'tool/result', eventId: id(), at: now, callId: 'c1', value: {}, isError: false },
      user('b'),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ fromSeq: 1, toSeq: 4 });
    expect(groups[1]).toMatchObject({ fromSeq: 5, toSeq: 5 });
  });
});

describe('toModelMessages with compaction ranges', () => {
  it('skips compacted events and injects the summary as a user message', () => {
    const messages = toModelMessages([
      user('a'),
      assistant('x'),
      {
        type: 'tool/call',
        eventId: id(),
        at: now,
        callId: 'c1',
        name: 'bash',
        args: { command: 'ls' },
      },
      {
        type: 'tool/result',
        eventId: id(),
        at: now,
        callId: 'c1',
        value: { stdout: '' },
        isError: false,
      },
      compaction(1, 4, ' AX plus ls'),
      user('b'),
      assistant('y'),
    ]);
    expect(messages[0]).toEqual(
      expect.objectContaining({ role: 'user', content: expect.stringContaining('AX plus ls') }),
    );
    expect(messages[1]).toEqual(expect.objectContaining({ role: 'user', content: 'b' }));
    expect(messages[2]).toEqual(expect.objectContaining({ role: 'assistant', content: 'y' }));
    // No dangling tool calls or results from the compacted range.
    expect(messages.filter((m) => m.role === 'tool')).toHaveLength(0);
    expect(messages.flatMap((m) => m.toolCalls ?? [])).toHaveLength(0);
  });

  it('carries image/file blocks on user messages for the multimodal gateway', () => {
    const messages = toModelMessages([
      {
        type: 'message/user',
        eventId: id(),
        at: now,
        surfaceOp: 'append',
        content: [text('look'), { kind: 'image', uri: 'blob://k1', mimeType: 'image/png' }],
      },
    ]);
    expect(messages[0]!.blocks).toEqual([
      { kind: 'image', uri: 'blob://k1', mimeType: 'image/png' },
    ]);
    // Text part carries text blocks only — the image rides via `blocks`.
    expect(messages[0]!.content).toBe('look');
  });
});

describe('ContextManager', () => {
  it('summarizes only input and final output, excluding progress and tool observations', async () => {
    const store = new MemorySessionStore();
    await store.append('s', [
      user('Initial question'),
      assistant('Scattered progress'),
      {
        type: 'tool/call',
        eventId: id(),
        at: now,
        callId: 'c',
        name: 'bash',
        args: { command: 'inspect' },
      },
      {
        type: 'tool/result',
        eventId: id(),
        at: now,
        callId: 'c',
        value: { stdout: 'Internal tool observation' },
        isError: false,
      },
      assistant('Final supported conclusion'),
      { type: 'turn/end', eventId: id(), at: now, reason: 'completed' },
      user('Followup'),
    ]);
    const llm = new FakeLLM((request) => {
      const context = JSON.stringify(request.messages);
      expect(context).toContain('Initial question');
      expect(context).toContain('Final supported conclusion');
      expect(context).not.toContain('Scattered progress');
      expect(context).not.toContain('Internal tool observation');
      return textChunks('Summary');
    });
    const manager = new ContextManager({
      llm,
      store,
      model: 'fake',
      maxTokens: 1,
      keepTokens: 0,
      estimate: () => 10000,
    });
    expect((await manager.compact('s')).compacted).toBe(true);
  });
  function managerFor(store: MemorySessionStore, llm: FakeLLM, maxTokens = 100, keepTokens = 40) {
    return new ContextManager({
      llm,
      model: 'fake/model',
      store,
      maxTokens,
      keepTokens,
      // Deterministic: 1 token per char.
      estimate: (messages, system) =>
        (system?.length ?? 0) + messages.reduce((n, m) => n + m.content.length, 0),
    });
  }

  it('is a no-op when under budget', async () => {
    const store = new MemorySessionStore();
    await store.append('s1', [user('short'), assistant('ok')]);
    const llm = new FakeLLM(); // no scripts: summarizer must never be called
    const result = await managerFor(store, llm).compact('s1');
    expect(result.compacted).toBe(false);
  });

  it('compacts whole exchanges, keeps the latest user message, appends the summary event', async () => {
    const store = new MemorySessionStore();
    // 3 exchanges of ~40 chars each; budget 100, keep 40 ⇒ first exchange folds.
    await store.append('s1', [
      user('a'.repeat(40)),
      assistant('x'.repeat(40)),
      user('b'.repeat(40)),
      assistant('y'.repeat(40)),
      user('keep me — the current prompt'),
      assistant('working…'),
    ]);
    const llm = new FakeLLM(() => textChunks('SUMMARY OF AX'));
    const result = await managerFor(store, llm).compact('s1');

    expect(result.compacted).toBe(true);
    expect(result.fromSeq).toBe(1);
    expect(result.toSeq).toBe(4); // retain the requested bounded tail

    const log = await store.load('s1');
    expect(log.at(-1)!.type).toBe('compaction/summary');
    expect(log).toHaveLength(7); // append-only

    // The model-visible fold starts IN PLACE with the summary, then the
    // retained exchanges — chronology preserved despite the append-only log.
    const messages = toModelMessages(log);
    expect(messages[0]!.content).toContain('SUMMARY OF AX');
    expect(JSON.stringify(messages)).not.toContain('a'.repeat(20));
    expect(messages.at(-1)).toEqual(expect.objectContaining({ role: 'assistant' }));
  });

  it('compacts a single long exchange while retaining the original user request', async () => {
    const store = new MemorySessionStore();
    await store.append('s1', [
      user('only prompt'.padEnd(500, '!')),
      assistant('long '.padEnd(500, 'y')),
    ]);
    const llm = new FakeLLM(() =>
      textChunks('Checkpoint: preserve the user request and ongoing work'),
    );
    const result = await managerFor(store, llm).compact('s1');
    expect(result.compacted).toBe(true);
    expect(
      toModelMessages(await store.load('s1')).some((message) =>
        message.content.startsWith('only prompt'),
      ),
    ).toBe(true);
  });

  it('merges previous checkpoints instead of accumulating summaries', async () => {
    const store = new MemorySessionStore();
    await store.append('s1', [
      user('1'.repeat(50)),
      assistant('2'.repeat(50)),
      user('3'.repeat(50)),
      assistant('4'.repeat(50)),
      user('keep'),
    ]);
    const llm = new FakeLLM(
      () => textChunks('sum'),
      () => textChunks('sum2'),
    );
    const manager = managerFor(store, llm, 120, 30);
    const first = await manager.compact('s1');
    expect(first.compacted).toBe(true);
    await store.append('s1', [assistant('new evidence'.repeat(50))]);
    const second = await manager.compact('s1');
    expect(second.compacted).toBe(true);
    expect(second.fromSeq).toBe(1);
    expect(second.toSeq).toBeGreaterThan(first.toSeq!);
    expect(llm.requests[1]!.messages[0]!.content).toContain('sum');
    const ranges = toModelMessages(await store.load('s1'));
    expect(ranges.filter((m) => m.content.includes('sum'))).toHaveLength(1);
  });

  it('sends the dropped range to the summarizer', async () => {
    const store = new MemorySessionStore();
    const droppedUser = 'd'.repeat(200);
    const droppedAssistant = 'e'.repeat(200);
    await store.append('s1', [user(droppedUser), assistant(droppedAssistant), user('kept')]);
    let seen: LLMRequest | null = null;
    const llm = new FakeLLM((req) => {
      seen = req;
      return textChunks('compact!');
    });
    const manager = new ContextManager({
      llm,
      model: 'fake/model',
      store,
      maxTokens: 400,
      keepTokens: 50,
      estimate: (messages) => messages.reduce((n, m) => n + m.content.length, 0),
    });
    const result = await manager.compact('s1');
    expect(result.compacted).toBe(true);
    expect(seen!.messages[0]!.content).toContain(droppedUser);
    expect(seen!.messages[0]!.content).toContain(droppedAssistant);
    expect(seen!.system).toContain('compact');
  });
});

describe('checkpoint safety and bounded summarization', () => {
  it('recovers a length finish by covering smaller excerpts without accepting partial output', async () => {
    const store = new MemorySessionStore();
    await store.append('s', [
      user('original request'),
      assistant('verified evidence '.repeat(100)),
    ]);
    const samples: unknown[] = [];
    const completeExcerpts: string[] = [];
    const llm = new FakeLLM(
      () => [
        { kind: 'text-delta', text: 'PARTIAL MUST NOT BECOME A CHECKPOINT' },
        { kind: 'usage', inputTokens: 500, outputTokens: 256, reasoningTokens: 250 },
        { kind: 'finish', reason: 'length' },
      ],
      ...Array.from({ length: 3 }, () => (request: LLMRequest) => {
        expect(request.messages[0]!.content).not.toContain('PARTIAL MUST NOT');
        completeExcerpts.push(
          request.messages[0]!.content.split(/Conversation excerpt \(part \d+\):\n/)[1]!,
        );
        return textChunks('Complete checkpoint');
      }),
    );
    const manager = new ContextManager({ store, llm, model: 'fake', maxTokens: 10, keepTokens: 0 });
    expect(
      (
        await manager.compact('s', {
          recordUsage: async (_model, usage) => {
            samples.push(...usage);
          },
        })
      ).compacted,
    ).toBe(true);
    const original = llm.requests[0]!.messages[0]!.content.split(
      'Conversation excerpt (part 1):\n',
    )[1]!;
    expect(completeExcerpts.join('')).toBe(original);
    expect(completeExcerpts[0]!.length).toBeLessThan(original.length);
    expect(llm.requests[2]!.messages[0]!.content).toContain(
      'Prior checkpoint:\nComplete checkpoint',
    );
    expect(samples).toContainEqual(expect.objectContaining({ outputTokens: 256 }));
    const events = await store.load('s');
    expect(events.filter((event) => event.type === 'compaction/summary')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      type: 'compaction/summary',
      summary: 'Complete checkpoint',
    });
  });

  it('bounds length recovery and retains history when every smaller excerpt is truncated', async () => {
    const store = new MemorySessionStore();
    await store.append('s', [user('original request'), assistant('evidence '.repeat(100))]);
    const before = await store.load('s');
    const llm = new FakeLLM(
      ...Array.from({ length: 4 }, () => () => [
        { kind: 'finish' as const, reason: 'length' as const },
      ]),
    );
    const manager = new ContextManager({ store, llm, model: 'fake', maxTokens: 10, keepTokens: 0 });
    await expect(manager.compact('s')).rejects.toMatchObject({
      code: 'CONTEXT_COMPACTION_TRUNCATED',
    });
    expect(llm.requests).toHaveLength(4);
    expect(await store.load('s')).toEqual(before);
  });

  it('does not retry a provider error as truncation', async () => {
    const store = new MemorySessionStore();
    await store.append('s', [user('request'), assistant('evidence '.repeat(100))]);
    const before = await store.load('s');
    const llm = new FakeLLM(() => [{ kind: 'finish', reason: 'error' }]);
    const manager = new ContextManager({ store, llm, model: 'fake', maxTokens: 10, keepTokens: 0 });
    await expect(manager.compact('s')).rejects.toMatchObject({ code: 'CONTEXT_COMPACTION_FAILED' });
    expect(llm.requests).toHaveLength(1);
    expect(await store.load('s')).toEqual(before);
  });

  it('retains the entire original history if a later excerpt fails', async () => {
    const store = new MemorySessionStore();
    await store.append('s', [user('request'), assistant('evidence '.repeat(100))]);
    const before = await store.load('s');
    const llm = new FakeLLM(
      () => [{ kind: 'finish', reason: 'length' }],
      () => textChunks('Only the first half was summarized'),
      () => [{ kind: 'finish', reason: 'error' }],
    );
    const manager = new ContextManager({ store, llm, model: 'fake', maxTokens: 10, keepTokens: 0 });
    await expect(manager.compact('s')).rejects.toMatchObject({ code: 'CONTEXT_COMPACTION_FAILED' });
    expect(await store.load('s')).toEqual(before);
    llm.assertExhausted();
  });

  it('honors cancellation before dispatching a smaller excerpt', async () => {
    const store = new MemorySessionStore();
    await store.append('s', [user('request'), assistant('evidence '.repeat(100))]);
    const before = await store.load('s');
    const controller = new AbortController();
    const llm = new FakeLLM(() => {
      controller.abort();
      return [{ kind: 'finish', reason: 'length' }];
    });
    const manager = new ContextManager({ store, llm, model: 'fake', maxTokens: 10, keepTokens: 0 });
    await expect(manager.compact('s', { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(llm.requests).toHaveLength(1);
    expect(await store.load('s')).toEqual(before);
  });

  it.each(['empty', 'truncated', 'interrupted'] as const)(
    'retains original history after an %s summary',
    async (kind) => {
      const store = new MemorySessionStore();
      await store.append('s', [user('request'), assistant('evidence'.repeat(100))]);
      const before = await store.load('s');
      const llm = new FakeLLM(() =>
        kind === 'interrupted'
          ? [{ kind: 'text-delta', text: 'stream ended prematurely' }]
          : kind === 'empty'
            ? textChunks('')
            : [
                { kind: 'text-delta', text: 'incomplete summary' },
                { kind: 'finish', reason: 'length' },
              ],
      );
      const manager = new ContextManager({
        store,
        llm,
        model: 'fake',
        maxTokens: 10,
        keepTokens: 0,
      });
      await expect(manager.compact('s')).rejects.toThrow();
      expect(await store.load('s')).toEqual(before);
    },
  );
  it('chunks a large single tool result to fit a smaller summarizer window', async () => {
    const store = new MemorySessionStore();
    await store.append('s', [
      user('Keep this requirement'),
      {
        eventId: id(),
        at: now,
        type: 'tool/call',
        callId: 'large',
        name: 'read_file',
        args: { path: 'a' },
      },
      {
        eventId: id(),
        at: now,
        type: 'tool/result',
        callId: 'large',
        isError: false,
        value: { content: 'large observation '.repeat(2000) },
      },
    ]);
    const llm = new FakeLLM(
      ...Array.from(
        { length: 20 },
        () => () => textChunks('Requirements and evidence retained. '.repeat(40)),
      ),
    );
    const manager = new ContextManager({
      store,
      llm,
      model: 'small',
      maxTokens: 100,
      keepTokens: 0,
      summaryWindowTokens: 4096,
      outputTokens: 256,
    });
    expect((await manager.compact('s')).compacted).toBe(true);
    expect(llm.requests.length).toBeGreaterThan(1);
    for (const request of llm.requests) {
      expect(request.messages[0]!.content.length).toBeLessThan(5800);
      expect(request.maxOutputTokens).toBe(256);
    }
    const projected = toModelMessages(await store.load('s'));
    expect(projected.some((message) => message.content === 'Keep this requirement')).toBe(true);
    expect(projected.filter((message) => message.role === 'tool')).toHaveLength(0);
  });
  it('can checkpoint a recovered unknown tool outcome without executing it', async () => {
    const store = new MemorySessionStore();
    await store.append('s', [
      user('resume safely'),
      {
        eventId: id(),
        at: now,
        type: 'tool/call',
        callId: 'unknown',
        name: 'bash',
        args: { command: 'effect' },
      },
      assistant('more evidence'.repeat(100)),
    ]);
    const llm = new FakeLLM((request) => {
      expect(request.messages[0]!.content).toContain('outcome is unknown');
      return textChunks('An earlier operation has unknown outcome; inspect before retrying.');
    });
    const manager = new ContextManager({ store, llm, model: 'fake', maxTokens: 10, keepTokens: 0 });
    expect((await manager.compact('s')).compacted).toBe(true);
    const replayed = toModelMessages(await store.load('s'));
    expect(replayed[0]!.content).toContain('unknown outcome');
  });
});

it('uses per-request deployment windows/output without changing another session on the same manager', async () => {
  const store = new MemorySessionStore();
  const requests: LLMRequest[] = [];
  const manager = new ContextManager({
    store,
    model: 'bootstrap/model',
    maxTokens: 100000,
    keepTokens: 40000,
    windowTokens: 200000,
    summaryWindowTokens: 200000,
    outputTokens: 8192,
    llm: {
      stream: async (request) => {
        requests.push(request);
        return (async function* () {
          yield* textChunks('Condensed prior context');
        })();
      },
    },
  });
  for (const session of ['small-deployment', 'bootstrap-deployment'])
    await store.append(session, [
      user('x'.repeat(8000)),
      assistant('y'.repeat(8000)),
      user('Current request'),
    ]);
  expect(
    (await manager.compact('small-deployment', { windowTokens: 4096, outputTokens: 512 }))
      .compacted,
  ).toBe(true);
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every((request) => request.maxOutputTokens === 512)).toBe(true);
  expect(toModelMessages(await store.load('small-deployment')).at(-1)?.content).toBe(
    'Current request',
  );
  expect((await manager.compact('bootstrap-deployment')).compacted).toBe(false);
});

it.skipIf(process.env['TRINITY_RUN_COMPACTION_EVAL'] !== '1')(
  'recovers an output-limited excerpt through the configured model and retains the requested artifact',
  async () => {
    const model = process.env['MODEL'];
    if (!model) throw new Error('Set MODEL for the compaction evaluation');
    const gateway = new AiSdkGateway();
    const store = new MemorySessionStore();
    await store.append('synthetic', [
      user('Prepare a report named OrchardReview.md. Keep this exact file name in the summary.'),
      assistant('Inspected orchard records. '.repeat(80)),
    ]);
    let requests = 0;
    const manager = new ContextManager({
      store,
      model,
      maxTokens: 64,
      keepTokens: 0,
      outputTokens: 4096,
      windowTokens: 32768,
      llm: {
        stream: (request) =>
          gateway.stream({
            ...request,
            maxOutputTokens: ++requests === 1 ? 1 : request.maxOutputTokens,
          }),
      },
    });
    const result = await manager.compact('synthetic', { signal: AbortSignal.timeout(120000) });
    expect(requests).toBeGreaterThan(1);
    expect(result.summary).toContain('OrchardReview.md');
    expect(
      (await store.load('synthetic')).filter((e) => e.type === 'compaction/summary'),
    ).toHaveLength(1);
  },
  130000,
);
