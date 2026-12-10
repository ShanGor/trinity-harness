import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LLMRequest } from '@trinity-harness/contracts';
import type { LanguageModel } from 'ai';
import { APICallError } from 'ai';
import { z } from 'zod';
import { createOpenAI } from '@ai-sdk/openai';
import { browserArgumentsSchema } from '@trinity-harness/contracts';

import {
  AiSdkGateway,
  CoreAgentLoop,
  CoreToolRegistry,
  MemorySessionStore,
  defaultProviders,
} from '../src/index.js';
import { FakeSandbox } from '../src/testing/fake-sandbox.js';
import { responseOutput } from '../src/loop/response-output.js';

const baseRequest: LLMRequest = {
  model: 'unknown/model',
  messages: [],
  tools: [],
};

interface CapturedCall {
  options?: Record<string, unknown>;
}

/**
 * Minimal in-memory fake of a v4 LanguageModel: records the call options and
 * replays a fixed stream of provider parts (integration test, no network).
 */
function fakeModel(parts: object[], captured: CapturedCall): LanguageModel {
  return {
    specificationVersion: 'v4',
    provider: 'fake',
    modelId: 'fake-model',
    supportedUrls: {},
    doGenerate: () => {
      throw new Error('fake model: doGenerate not supported');
    },
    doStream: async (options: Record<string, unknown>) => {
      captured.options = options;
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) {
              controller.enqueue(part);
            }
            controller.close();
          },
        }),
      };
    },
  } as unknown as LanguageModel;
}

const FINISH_STOP = {
  type: 'finish' as const,
  // LanguageModelV4FinishReason / LanguageModelV4Usage shapes.
  finishReason: { unified: 'stop', raw: 'stop' },
  usage: {
    inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 2, reasoning: 1, text: 1 },
  },
};

/** stream-text rejects streams with no output; config-only tests emit this. */
const MINIMAL_OUTPUT = [
  { type: 'text-start', id: '0' },
  { type: 'text-delta', id: '0', delta: 'ok' },
  { type: 'text-end', id: '0' },
  FINISH_STOP,
];

