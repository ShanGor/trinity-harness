import type { SessionStore, ToolDefinition, ToolResult } from '@trinity-harness/contracts';
import { taskToolInputSchema } from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import {
  taskState,
  taskVerification,
  evidenceRejection,
  evidenceRejectionDetails,
  hasTaskEffects,
} from '../loop/task-verification.js';
import { defineTool } from './define-tool.js';
import { isSensitiveFilePath } from './sensitive-files.js';

export function createTaskTool(store: SessionStore): ToolDefinition {
  return defineTool({
    name: 'task',
    effect: { kind: 'read', scope: 'control', evidence: 'none' },
    concurrency: 'exclusive',
    description:
      'Plan and verify the current task using recorded tool results. Before mutations or unknown-effect calls, commit a minimal plan covering the requested outcome and constraints. Routine reads and direct answers need no checklist. Plan: supply all checks. For requested file deliverables, declare their exact workspace paths in plan artifacts; successful file receipts retain them in the final response automatically. Exclude intermediates and source files. Omitted artifacts retain the prior list; replacing or clearing it requires revisionReason. Optional intent cites original user event IDs and records deliverables, constraints and action purpose. Interpretation and assumptions are revisable judgments. Revisions require revisionReason and must preserve user obligations. Omitted interpretation/assumptions retain prior values; [] clears assumptions. Changed checks, assumptions or intent need fresh evidence; descriptive interpretation changes preserve unchanged checks. Initial plans may use earlier successful reads from this request. Use purpose=method for optional methods that may later be retired with a reason. Checks: command must exactly match the executed shell string, including formatting, redirections and filters. Observation checks need successful observation/publication receipts; operation can require capture_document or export_markdown. Screenshots cannot satisfy capture checks. Use dependency=workspace/browser for current-state checks. Verify: use id=checkId and an exact resultSeq from status/evidence, or its recorded callId. Both selectors must match when supplied. Never guess IDs or use resultSeq=0. Later effects can invalidate checks. Status returns eligible evidence, rejections and commandRepairs. Follow the supplied repair: exact_command_required needs that command unchanged, fresh_evidence_required needs a fresh matching result, verification_required needs verify with the supplied IDs. Inspect prior effects and permissions before rerunning; never repeat mutations to repair bookkeeping. Assess records fulfilled, partial or needs-clarification with remaining requirements/question. It does not verify checks or certify semantic completeness. Candidate reads a rejected response. This tool executes no commands and grants no authority.',
    parameters: taskToolInputSchema,
    execute: async (args, ctx): Promise<ToolResult> => {
      const events = await store.load(ctx.sessionId);
      const prompt = events.findLast((event) => event.type === 'message/user');
      if (!prompt) return { isError: true, value: { message: 'No active task' } };
      const promptId = prompt.eventId;
      const meta = { eventId: newId(), at: new Date().toISOString(), promptId };
      if (args.operation === 'candidate') {
        const candidate = events.findLast(
          (event) => event.type === 'response/candidate' && event.promptId === promptId,
        );
        if (candidate?.type !== 'response/candidate')
          return { isError: true, value: { message: 'No rejected candidate for this request.' } };
        return {
          isError: false,
          value: {
            eventId: candidate.eventId,
            text: candidate.text.slice(args.offset, args.offset + 4000),
            from: Math.min(args.offset, candidate.text.length),
            to: Math.min(args.offset + 4000, candidate.text.length),
            totalCharacters: candidate.text.length,
          },
        };
      }
      if (args.operation === 'plan') {
        const previous = events.findLast(
          (event) => event.type === 'task/plan' && event.promptId === promptId,
        );
        const prior = previous?.type === 'task/plan' ? previous : undefined;
        const start = events.findLast(
          (event) => event.type === 'turn/start' && event.promptId === promptId,
        );
        const evidenceVersion = prior
          ? prior.evidenceVersion
          : start?.type === 'turn/start' && start.executionVersion !== 2
            ? undefined
            : 2;
        const interpretation = args.interpretation ?? prior?.interpretation;
        const assumptions = args.assumptions ?? prior?.assumptions;
        const intent = args.intent ?? prior?.intent;
        const artifacts = args.artifacts ?? prior?.artifacts;
        if (artifacts?.some(isSensitiveFilePath))
          return { isError: true, value: { message: 'Protected paths cannot be deliverables.' } };
        if (
          intent &&
          (intent.sourceEventIds.some(
            (id) =>
              !events.some(
                (event) =>
                  (event.type === 'message/user' ||
                    (event.type === 'steering/accepted' && event.promptId === promptId)) &&
                  event.eventId === id,
              ),
          ) ||
            !intent.sourceEventIds.includes(promptId))
        )
          return {
            isError: true,
            value: {
              message:
                'Intent must reference the current committed user message; additional references must be original user messages from this session.',
            },
          };
        if (
          !args.checks.length &&
          (!prior ||
            !args.revisionReason ||
            prior.checks.some((check) => check.purpose !== 'method') ||
            hasTaskEffects(events, promptId))
        )
          return {
            isError: true,
            value: {
              message:
                'Only an existing method-only checklist can be retired with a reason, and outstanding effects still require verification. Preserve user outcome requirements.',
            },
          };
        const next = {
          checks: args.checks,
          ...(artifacts !== undefined ? { artifacts } : {}),
          ...(intent !== undefined ? { intent } : {}),
          ...(interpretation !== undefined ? { interpretation } : {}),
          ...(assumptions !== undefined ? { assumptions } : {}),
        };
        if (
          prior &&
          (prior.checks.some(
            (check) =>
              !args.checks.some((candidate) => JSON.stringify(candidate) === JSON.stringify(check)),
          ) ||
            (prior.interpretation !== undefined && prior.interpretation !== interpretation) ||
            (prior.assumptions !== undefined &&
              JSON.stringify(prior.assumptions) !== JSON.stringify(assumptions)) ||
            (prior.intent !== undefined &&
              JSON.stringify(prior.intent) !== JSON.stringify(intent)) ||
            (prior.artifacts !== undefined &&
              JSON.stringify(prior.artifacts) !== JSON.stringify(artifacts))) &&
          !args.revisionReason
        )
          return {
            isError: true,
            value: {
              message:
                'Replacing existing checks, interpretation, assumptions or artifact bindings requires revisionReason. Explain the correction and how the original user objective and constraints remain covered; submit the complete revised checks. A revision does not change user requirements or permissions.',
            },
          };
        // Repeated identical plans must not invalidate existing evidence.
        if (
          !prior ||
          events.findLastIndex(
            (event) => event.type === 'steering/applied' && event.promptId === promptId,
          ) > events.indexOf(prior) ||
          JSON.stringify({
            checks: prior.checks,
            ...(prior.artifacts !== undefined ? { artifacts: prior.artifacts } : {}),
            interpretation: prior.interpretation,
            assumptions: prior.assumptions,
            ...(prior.intent !== undefined ? { intent: prior.intent } : {}),
          }) !== JSON.stringify(next)
        )
          await store.append(ctx.sessionId, [
            {
              ...meta,
              type: 'task/plan',
              ...(evidenceVersion === 2 ? { evidenceVersion: 2 as const } : {}),
              ...next,
              ...(args.revisionReason !== undefined ? { revisionReason: args.revisionReason } : {}),
            },
          ]);
      } else if (args.operation === 'verify') {
        const resultIndex =
          args.resultSeq !== undefined
            ? args.resultSeq - 1
            : events.findLastIndex(
                (event) => event.type === 'tool/result' && event.callId === args.callId,
              );
        const selected = events[resultIndex];
        if (
          selected?.type !== 'tool/result' ||
          (args.callId !== undefined && selected.callId !== args.callId) ||
          resultIndex < events.findIndex((event) => event.eventId === promptId)
        )
          return {
            isError: true,
            value: {
              message:
                'Select an exact resultSeq (preferred) or callId from this task’s eligible evidence list; both selectors must agree.',
              ...taskState(events, promptId),
            },
          };
        const callId = selected.callId;
        const candidate = {
          ...meta,
          type: 'task/check' as const,
          id: args.id,
          callId,
          resultSeq: resultIndex + 1,
        };
        const plan = events.findLast(
          (event) => event.type === 'task/plan' && event.promptId === promptId,
        );
        const check =
          plan?.type === 'task/plan' ? plan.checks.find((item) => item.id === args.id) : undefined;
        if (
          !check ||
          taskVerification([...events, candidate], promptId).pending.some((item) =>
            item.startsWith(`${args.id}:`),
          )
        )
          return {
            isError: true,
            value: {
              message: evidenceRejection(events, promptId, args.id, callId),
              rejection: evidenceRejectionDetails(events, promptId, args.id, callId),
              ...taskState(events, promptId),
            },
          };
        await store.append(ctx.sessionId, [
          { ...candidate, ...(plan ? { planId: plan.eventId } : {}) },
        ]);
      } else if (args.operation === 'assess') {
        const plan = events.findLast(
          (event) => event.type === 'task/plan' && event.promptId === promptId,
        );
        await store.append(ctx.sessionId, [
          {
            ...meta,
            type: 'task/outcome',
            outcome: args.outcome,
            unresolved: args.unresolved,
            ...(plan ? { planId: plan.eventId } : {}),
          },
        ]);
      }
      return { isError: false, value: taskState(await store.load(ctx.sessionId), promptId) };
    },
  });
}
