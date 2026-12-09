import { createHash } from 'node:crypto';
import { workspaceArtifactsSchema } from '@trinity-harness/contracts';
import { isSensitiveFilePath } from './tools/sensitive-files.js';
import type {
  Disposable,
  SandboxPort,
  ToolCall,
  ToolContextInput,
  ToolDefinition,
  ToolRegistry,
  ToolResult,
  ToolSchema,
  ToolEffect,
  ToolAssessment,
  ToolPreparation,
} from '@trinity-harness/contracts';
import { z } from 'zod';
import {
  browserErrorSchema,
  toolEffectSchema,
  toolAssessmentSchema,
} from '@trinity-harness/contracts';

const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * Default in-process ToolRegistry: zod-validated dispatch, sandbox injection,
 * timeout enforcement and error convergence (failures become isError results,
 * never unhandled throws — AGENTS.md §4.1).
 */
export class CoreToolRegistry implements ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  private readonly parameterSchemas = new WeakMap<
    ToolDefinition['parameters'],
    Record<string, unknown>
  >();

  constructor(private readonly sandbox: SandboxPort) {}

  async bindArtifacts(
    requested: readonly string[],
    ctx: ToolContextInput,
  ): Promise<{ path: string; version: string }[]> {
    const paths = workspaceArtifactsSchema.parse(requested);
    if (paths.some(isSensitiveFilePath)) throw new Error('Protected workspace document');
    const signal = AbortSignal.any([
      AbortSignal.timeout(120_000),
      ...(ctx.signal ? [ctx.signal] : []),
    ]);
    const sandbox = this.sandbox.withSignal?.(signal) ?? this.sandbox;
    const bindings: { path: string; version: string }[] = [];
    for (const path of paths) {
      signal.throwIfAborted();
      const file = sandbox.workspaceDocument
        ? await sandbox.workspaceDocument({ operation: 'read', path }, signal)
        : undefined;
      let bytes: Buffer;
      if (file) {
        if (file.base64 !== undefined) bytes = Buffer.from(file.base64, 'base64');
        else if (file.text !== undefined) bytes = Buffer.from(file.text, 'utf8');
        else throw new Error('Workspace document unavailable');
      } else {
        const read = await sandbox.readFile(path, { maxBytes: 1024 * 1024, signal });
        if (read.truncated) throw new Error('Complete workspace document unavailable');
        bytes = Buffer.from(read.content, 'utf8');
      }
      if (bytes.length > 5 * 1024 * 1024) throw new Error('Workspace document too large');
      bindings.push({ path, version: createHash('sha256').update(bytes).digest('hex') });
    }
    await ctx.contextGuard?.();
    signal.throwIfAborted();
    return bindings;
  }

  register(def: ToolDefinition): Disposable {
    this.tools.set(def.name, def);
    const handle: Disposable = {
      dispose: () => {
        if (this.tools.get(def.name) === def) {
          this.tools.delete(def.name);
        }
      },
      [Symbol.dispose]() {
        this.dispose();
      },
    };
    return handle;
  }

  schemas(): ToolSchema[] {
    return [...this.tools.values()].map((def) => {
      let parameters = this.parameterSchemas.get(def.parameters);
      if (!parameters) {
        const generated = z.toJSONSchema(def.parameters, { io: 'input' });
        const branches = generated.oneOf ?? generated.anyOf;
        // Object unions already require object inputs. Some compatible providers
        // additionally require that type at the root; retain every branch constraint.
        if (
          generated.type === undefined &&
          branches?.length &&
          branches.every((branch) => branch.type === 'object')
        )
          generated.type = 'object';
        parameters = generated as Record<string, unknown>;
        this.parameterSchemas.set(def.parameters, parameters);
      }
      return {
        name: def.name,
        description: def.description,
        parameters: structuredClone(parameters),
      };
    });
  }

  concurrencyOf(name: string): 'parallel' | 'exclusive' {
    return this.tools.get(name)?.concurrency ?? 'parallel';
  }

  effectOf(call: ToolCall): ToolEffect {
    const def = this.tools.get(call.name);
    const args = def?.parameters.safeParse(call.args);
    if (!def || !args?.success) return { kind: 'read', scope: 'control', evidence: 'none' };
    if (!def.effect && !def.effectFor) return { kind: 'unknown', scope: 'unknown' };
    const classified = def.effectFor ? def.effectFor(args.data) : def.effect;
    const parsed = toolEffectSchema.safeParse(classified);
    return parsed.success ? parsed.data : { kind: 'unknown', scope: 'unknown' };
  }

  async prepare(call: ToolCall, ctx: ToolContextInput): Promise<ToolPreparation> {
    const def = this.tools.get(call.name);
    const parsed = def?.parameters.safeParse(call.args);
    if (!def || !parsed?.success) return { effect: this.effectOf(call) };
    if (!def.prepare) return { effect: this.effectOf(call) };
    const signal = AbortSignal.any([
      AbortSignal.timeout(30_000),
      ...(ctx.signal ? [ctx.signal] : []),
    ]);
    return def.prepare(parsed.data, {
      ...ctx,
      callId: call.id,
      signal,
      sandbox: this.sandbox.withSignal?.(signal) ?? this.sandbox,
    });
  }

  async deferredEvidence(call: ToolCall, ctx: ToolContextInput): Promise<string | null> {
    const def = this.tools.get(call.name);
    const parsed = def?.parameters.safeParse(call.args);
    if (!def?.deferredEvidence || !parsed?.success) return null;
    const signal = AbortSignal.any([
      AbortSignal.timeout(5000),
      ...(ctx.signal ? [ctx.signal] : []),
    ]);
    return def.deferredEvidence(parsed.data, {
      ...ctx,
      callId: call.id,
      signal,
      sandbox: this.sandbox.withSignal?.(signal) ?? this.sandbox,
    });
  }

  async assess(call: ToolCall, ctx: ToolContextInput): Promise<ToolAssessment> {
    const def = this.tools.get(call.name);
    const parsed = def?.parameters.safeParse(call.args);
    if (!def || !parsed?.success)
      return {
        decision: 'unavailable',
        summary:
          call.name === 'browser' || !parsed
            ? 'Invalid or disabled tool arguments. Check the advertised schema; nothing was executed.'
            : `Invalid tool arguments: ${(parsed.error?.issues ?? [])
                .slice(0, 4)
                .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
                .join('; ')}`.slice(0, 2000),
      };
    if (!def.assess) return { decision: 'allowed', summary: '' };
    const signal = AbortSignal.any([
      AbortSignal.timeout(30_000),
      ...(ctx.signal ? [ctx.signal] : []),
    ]);
    try {
      return toolAssessmentSchema.parse(
        await def.assess(parsed.data, {
          ...ctx,
          callId: call.id,
          signal,
          sandbox: this.sandbox.withSignal?.(signal) ?? this.sandbox,
        }),
      );
    } catch {
      return {
        decision: 'unavailable',
        summary:
          'Could not establish the action target or consequence. Nothing was executed. Inspect the target before proceeding.',
      };
    }
  }

  async execute(call: ToolCall, ctx: ToolContextInput): Promise<ToolResult> {
    const def = this.tools.get(call.name);
    if (!def) {
      return { value: { message: `unknown tool: ${call.name}` }, isError: true };
    }
    const parsed = def.parameters.safeParse(call.args);
    if (!parsed.success) {
      if (call.name === 'browser')
        return {
          isError: true,
          value: browserErrorSchema.parse({
            kind: 'browser-error-v1',
            code: 'INVALID_ARGUMENTS',
            operation: 'browser',
            effect: 'none',
            // Fixed field names and schema codes only: Zod messages may echo
            // supplied URLs, enum values or other private arguments.
            message: `Invalid or disabled browser operation arguments. Check the tool schema: ${[
              ...new Set(
                parsed.error.issues.slice(0, 4).map((issue) => {
                  if (
                    issue.code === 'unrecognized_keys' &&
                    (call.args as { operation?: unknown } | null)?.operation === 'read_page' &&
                    issue.keys.some((key) => key === 'snapshotId' || key === 'ref')
                  )
                    return 'scope/custom';
                  const field = issue.path[0];
                  const known =
                    typeof field === 'string' &&
                    [
                      'operation',
                      'url',
                      'query',
                      'readiness',
                      'scope',
                      'snapshotId',
                      'ref',
                      'point',
                      'text',
                      'direction',
                      'pixels',
                      'key',
                      'filter',
                      'mode',
                      'observationId',
                      'blockIds',
                      'sectionId',
                      'cursor',
                      'crop',
                    ].includes(field);
                  return `${known ? field : 'arguments'}/${issue.code}`;
                }),
              ),
            ].join(
              ', ',
            )}. Nothing was executed. Correct the arguments; this is not a browser outage.`,
          }),
        };
      return {
        value: {
          message: `invalid arguments for ${call.name}`,
          issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        },
        isError: true,
      };
    }
    const signal =
      def.timeoutMs === null
        ? ctx.signal
        : AbortSignal.any([
            AbortSignal.timeout(def.timeoutMs ?? DEFAULT_TIMEOUT_MS),
            ...(ctx.signal ? [ctx.signal] : []),
          ]);
    try {
      return await def.execute(parsed.data, {
        ...ctx,
        callId: call.id,
        sandbox: this.sandbox.withSignal?.(signal) ?? this.sandbox,
        signal,
      });
    } catch (err) {
      if (call.name === 'browser')
        return {
          isError: true,
          value: browserErrorSchema.parse({
            kind: 'browser-error-v1',
            code: signal?.aborted ? 'CANCELLED' : 'DRIVER_FAILED',
            operation: 'browser',
            effect: 'unknown',
            message: 'Browser execution failed. Reobserve before retrying effects.',
          }),
        };
      return {
        value: {
          message: err instanceof Error ? err.message : String(err),
        },
        isError: true,
      };
    }
  }
}