describe('AiSdkGateway configuration', () => {
  it.each(['https://api.kimi.com/coding/v1', 'https://api.kimi.ai/coding/v1'])(
    'serializes Kimi Browser alternatives through the SDK and parses complete arguments at %s',
    async (endpoint) => {
      const registry = new CoreToolRegistry(new FakeSandbox());
      registry.register({
        name: 'browser',
        description: 'Browser',
        parameters: browserArgumentsSchema,
        execute: async () => ({ value: null, isError: false }),
      });
      const args = { operation: 'navigate', url: 'https://example.com/' };
      const input = JSON.stringify(args);
      const item = {
        type: 'function_call',
        id: 'fc_1',
        call_id: 'call_1',
        name: 'browser',
        arguments: input,
      };
      const events = [
        { type: 'response.output_item.added', output_index: 0, item: { ...item, arguments: '' } },
        {
          type: 'response.function_call_arguments.delta',
          item_id: 'fc_1',
          output_index: 0,
          delta: input,
        },
        {
          type: 'response.function_call_arguments.done',
          item_id: 'fc_1',
          output_index: 0,
          arguments: input,
        },
        {
          type: 'response.output_item.done',
          output_index: 0,
          item: { ...item, status: 'completed' },
        },
        { type: 'response.completed', response: {} },
      ];
      const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        expect(body.tools[0].parameters).toMatchObject({
          type: 'object',
          properties: expect.any(Object),
        });
        expect(body.tools[0].parameters.oneOf).toBeUndefined();
        expect(body.tools[0].parameters.properties.operation.enum).toContain('navigate');
        expect(body.tools[0].parameters.properties.url.type).toBe('string');
        expect(body.tools[0].parameters.required).toEqual(['operation']);
        expect(body.tools[0].parameters.anyOf).toBeUndefined();
        expect(
          body.tools.find((tool: { name: string }) => tool.name === 'final_response').parameters,
        ).toHaveProperty('properties.text');
        expect(body.tool_choice).toBe('auto');
        return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
          headers: { 'content-type': 'text/event-stream' },
        });
      });
      const provider = createOpenAI({ apiKey: 'synthetic-test', baseURL: endpoint, fetch });
      const gateway = new AiSdkGateway(
        { openai: (id) => provider.languageModel(id) },
        {},
        endpoint,
      );
      const chunks = [];
      for await (const chunk of await gateway.stream({
        model: 'openai/k3.1-pro',
        messages: [{ role: 'user', content: 'Open the supplied URL.' }],
        tools: registry.schemas(),
        response: responseOutput,
      }))
        chunks.push(chunk);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(chunks).toContainEqual({
        kind: 'tool-call',
        call: { id: 'call_1', name: 'browser', args },
      });
    },
  );

  it('routes prose that violates required response output to schema recovery', async () => {
    const captured: CapturedCall = {};
    const gateway = new AiSdkGateway({ fake: () => fakeModel(MINIMAL_OUTPUT, captured) });
    const chunks = [];
    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'fake/model',
      response: responseOutput,
      messages: [{ role: 'user', content: 'Reply' }],
    }))
      chunks.push(chunk);
    expect(captured.options?.toolChoice).toEqual({ type: 'required' });
    expect(chunks).toContainEqual({ kind: 'response', value: undefined });
    expect(chunks).toContainEqual(
      expect.objectContaining({ kind: 'usage', inputTokens: 1, outputTokens: 2 }),
    );
  });

  it('preserves usage and truncation when required tool choice is unmet at the token limit', async () => {
    const parts = [
      ...MINIMAL_OUTPUT.slice(0, -1),
      {
        ...FINISH_STOP,
        finishReason: { unified: 'length', raw: 'length' },
      },
    ];
    const gateway = new AiSdkGateway({ fake: () => fakeModel(parts, {}) });
    const chunks = [];
    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'fake/model',
      response: responseOutput,
      messages: [{ role: 'user', content: 'Reply' }],
    }))
      chunks.push(chunk);
    expect(chunks).toContainEqual({ kind: 'finish', reason: 'length' });
    expect(chunks.some((chunk) => chunk.kind === 'response')).toBe(false);
    expect(chunks).toContainEqual(
      expect.objectContaining({ kind: 'usage', inputTokens: 1, outputTokens: 2 }),
    );
  });

  it('keeps Kimi Code compatible while enforcing terminal output internally', async () => {
    const captured: CapturedCall = {};
    const gateway = new AiSdkGateway(
      { openai: () => fakeModel(MINIMAL_OUTPUT, captured) },
      {},
      'https://api.kimi.com/coding/v1',
    );
    const chunks = [];
    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'openai/k3-256k',
      response: responseOutput,
      messages: [{ role: 'user', content: 'Reply' }],
    }))
      chunks.push(chunk);
    expect(captured.options?.toolChoice).toEqual({ type: 'auto' });
    expect(chunks).toContainEqual({ kind: 'response', value: undefined });
  });

  it('repairs a Kimi prose answer without reopening research and preserves the blocked deliverable', async () => {
    const draft = 'Research is complete. Saving the requested HTML needs file permission.';
    let attempts = 0;
    const captured: CapturedCall[] = [];
    const gateway = new AiSdkGateway(
      {
        openai: () => {
          const first = attempts++ === 0;
          const capture: CapturedCall = {};
          captured.push(capture);
          return fakeModel(
            first
              ? [
                  { type: 'text-start', id: '0' },
                  { type: 'text-delta', id: '0', delta: draft },
                  { type: 'text-end', id: '0' },
                  FINISH_STOP,
                ]
              : [
                  {
                    type: 'tool-call',
                    toolCallId: 'answer',
                    toolName: 'final_response',
                    input: JSON.stringify({ text: draft, requiredTools: ['write_file'] }),
                  },
                  { ...FINISH_STOP, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } },
                ],
            capture,
          );
        },
      },
      {},
      'https://api.kimi.com/coding/v1',
    );
    const store = new MemorySessionStore();
    const tools = new CoreToolRegistry(new FakeSandbox());
    tools.register({
      name: 'write_file',
      description: 'Save file',
      parameters: z.object({}),
      execute: async () => {
        throw new Error('Denied tool must not execute');
      },
    });
    tools.register({
      name: 'browser',
      description: 'Research',
      parameters: z.object({}),
      execute: async () => {
        throw new Error('Research must not repeat');
      },
    });
    const loop = new CoreAgentLoop({
      llm: gateway,
      model: 'openai/k3-256k',
      store,
      tools,
      workspaceRoot: '/ws',
    });
    expect(
      (
        await loop.run(
          'repair',
          'Research and save an HTML report',
          { emit() {} },
          {
            policy: {
              tools: { '*': 'denied', prompt: 'allowed', browser: 'allowed' },
              onAsk: 'deny',
              allowWorkspaceInternalBash: false,
            },
          },
        )
      ).reason,
    ).toBe('completed');
    expect(attempts).toBe(2);
    expect(captured[0]?.options?.tools).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'browser' })]),
    );
    expect(captured[1]?.options?.tools).toEqual([
      expect.objectContaining({ name: 'final_response' }),
    ]);
    expect(captured[1]?.options?.toolChoice).toEqual({ type: 'auto' });
    expect(JSON.stringify(captured[1]?.options?.prompt)).toContain(draft);
    expect(JSON.stringify(captured[1]?.options?.prompt)).toContain('Output repair only');
    const events = await store.load('repair');
    expect(events.find((e) => e.type === 'response/candidate')).toMatchObject({
      text: JSON.stringify({ text: draft }),
    });
    expect(events.filter((e) => e.type === 'capability/requested')).toEqual([
      expect.objectContaining({ tool: 'write_file' }),
    ]);
    expect(events.findLast((e) => e.type === 'message/assistant')).toMatchObject({
      phase: 'final',
      content: [{ kind: 'text', text: draft }],
    });
    expect(events.some((e) => e.type === 'tool/call')).toBe(false);
  });

  it('keeps Anthropic thinking compatible while enforcing terminal output internally', async () => {
    const captured: CapturedCall = {};
    const gateway = new AiSdkGateway(
      { anthropic: () => fakeModel(MINIMAL_OUTPUT, captured) },
      { reasoningBudgetTokens: 1024 },
    );
    const chunks = [];
    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'anthropic/claude-test',
      response: responseOutput,
      messages: [{ role: 'user', content: 'Reply' }],
    }))
      chunks.push(chunk);
    expect(captured.options?.toolChoice).toEqual({ type: 'auto' });
    expect(captured.options?.providerOptions).toMatchObject({
      anthropic: { thinking: { type: 'enabled', budgetTokens: 1024 } },
    });
    expect(chunks).toContainEqual({ kind: 'response', value: undefined });
    expect(chunks).toContainEqual(expect.objectContaining({ kind: 'usage', inputTokens: 1 }));
  });

  it('projects terminal text before completion without streaming artifact paths', async () => {
    let allowFinish: (() => void) | undefined;
    const finished = new Promise<void>((resolve) => {
      allowFinish = resolve;
    });
    const value = {
      text: 'Hello. Second sentence.',
      artifacts: ['PRIVATE_DOCUMENT.html'],
    };
    const input = JSON.stringify(value);
    const model = fakeModel([], {});
    if (typeof model === 'string' || model.specificationVersion !== 'v4')
      throw new Error('Expected model');
    model.doStream = async () => ({
      stream: new ReadableStream({
        async start(controller) {
          controller.enqueue({
            type: 'tool-input-start',
            id: 'answer',
            toolName: 'final_response',
          });
          controller.enqueue({ type: 'tool-input-delta', id: 'answer', delta: input });
          await finished;
          controller.enqueue({ type: 'tool-input-end', id: 'answer' });
          controller.enqueue({
            type: 'tool-call',
            toolCallId: 'answer',
            toolName: 'final_response',
            input,
          });
          controller.enqueue({
            ...FINISH_STOP,
            finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          });
          controller.close();
        },
      }),
    });
    const gateway = new AiSdkGateway({ fake: () => model });
    const iterator = (
      await gateway.stream({
        ...baseRequest,
        model: 'fake/test',
        response: responseOutput,
        messages: [{ role: 'user', content: 'Reply' }],
      })
    )[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value).toEqual({ kind: 'response-text-delta', text: value.text });
    allowFinish!();
    const tail = [];
    for (let next = await iterator.next(); !next.done; next = await iterator.next())
      tail.push(next.value);
    expect(tail).toContainEqual({ kind: 'response', value });
    expect(tail.filter((c) => c.kind === 'response-text-delta')).toEqual([]);
  });

  it.each(['length', 'interrupted'])(
    'retains %s artifact JSON for complete-replacement recovery',
    async (ending) => {
      const partial = '{"text":"Summary","artifacts":["LOST_PREFIX';
      const failure = new Error('socket closed');
      const model = fakeModel(
        [
          { type: 'tool-input-start', id: 'answer', toolName: 'final_response' },
          { type: 'tool-input-delta', id: 'answer', delta: partial },
          ending === 'length'
            ? { ...FINISH_STOP, finishReason: { unified: 'length', raw: 'length' } }
            : { type: 'error', error: failure },
        ],
        {},
      );
      const gateway = new AiSdkGateway({ fake: () => model });
      const chunks = [];
      let error: unknown;
      try {
        for await (const chunk of await gateway.stream({
          ...baseRequest,
          model: 'fake/test',
          response: responseOutput,
          messages: [{ role: 'user', content: 'Report' }],
        }))
          chunks.push(chunk);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBe(ending === 'length' ? undefined : failure);
      expect(chunks).toContainEqual({ kind: 'response-draft', text: partial });
      if (ending === 'length') expect(chunks).toContainEqual({ kind: 'finish', reason: 'length' });
      else expect(chunks.some((c) => c.kind === 'finish')).toBe(false);
      expect(chunks.some((c) => c.kind === 'tool-call' || c.kind === 'response')).toBe(false);
    },
  );

  it('returns artifact references through the response port without executing it as a tool', async () => {
    const captured: CapturedCall = {};
    const value = {
      text: '报告已完成。',
      artifacts: ['reports/报告.html'],
    };
    const gateway = new AiSdkGateway({
      fake: () =>
        fakeModel(
          [
            {
              type: 'tool-call',
              toolCallId: 'answer',
              toolName: 'final_response',
              input: JSON.stringify(value),
            },
            { ...FINISH_STOP, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } },
          ],
          captured,
        ),
    });
    const chunks = [];
    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'fake/model',
      response: responseOutput,
      messages: [{ role: 'user', content: '请做一个 HTML 报告。' }],
    }))
      chunks.push(chunk);
    expect(chunks).toContainEqual({ kind: 'response', value });
    expect(chunks.some((chunk) => chunk.kind === 'tool-call')).toBe(false);
    expect(chunks.at(-1)).toEqual({ kind: 'finish', reason: 'stop' });
  });

  it.each(['mixed', 'truncated'])(
    'withholds %s terminal output before any tool dispatch',
    async (mode) => {
      const value = {
        text: 'Done',
        artifacts: ['report.html'],
      };
      const gateway = new AiSdkGateway({
        fake: () =>
          fakeModel(
            [
              {
                type: 'tool-call',
                toolCallId: 'answer',
                toolName: 'final_response',
                input: JSON.stringify(value),
              },
              ...(mode === 'mixed'
                ? [{ type: 'tool-call', toolCallId: 'effect', toolName: 'write', input: '{}' }]
                : []),
              {
                ...FINISH_STOP,
                finishReason:
                  mode === 'truncated'
                    ? { unified: 'length', raw: 'length' }
                    : { unified: 'tool-calls', raw: 'tool_calls' },
              },
            ],
            {},
          ),
      });
      const chunks = [];
      for await (const chunk of await gateway.stream({
        model: 'fake/model',
        messages: [{ role: 'user', content: 'Prepare a report' }],
        tools: [
          {
            name: 'write',
            description: 'Write a file',
            parameters: { type: 'object', properties: {} },
          },
        ],
        response: responseOutput,
      }))
        chunks.push(chunk);
      expect(chunks.some((chunk) => chunk.kind === 'tool-call')).toBe(false);
      expect(chunks.filter((chunk) => chunk.kind === 'response')).toEqual(
        mode === 'mixed' ? [{ kind: 'response', value: undefined }] : [],
      );
    },
  );

  it('delimits adjacent harness sections without absorbing the original user text', async () => {
    const captured: CapturedCall = {};
    const gateway = new AiSdkGateway({ fake: () => fakeModel(MINIMAL_OUTPUT, captured) });
    const request: LLMRequest = {
      ...baseRequest,
      model: 'fake/model',
      messages: [
        { role: 'user', context: 'reference', content: 'Persona revision 5' },
        { role: 'user', context: 'control', content: 'Available runtime skills' },
        { role: 'user', content: '好吧，下次记住了' },
        { role: 'user', context: 'control', content: 'Runtime clock' },
      ],
    };
    for await (const chunk of await gateway.stream(request)) void chunk;
    const prompt = captured.options?.prompt as {
      role: string;
      content: { type: string; text: string }[];
    }[];
    // Compatible providers may concatenate consecutive user messages/parts.
    const combined = prompt.flatMap((message) => message.content.map((part) => part.text)).join('');
    expect(combined).toContain('Persona revision 5\n[End harness reference data]\n\n');
    expect(combined).toContain(
      'Available runtime skills\n[End harness control data]\n\n好吧，下次记住了\n\n[Harness control data;',
    );
    expect(combined).toContain('Runtime clock\n[End harness control data]\n\n');
    expect(request.messages[2]?.content).toBe('好吧，下次记住了');
  });

  it('does not emit SDK warning payloads containing private model text', async () => {
    const emit = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    const gateway = new AiSdkGateway({
      fake: () =>
        fakeModel(
          [
            {
              type: 'stream-start',
              warnings: [{ type: 'other', message: 'PRIVATE_REASONING_CONTENT' }],
            },
            ...MINIMAL_OUTPUT,
          ],
          {},
        ),
    });
    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'fake/model',
      messages: [{ role: 'user', content: 'Test' }],
    }))
      void chunk;
    expect(emit).not.toHaveBeenCalled();
  });
  it('explicitly disables provider tool selection when no tools are available', async () => {
    const captured: CapturedCall = {};
    const gateway = new AiSdkGateway({ fake: () => fakeModel(MINIMAL_OUTPUT, captured) });
    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'fake/model',
      messages: [{ role: 'user', content: 'Conclude' }],
    }))
      void chunk;
    expect(captured.options?.toolChoice).toEqual({ type: 'none' });
  });
  it('passes the fitted output limit to the provider', async () => {
    const captured: CapturedCall = {};
    const gateway = new AiSdkGateway({ fake: () => fakeModel(MINIMAL_OUTPUT, captured) });
    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'fake/model',
      messages: [{ role: 'user', content: 'test' }],
      maxOutputTokens: 321,
    }))
      void chunk;
    expect(captured.options?.maxOutputTokens).toBe(321);
  });

  it('leaves transient retries to the durable loop instead of retrying invisibly', async () => {
    let attempts = 0;
    const model = fakeModel([], {});
    if (typeof model === 'string') throw new Error('Expected an in-memory provider model');
    model.doStream = async () => {
      attempts++;
      throw new APICallError({
        message: 'temporarily unavailable',
        url: 'https://provider.invalid',
        requestBodyValues: {},
        statusCode: 503,
        isRetryable: true,
      });
    };
    const gateway = new AiSdkGateway({ fake: () => model });
    await expect(async () => {
      for await (const chunk of await gateway.stream({
        ...baseRequest,
        model: 'fake/model',
        messages: [{ role: 'user', content: 'test' }],
      }))
        void chunk;
    }).rejects.toThrow();
    expect(attempts).toBe(1);
  });
  it.each([401, 429, 529])(
    'preserves the original HTTP %i failure without logging request bodies',
    async (statusCode) => {
      const failure = new APICallError({
        message: 'provider rejected request',
        url: 'https://provider.invalid',
        requestBodyValues: { messages: ['private user input'] },
        statusCode,
        isRetryable: statusCode !== 401,
      });
      const model = fakeModel([], {});
      if (typeof model === 'string') throw new Error('Expected an in-memory provider model');
      model.doStream = async () => {
        throw failure;
      };
      const logging = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const gateway = new AiSdkGateway({ fake: () => model });
        await expect(async () => {
          for await (const chunk of await gateway.stream({
            ...baseRequest,
            model: 'fake/model',
            messages: [{ role: 'user', content: 'test' }],
          }))
            void chunk;
        }).rejects.toBe(failure);
        expect(logging).not.toHaveBeenCalled();
      } finally {
        logging.mockRestore();
      }
    },
  );
  it('preserves a provider error delivered inside the stream', async () => {
    const failure = Object.assign(new Error('provider stream overloaded'), { isRetryable: true });
    const gateway = new AiSdkGateway({
      fake: () => fakeModel([{ type: 'error', error: failure }], {}),
    });
    await expect(async () => {
      for await (const chunk of await gateway.stream({
        ...baseRequest,
        model: 'fake/model',
        messages: [{ role: 'user', content: 'test' }],
      }))
        void chunk;
    }).rejects.toBe(failure);
  });
  it.each([false, true])(
    'lets the durable loop recover from HTTP 529 (persistent overload: %s)',
    async (persistent) => {
      let attempts = 0;
      let now = Date.parse('2026-10-22T03:00:00Z');
      const waits: number[] = [];
      const model = fakeModel(
        [
          {
            type: 'tool-call',
            toolCallId: 'answer',
            toolName: 'final_response',
            input: JSON.stringify({ text: 'ok' }),
          },
          { ...FINISH_STOP, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } },
        ],
        {},
      );
      if (typeof model === 'string' || model.specificationVersion !== 'v4')
        throw new Error('Expected an in-memory v4 provider model');
      const succeed = model.doStream.bind(model);
      model.doStream = async (options) => {
        attempts++;
        if (persistent || attempts === 1)
          throw new APICallError({
            message: 'service overloaded (529)',
            url: 'https://provider.invalid',
            requestBodyValues: {},
            statusCode: 529,
            responseHeaders: { 'Retry-After': '20' },
            isRetryable: true,
          });
        return succeed(options);
      };
      const store = new MemorySessionStore();
      const loop = new CoreAgentLoop({
        llm: new AiSdkGateway({ fake: () => model }),
        model: 'fake/model',
        workspaceRoot: '/ws',
        store,
        tools: new CoreToolRegistry(new FakeSandbox()),
        now: () => now,
        wait: async (ms) => {
          waits.push(ms);
          now += ms;
        },
        maxRetries: 2,
      });
      const outcome = await loop.run('s', 'Reply', { emit: () => undefined });
      expect(outcome.reason).toBe(persistent ? 'error' : 'completed');
      expect(attempts).toBe(persistent ? 3 : 2);
      expect(waits).toEqual(persistent ? [20_000, 20_000] : [20_000]);
      const events = await store.load('s');
      expect(events.filter((event) => event.type === 'task/recovery')).toHaveLength(
        persistent ? 2 : 1,
      );
      expect(events.at(-1)).toMatchObject(
        persistent
          ? { type: 'turn/end', reason: 'error', detail: 'service overloaded (529)' }
          : { type: 'turn/end', reason: 'completed' },
      );
    },
  );
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('fails closed when the provider API key is missing', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY', '');
    const gateway = new AiSdkGateway();
    return expect(gateway.stream({ ...baseRequest, model: 'anthropic/x' })).rejects.toThrow(
      /ANTHROPIC_API_KEY/,
    );
  });

  it('constructs providers from env credentials (apiKey + baseURL)', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://proxy.example.com');
    const factory = defaultProviders()['anthropic'];
    expect(factory).toBeDefined();
    expect(factory!('claude-x')).toBeDefined();
  });

  it('rejects unknown providers and malformed model ids', async () => {
    const gateway = new AiSdkGateway();
    await expect(gateway.stream(baseRequest)).rejects.toThrow(/unknown model provider/);
    await expect(gateway.stream({ ...baseRequest, model: 'no-slash' })).rejects.toThrow(
      /provider\/model-id/,
    );
  });
});

