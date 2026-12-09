import { z } from 'zod';
import type {
  CompanionCapabilities,
  CompanionMemoryStore,
  CompanionPort,
  SessionMetaStore,
  SessionStore,
  ToolRegistry,
  ToolSchema,
  ToolDefinition,
  ToolCall,
  ToolContextInput,
  ToolResult,
  ToolPreparation,
  ToolAssessment,
  ToolEffect,
  SandboxPort,
} from '@trinity-harness/contracts';
import { companionScope, removedPromptIds } from '@trinity-harness/contracts';

/** Denied port only; it never allocates a Sandbox, guest, folder or process. */
const unavailable = (): never => {
  throw new Error('This profile has no workspace or sandbox');
};
export const noWorkspaceSandbox: SandboxPort = {
  exec: async () => unavailable(),
  readFile: async () => unavailable(),
  writeFile: async () => unavailable(),
  editFile: async () => unavailable(),
  glob: async () => unavailable(),
  openProcess: () => unavailable(),
};

/** Runtime projection guards schemas, preflight and dispatch, including replayed tool calls. */
export class ProfileToolRegistry implements ToolRegistry {
  constructor(
    private readonly inner: ToolRegistry,
    private readonly store: SessionStore,
    private readonly capabilities: CompanionCapabilities,
  ) {}
  register(): Disposable {
    throw new Error('Profile tools are immutable');
  }
  schemas(): ToolSchema[] {
    return this.inner
      .schemas()
      .filter((tool) => this.capabilities.tools.includes(tool.name))
      .map((tool) => {
        if (tool.name !== 'browser') return tool;
        const schema = structuredClone(tool.parameters);
        for (const key of ['oneOf', 'anyOf']) {
          const alternatives = schema[key];
          if (!Array.isArray(alternatives)) continue;
          schema[key] = alternatives.filter((branch: Record<string, unknown>) => {
            const properties = branch.properties as
              Record<string, { const?: string; enum?: string[] }> | undefined;
            const operation = properties?.operation;
            return (
              operation &&
              (operation.const
                ? this.capabilities.browserOperations.includes(operation.const)
                : operation.enum?.every((value) =>
                    this.capabilities.browserOperations.includes(value),
                  ))
            );
          });
        }
        return { ...tool, parameters: schema };
      });
  }
  concurrencyOf(): 'exclusive' {
    return 'exclusive';
  }
  effectOf(call: ToolCall): ToolEffect {
    return this.inner.effectOf?.(call) ?? { kind: 'read', scope: 'reference', evidence: 'none' };
  }
  private async denied(call: ToolCall, ctx: ToolContextInput): Promise<string | undefined> {
    if (!this.capabilities.tools.includes(call.name)) return 'COMPANION_CAPABILITY_DENIED';
    const events = await this.store.load(ctx.sessionId);
    const start = events.findIndex(
      (event) => event.type === 'message/user' && event.eventId === ctx.userPromptId,
    );
    if (start < 0) return 'COMPANION_PROMPT_UNAVAILABLE';
    if (call.name === 'read_blob') {
      const uri = (call.args as { uri?: unknown } | null)?.uri;
      const removed = removedPromptIds(events);
      if (
        !events.some(
          (event) =>
            event.type === 'message/user' &&
            !removed.has(event.eventId) &&
            event.content.some(
              (block) => (block.kind === 'file' || block.kind === 'image') && block.uri === uri,
            ),
        )
      )
        return 'COMPANION_ATTACHMENT_DENIED';
    }
    if (call.name !== 'browser') return;
    const operation = (call.args as { operation?: unknown } | null)?.operation;
    if (typeof operation !== 'string' || !this.capabilities.browserOperations.includes(operation))
      return 'COMPANION_CAPABILITY_DENIED';
    const maximum =
      operation === 'web_search'
        ? this.capabilities.search
        : operation === 'web_fetch'
          ? this.capabilities.fetch
          : undefined;
    if (maximum === undefined) return;
    const earlier = events.slice(start + 1);
    const current = earlier.findIndex(
      (event) => event.type === 'tool/call' && event.callId === call.id,
    );
    const count = (current < 0 ? earlier : earlier.slice(0, current)).filter(
      (event) =>
        event.type === 'tool/call' &&
        event.name === 'browser' &&
        (event.args as { operation?: unknown } | null)?.operation === operation,
    ).length;
    if (count >= maximum) return 'COMPANION_SEARCH_LIMIT';
  }
  async prepare(call: ToolCall, ctx: ToolContextInput): Promise<ToolPreparation> {
    const denied = await this.denied(call, ctx);
    if (denied)
      return {
        effect: { kind: 'read', scope: 'reference', evidence: 'none' },
        webResearch: {
          result: {
            isError: true,
            value: {
              code: denied,
              message: 'This operation is unavailable in this companion turn. No request was sent.',
            },
          },
        },
      };
    return (await this.inner.prepare?.(call, ctx)) ?? { effect: this.effectOf(call) };
  }
  async assess(call: ToolCall, ctx: ToolContextInput): Promise<ToolAssessment> {
    const denied = await this.denied(call, ctx);
    return denied
      ? { decision: 'unavailable', summary: denied }
      : ((await this.inner.assess?.(call, ctx)) ?? { decision: 'allowed', summary: '' });
  }
  async execute(call: ToolCall, ctx: ToolContextInput): Promise<ToolResult> {
    const denied = await this.denied(call, ctx);
    return denied
      ? {
          isError: true,
          value: {
            code: denied,
            message: 'No further search or unsupported operation can run in this companion turn.',
          },
        }
      : this.inner.execute(call, ctx);
  }
}

export function createCompanionRecallTool(deps: {
  companion: CompanionPort;
  memory: CompanionMemoryStore;
  metas: SessionMetaStore;
}): ToolDefinition {
  return {
    name: 'recall',
    description: 'Recall bounded memories from this companion space only.',
    parameters: z.object({ query: z.string().max(200).optional() }).strict(),
    effect: { kind: 'read', scope: 'reference', evidence: 'immutable-observation' },
    async execute(args, ctx): Promise<ToolResult> {
      const meta = await deps.metas.get(ctx.sessionId);
      if (
        !meta ||
        meta.closedAt ||
        meta.userId !== ctx.authenticatedActor ||
        (ctx.tenantId !== undefined && meta.tenantId !== ctx.tenantId)
      )
        return { isError: true, value: { code: 'COMPANION_SCOPE_UNAVAILABLE' } };
      const scope = companionScope(meta);
      const snapshot = await deps.memory.snapshot(scope);
      const episodes = await deps.memory.episodes(scope, (args as { query?: string }).query);
      return {
        isError: false,
        value: {
          policyRevision: snapshot.revision,
          episodes,
          memories: snapshot.items.filter((item) => item.status === 'active').slice(0, 50),
        },
      };
    },
  };
}
