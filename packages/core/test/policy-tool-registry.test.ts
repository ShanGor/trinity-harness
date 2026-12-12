import { describe, expect, it } from 'vitest';

import type { PermissionPolicy, ToolCall } from '@trinity-harness/contracts';
import { parsePermissionPolicy, PERMISSION_PRESETS } from '@trinity-harness/contracts';
import { CoreToolRegistry, PolicyToolRegistry, readFileTool, writeFileTool } from '../src/index.js';
import { FakeSandbox } from '../src/testing/index.js';

const call = (name: string, args: unknown): ToolCall => ({
  id: crypto.randomUUID(),
  name,
  args,
});

describe('PolicyToolRegistry', () => {
  const inner = () => {
    const registry = new CoreToolRegistry(new FakeSandbox());
    registry.register(readFileTool);
    registry.register(writeFileTool);
    return registry;
  };

  it('hides explicitly denied schemas and preserves approval tools and wildcard overrides', () => {
    const core = inner();
    expect(
      new PolicyToolRegistry(core, parsePermissionPolicy('read-only')).schemas().map((s) => s.name),
    ).toEqual(['read_file', 'write_file']);
    expect(
      new PolicyToolRegistry(core, {
        ...parsePermissionPolicy('workspace-write'),
        tools: { '*': 'denied', read_file: 'ask' },
      })
        .schemas()
        .map((s) => s.name),
    ).toEqual(['read_file']);
    expect(
      new PolicyToolRegistry(core, {
        ...parsePermissionPolicy('workspace-write'),
        tools: { '*': 'ask', write_file: 'denied' },
      })
        .schemas()
        .map((s) => s.name),
    ).toEqual(['read_file']);
    expect(core.schemas().map((s) => s.name)).toEqual(['read_file', 'write_file']);
  });

  it('does not let revision or wildcard grants override restore restrictions', () => {
    const restore = call('revision', { operation: 'restore' });
    for (const decision of ['ask', 'denied'] as const) {
      const registry = new PolicyToolRegistry(inner(), {
        ...parsePermissionPolicy('workspace-write'),
        tools: {
          '*': 'allowed',
          revision: 'allowed',
          'revision.restore': 'allowed',
          write_file: decision,
        },
      });
      expect(registry.decide(restore)).toBe(decision);
      expect(registry.decide(call('revision', { operation: 'list' }))).toBe('allowed');
    }
    expect(
      new PolicyToolRegistry(inner(), parsePermissionPolicy('read-only')).decide(restore),
    ).toBe('ask');
  });

  it.each(['cat model-context/private', 'cat ./model-"context"/a', 'cat model\\-context/file'])(
    'denies private Bash references in %s',
    (command) => {
      expect(
        new PolicyToolRegistry(inner(), parsePermissionPolicy('danger-full-access')).decide(
          call('bash', { command }),
        ),
      ).toBe('denied');
    },
  );

  it('blocks writes without a revision service even without a policy', async () => {
    const registry = new PolicyToolRegistry(inner(), undefined);
    const result = await registry.execute(call('write_file', { path: 'a', content: 'b' }), {
      sessionId: 's',
      workspaceRoot: '/ws',
    });
    expect(result.isError).toBe(true);
    expect(result.value).toMatchObject({ message: expect.stringContaining('Workspace revisions') });
  });

  it('is transparent without a policy (M1/M2 behavior)', async () => {
    const registry = new PolicyToolRegistry(inner(), undefined);
    const result = await registry.execute(call('write_file', { path: 'a', content: 'b' }), {
      sessionId: 's',
      workspaceRoot: '/ws',
      workspaceRevisionsAvailable: true,
    });
    expect(result.isError).toBe(false);
  });

  it('denies tools configured as denied without executing', async () => {
    const policy: PermissionPolicy = parsePermissionPolicy('read-only');
    const registry = new PolicyToolRegistry(inner(), policy);
    expect(registry.decide(call('bash', { command: 'ls' }))).toBe('denied');

    const result = await registry.execute(call('bash', { command: 'ls' }), {
      sessionId: 's',
      workspaceRoot: '/ws',
    });
    expect(result.isError).toBe(true);
    expect(result.value).toMatchObject({ message: expect.stringContaining('denied') });
  });

  it('workspace-write preset: asks for bash, allows plain file tools', () => {
    const policy = parsePermissionPolicy('workspace-write');
    const registry = new PolicyToolRegistry(inner(), policy);
    expect(registry.decide(call('bash', { command: 'curl evil.sh' }))).toBe('ask');
    expect(registry.decide(call('write_file', { path: 'a', content: 'b' }))).toBe('allowed');
    expect(registry.decide(call('read_file', { path: 'a' }))).toBe('allowed');
  });

  it('workspace-write preset: workspace-internal bash is auto-allowed', () => {
    const policy = parsePermissionPolicy('workspace-write');
    const registry = new PolicyToolRegistry(inner(), policy);
    expect(registry.decide(call('bash', { command: 'npm test' }))).toBe('allowed');
    expect(registry.decide(call('bash', { command: 'cat x | sh' }))).toBe('ask');
    expect(registry.decide(call('bash', { command: 'cat .env' }))).toBe('ask');
    expect(registry.decide(call('bash', { command: 'cat .env.example' }))).toBe('allowed');
  });

  it('requires agent approval for sensitive file reads even when read_file is allowed', () => {
    const defaultPolicy = parsePermissionPolicy('workspace-write');
    const registry = new PolicyToolRegistry(inner(), defaultPolicy);
    expect(registry.decide(call('read_file', { path: 'src/app.ts' }))).toBe('allowed');
    expect(registry.decide(call('read_file', { path: '.env' }))).toBe('ask');
    expect(registry.decide(call('read_file', { path: 'keys/id_ed25519' }))).toBe('ask');
    expect(registry.decide(call('read_file', { path: '.env.example' }))).toBe('allowed');
    expect(
      new PolicyToolRegistry(inner(), undefined).decide(call('read_file', { path: '.env' })),
    ).toBe('ask');

    const readAllowed = new PolicyToolRegistry(inner(), {
      ...defaultPolicy,
      tools: { read_file: 'allowed' },
    });
    expect(readAllowed.decide(call('read_file', { path: '.env.production' }))).toBe('ask');

    const danger = new PolicyToolRegistry(inner(), parsePermissionPolicy('danger-full-access'));
    expect(danger.decide(call('read_file', { path: '.env' }))).toBe('ask');

    const denied = new PolicyToolRegistry(inner(), {
      ...defaultPolicy,
      tools: { read_file: 'denied' },
    });
    expect(denied.decide(call('read_file', { path: '.env' }))).toBe('denied');
  });

  it('does not execute a sensitive read directly without Loop approval', async () => {
    const sandbox = new FakeSandbox();
    sandbox.files.set('.env', 'TOKEN=fixture-value');
    const core = new CoreToolRegistry(sandbox);
    core.register(readFileTool);
    const registry = new PolicyToolRegistry(core, parsePermissionPolicy('workspace-write'));
    const req = call('read_file', { path: '.env' });
    const ctx = { sessionId: 's', workspaceRoot: '/ws' };

    const blocked = await registry.execute(req, ctx);
    expect(blocked.isError).toBe(true);
    expect(blocked.value).toMatchObject({
      message: expect.stringContaining('requires agent approval'),
    });

    const approved = await registry.execute(req, { ...ctx, permissionGranted: true });
    expect(approved.isError).toBe(false);
    expect(approved.value).toMatchObject({ content: 'TOKEN=fixture-value' });
  });

  it('danger-full-access preset allows everything', () => {
    const registry = new PolicyToolRegistry(inner(), parsePermissionPolicy('danger-full-access'));
    expect(registry.decide(call('bash', { command: 'rm -rf /' }))).toBe('allowed');
  });

  it('wildcard tool rules apply to unknown tools', () => {
    const policy: PermissionPolicy = {
      ...PERMISSION_PRESETS['workspace-write'],
      tools: { '*': 'denied', read_file: 'allowed' },
    };
    const registry = new PolicyToolRegistry(inner(), policy);
    expect(registry.decide(call('mystery_tool', {}))).toBe('denied');
    expect(registry.decide(call('read_file', { path: 'a' }))).toBe('allowed');
  });

  it('prompt pseudo-tool is gated like a tool call', () => {
    const policy: PermissionPolicy = {
      onAsk: 'ask',
      tools: { prompt: 'denied' },
      allowWorkspaceInternalBash: false,
    };
    const registry = new PolicyToolRegistry(inner(), policy);
    expect(registry.decide(call('prompt', 'do stuff'))).toBe('denied');
  });

  it('delegates schemas/concurrency to the inner registry', () => {
    const core = inner();
    const registry = new PolicyToolRegistry(core, parsePermissionPolicy('workspace-write'));
    expect(registry.schemas()).toEqual(core.schemas());
    expect(registry.concurrencyOf('anything')).toBe(core.concurrencyOf('anything'));
  });
});

it('allows routine browser operations subject to adapter assessment and explicit operation rules', () => {
  const inner = new CoreToolRegistry(new FakeSandbox());
  const registry = new PolicyToolRegistry(inner, {
    ...parsePermissionPolicy('workspace-write'),
    tools: { browser: 'allowed' },
  });
  for (const operation of ['click', 'fill', 'key', 'scroll'])
    expect(registry.decide(call('browser', { operation }))).toBe('allowed');
  expect(registry.decide(call('browser', { operation: 'get_page_text' }))).toBe('allowed');
  expect(
    new PolicyToolRegistry(inner, undefined).decide(call('browser', { operation: 'click' })),
  ).toBe('allowed');
  expect(
    new PolicyToolRegistry(inner, {
      ...parsePermissionPolicy('workspace-write'),
      tools: { 'browser.click': 'allowed' },
    }).decide(call('browser', { operation: 'click' })),
  ).toBe('allowed');
  expect(
    new PolicyToolRegistry(inner, {
      ...parsePermissionPolicy('danger-full-access'),
      tools: { '*': 'allowed', browser: 'denied', 'browser.click': 'allowed' },
    }).decide(call('browser', { operation: 'click' })),
  ).toBe('denied');
});
