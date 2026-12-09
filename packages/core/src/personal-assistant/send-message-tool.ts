import {
  sendMessageParametersSchema,
  isPrivateMessageTimeAllowed,
  privateMessageApprovalSummary,
  type PrivateMessageOutbox,
  type PrivateMessageSource,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
} from '@trinity-harness/contracts';
import { defineTool } from '../tools/define-tool.js';
import { isSensitiveFilePath } from '../tools/sensitive-files.js';

function sourceOf(ctx: ToolContext): PrivateMessageSource | undefined {
  if (
    !ctx.personalCalendarAllowed ||
    !ctx.tenantId ||
    !ctx.authenticatedActor ||
    !ctx.userPromptId ||
    !ctx.callId
  )
    return;
  return {
    sessionId: ctx.sessionId,
    tenantId: ctx.tenantId,
    userId: ctx.authenticatedActor,
    promptId: ctx.userPromptId,
    callId: ctx.callId,
  };
}

export function createSendMessageTool(outbox: PrivateMessageOutbox): ToolDefinition {
  const effect = { kind: 'mutation', scope: 'control', evidence: 'none' } as const;
  return defineTool({
    name: 'send_message',
    description:
      'On the owner’s request, queue a private message for approval to their configured destination. Use optional artifacts for workspace-relative file paths, including files listed in final_response.artifacts. Delivery uses the latest files at those paths. Use responsePromptId to forward a legacy inline report. Use sendAt for an agreed UTC time within 23 hours, or deferApproval when asked. Queued means saved for delivery.',
    parameters: sendMessageParametersSchema,
    effect,
    prepare: async (message, ctx) => {
      const source = sourceOf(ctx);
      const destination = source ? await outbox.destination(source) : undefined;
      const document =
        source && message.responsePromptId
          ? await outbox.responseDocument?.(source, message.responsePromptId)
          : undefined;
      return destination
        ? {
            effect,
            ...(document ? { privateMessageDocument: document } : {}),
            privateMessageDestination: destination.destination,
            privateMessageChannel: destination.channel,
            privateMessageAcceptsArtifacts: destination.acceptsArtifacts === true,
          }
        : { effect };
    },
    concurrency: 'exclusive',
    assess: async (message, ctx) => {
      if (!isPrivateMessageTimeAllowed(message.sendAt, new Date())) {
        return {
          decision: 'unavailable',
          summary: 'Choose a future follow-up time within 23 hours.',
        };
      }
      const channel = ctx.preparation?.privateMessageChannel;
      if (!ctx.preparation?.privateMessageDestination || !channel) {
        return {
          decision: 'unavailable',
          summary:
            'Choose a default private message channel in Calendar preferences, or enable agent messages on one private channel.',
        };
      }
      if (
        message.responsePromptId &&
        (!ctx.preparation.privateMessageDocument || !ctx.preparation.privateMessageAcceptsArtifacts)
      )
        return {
          decision: 'unavailable',
          summary:
            'The selected completed report is removed, unavailable, or unsupported by this destination.',
        };
      if (
        message.artifacts?.length &&
        (!ctx.preparation.privateMessageAcceptsArtifacts ||
          message.artifacts.some(isSensitiveFilePath))
      ) {
        return {
          decision: 'unavailable',
          summary: 'This destination or file list does not support attachments.',
        };
      }
      return {
        decision: 'ask',
        deferredApproval: message.deferApproval,
        summary:
          privateMessageApprovalSummary(message, channel) +
          (ctx.preparation.privateMessageDocument
            ? `\nDocument: ${ctx.preparation.privateMessageDocument.filename}\nSource SHA-256: ${ctx.preparation.privateMessageDocument.sha256}`
            : ''),
      };
    },
    execute: async (message, ctx): Promise<ToolResult> => {
      const source = sourceOf(ctx);
      if (!source || !ctx.permissionGranted)
        return { isError: true, value: { code: 'MESSAGE_NOT_AUTHORIZED' } };
      await ctx.contextGuard?.();
      ctx.signal?.throwIfAborted();
      const queued = await outbox.enqueue(source, message);
      return queued
        ? { isError: false, value: queued }
        : { isError: true, value: { code: 'MESSAGE_DESTINATION_UNAVAILABLE' } };
    },
  });
}
