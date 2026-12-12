import { z } from 'zod';
import type { ModelUsage } from './usage.js';
import type { TaskBudgetScope } from './task.js';
import type { PrivateChannel } from './channel-messages.js';
import type { MemoryFact } from './memory-evolution.js';

import type { PermissionPolicy } from './approval.js';
import type { SandboxPort } from './sandbox.js';
import type { ToolSchema } from './llm.js';
import type { ToolEffect } from './execution-context.js';
import type { WebResearchRoute, WebResearchUsage } from './web-research.js';

/**
 * Tool contracts (docs/design.md §5.2, §8): value/render separation —
 * execute() returns a normalized JSON value; rendering for the model is a
 * separate concern handled by the Loop.
 */
export interface ToolCall {
  id: string;
  name: string;
  args: unknown;
}

export interface ToolResult<V = unknown> {
  value: V;
  isError: boolean;
}

export interface ToolPreparation {
  effect: ToolEffect;
  privateMessageDestination?: string;
  privateMessageChannel?: PrivateChannel;
  privateMessageAcceptsArtifacts?: boolean;
  privateMessageDocument?: { filename: string; sha256: string };
  /** Secret-free prepared route and its initial budget reservation, committed with tool/call. */
  webResearch?: {
    route?: WebResearchRoute;
    reservation?: WebResearchUsage;
    result?: ToolResult;
  };
}

export interface ToolContext {
  /** Owning personal loop only; never inherited by delegated children. */
  personalCalendarAllowed?: boolean;
  /** Server-owned delegation fence; children cannot create paid retrieval attempts. */
  paidWebRetrievalAllowed?: boolean;
  /** Loop-prepared immutable route; never supplied by model arguments. */
  preparation?: ToolPreparation;
  /** Authenticated originating account, inherited by children; never model input. */
  authenticatedActor?: string | undefined;
  /** Current committed user message's text, supplied by the Loop, never tool arguments. */
  userRequest?: string | undefined;
  /** Current committed prompt event; set by the owning Loop, not model arguments. */
  userPromptId?: string | undefined;
  taskBudget?: TaskBudgetScope | undefined;
  /** Authenticated parent policy snapshot for delegation; never supplied by model arguments. */
  permissionPolicy?: PermissionPolicy | undefined;
  /** Inherited recall-policy fence; not supplied by model arguments. */
  contextGuard?: (() => Promise<void>) | undefined;
  /** Owning-loop acknowledgement of a committed Persona/archival write. Not inherited by children. */
  personalMemoryChanged?:
    | ((
        beforePolicyRevision: number,
        policyRevision: number,
        archival?: { before: number; after: number; facts: MemoryFact[] },
      ) => void)
    | undefined;
  tenantId?: string | undefined;
  recordUsage?: ((usage: ModelUsage) => Promise<void>) | undefined;
  /** Runtime-generated execution status; persisted as progress, never as evidence. */
  reportProgress?: ((message: string) => Promise<void>) | undefined;
  sessionId: string;
  /** Server-verified complete revision lifecycle; required before relaxed workspace mutations. */
  workspaceRevisionsAvailable?: boolean | undefined;
  /** Server-assigned originating call; never taken from model arguments. */
  callId?: string;
  /** Set by the Loop only after per-call policy/approval succeeds. */
  permissionGranted?: boolean;
  workspaceRoot: string;
  signal?: AbortSignal | undefined;
  /**
   * Injected by the ToolRegistry at execute time: the sandbox is the only
   * allowed path for process/FS effects (docs/design.md §12.3).
   */
  sandbox: SandboxPort;
}

/** Adapter-owned preflight; it must not perform the requested effect. */
export const toolAssessmentSchema = z.object({
  decision: z.enum(['allowed', 'ask', 'unavailable']),
  deferredApproval: z.literal(true).optional(),
  summary: z.string().max(2000),
  /** Exact bounded authorization established from the committed request, never model args. */
  authorized: z.boolean().optional(),
});
export type ToolAssessment = z.infer<typeof toolAssessmentSchema>;

export interface ToolDefinition<A = unknown, V = unknown> {
  /** Async pre-call route/effect admission. It must not dispatch the requested effect. */
  prepare?(args: A, ctx: ToolContext): Promise<ToolPreparation>;
  deferredEvidence?(args: A, ctx: ToolContext): Promise<string | null>;
  assess?(args: A, ctx: ToolContext): Promise<ToolAssessment>;
  /** Adapter-owned effect classification; model arguments never supply this metadata. */
  effect?: ToolEffect;
  effectFor?(args: A): ToolEffect;
  name: string;
  description: string;
  /** Argument validator; the registry parses/validates before execute(). */
  parameters: z.ZodType<A>;
  execute(args: A, ctx: ToolContext): Promise<ToolResult<V>>;
  concurrency?: 'parallel' | 'exclusive';
  /** null inherits cancellation/task deadlines without adding a tool deadline. */
  timeoutMs?: number | null;
}

/**
 * What callers (the Loop) provide. The registry adds `sandbox` before
 * invoking the tool.
 */
export type ToolContextInput = Omit<ToolContext, 'sandbox'>;

export interface ToolRegistry {
  /** Runtime-only publication validation after successful file receipts; never a model tool. */
  bindArtifacts?(
    paths: readonly string[],
    ctx: ToolContextInput,
  ): Promise<{ path: string; version: string }[]>;
  prepare?(call: ToolCall, ctx: ToolContextInput): Promise<ToolPreparation>;
  deferredEvidence?(call: ToolCall, ctx: ToolContextInput): Promise<string | null>;
  assess?(call: ToolCall, ctx: ToolContextInput): Promise<ToolAssessment>;
  effectOf?(call: ToolCall): ToolEffect;
  /** Registers a tool; returns a handle that unregisters on dispose. */
  register(def: ToolDefinition): Disposable;
  /** Zod-validated dispatch; bad args / unknown tools become isError results. */
  execute(call: ToolCall, ctx: ToolContextInput): Promise<ToolResult>;
  schemas(): ToolSchema[];
  /**
   * Concurrency class of a tool (design.md §6.3); 'exclusive' tools never run
   * concurrently with anything. Unknown tools are 'parallel' (they will fail
   * at execute() with an isError result anyway).
   */
  concurrencyOf(name: string): 'parallel' | 'exclusive';
}