describe('AiSdkGateway reasoning support', () => {
  it('streams reasoning deltas (with provider signature) as StreamChunks', async () => {
    const captured: CapturedCall = {};
    const parts = [
      { type: 'stream-start', warnings: [] },
      { type: 'reasoning-start', id: '0' },
      { type: 'reasoning-delta', id: '0', delta: 'Let me think. ' },
      // Anthropic delivers the thinking signature as providerMetadata on a
      // separate empty-text reasoning delta.
      {
        type: 'reasoning-delta',
        id: '0',
        delta: '',
        providerMetadata: { anthropic: { signature: 'sig-1' } },
      },
      { type: 'reasoning-end', id: '0' },
      { type: 'text-start', id: '1' },
      { type: 'text-delta', id: '1', delta: 'Hi!' },
      { type: 'text-end', id: '1' },
      FINISH_STOP,
    ];
    const gateway = new AiSdkGateway({ fake: () => fakeModel(parts, captured) });

    const chunks = [];
    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'fake/mini',
      messages: [{ role: 'user', content: 'hello' }],
    })) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual([
      { kind: 'reasoning-delta', text: 'Let me think. ' },
      { kind: 'reasoning-delta', text: '', signature: 'sig-1' },
      { kind: 'text-delta', text: 'Hi!' },
      {
        kind: 'usage',
        inputTokens: 1,
        outputTokens: 2,
        uncachedInputTokens: 1,
        reasoningTokens: 1,
      },
      { kind: 'finish', reason: 'stop' },
    ]);
  });

  it('replays assistant reasoning blocks (with signature) into the model prompt', async () => {
    const captured: CapturedCall = {};
    const parts = [{ type: 'stream-start', warnings: [] }, ...MINIMAL_OUTPUT];
    const gateway = new AiSdkGateway({ fake: () => fakeModel(parts, captured) });

    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'fake/mini',
      messages: [
        { role: 'user', content: 'q' },
        { role: 'assistant', content: 'a', reasoning: [{ text: 'rt', signature: 'sig-1' }] },
      ],
    })) {
      void chunk; // drain
    }

    const prompt = captured.options?.['prompt'] as {
      role: string;
      content: { type: string; text?: string; providerOptions?: unknown }[];
    }[];
    const assistant = prompt.find((m) => m.role === 'assistant');
    expect(assistant?.content[0]).toEqual({
      type: 'reasoning',
      text: 'rt',
      providerOptions: { anthropic: { signature: 'sig-1' } },
    });
  });

  it('sends adaptive thinking config when routing via the anthropic provider (MiniMax-M3)', async () => {
    const captured: CapturedCall = {};
    const parts = [{ type: 'stream-start', warnings: [] }, ...MINIMAL_OUTPUT];
    const gateway = new AiSdkGateway(
      { anthropic: () => fakeModel(parts, captured) },
      { thinkingType: 'adaptive' },
    );

    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'anthropic/MiniMax-M3',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      void chunk; // drain
    }

    const providerOptions = captured.options?.['providerOptions'] as Record<
      string,
      Record<string, unknown>
    >;
    expect(providerOptions?.['anthropic']).toEqual({ thinking: { type: 'adaptive' } });
  });

  it('sends disabled thinking config for a MiniMax M3 direct-answer selection', async () => {
    const captured: CapturedCall = {};
    const parts = [{ type: 'stream-start', warnings: [] }, ...MINIMAL_OUTPUT];
    const gateway = new AiSdkGateway(
      { anthropic: () => fakeModel(parts, captured) },
      { thinkingType: 'disabled' },
    );

    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'anthropic/MiniMax-M3',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      void chunk;
    }

    const providerOptions = captured.options?.['providerOptions'] as Record<
      string,
      Record<string, unknown>
    >;
    expect(providerOptions?.['anthropic']).toEqual({ thinking: { type: 'disabled' } });
  });

  it('sends MiniMax Anthropic-compatible reasoning effort through output_config', async () => {
    const captured: CapturedCall = {};
    const parts = [{ type: 'stream-start', warnings: [] }, ...MINIMAL_OUTPUT];
    const gateway = new AiSdkGateway(
      { anthropic: () => fakeModel(parts, captured) },
      { thinkingType: 'adaptive', reasoningEffort: 'max' },
    );

    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'anthropic/MiniMax-M3.1-Flash',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      void chunk;
    }

    const providerOptions = captured.options?.['providerOptions'] as Record<
      string,
      Record<string, unknown>
    >;
    expect(providerOptions?.['anthropic']).toEqual({
      thinking: { type: 'adaptive' },
      effort: 'max',
    });
  });

  it('passes thinking budget for anthropic provider routing', async () => {
    const captured: CapturedCall = {};
    const parts = [{ type: 'stream-start', warnings: [] }, ...MINIMAL_OUTPUT];
    const gateway = new AiSdkGateway(
      { anthropic: () => fakeModel(parts, captured) },
      { reasoningBudgetTokens: 1024 },
    );

    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: 'anthropic/claude-x',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      void chunk; // drain
    }

    const providerOptions = captured.options?.['providerOptions'] as Record<
      string,
      Record<string, unknown>
    >;
    expect(providerOptions?.['anthropic']).toEqual({
      thinking: { type: 'enabled', budgetTokens: 1024 },
    });
  });
});

