import { expect, it, vi } from 'vitest';
import {
  telegramToolPolicy,
  intersectPermissionPolicies,
  parsePermissionPolicy,
  restrictTools,
  toolPreferencesSchema,
  type ToolPreferences,
} from '@trinity-harness/contracts';
import {
  CoreAgentLoop,
  CoreToolRegistry,
  MemorySessionStore,
  bashTool,
  readFileTool,
  writeFileTool,
} from '../src/index.js';
import { FakeLLM, textChunks, toolCallThenFinish } from '../src/testing/fake-llm.js';
import { FakeSandbox } from '../src/testing/fake-sandbox.js';

it('normalizes opt-outs and preserves stricter session policy', () => {
  expect(
    toolPreferencesSchema.parse({ disabledTools: ['research', 'browser', 'browser'] }),
  ).toEqual({
    disabledTools: ['browser', 'research'],
  });
  const policy = restrictTools(parsePermissionPolicy('read-only'), { disabledTools: ['browser'] });
  expect(policy.tools).toMatchObject({ browser: 'denied', bash: 'denied', write_file: 'ask' });
  expect(toolPreferencesSchema.safeParse({ disabledTools: ['unknown'] }).success).toBe(false);
});

it('explains a Telegram channel denial using unflattened policies', async () => {
  const conversation = parsePermissionPolicy('workspace-write');
  const channel = telegramToolPolicy({ enabledTools: [] });
  const { loop, llm } = (() => {
    const llm = new FakeLLM((request) => {
      expect(request.tools).toEqual([]);
      expect(JSON.stringify(request.messages)).toContain('channel_disabled');
      expect(JSON.stringify(request.messages)).not.toContain('conversation_disabled');
      return textChunks('Saving a file requires Telegram tool permission.');
    });
    const tools = new CoreToolRegistry(new FakeSandbox());
    tools.register(writeFileTool);
    return {
      llm,
      loop: new CoreAgentLoop({
        llm,
        model: 'test',
        store: new MemorySessionStore(),
        tools,
        workspaceRoot: '/ws',
        resolveToolPreferences: async () => ({
          disabledTools: [],
          sessionPolicy: JSON.stringify(intersectPermissionPolicies(conversation, channel, [])),
          capabilityPolicies: { conversation, channel },
        }),
      }),
    };
  })();
  expect((await loop.run('s', 'Save an HTML report', { emit() {} })).reason).toBe('completed');
  llm.assertExhausted();
});

it('omits owner-disabled tools and rejects generated calls to them', async () => {
  const sandbox = new FakeSandbox();
  const exec = vi.spyOn(sandbox, 'exec');
  const tools = new CoreToolRegistry(sandbox);
  tools.register(bashTool);
  tools.register(readFileTool);
  const store = new MemorySessionStore();
  const llm = new FakeLLM(
    (request) => {
      expect(request.tools.map((tool) => tool.name)).toEqual(['read_file']);
      return toolCallThenFinish('blocked', 'bash', { command: 'touch forbidden' });
    },
    () => textChunks('Commands are disabled.'),
  );
  const loop = new CoreAgentLoop({
    llm,
    model: 'test',
    store,
    tools,
    workspaceRoot: '/ws',
    resolveToolPreferences: async () => ({ disabledTools: ['bash'] }),
  });
  expect((await loop.run('s', 'Run a command', { emit() {} })).reason).toBe('completed');
  expect((await store.load('s')).find((e) => e.type === 'tool/result')).toMatchObject({
    isError: true,
  });
  expect(exec).not.toHaveBeenCalled();
});

it('fences a generated write if owner preferences change during model generation', async () => {
  let preferences: ToolPreferences = { disabledTools: [] };
  const sandbox = new FakeSandbox();
  const tools = new CoreToolRegistry(sandbox);
  tools.register(writeFileTool);
  const llm = new FakeLLM(() => {
    preferences = { disabledTools: ['write_file'] };
    return toolCallThenFinish('write', 'write_file', { path: 'file.txt', content: 'changed' });
  });
  const loop = new CoreAgentLoop({
    llm,
    model: 'test',
    store: new MemorySessionStore(),
    tools,
    workspaceRoot: '/ws',
    resolveToolPreferences: async () => preferences,
  });
  expect((await loop.run('s', 'Save file', { emit() {} })).reason).toBe('error');
  expect(sandbox.files.has('file.txt')).toBe(false);
});

it('fails closed when the configured preferences reader fails', async () => {
  const llm = new FakeLLM();
  const reader = vi.fn(async () => {
    throw new Error('preferences unavailable');
  });
  const loop = new CoreAgentLoop({
    llm,
    model: 'test',
    store: new MemorySessionStore(),
    tools: new CoreToolRegistry(new FakeSandbox()),
    workspaceRoot: '/ws',
    resolveToolPreferences: reader,
  });
  await expect(loop.run('s', 'Hello', { emit() {} })).rejects.toThrow('preferences unavailable');
  expect(llm.requests).toHaveLength(0);
});

it('keeps system instructions stable across turns and persists measured request phases', async () => {
  const store = new MemorySessionStore();
  const llm = new FakeLLM(
    () => textChunks('First'),
    () => textChunks('Second'),
  );
  const loop = new CoreAgentLoop({
    llm,
    model: 'test',
    store,
    tools: new CoreToolRegistry(new FakeSandbox()),
    workspaceRoot: '/ws',
  });
  await loop.run('s', 'Hello', { emit() {} });
  await loop.run('s', 'Another question', { emit() {} });
  expect(llm.requests[1]?.system).toBe(llm.requests[0]?.system);
  expect(llm.requests[0]?.system).not.toContain('eventId=');
  const events = await store.load('s');
  const usage = events.findLast((event) => event.type === 'model/usage');
  expect(usage?.type === 'model/usage' && usage.usage.timings).toMatchObject({
    preparationMs: expect.any(Number),
    firstOutputMs: expect.any(Number),
    firstTextMs: expect.any(Number),
    streamMs: expect.any(Number),
  });
});

it('retains delegated denials when the current session permits more tools', async () => {
  const sandbox = new FakeSandbox();
  const exec = vi.spyOn(sandbox, 'exec');
  const tools = new CoreToolRegistry(sandbox);
  tools.register(bashTool);
  const llm = new FakeLLM(
    (request) => {
      expect(request.tools).toHaveLength(0);
      return toolCallThenFinish('escape', 'bash', { command: 'touch forbidden' });
    },
    () => textChunks('Disabled.'),
  );
  const loop = new CoreAgentLoop({
    llm,
    model: 'test',
    tools,
    store: new MemorySessionStore(),
    workspaceRoot: '/ws',
    resolveToolPreferences: async () => ({
      disabledTools: [],
      sessionPolicy: 'danger-full-access',
    }),
  });
  await loop.run(
    's',
    'Run a command',
    { emit() {} },
    { policy: parsePermissionPolicy('read-only') },
  );
  expect(exec).not.toHaveBeenCalled();
});
