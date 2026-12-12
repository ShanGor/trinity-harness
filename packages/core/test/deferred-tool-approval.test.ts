import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  parsePermissionPolicy,
  taskBudgetSchema,
  type DeferredToolApprovalPort,
  type DeferredToolState,
  type DeferredToolTicket,
} from '@trinity-harness/contracts';
import {
  CoreAgentLoop,
  CoreToolRegistry,
  EventTaskExecution,
  MemorySessionStore,
  writeFileTool,
} from '../src/index.js';
import { FakeLLM, FakeSandbox, textChunks, toolCallThenFinish } from '../src/testing/index.js';

describe('deferred tool loop', () => {
  it.each(['unchanged', 'changed', 'interrupted'] as const)(
    'recovers a deferred file write with %s evidence or dispatch',
    async (mode) => {
      const sessionId = randomUUID();
      const actor = randomUUID();
      const tenantId = randomUUID();
      const now = new Date().toISOString();
      const store = new MemorySessionStore();
      const sandbox = new FakeSandbox();
      sandbox.files.set('report.txt', 'original');
      const write = vi.spyOn(sandbox, 'writeFile');
      const tools = new CoreToolRegistry(sandbox);
      tools.register(writeFileTool);
      let pending: DeferredToolTicket | undefined;
      let state: DeferredToolState = 'pending';
      const port: DeferredToolApprovalPort = {
        suspend: async (ticket) => {
          pending = ticket;
          return true;
        },
        current: async () => (pending ? { ticket: pending, state } : null),
        claim: async () => {
          if (state !== 'allowed') return false;
          state = 'dispatching';
          return true;
        },
        finish: async () => {
          pending = undefined;
        },
      };
      await store.append(sessionId, [
        {
          type: 'session/created',
          eventId: randomUUID(),
          at: now,
          workspaceUri: '/ws',
          kind: 'work',
          sessionRole: 'task',
        },
      ]);
      const policy = {
        ...parsePermissionPolicy('workspace-write'),
        tools: { write_file: 'ask' as const },
      };
      const options = {
        model: 'fake/model',
        store,
        tools,
        workspaceRoot: '/ws',
        workspaceFinalization: async () => undefined,
        deferredTools: port,
      };
      const run = (llm: FakeLLM, promptSeq?: number) =>
        new CoreAgentLoop({
          ...options,
          llm,
          execution: new EventTaskExecution(store, taskBudgetSchema.parse({ maxToolCalls: 1 })),
        }).run(
          sessionId,
          'Prepare the report',
          { emit: () => undefined },
          { actor, tenantId, policy, promptSeq },
        );
      const paused = await run(
        new FakeLLM(() =>
          toolCallThenFinish('write-1', 'write_file', { path: 'report.txt', content: 'approved' }),
        ),
      );
      expect(paused.waitingForApproval).toBe(true);
      expect(write).not.toHaveBeenCalled();
      expect((await store.load(sessionId)).some((event) => event.type === 'turn/end')).toBe(false);
      const { promptSeq } = pending!;
      if (mode === 'changed') sandbox.files.set('report.txt', 'updated');
      state = mode === 'interrupted' ? 'dispatching' : 'allowed';
      const resumed = await run(
        new FakeLLM(() => textChunks('The request was handled.')),
        promptSeq,
      );
      expect(write).toHaveBeenCalledTimes(mode === 'unchanged' ? 1 : 0);
      const entries = await store.load(sessionId);
      expect(entries.filter((event) => event.type === 'tool/call')).toHaveLength(1);
      expect(entries.filter((event) => event.type === 'tool/result')).toHaveLength(1);
      expect(entries.filter((event) => event.type === 'task/tool_reservation')).toHaveLength(1);
      if (mode === 'interrupted') expect(resumed.reason).toBe('error');
    },
  );
});