it('encodes persisted screenshot blocks as native tool image content, outside text JSON', async () => {
  const captured: CapturedCall = {};
  const gateway = new AiSdkGateway({ fake: () => fakeModel(MINIMAL_OUTPUT, captured) });
  for await (const chunk of await gateway.stream({
    ...baseRequest,
    model: 'fake/image',
    messages: [
      { role: 'user', content: 'Read image' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'shot', name: 'browser', args: { operation: 'screenshot' } }],
      },
      {
        role: 'tool',
        toolCallId: 'shot',
        toolName: 'browser',
        content: '{"image":{"uri":"blob://browser/s/shot.png"}}',
        blocks: [{ kind: 'image', uri: 'blob://browser/s/shot.png', mimeType: 'image/png' }],
      },
    ],
    resolveBlob: async () => new Uint8Array([137, 80, 78, 71]),
  }))
    void chunk;
  const prompt = captured.options?.['prompt'] as {
    role: string;
    content: { output?: unknown }[];
  }[];
  const result = prompt.find((m) => m.role === 'tool')?.content[0]?.output;
  expect(result).toMatchObject({
    type: 'content',
    value: [{ type: 'text' }, { type: 'file', mediaType: 'image/png', data: { type: 'data' } }],
  });
});

it('deduplicates identical user/tool image bytes within each request and retains the latest pixels', async () => {
  const captured: CapturedCall = {};
  const gateway = new AiSdkGateway({ fake: () => fakeModel(MINIMAL_OUTPUT, captured) });
  const resolveBlob = vi.fn(async () => new Uint8Array([137, 80, 78, 71]));
  const request: LLMRequest = {
    ...baseRequest,
    model: 'fake/image',
    resolveBlob,
    messages: [
      {
        role: 'user',
        content: 'Original image',
        blocks: [{ kind: 'image', uri: 'blob://original', mimeType: 'image/png' }],
      },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'shot', name: 'browser', args: { operation: 'screenshot' } }],
      },
      {
        role: 'tool',
        toolCallId: 'shot',
        toolName: 'browser',
        content: '{"image":{"uri":"blob://browser/s/shot.png"}}',
        blocks: [{ kind: 'image', uri: 'blob://browser/s/shot.png', mimeType: 'image/png' }],
      },
      {
        role: 'user',
        content: 'Compare with this image',
        blocks: [{ kind: 'image', uri: 'blob://latest', mimeType: 'image/png' }],
      },
    ],
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    for await (const chunk of await gateway.stream(request)) void chunk;
    const prompt = captured.options?.prompt as {
      role: string;
      content: {
        type: string;
        text?: string;
        output?: { type: string; value: { type: string; text?: string }[] };
      }[];
    }[];
    expect(
      prompt.flatMap((message) => message.content).filter((part) => part.type === 'file'),
    ).toHaveLength(1);
    expect(prompt.at(-1)?.content.some((part) => part.type === 'file')).toBe(true);
    expect(prompt[0]?.content).toContainEqual({
      type: 'text',
      text: expect.stringContaining('Duplicate image'),
    });
    const tool = prompt.find((message) => message.role === 'tool')!.content[0]!.output!;
    expect(tool.value.map((part) => part.type)).toEqual(['text', 'text']);
    expect(tool.value[0]?.text).toContain('blob://browser/s/shot.png');
    expect(tool.value[1]?.text).toContain('Duplicate image');
  }
  expect(resolveBlob).toHaveBeenCalledTimes(6);
  expect(request.messages[0]?.blocks).toHaveLength(1);
  expect(request.messages[2]?.blocks).toHaveLength(1);
});

