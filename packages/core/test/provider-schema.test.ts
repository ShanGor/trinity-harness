import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { browserArgumentsSchema } from '@trinity-harness/contracts';
import { CoreToolRegistry } from '../src/tool-registry.js';
import { providerToolSchema } from '../src/llm/provider-schema.js';
import { FakeSandbox } from '../src/testing/fake-sandbox.js';

const endpoint = 'https://api.kimi.com/coding/v1';

describe('Kimi wire schema adapter', () => {
  it('projects the actual Browser union without changing registry validation or defaults', async () => {
    const registry = new CoreToolRegistry(new FakeSandbox());
    const execute = vi.fn(async (args: unknown) => ({ value: args, isError: false }));
    registry.register({
      name: 'browser',
      description: 'Browser',
      parameters: browserArgumentsSchema,
      execute,
    });
    const original = registry.schemas()[0]!.parameters;
    const before = structuredClone(original);
    const wire = providerToolSchema(original, endpoint);
    const branches = original.oneOf as Record<string, unknown>[];
    expect(wire.type).toBe('object');
    expect(wire.oneOf).toBeUndefined();
    expect(wire.anyOf).toBeUndefined();
    expect(wire.required).toEqual(['operation']);
    const properties = wire.properties as Record<string, unknown>;
    expect(properties.operation).toMatchObject({
      type: 'string',
      enum: browserArgumentsSchema.options.map((option) => option.shape.operation.value),
    });
    expect(properties.url).toMatchObject({ type: 'string' });
    expect(properties.query).toMatchObject({ type: 'string' });
    expect(branches).toHaveLength(browserArgumentsSchema.options.length);
    for (const option of browserArgumentsSchema.options) {
      const operation = option.shape.operation.value;
      expect(branches).toContainEqual(
        expect.objectContaining({
          properties: expect.objectContaining({ operation: { type: 'string', const: operation } }),
          required: expect.arrayContaining(['operation']),
        }),
      );
    }
    expect(original).toEqual(before);
    const ctx = { sessionId: 'schema-test', workspaceRoot: '/ws' };
    for (const args of [{}, { operation: 'navigate' }, { operation: 'invented' }]) {
      expect(await registry.execute({ id: 'bad', name: 'browser', args }, ctx)).toMatchObject({
        isError: true,
      });
    }
    expect(execute).not.toHaveBeenCalled();
    expect(
      await registry.execute(
        { id: 'good', name: 'browser', args: { operation: 'read_page' } },
        ctx,
      ),
    ).toMatchObject({
      isError: false,
      value: { operation: 'read_page', filter: 'interactive' },
    });
  });

  it('visits nested schemas but leaves example/default data untouched', () => {
    const data = { const: 'literal', oneOf: [1, 2] };
    const schema = {
      type: 'object',
      properties: {
        mode: { const: 'fast', default: data, examples: [data] },
        list: { type: 'array', items: { oneOf: [{ const: 'a' }, { const: 'b' }] } },
      },
    };
    expect(providerToolSchema(schema, endpoint)).toEqual({
      type: 'object',
      properties: {
        mode: { enum: ['fast'], default: data, examples: [data] },
        list: { type: 'array', items: { anyOf: [{ enum: ['a'] }, { enum: ['b'] }] } },
      },
    });
  });

  it('exposes fields from all object alternatives without requiring branch-only inputs', () => {
    const schema = {
      type: 'object',
      oneOf: [
        {
          type: 'object',
          properties: { operation: { const: 'read' }, path: { type: 'string' } },
          required: ['operation', 'path'],
        },
        {
          type: 'object',
          properties: { operation: { const: 'count' }, limit: { type: 'integer', default: 10 } },
          required: ['operation'],
        },
      ],
    };
    const projected = providerToolSchema(schema, endpoint);
    expect(projected.required).toEqual(['operation']);
    expect(projected.properties).toMatchObject({
      path: { type: 'string' },
      limit: { type: 'integer', default: 10 },
    });
    expect(projected.anyOf).toBeUndefined();
    expect(schema.oneOf).toHaveLength(2);
    expect(schema).not.toHaveProperty('properties');
  });

  it('keeps original exclusive-union validation authoritative', () => {
    const original = z.xor([z.object({ a: z.string() }), z.object({ b: z.string() })]);
    const wire = providerToolSchema(z.toJSONSchema(original), endpoint);
    expect(wire.anyOf).toHaveLength(2);
    expect(original.safeParse({ a: 'a', b: 'b' }).success).toBe(false);
  });

  it.each([
    undefined,
    'https://api.openai.com/v1',
    'https://api.kimi.com.example/v1',
    'https://gateway.example/v1',
  ])('does not adapt unrelated endpoint %s', (url) => {
    const schema = { oneOf: [{ const: 'a' }, { const: 'b' }] };
    expect(providerToolSchema(schema, url)).toBe(schema);
  });

  it('fails explicitly for combined union operators rather than dropping a constraint', () => {
    expect(() => providerToolSchema({ oneOf: [], anyOf: [] }, endpoint)).toThrow(
      'combines oneOf and anyOf',
    );
  });
});