it('keeps more than four distinct images available in one provider request', async () => {
  const captured: CapturedCall = {};
  const gateway = new AiSdkGateway({ fake: () => fakeModel(MINIMAL_OUTPUT, captured) });
  for await (const chunk of await gateway.stream({
    ...baseRequest,
    model: 'fake/image',
    messages: [
      {
        role: 'user',
        content: 'Compare six diagrams',
        blocks: Array.from({ length: 6 }, (_, index) => ({
          kind: 'image' as const,
          uri: `blob://image${index}`,
          mimeType: 'image/png',
        })),
      },
    ],
    resolveBlob: async (uri) => new Uint8Array([137, 80, 78, 71, Number(uri.at(-1))]),
  }))
    void chunk;
  const prompt = captured.options?.prompt as { content: { type: string }[] }[];
  expect(
    prompt.flatMap((message) => message.content).filter((part) => part.type === 'file'),
  ).toHaveLength(6);
});

it('retains exact cache, output and reasoning counts from the SDK', async () => {
  const gateway = new AiSdkGateway({
    fake: () =>
      fakeModel(
        [
          ...MINIMAL_OUTPUT.slice(0, -1),
          {
            ...FINISH_STOP,
            usage: {
              inputTokens: { total: 100, noCache: 40, cacheRead: 50, cacheWrite: 10 },
              outputTokens: { total: 20, text: 15, reasoning: 5 },
              raw: { cache_creation: { ephemeral_1h_input_tokens: 5 } },
            },
          },
        ],
        {},
      ),
  });
  const chunks = [];
  for await (const chunk of await gateway.stream({
    ...baseRequest,
    model: 'fake/a',
    messages: [{ role: 'user', content: 'hello' }],
  }))
    chunks.push(chunk);
  expect(chunks.find((chunk) => chunk.kind === 'usage')).toEqual({
    kind: 'usage',
    inputTokens: 100,
    outputTokens: 20,
    uncachedInputTokens: 40,
    cacheReadTokens: 50,
    cacheWriteTokens: 10,
    cacheWrite1hTokens: 5,
    reasoningTokens: 5,
  });
});

it.each(['anthropic', 'openai', 'fake'])(
  'uses only supported cache options for %s',
  async (provider) => {
    const captured: CapturedCall = {};
    const model = fakeModel([FINISH_STOP], captured);
    const gateway = new AiSdkGateway({ [provider]: () => model });
    for await (const chunk of await gateway.stream({
      ...baseRequest,
      model: `${provider}/model`,
      cache: true,
      messages: [{ role: 'user', content: 'Reusable prefix' }],
    }))
      void chunk;
    const options = captured.options?.providerOptions as Record<string, unknown> | undefined;
    if (provider === 'anthropic')
      expect(options?.anthropic).toMatchObject({ cacheControl: { type: 'ephemeral' } });
    else expect(options?.anthropic).toBeUndefined();
  },
);

it.each(['length', 'interrupted', 'artifacts-first-interrupted'])(
  'replays a %s terminal candidate and commits only its complete replacement',
  async (ending) => {
    let attempts = 0;
    const partial =
      ending === 'artifacts-first-interrupted'
        ? '{"artifacts":["LOST_PREFIX'
        : '{"text":"Summary","artifacts":["LOST_PREFIX';
    const value = {
      text: 'Complete report attached.',
      artifacts: ['reports/complete.html'],
    };
    const gateway = new AiSdkGateway({
      fake: () => {
        const first = attempts++ === 0;
        const model = fakeModel(
          first
            ? [
                { type: 'tool-input-start', id: 'answer', toolName: 'final_response' },
                { type: 'tool-input-delta', id: 'answer', delta: partial },
                ending === 'length'
                  ? { ...FINISH_STOP, finishReason: { unified: 'length', raw: 'length' } }
                  : { type: 'error', error: new Error('socket closed') },
              ]
            : [
                {
                  type: 'tool-call',
                  toolCallId: 'answer',
                  toolName: 'final_response',
                  input: JSON.stringify(value),
                },
                { ...FINISH_STOP, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } },
              ],
          {},
        );
        if (typeof model === 'string' || model.specificationVersion !== 'v4')
          throw new Error('Expected model');
        const doStream = model.doStream.bind(model);
        model.doStream = async (options) => {
          if (!first) {
            const prompt = JSON.stringify(options.prompt);
            expect(prompt).toContain('LOST_PREFIX');
            expect(prompt).toContain('complete replacement final_response');
            expect(prompt).not.toContain('Continue without repeating content');
          }
          return doStream(options);
        };
        return model;
      },
    });
    const store = new MemorySessionStore();
    // Replay a completed file operation; this test exercises terminal recovery.
    const promptId = crypto.randomUUID();
    const at = new Date().toISOString();
    await store.append('terminal-recovery', [
      {
        type: 'message/user',
        eventId: promptId,
        at,
        surfaceOp: 'append',
        content: [{ kind: 'text', text: 'Write an HTML report' }],
      },
      {
        type: 'tool/call',
        eventId: crypto.randomUUID(),
        at,
        callId: 'saved-report',
        name: 'write_file',
        args: { path: value.artifacts[0], content: '<html>Complete</html>' },
      },
      {
        type: 'tool/result',
        eventId: crypto.randomUUID(),
        at,
        callId: 'saved-report',
        isError: false,
        value: { version: 'a'.repeat(64), path: value.artifacts[0] },
      },
    ]);
    const live: string[] = [];
    const sandbox = new FakeSandbox();
    sandbox.files.set(value.artifacts[0]!, '<html>Complete</html>');
    const loop = new CoreAgentLoop({
      llm: gateway,
      model: 'fake/model',
      store,
      tools: new CoreToolRegistry(sandbox),
      workspaceRoot: '/ws',
      wait: async () => undefined,
    });
    expect(
      (
        await loop.run(
          'terminal-recovery',
          'Write an HTML report',
          {
            emit: (event) => {
              if (event.type === 'text-delta') live.push(event.text);
            },
          },
          { promptSeq: 1 },
        )
      ).reason,
    ).toBe('completed');
    expect(live.includes('Summary')).toBe(false);
    const events = await store.load('terminal-recovery');
    expect(events.find((event) => event.type === 'response/candidate')).toMatchObject({
      text: partial,
    });
    if (ending !== 'length') {
      expect(events.find((event) => event.type === 'task/recovery')).toMatchObject({
        kind: 'interrupted',
      });
      expect(events.some((event) => event.type === 'message/assistant' && event.continuation)).toBe(
        false,
      );
    }
    const final = events.filter(
      (event) => event.type === 'message/assistant' && event.phase === 'final',
    );
    expect(final).toHaveLength(1);
    expect(final[0]).toMatchObject({ artifacts: value.artifacts });
    expect(JSON.stringify(final[0])).not.toContain('LOST_PREFIX');
  },
);
